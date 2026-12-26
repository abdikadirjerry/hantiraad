const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const { Writable } = require("node:stream");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "hantiraad-phase2-remediation-test-secret-2026";
process.env.MOCK_SUBSCRIPTIONS_ENABLED = "true";

const connectDB = require("../config/db");
const { app } = require("../server");
const User = require("../models/User");
const Property = require("../models/Property");
const AgentAccount = require("../models/AgentAccount");
const AgentSubscription = require("../models/AgentSubscription");
const FeaturedCreditLedger = require("../models/FeaturedCreditLedger");
const CloudinaryCleanup = require("../models/CloudinaryCleanup");
const { cloudinary } = require("../config/cloudinary");
const { getGraceEnd } = require("../utils/subscriptionBilling");
const { consumeFeaturedCredit } = require("../services/subscriptionService");
const {
  countActiveListings,
  assertActiveListingQuota,
  resolveEffectiveEntitlementsForProperties,
  reconcileAccountVisibility,
  ENTITLEMENT_HIDDEN_REASON_PLAN_LIMIT,
} = require("../services/entitlementService");

let mongo;
let previousSanitizeFilter;
let previousMongoUri;
let uploadSeq = 0;

const tokenFor = (user) =>
  jwt.sign({ id: String(user._id), tokenVersion: user.tokenVersion ?? 0 }, process.env.JWT_SECRET, { expiresIn: "1h" });

const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.from("00000000")]);
const jpg = Buffer.from([0xff, 0xd8, 0xff, 0x00]);

cloudinary.uploader.upload_stream = (options, callback) =>
  new Writable({
    write(_chunk, _enc, done) { done(); },
    final(done) {
      done();
      uploadSeq += 1;
      callback(null, {
        public_id: options.public_id || `hantiraad_properties/rem-${uploadSeq}`,
        secure_url: `https://images.example/rem-${uploadSeq}.jpg`,
      });
    },
  });
cloudinary.uploader.destroy = async () => ({ result: "ok" });
cloudinary.utils.private_download_url = (storageId, extension) =>
  `https://cloudinary.example/signed/${encodeURIComponent(storageId)}.${extension}`;

const makeUser = (role = "agent") =>
  User.create({
    name: `Remediation ${role}`,
    email: `rem-${role}-${new mongoose.Types.ObjectId()}@example.com`,
    phone: "+252610000777",
    password: "not-used-password-hash",
    role,
    isActive: true,
    ...(role === "agent" ? { agentApprovalStatus: "approved" } : {}),
  });

const makeAccount = async (owner, planCode = "free") => {
  const account = await AgentAccount.create({ type: "personal", ownerUserId: owner._id, status: "active" });
  const now = new Date();
  const end = new Date(now.getTime() + 30 * 86400000);
  const subscription = await AgentSubscription.create({
    accountId: account._id,
    planCode,
    planVersion: 1,
    status: planCode === "free" ? "free" : "active",
    periodStartAt: planCode === "free" ? null : now,
    periodEndAt: planCode === "free" ? null : end,
    graceEndsAt: planCode === "free" ? null : getGraceEnd(end),
    billingAnchorDay: planCode === "free" ? null : now.getUTCDate(),
  });
  return { account, subscription };
};

const makeProperty = (agent, account, overrides = {}) =>
  Property.create({
    title: "Remediation Test Property",
    description: "Valid description for Phase 2 remediation verification tests.",
    price: 90000,
    listingType: "sale",
    propertyCategory: "house",
    location: { district: "Hodan", landmark: "Main Road" },
    specifications: { bedrooms: 3, bathrooms: 2, areaSize: "150 sqm" },
    images: ["https://images.example/rem-seed.jpg"],
    imagePublicIds: [`hantiraad_properties/rem-seed-${new mongoose.Types.ObjectId()}`],
    agent: agent._id,
    ...(account ? { accountId: account._id } : {}),
    status: "approved",
    availability: "available",
    ...overrides,
  });

