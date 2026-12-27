const mongoose = require("mongoose");
const AgentAccount = require("../models/AgentAccount");
const AgentSubscription = require("../models/AgentSubscription");
const Property = require("../models/Property");
const { getPlan } = require("../config/subscriptionPlans");
const { resolveEffectivePlan } = require("../utils/subscriptionBilling");

const ENTITLEMENT_HIDDEN_REASON_PLAN_LIMIT = "plan_limit";
const GLOBAL_MAX_IMAGES = 10;
const ACTIVE_LISTING_STATUSES = Object.freeze(["pending", "approved"]);
const ACTIVE_LISTING_QUERY = Object.freeze({
  availability: "available",
  status: mongoose.trusted({ $in: ["pending", "approved"] }),
});

class EntitlementError extends Error {
  constructor(code, message, status = 403, details = undefined) {
    super(message);
    this.name = "EntitlementError";
    this.code = code;
    this.status = status;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

const isActiveListingState = (property) =>
  !property?.archivedAt &&
  property?.availability === "available" &&
  ACTIVE_LISTING_STATUSES.includes(property?.status);

const isPubliclyVisibleProperty = (property) =>
  !property?.archivedAt &&
  property?.status === "approved" &&
  property?.availability === "available" &&
  property?.entitlementVisibility !== "hidden";

const toObjectId = (value) =>
  value instanceof mongoose.Types.ObjectId ? value : new mongoose.Types.ObjectId(String(value));

const getEffectivePlanLimit = (plan) => {
  const images = Number(plan?.imagesPerProperty ?? 0);
  return {
    activeListings: Number(plan?.activeListings ?? 0),
    imagesPerProperty: Math.min(GLOBAL_MAX_IMAGES, Math.max(0, images)),
    videoEnabled: Boolean(plan?.videoEnabled),
    featuredCredits: Number(plan?.featuredCredits ?? 0),
    accounts: Number(plan?.accounts ?? 1),
  };
};

// Entitlement ownership uses Property.accountId strictly for Agency accounts.
// For personal accounts, pre-backfill legacy records that lack accountId
// (null or missing) continue to belong to their original ownerUserId.
// Property.agent is NEVER used when Property.accountId is present, and NEVER
// used for Agency ownership.
function buildAccountOwnershipFilter(account) {
  const accountId = toObjectId(account._id);
  if (account.type === "personal" && account.ownerUserId) {
    const ownerUserId = toObjectId(account.ownerUserId);
    return {
      $or: [
        { accountId },
        { accountId: mongoose.trusted({ $exists: false }), agent: ownerUserId },
        { accountId: null, agent: ownerUserId },
      ],
    };
  }
  return { accountId };
}

function buildActiveListingFilterForAccount(account, { excludePropertyId = null } = {}) {
  const filter = {
    $and: [
      buildAccountOwnershipFilter(account),
      { archivedAt: null },
      { availability: "available", status: mongoose.trusted({ $in: ["pending", "approved"] }) },
    ],
  };
  if (excludePropertyId) {
    filter.$and.push({ _id: mongoose.trusted({ $ne: toObjectId(excludePropertyId) }) });
  }
  return filter;
}

async function resolveEffectiveEntitlementForAccount(accountOrId, { session = null, now = new Date() } = {}) {
  if (!accountOrId) {
    const effective = resolveEffectivePlan(null, now);
    const plan = getPlan(effective.planCode);
    return { account: null, subscription: null, effective, planCode: effective.planCode, plan, limits: getEffectivePlanLimit(plan) };
  }

  const accountId = typeof accountOrId === "object" && accountOrId._id ? accountOrId._id : accountOrId;
  const account = typeof accountOrId === "object" && accountOrId.type && accountOrId.ownerUserId
    ? accountOrId
    : await AgentAccount.findById(accountId).session(session).lean();

  const subscription = account
    ? await AgentSubscription.findOne({ accountId: account._id }).session(session).lean()
    : null;
  const effective = resolveEffectivePlan(subscription, now);
  const plan = getPlan(effective.planCode);
  return {
    account,
    subscription,
    effective,
    planCode: effective.planCode,
    plan,
    limits: getEffectivePlanLimit(plan),
  };
}

async function resolveAccountForProperty(property, { session = null } = {}) {
  if (property?.accountId) {
    return AgentAccount.findById(property.accountId).session(session).lean();
  }
  if (property?.agent) {
    const ownerUserId = property.agent._id || property.agent;
    if (mongoose.isValidObjectId(ownerUserId)) {
      return AgentAccount.findOne({ type: "personal", ownerUserId }).session(session).lean();
    }
  }
  return null;
}

async function resolveEffectiveEntitlementForProperty(property, { session = null, now = new Date() } = {}) {
  const account = await resolveAccountForProperty(property, { session });
  return resolveEffectiveEntitlementForAccount(account, { session, now });
}

// Batched lookup to avoid N+1 queries on public listings, favorites, etc.
async function resolveEffectiveEntitlementsForProperties(properties, { session = null, now = new Date() } = {}) {
  const explicitAccountIds = [];
  const legacyOwnerIds = [];

  for (const property of properties) {
    if (property?.accountId) {
      explicitAccountIds.push(String(property.accountId));
    } else if (property?.agent) {
      const ownerId = String(property.agent._id || property.agent);
      if (mongoose.isValidObjectId(ownerId)) legacyOwnerIds.push(ownerId);
    }
  }

  const uniqueAccountIds = [...new Set(explicitAccountIds)];
  const uniqueLegacyOwnerIds = [...new Set(legacyOwnerIds)];

  const accountQueryParts = [];
  if (uniqueAccountIds.length) accountQueryParts.push({ _id: mongoose.trusted({ $in: uniqueAccountIds.map(toObjectId) }) });
  if (uniqueLegacyOwnerIds.length) accountQueryParts.push({ type: "personal", ownerUserId: mongoose.trusted({ $in: uniqueLegacyOwnerIds.map(toObjectId) }) });

  const accounts = accountQueryParts.length
    ? await AgentAccount.find({ $or: accountQueryParts }).select("_id type ownerUserId status").session(session).lean()
    : [];

  const accountById = new Map(accounts.map((account) => [String(account._id), account]));
  const personalByOwner = new Map(
    accounts.filter((account) => account.type === "personal").map((account) => [String(account.ownerUserId), account]),
  );

  const subscriptions = accounts.length
    ? await AgentSubscription.find({ accountId: mongoose.trusted({ $in: accounts.map((account) => account._id) }) }).session(session).lean()
    : [];
  const subscriptionByAccount = new Map(subscriptions.map((sub) => [String(sub.accountId), sub]));

  const freePlan = getPlan("free");
  const freeEntry = {
    account: null,
    subscription: null,
    effective: resolveEffectivePlan(null, now),
    planCode: "free",
    plan: freePlan,
    limits: getEffectivePlanLimit(freePlan),
  };

  const result = new Map();
  for (const property of properties) {
    const propertyKey = String(property._id);
    const account = property?.accountId
      ? accountById.get(String(property.accountId)) || null
      : property?.agent
        ? personalByOwner.get(String(property.agent._id || property.agent)) || null
        : null;

    if (!account) {
      result.set(propertyKey, freeEntry);
      continue;
    }

    const subscription = subscriptionByAccount.get(String(account._id)) || null;
    const effective = resolveEffectivePlan(subscription, now);
    const plan = getPlan(effective.planCode);
    result.set(propertyKey, {
      account,
      subscription,
      effective,
      planCode: effective.planCode,
      plan,
      limits: getEffectivePlanLimit(plan),
    });
  }

  return result;
}

async function countActiveListings(account, { session = null, excludePropertyId = null } = {}) {
  if (!account) return 0;
  return Property.countDocuments(buildActiveListingFilterForAccount(account, { excludePropertyId })).session(session);
}

// Acquires a transactional write lock on AgentAccount via entitlementVersion
// bump so concurrent requests for the same account strictly serialize on
// WiredTiger replica sets.
async function runWithAccountEntitlementLock(accountId, work, { session = null, now = new Date(), requireActiveAccount = true } = {}) {
  const execute = async (activeSession) => {
    const query = requireActiveAccount
      ? { _id: toObjectId(accountId), status: "active" }
      : { _id: toObjectId(accountId) };
    const account = await AgentAccount.findOneAndUpdate(
      query,
      { $inc: { entitlementVersion: 1 } },
      { returnDocument: "after", session: activeSession },
    );
    if (!account) {
      throw new EntitlementError("ACCOUNT_INACTIVE", "This account is not active or could not be found.", 403);
    }
    const entitlement = await resolveEffectiveEntitlementForAccount(account, { session: activeSession, now });
    return work({ session: activeSession, account, ...entitlement });
  };

  if (session) {
    return execute(session);
  }

  const ownedSession = await mongoose.startSession();
  try {
    let output;
    await ownedSession.withTransaction(async () => {
      output = await execute(ownedSession);
    });
    return output;
  } finally {
    await ownedSession.endSession();
  }
}

async function assertActiveListingQuota(account, { session = null, now = new Date(), excludePropertyId = null, entitlement = null } = {}) {
  const resolved = entitlement || await resolveEffectiveEntitlementForAccount(account, { session, now });
  const activeCount = await countActiveListings(resolved.account || account, { session, excludePropertyId });
  if (activeCount >= resolved.limits.activeListings) {
    throw new EntitlementError(
      "LISTING_LIMIT_REACHED",
      `Your ${resolved.planCode} plan allows a maximum of ${resolved.limits.activeListings} active listings.`,
      409,
      {
        planCode: resolved.planCode,
        activeListings: activeCount,
        limit: resolved.limits.activeListings,
      },
    );
  }
  return { activeCount, limit: resolved.limits.activeListings, planCode: resolved.planCode };
}

function assertImageEntitlementOnCreate({ effectivePlan, incomingCount }) {
  if (incomingCount > GLOBAL_MAX_IMAGES) {
    throw new EntitlementError(
      "VALIDATION_ERROR",
      `A property cannot have more than ${GLOBAL_MAX_IMAGES} images.`,
      400,
    );
  }
  const planLimit = getEffectivePlanLimit(effectivePlan).imagesPerProperty;
  if (incomingCount > planLimit) {
    throw new EntitlementError(
      "IMAGE_LIMIT_EXCEEDED",
      `Your ${effectivePlan.code} plan allows a maximum of ${planLimit} images per property.`,
      403,
      { planCode: effectivePlan.code, limit: planLimit, attempted: incomingCount },
    );
  }
}

function assertImageEntitlementOnEdit({ effectivePlan, existingCount, retainedCount, newCount }) {
  const totalImages = retainedCount + newCount;
  if (totalImages > GLOBAL_MAX_IMAGES) {
    throw new EntitlementError(
      "VALIDATION_ERROR",
      `A property cannot have more than ${GLOBAL_MAX_IMAGES} images.`,
      400,
    );
  }
  const planLimit = getEffectivePlanLimit(effectivePlan).imagesPerProperty;
  // Non-media edits and pure removals are always permitted even when a
  // downgraded property retains more images than its current plan allows.
  if (newCount === 0 && retainedCount <= existingCount) {
    return;
  }
  if (totalImages > planLimit) {
    throw new EntitlementError(
      "IMAGE_LIMIT_EXCEEDED",
      `Your ${effectivePlan.code} plan allows a maximum of ${planLimit} images per property.`,
      403,
      { planCode: effectivePlan.code, limit: planLimit, attempted: totalImages },
    );
  }
}

function assertVideoEntitlement({ effectivePlan }) {
  if (!getEffectivePlanLimit(effectivePlan).videoEnabled) {
    throw new EntitlementError(
      "VIDEO_NOT_ENTITLED",
      "Property video uploads require a Pro or Agency plan.",
      403,
      { planCode: effectivePlan?.code || "free" },
    );
  }
}

function applyPublicMediaEntitlements(property, effectivePlan) {
  const value = property?.toObject ? property.toObject() : { ...property };
  const limits = getEffectivePlanLimit(effectivePlan);
  if (Array.isArray(value.images)) {
    value.images = value.images.slice(0, limits.imagesPerProperty);
  }
  if (value.video) {
    if (!limits.videoEnabled) {
      delete value.video;
    } else {
      const { videoId, filename, mimeType, size } = value.video;
      value.video = { videoId, filename, mimeType, size };
    }
  }
  delete value.documents;
  delete value.imagePublicIds;
  delete value.rejectionReason;
  delete value.__v;
  return value;
}

// Deterministic, idempotent downgrade/upgrade visibility reconciliation.
// - Never deletes properties or media.
// - Never modifies Property.status or Property.availability.
// - Never restores or overwrites listings hidden for unrelated reasons
//   (any entitlementHiddenReason other than "plan_limit").
// - Orders eligible active listings oldest-first by (createdAt asc, _id asc).
async function reconcileAccountVisibility(accountOrId, { session = null, now = new Date() } = {}) {
  const accountId = typeof accountOrId === "object" && accountOrId?._id ? accountOrId._id : accountOrId;
  if (!accountId || !mongoose.isValidObjectId(accountId)) {
    return { accountId: null, planCode: "free", allowance: 0, hiddenCount: 0, restoredCount: 0, skippedUnrelated: 0 };
  }

  return runWithAccountEntitlementLock(
    accountId,
    async ({ session: activeSession, account, planCode, limits }) => {
      const allowance = limits.activeListings;
      const activeListings = await Property.find(buildActiveListingFilterForAccount(account))
        .select("_id createdAt entitlementVisibility entitlementHiddenReason")
        .sort({ createdAt: 1, _id: 1 })
        .session(activeSession)
        .lean();

      const eligible = [];
      let skippedUnrelated = 0;

      for (const property of activeListings) {
        const isHidden = property.entitlementVisibility === "hidden";
        const isPlanLimitHidden = isHidden && property.entitlementHiddenReason === ENTITLEMENT_HIDDEN_REASON_PLAN_LIMIT;
        if (isHidden && !isPlanLimitHidden) {
          // Hidden for an unrelated moderation/admin reason: never restore or overwrite.
          skippedUnrelated += 1;
          continue;
        }
        eligible.push(property);
      }

      // Defensive stable sort in case legacy docs share identical createdAt values.
      eligible.sort((left, right) => {
        const leftTime = left.createdAt ? new Date(left.createdAt).getTime() : 0;
        const rightTime = right.createdAt ? new Date(right.createdAt).getTime() : 0;
        if (leftTime !== rightTime) return leftTime - rightTime;
        return String(left._id).localeCompare(String(right._id));
      });

      const toRestoreIds = [];
      const toHideIds = [];

      eligible.forEach((property, index) => {
        const shouldBeVisible = index < allowance;
        const isHidden = property.entitlementVisibility === "hidden";
        if (shouldBeVisible && isHidden) {
          toRestoreIds.push(property._id);
        } else if (!shouldBeVisible && !isHidden) {
          toHideIds.push(property._id);
        }
      });

      let restoredCount = 0;
      let hiddenCount = 0;

      if (toRestoreIds.length > 0) {
        const restoreResult = await Property.updateMany(
          {
            _id: mongoose.trusted({ $in: toRestoreIds }),
            entitlementVisibility: "hidden",
            entitlementHiddenReason: ENTITLEMENT_HIDDEN_REASON_PLAN_LIMIT,
          },
          { $set: { entitlementVisibility: "visible", entitlementHiddenReason: "" } },
          { session: activeSession },
        );
        restoredCount = restoreResult.modifiedCount || 0;
      }

      if (toHideIds.length > 0) {
        const hideResult = await Property.updateMany(
          {
            _id: mongoose.trusted({ $in: toHideIds }),
            entitlementVisibility: mongoose.trusted({ $ne: "hidden" }),
          },
          {
            $set: {
              entitlementVisibility: "hidden",
              entitlementHiddenReason: ENTITLEMENT_HIDDEN_REASON_PLAN_LIMIT,
            },
          },
          { session: activeSession },
        );
        hiddenCount = hideResult.modifiedCount || 0;
      }

      return {
        accountId: String(account._id),
        planCode,
        allowance,
        hiddenCount,
        restoredCount,
        skippedUnrelated,
      };
    },
    { session, now, requireActiveAccount: false },
  );
}

module.exports = {
  ENTITLEMENT_HIDDEN_REASON_PLAN_LIMIT,
  GLOBAL_MAX_IMAGES,
  ACTIVE_LISTING_STATUSES,
  ACTIVE_LISTING_QUERY,
  EntitlementError,
  isActiveListingState,
  isPubliclyVisibleProperty,
  getEffectivePlanLimit,
  buildAccountOwnershipFilter,
  buildActiveListingFilterForAccount,
  resolveEffectiveEntitlementForAccount,
  resolveAccountForProperty,
  resolveEffectiveEntitlementForProperty,
  resolveEffectiveEntitlementsForProperties,
  countActiveListings,
  runWithAccountEntitlementLock,
  assertActiveListingQuota,
  assertImageEntitlementOnCreate,
  assertImageEntitlementOnEdit,
  assertVideoEntitlement,
  applyPublicMediaEntitlements,
  reconcileAccountVisibility,
};