before(async () => {
  previousSanitizeFilter = mongoose.get("sanitizeFilter");
  previousMongoUri = process.env.MONGO_URI;
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  process.env.MONGO_URI = mongo.getUri();
  // Connect through the real application connectDB() so mongoose.set("sanitizeFilter", true) is active.
  await connectDB();
  assert.equal(mongoose.get("sanitizeFilter"), true);
});

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
  mongoose.set("sanitizeFilter", previousSanitizeFilter ?? false);
  if (previousMongoUri === undefined) delete process.env.MONGO_URI;
  else process.env.MONGO_URI = previousMongoUri;
});

beforeEach(async () => {
  uploadSeq = 0;
  await Promise.all([
    User.deleteMany({}),
    Property.deleteMany({}),
    AgentAccount.deleteMany({}),
    AgentSubscription.deleteMany({}),
    CloudinaryCleanup.deleteMany({}),
  ]);
  await FeaturedCreditLedger.collection.deleteMany({});
});

// ---------------------------------------------------------------------------
// FINDING 1: sanitizeFilter = true integration tests via real connectDB()
// ---------------------------------------------------------------------------

test("sanitizeFilter=true: public list, detail, video, favorites, and malicious query params behave safely", async () => {
  const proAgent = await makeUser("agent");
  const customer = await makeUser("user");
  const admin = await makeUser("admin");
  const { account } = await makeAccount(proAgent, "pro");

  const visibleWithVideo = await makeProperty(proAgent, account, {
    title: "Sanitized Visible Villa",
    location: { district: "Hodan", landmark: "Corner" },
    video: {
      videoId: "vid-rem-1",
      storageId: "hantiraad_private_videos/vid-rem-1",
      filename: "tour.mp4",
      mimeType: "video/mp4",
      size: mp4.length,
    },
  });
  const hiddenProp = await makeProperty(proAgent, account, {
    title: "Sanitized Hidden Villa",
    entitlementVisibility: "hidden",
    entitlementHiddenReason: ENTITLEMENT_HIDDEN_REASON_PLAN_LIMIT,
  });

  await User.updateOne({ _id: customer._id }, { $addToSet: { favorites: { $each: [visibleWithVideo._id, hiddenProp._id] } } });

  // Public list excludes hidden without CastError.
  const listRes = await request(app).get("/api/properties").expect(200);
  assert.equal(listRes.body.length, 1);
  assert.equal(listRes.body[0]._id, String(visibleWithVideo._id));

  const keywordRes = await request(app).get("/api/properties?keyword=Visible%20Villa").expect(200);
  assert.equal(keywordRes.body.length, 1);
  assert.equal(keywordRes.body[0]._id, String(visibleWithVideo._id));

  // Public detail works for visible and returns 404 for hidden.
  await request(app).get(`/api/properties/${visibleWithVideo._id}`).expect(200);
  await request(app).get(`/api/properties/${hiddenProp._id}`).expect(404);

  // Public video playback works for visible Pro property and returns 404 for hidden.
  const videoRes = await request(app).get(`/api/properties/${visibleWithVideo._id}/video`).expect(200);
  assert.ok(videoRes.body.url);
  await request(app).get(`/api/properties/${hiddenProp._id}/video`).expect(404);

  // Favorites exclude hidden under sanitizeFilter=true.
  const favRes = await request(app).get("/api/favorites").set("Authorization", `Bearer ${tokenFor(customer)}`).expect(200);
  assert.equal(favRes.body.favorites.length, 1);
  assert.equal(favRes.body.favorites[0]._id, String(visibleWithVideo._id));

  // Malicious client-supplied operator query strings must NOT bypass filters or inject operators.
  // Express 5 uses the simple query parser, so bracketed keys like `listingType[$ne]` remain
  // literal unknown keys and never become MongoDB operator objects.
  for (const qs of [
    "listingType[$ne]=rent",
    "propertyCategory[$ne]=land",
    "district[$ne]=Hodan",
    "minPrice[$gt]=0",
    "entitlementVisibility[$ne]=visible",
    "keyword[$regex]=.*",
  ]) {
    const res = await request(app).get(`/api/properties?${qs}`).expect(200);
    assert.equal(res.body.length, 1);
    assert.equal(res.body[0]._id, String(visibleWithVideo._id));
  }

  const adminAuth = { Authorization: `Bearer ${tokenFor(admin)}` };
  const visibleFilter = await request(app).get("/api/properties/admin/all?visibility=visible").set(adminAuth).expect(200);
  assert.deepEqual(visibleFilter.body.properties.map((property) => property._id), [String(visibleWithVideo._id)]);
  const hiddenFilter = await request(app).get("/api/properties/admin/all?visibility=hidden").set(adminAuth).expect(200);
  assert.deepEqual(hiddenFilter.body.properties.map((property) => property._id), [String(hiddenProp._id)]);
  const adminSearch = await request(app).get("/api/properties/admin/all?search=Visible%20Villa").set(adminAuth).expect(200);
  assert.deepEqual(adminSearch.body.properties.map((property) => property._id), [String(visibleWithVideo._id)]);
  // Directly confirm Mongoose sanitizeFilter still neutralizes untrusted client-supplied operators.
  const injectedQuery = await Property.find({
    status: "approved",
    availability: "available",
    entitlementVisibility: mongoose.trusted({ $ne: "hidden" }),
    title: { $ne: visibleWithVideo.title },
  }).exec().then(() => "should_throw", (err) => err.name);
  assert.equal(injectedQuery, "CastError");
});

test("sanitizeFilter=true: quota counts, legacy ownership lookup, batched entitlements, reconciliation, and featured credits work", async () => {
  const agent = await makeUser("agent");
  const { account, subscription } = await makeAccount(agent, "pro");

  // Insert one legacy personal property without accountId.
  const legacyId = new mongoose.Types.ObjectId();
  await Property.collection.insertOne({
    _id: legacyId,
    title: "Legacy Personal House",
    description: "Legacy record without accountId field under sanitizeFilter=true.",
    price: 50000,
    listingType: "sale",
    propertyCategory: "house",
    location: { district: "Waberi", landmark: "" },
    specifications: { bedrooms: 2, bathrooms: 1, areaSize: "100 sqm" },
    images: ["https://images.example/legacy.jpg"],
    imagePublicIds: ["hantiraad_properties/legacy"],
    agent: agent._id,
    status: "approved",
    availability: "available",
    createdAt: new Date("2025-01-01T00:00:00.000Z"),
    updatedAt: new Date("2025-01-01T00:00:00.000Z"),
  });

  const p1 = await makeProperty(agent, account, { title: "Owned 1" });
  const p2 = await makeProperty(agent, account, { title: "Owned 2" });
  const p3 = await makeProperty(agent, account, { title: "Owned 3" });
  const adminHidden = await makeProperty(agent, account, {
    title: "Admin Hidden Unrelated",
    entitlementVisibility: "hidden",
    entitlementHiddenReason: "admin_policy",
  });
  await Property.collection.updateOne({ _id: p1._id }, { $set: { createdAt: new Date("2025-02-01T00:00:00.000Z") } });
  await Property.collection.updateOne({ _id: p2._id }, { $set: { createdAt: new Date("2025-03-01T00:00:00.000Z") } });
  await Property.collection.updateOne({ _id: p3._id }, { $set: { createdAt: new Date("2025-04-01T00:00:00.000Z") } });

  // Active quota count includes legacy + p1 + p2 + p3 + adminHidden = 5.
  assert.equal(await countActiveListings(account), 5);
  assert.equal(await countActiveListings(account, { excludePropertyId: p1._id }), 4);

  // Batched lookup handles both explicit accountId and legacy agent-only records.
  const map = await resolveEffectiveEntitlementsForProperties([await Property.findById(legacyId).lean(), p1.toObject()]);
  assert.equal(map.get(String(legacyId)).planCode, "pro");
  assert.equal(map.get(String(p1._id)).planCode, "pro");

  // Featured credit consumption works under sanitizeFilter=true and rejects hidden property.
  await FeaturedCreditLedger.create({
    accountId: account._id,
    periodStartAt: subscription.periodStartAt,
    periodEndAt: subscription.periodEndAt,
    eventType: "grant",
    delta: 2,
    paymentId: new mongoose.Types.ObjectId(),
    actorUserId: agent._id,
    idempotencyKey: "rem-featured-grant-001",
    reason: "test",
  });
  await assert.rejects(
    consumeFeaturedCredit({ context: { account, subscription, role: "owner" }, propertyId: adminHidden._id, idempotencyKey: "rem-feat-hidden", actorUserId: agent._id }),
    (err) => err.code === "PROPERTY_NOT_FEATUREABLE",
  );
  await consumeFeaturedCredit({ context: { account, subscription, role: "owner" }, propertyId: p1._id, idempotencyKey: "rem-feat-visible", actorUserId: agent._id });
  assert.equal((await Property.findById(p1._id)).isFeatured, true);

  // Downgrade to Free: quota check blocks 4th+, reconciliation hides newest (p3), preserves admin_policy.
  await AgentSubscription.updateOne({ _id: subscription._id }, { $set: { planCode: "free", status: "expired", periodStartAt: null, periodEndAt: null, graceEndsAt: null } });
  await assert.rejects(assertActiveListingQuota(account), (err) => err.code === "LISTING_LIMIT_REACHED");
  const hideRes = await reconcileAccountVisibility(account._id);
  assert.equal(hideRes.hiddenCount, 1);
  assert.equal(hideRes.skippedUnrelated, 1);
  assert.equal((await Property.findById(p3._id)).entitlementVisibility, "hidden");
  assert.equal((await Property.findById(p3._id)).entitlementHiddenReason, ENTITLEMENT_HIDDEN_REASON_PLAN_LIMIT);
  assert.equal((await Property.findById(adminHidden._id)).entitlementVisibility, "hidden");
  assert.equal((await Property.findById(adminHidden._id)).entitlementHiddenReason, "admin_policy");

  // Upgrade back to Pro: restores p3, leaves admin_policy untouched.
  const now = new Date();
  const end = new Date(now.getTime() + 30 * 86400000);
  await AgentSubscription.updateOne({ _id: subscription._id }, { $set: { planCode: "pro", status: "active", periodStartAt: now, periodEndAt: end, graceEndsAt: getGraceEnd(end) } });
  const restoreRes = await reconcileAccountVisibility(account._id);
  assert.equal(restoreRes.restoredCount, 1);
  assert.equal((await Property.findById(p3._id)).entitlementVisibility, "visible");
  assert.equal((await Property.findById(adminHidden._id)).entitlementVisibility, "hidden");
  assert.equal((await Property.findById(adminHidden._id)).entitlementHiddenReason, "admin_policy");
});

// ---------------------------------------------------------------------------
// FINDING 2: Atomic transactional reconciliation failure tests
// ---------------------------------------------------------------------------

test("reconciliation failures roll back moderation, availability, deletion, and admin edit atomically without false success", async () => {
  const agent = await makeUser("agent");
  const admin = await makeUser("admin");
  const { account } = await makeAccount(agent, "free");

  const p1 = await makeProperty(agent, account, { title: "Visible One" });
  const p2 = await makeProperty(agent, account, { title: "Visible Two" });
  const p3 = await makeProperty(agent, account, { title: "Visible Three" });
  const hidden = await makeProperty(agent, account, {
    title: "Hidden Plan Limit",
    entitlementVisibility: "hidden",
    entitlementHiddenReason: ENTITLEMENT_HIDDEN_REASON_PLAN_LIMIT,
  });
  const adminHidden = await makeProperty(agent, account, {
    title: "Hidden Admin Policy",
    entitlementVisibility: "hidden",
    entitlementHiddenReason: "admin_policy",
  });
  const rejected = await makeProperty(agent, account, {
    title: "Rejected Listing",
    status: "rejected",
    rejectionReason: "Needs better photos",
  });

  await Property.collection.updateOne({ _id: p1._id }, { $set: { createdAt: new Date("2026-01-01T00:00:00.000Z") } });
  await Property.collection.updateOne({ _id: p2._id }, { $set: { createdAt: new Date("2026-01-02T00:00:00.000Z") } });
  await Property.collection.updateOne({ _id: p3._id }, { $set: { createdAt: new Date("2026-01-03T00:00:00.000Z") } });
  await Property.collection.updateOne({ _id: hidden._id }, { $set: { createdAt: new Date("2026-01-04T00:00:00.000Z") } });
  await Property.collection.updateOne({ _id: rejected._id }, { $set: { createdAt: new Date("2026-01-05T00:00:00.000Z") } });

  const originalUpdateMany = Property.updateMany;
  const origConsoleError = console.error;
  console.error = () => {};
  Property.updateMany = async function simulatedReconciliationFailure() {
    throw new Error("Simulated reconciliation failure.");
  };

  try {
    // 1. Admin moderation (rejected -> approved triggers reconcile hide): rolls back!
    const modFail = await request(app)
      .patch(`/api/properties/${rejected._id}/status`)
      .set("Authorization", `Bearer ${tokenFor(admin)}`)
      .send({ status: "approved" });
    assert.equal(modFail.status, 500);
    assert.equal((await Property.findById(rejected._id)).status, "rejected");
    assert.equal((await Property.findById(hidden._id)).entitlementVisibility, "hidden");

    // 2. Agent availability change (available -> sold triggers reconcile restore): rolls back!
    const availFail = await request(app)
      .patch(`/api/properties/${p1._id}/availability`)
      .set("Authorization", `Bearer ${tokenFor(agent)}`)
      .send({ availability: "sold" });
    assert.equal(availFail.status, 500);
    assert.equal((await Property.findById(p1._id)).availability, "available");
    assert.equal((await Property.findById(hidden._id)).entitlementVisibility, "hidden");

    // 3. Property deletion (active listing triggers reconcile restore): rolls back AND cleans unused CloudinaryCleanup job!
    const delFail = await request(app)
      .delete(`/api/properties/${p1._id}`)
      .set("Authorization", `Bearer ${tokenFor(agent)}`);
    assert.equal(delFail.status, 500);
    assert.ok(await Property.findById(p1._id));
    assert.equal(await CloudinaryCleanup.countDocuments({ propertyId: p1._id }), 0);
    assert.equal((await Property.findById(hidden._id)).entitlementVisibility, "hidden");

    // 4. Admin edit resetting rejected/sold -> available triggers reconcile hide: rolls back AND queues uploaded image cleanup!
    const sold = await makeProperty(agent, account, { title: "Sold Sale House", listingType: "sale", availability: "sold" });
    const editFail = await request(app)
      .put(`/api/properties/${sold._id}`)
      .set("Authorization", `Bearer ${tokenFor(admin)}`)
      .field("title", "Admin Switched To Rent")
      .field("description", "Admin switching sold sale listing to rent resets availability to available.")
      .field("price", "1200")
      .field("listingType", "rent")
      .field("propertyCategory", "house")
      .field("location", JSON.stringify({ district: "Hodan" }))
      .field("specifications", JSON.stringify({ bedrooms: 2, bathrooms: 1, areaSize: "100 sqm" }))
      .field("keepImagePublicIds", JSON.stringify(sold.imagePublicIds))
      .attach("images", jpg, { filename: "new.jpg", contentType: "image/jpeg" });
    assert.equal(editFail.status, 500);
    assert.equal((await Property.findById(sold._id)).availability, "sold");
    assert.equal((await Property.findById(sold._id)).listingType, "sale");
    assert.equal(await CloudinaryCleanup.countDocuments({ propertyId: String(sold._id) }), 1);
  } finally {
    Property.updateMany = originalUpdateMany;
    console.error = origConsoleError;
  }

  // Once healthy, retrying succeeds atomically and preserves unrelated hidden reason.
  await request(app)
    .patch(`/api/properties/${p1._id}/availability`)
    .set("Authorization", `Bearer ${tokenFor(agent)}`)
    .send({ availability: "sold" })
    .expect(200);
  assert.equal((await Property.findById(p1._id)).availability, "sold");
  assert.equal((await Property.findById(hidden._id)).entitlementVisibility, "visible");
  assert.equal((await Property.findById(adminHidden._id)).entitlementVisibility, "hidden");
  assert.equal((await Property.findById(adminHidden._id)).entitlementHiddenReason, "admin_policy");
});
