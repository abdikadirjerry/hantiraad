require("dotenv").config();
const mongoose = require("mongoose");
const {
  REQUIRED_TRANSACTION_IDEMPOTENCY_INDEX,
  REQUIRED_TRANSFER_IDEMPOTENCY_INDEX,
  REQUIRED_TRANSFER_PENDING_INDEX,
  matchesIndex,
} = require("../utils/indexDefinition");

mongoose.set("autoCreate", false);
mongoose.set("autoIndex", false);

const PRODUCTION_DB_NAMES = new Set([
  "prod", "production", "live", "hantiraad_prod", "hantiraad_production",
]);
const PRODUCTION_HOSTS = ["hantiraad.mongodb.net", "cluster0.mongodb.net"];

const EXPECTED = {
  properties: [
    { key: { accountId: 1 }, name: "accountId_1" },
    { key: { archivedAt: 1 }, name: "archivedAt_1" },
    { key: { entitlementVisibility: 1 }, name: "entitlementVisibility_1" },
    { key: { isFeatured: 1 }, name: "isFeatured_1" },
    { key: { agent: 1 }, name: "agent_1" },
    { key: { status: 1 }, name: "status_1" },
    { key: { availability: 1 }, name: "availability_1" },
    { key: { status: 1, availability: 1, createdAt: -1 }, name: "status_1_availability_1_createdAt_-1" },
    { key: { status: 1, availability: 1, propertyCategory: 1, listingType: 1, price: 1 }, name: "status_1_availability_1_propertyCategory_1_listingType_1_price_1" },
    { key: { agent: 1, createdAt: -1 }, name: "agent_1_createdAt_-1" },
    { key: { accountId: 1, status: 1, availability: 1, createdAt: 1, _id: 1 }, name: "accountId_1_status_1_availability_1_createdAt_1__id_1" },
    { key: { accountId: 1, archivedAt: 1, status: 1, availability: 1 }, name: "accountId_1_archivedAt_1_status_1_availability_1" },
  ],
  propertytransactions: [
    { ...REQUIRED_TRANSACTION_IDEMPOTENCY_INDEX },
    { key: { accountId: 1, paymentDate: -1, _id: -1 }, name: "account_payment_date" },
    { key: { accountId: 1, transactionType: 1, currency: 1, paymentDate: -1 }, name: "account_revenue_type_date" },
    { key: { accountId: 1, propertyId: 1, createdAt: -1, _id: -1 }, name: "account_property_history" },
    { key: { accountId: 1, originalPaymentId: 1, recordType: 1 }, name: "account_original_record_type" },
  ],
  propertytransfers: [
    { key: { propertyId: 1 }, name: "propertyId_1" },
    { ...REQUIRED_TRANSFER_PENDING_INDEX },
    { key: { sourceAccountId: 1, createdAt: -1, _id: -1 }, name: "sourceAccountId_1_createdAt_-1__id_-1" },
    { key: { targetAccountId: 1, state: 1, createdAt: -1, _id: -1 }, name: "targetAccountId_1_state_1_createdAt_-1__id_-1" },
    { ...REQUIRED_TRANSFER_IDEMPOTENCY_INDEX },
  ],
};

const DUPLICATE_CHECKS = {
  propertytransactions: [
    {
      name: "payment_idempotency",
      match: {},
      requiredFields: ["accountId", "idempotencyKey"],
      idempotencyKeyFields: ["idempotencyKey"],
      fields: { accountId: "$accountId", idempotencyKey: "$idempotencyKey" },
    },
  ],
  propertytransfers: [
    {
      name: "transfer_source_idempotency",
      match: {},
      requiredFields: ["sourceAccountId", "idempotencyKey"],
      idempotencyKeyFields: ["idempotencyKey"],
      fields: { sourceAccountId: "$sourceAccountId", idempotencyKey: "$idempotencyKey" },
    },
    {
      name: "pending_property_transfer",
      match: { state: "awaiting_target_acceptance" },
      requiredFields: ["propertyId"],
      idempotencyKeyFields: [],
      fields: { propertyId: "$propertyId" },
    },
  ],
};

// Matches any character outside printable ASCII (0x20..0x7E), including
// control characters, newlines, tabs, NUL, DEL, and non-ASCII Unicode.
const NON_PRINTABLE_OR_NON_ASCII_REGEX = "[^ -~]";

function validateAuditTarget(env = process.env) {
  const uri = env.MONGO_URI;
  const allowedUri = env.PHASE3_INDEX_AUDIT_ALLOWED_URI;

  if (!uri || !allowedUri || uri !== allowedUri ||
      env.PHASE3_INDEX_AUDIT_TARGET !== "non-production") {
    throw new Error("Audit target is not explicitly allowlisted for non-production use.");
  }
  if (env.NODE_ENV === "production") {
    throw new Error("Phase 3 index audit is disabled in production.");
  }

  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    throw new Error("The allowlisted MongoDB URI is invalid.");
  }

  if (!["mongodb:", "mongodb+srv:"].includes(parsed.protocol) ||
      !parsed.hostname || !parsed.pathname || parsed.pathname === "/") {
    throw new Error("The MongoDB URI must identify a host and database.");
  }

  const host = parsed.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  const database = decodeURIComponent(parsed.pathname.slice(1)).toLowerCase();
  const configuredProductionHosts = (env.PHASE3_INDEX_AUDIT_PRODUCTION_HOSTS || "")
    .split(",").map((value) => value.trim().toLowerCase()).filter(Boolean);

  const productionHost = [...PRODUCTION_HOSTS, ...configuredProductionHosts]
    .some((candidate) => host === candidate || host.endsWith(`.${candidate}`));

  if (productionHost || PRODUCTION_DB_NAMES.has(database) ||
      /(^|[_-])(prod|production|live)([_-]|$)/.test(database)) {
    throw new Error("The MongoDB target is identified as production.");
  }

  const localHost = ["localhost", "127.0.0.1", "::1"].includes(host);
  const allowedHosts = (env.PHASE3_INDEX_AUDIT_NONPROD_HOSTS || "")
    .split(",").map((value) => value.trim().toLowerCase()).filter(Boolean);

  if (!localHost && !allowedHosts.includes(host)) {
    throw new Error("A non-production host allowlist is required for remote MongoDB targets.");
  }

  return { uri, database };
}

function buildInvalidDocumentPipeline(check) {
  const missingOrNullExpr = {
    $or: check.requiredFields.map((field) => ({
      $in: [{ $type: `$${field}` }, ["missing", "null"]],
    })),
  };

  const keyFields = check.idempotencyKeyFields || [];
  const exprForKeyFields = (buildExpr) => {
    if (keyFields.length === 0) return { $literal: false };
    return { $or: keyFields.map((field) => buildExpr(`$${field}`)) };
  };

  const isPresentNonNull = (ref) => ({
    $not: [{ $in: [{ $type: ref }, ["missing", "null"]] }],
  });
  const isString = (ref) => ({ $eq: [{ $type: ref }, "string"] });

  const nonStringExpr = exprForKeyFields((ref) => ({
    $and: [isPresentNonNull(ref), { $ne: [{ $type: ref }, "string"] }],
  }));

  const invalidLengthExpr = exprForKeyFields((ref) => ({
    $cond: [
      isString(ref),
      {
        $let: {
          vars: { len: { $strLenCP: ref } },
          in: { $or: [{ $lt: ["$$len", 8] }, { $gt: ["$$len", 128] }] },
        },
      },
      false,
    ],
  }));

  const nonPrintableOrNonAsciiExpr = exprForKeyFields((ref) => ({
    $cond: [
      isString(ref),
      {
        $regexMatch: {
          input: ref,
          regex: NON_PRINTABLE_OR_NON_ASCII_REGEX,
        },
      },
      false,
    ],
  }));

  const leadingOrTrailingSpaceExpr = exprForKeyFields((ref) => ({
    $cond: [
      isString(ref),
      {
        $let: {
          vars: { len: { $strLenCP: ref } },
          in: {
            $and: [
              { $gt: ["$$len", 0] },
              {
                $or: [
                  { $eq: [{ $substrCP: [ref, 0, 1] }, " "] },
                  { $eq: [{ $substrCP: [ref, { $subtract: ["$$len", 1] }, 1] }, " "] },
                ],
              },
            ],
          },
        },
      },
      false,
    ],
  }));

  return [
    { $match: check.match },
    {
      $project: {
        _id: 0,
        missingOrNull: missingOrNullExpr,
        nonString: nonStringExpr,
        invalidLength: invalidLengthExpr,
        nonPrintableOrNonAscii: nonPrintableOrNonAsciiExpr,
        leadingOrTrailingSpace: leadingOrTrailingSpaceExpr,
      },
    },
    {
      $project: {
        missingOrNull: 1,
        nonString: 1,
        invalidLength: 1,
        nonPrintableOrNonAscii: 1,
        leadingOrTrailingSpace: 1,
        anyInvalid: {
          $or: [
            "$missingOrNull",
            "$nonString",
            "$invalidLength",
            "$nonPrintableOrNonAscii",
            "$leadingOrTrailingSpace",
          ],
        },
      },
    },
    {
      $group: {
        _id: null,
        invalidDocuments: { $sum: { $cond: ["$anyInvalid", 1, 0] } },
        missingOrNull: { $sum: { $cond: ["$missingOrNull", 1, 0] } },
        nonString: { $sum: { $cond: ["$nonString", 1, 0] } },
        invalidLength: { $sum: { $cond: ["$invalidLength", 1, 0] } },
        nonPrintableOrNonAscii: { $sum: { $cond: ["$nonPrintableOrNonAscii", 1, 0] } },
        leadingOrTrailingSpace: { $sum: { $cond: ["$leadingOrTrailingSpace", 1, 0] } },
      },
    },
  ];
}

async function duplicateReport(collection, check) {
  const [invalidResult] = await collection
    .aggregate(buildInvalidDocumentPipeline(check))
    .toArray();

  const invalidDocuments = invalidResult?.invalidDocuments || 0;
  const invalidBreakdown = {
    missingOrNull: invalidResult?.missingOrNull || 0,
    nonString: invalidResult?.nonString || 0,
    invalidLength: invalidResult?.invalidLength || 0,
    nonPrintableOrNonAscii: invalidResult?.nonPrintableOrNonAscii || 0,
    leadingOrTrailingSpace: invalidResult?.leadingOrTrailingSpace || 0,
  };

  // Duplicate detection runs separately over all documents whose required
  // fields exist and are non-null so even duplicate invalid keys are reported.
  const duplicateEligibleMatch = {
    $and: [
      check.match,
      ...check.requiredFields.map((field) => ({
        [field]: { $exists: true, $ne: null },
      })),
    ],
  };

  const pipeline = [
    { $match: duplicateEligibleMatch },
    { $group: { _id: check.fields, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    {
      $group: {
        _id: null,
        duplicateGroups: { $sum: 1 },
        excessDocuments: { $sum: { $subtract: ["$count", 1] } },
      },
    },
  ];

  const [result] = await collection.aggregate(pipeline).toArray();
  const duplicateGroups = result?.duplicateGroups || 0;
  const excessDocuments = result?.excessDocuments || 0;

  return {
    name: check.name,
    duplicateGroups,
    excessDocuments,
    invalidDocuments,
    invalidBreakdown,
    safe: duplicateGroups === 0 && invalidDocuments === 0,
  };
}

async function checkDatabaseCapabilities(db, { client = null } = {}) {
  const capabilities = {
    serverVersion: null,
    featureCompatibilityVersion: { available: false, value: null, reason: "not_checked" },
    topology: {
      type: "unknown",
      setName: null,
      isWritablePrimary: null,
      maxWireVersion: null,
      logicalSessionTimeoutMinutes: null,
      sessionsSupported: false,
    },
    supportsTransactions: false,
    transactionProbe: { status: "not_run" },
  };

  try {
    const hello = await db.admin().command({ hello: 1 });
    let type = "standalone";
    if (hello.msg === "isdbgrid") {
      type = "sharded";
    } else if (typeof hello.setName === "string" && hello.setName.length > 0) {
      type = "replica_set";
    }
    const sessionsSupported = typeof hello.logicalSessionTimeoutMinutes === "number";
    capabilities.topology = {
      type,
      setName: hello.setName || null,
      isWritablePrimary: typeof hello.isWritablePrimary === "boolean" ? hello.isWritablePrimary : null,
      maxWireVersion: typeof hello.maxWireVersion === "number" ? hello.maxWireVersion : null,
      logicalSessionTimeoutMinutes: sessionsSupported ? hello.logicalSessionTimeoutMinutes : null,
      sessionsSupported,
    };
    capabilities.supportsTransactions = (type === "replica_set" || type === "sharded") && sessionsSupported;
  } catch {
    capabilities.topology.type = "unavailable";
    capabilities.supportsTransactions = false;
  }

  try {
    const buildInfo = await db.admin().command({ buildInfo: 1 });
    capabilities.serverVersion = typeof buildInfo.version === "string" ? buildInfo.version : null;
  } catch {
    capabilities.serverVersion = null;
  }

  try {
    const param = await db.admin().command({ getParameter: 1, featureCompatibilityVersion: 1 });
    const fcv = param?.featureCompatibilityVersion?.version;
    if (typeof fcv === "string") {
      capabilities.featureCompatibilityVersion = { available: true, value: fcv, reason: null };
    } else {
      capabilities.featureCompatibilityVersion = { available: false, value: null, reason: "unexpected_response" };
    }
  } catch {
    capabilities.featureCompatibilityVersion = {
      available: false,
      value: null,
      reason: "operator_verification_required",
    };
  }

  if (!capabilities.supportsTransactions) {
    capabilities.transactionProbe = { status: "unsupported_topology" };
    return capabilities;
  }

  if (!client || typeof client.startSession !== "function") {
    capabilities.transactionProbe = { status: "skipped_no_client" };
    return capabilities;
  }

  const existing = (await db.listCollections({}, { nameOnly: true }).toArray()).map((item) => item.name);
  const probeCollectionName = Object.keys(EXPECTED).find((name) => existing.includes(name)) ||
    existing.find((name) => !name.startsWith("system."));

  if (!probeCollectionName) {
    capabilities.transactionProbe = { status: "skipped_no_collection" };
    return capabilities;
  }

  const session = client.startSession();
  try {
    await session.withTransaction(
      async () => {
        await db.collection(probeCollectionName).findOne(
          {},
          { session, projection: { _id: 1 } },
        );
      },
      { readConcern: { level: "local" } },
    );
    capabilities.transactionProbe = { status: "passed", collection: probeCollectionName };
  } catch {
    capabilities.transactionProbe = { status: "failed", collection: probeCollectionName };
  } finally {
    await session.endSession().catch(() => {});
  }

  return capabilities;
}

async function auditDatabase(db) {
  const existing = new Set(
    (await db.listCollections({}, { nameOnly: true }).toArray()).map((item) => item.name),
  );

  const collections = {};
  for (const [name, expectedIndexes] of Object.entries(EXPECTED)) {
    if (!existing.has(name)) {
      collections[name] = {
        exists: false,
        expectedIndexes: expectedIndexes.length,
        actualIndexes: 0,
        missingOrMisconfigured: expectedIndexes.map((index) => index.name),
        duplicateChecks: [],
      };
      continue;
    }

    const collection = db.collection(name);
    const actualIndexes = await collection.listIndexes().toArray();
    const missingOrMisconfigured = expectedIndexes
      .filter((expected) => !actualIndexes.some((actual) => matchesIndex(actual, expected)))
      .map((index) => index.name);

    const duplicateChecks = [];
    for (const check of DUPLICATE_CHECKS[name] || []) {
      duplicateChecks.push(await duplicateReport(collection, check));
    }

    collections[name] = {
      exists: true,
      expectedIndexes: expectedIndexes.length,
      actualIndexes: actualIndexes.length,
      missingOrMisconfigured,
      duplicateChecks,
    };
  }

  const missingCollections = Object.values(collections)
    .filter((item) => !item.exists).length;
  const missingCount = Object.values(collections)
    .reduce((sum, item) => sum + item.missingOrMisconfigured.length, 0);
  const duplicateReports = Object.values(collections)
    .flatMap((item) => item.duplicateChecks);
  const duplicateCount = duplicateReports
    .reduce((sum, item) => sum + item.duplicateGroups, 0);
  const excessDuplicateDocuments = duplicateReports
    .reduce((sum, item) => sum + item.excessDocuments, 0);
  const invalidDocumentCount = duplicateReports
    .reduce((sum, item) => sum + item.invalidDocuments, 0);
  const indexAndDuplicatePreflightClear =
    missingCollections === 0 &&
    missingCount === 0 &&
    duplicateCount === 0 &&
    invalidDocumentCount === 0;

  return {
    mode: "READ_ONLY_DRY_RUN",
    collections,
    summary: {
      collectionsChecked: Object.keys(EXPECTED).length,
      missingCollections,
      missingOrMisconfiguredIndexes: missingCount,
      duplicateGroups: duplicateCount,
      excessDuplicateDocuments,
      invalidDocuments: invalidDocumentCount,
      indexAndDuplicatePreflightClear,
      overallResult: indexAndDuplicatePreflightClear ? "PASS" : "FAIL",
    },
  };
}

function computeOverallResult(summary, capabilities) {
  return (
    summary?.indexAndDuplicatePreflightClear === true &&
    capabilities?.supportsTransactions === true &&
    capabilities?.transactionProbe?.status === "passed"
  )
    ? "PASS"
    : "FAIL";
}

function getExitCode(report) {
  return computeOverallResult(report?.summary, report?.capabilities) === "PASS" ? 0 : 1;
}

async function run({ env = process.env } = {}) {
  const target = validateAuditTarget(env);
  try {
    await mongoose.connect(target.uri, {
      serverSelectionTimeoutMS: 5000,
      autoCreate: false,
      autoIndex: false,
    });
    const db = mongoose.connection.db;
    const report = await auditDatabase(db);
    const capabilities = await checkDatabaseCapabilities(db, {
      client: mongoose.connection.getClient(),
    });
    const overallResult = computeOverallResult(report.summary, capabilities);
    const fullReport = {
      database: target.database,
      ...report,
      summary: {
        ...report.summary,
        overallResult,
      },
      capabilities,
    };
    console.log(JSON.stringify(fullReport, null, 2));
    return fullReport;
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
}

if (require.main === module) {
  run()
    .then((report) => {
      process.exitCode = getExitCode(report);
    })
    .catch(() => {
      console.error("Phase 3 index audit stopped. Target or database operation failed; connection details were suppressed.");
      process.exitCode = 1;
    });
}

module.exports = {
  DUPLICATE_CHECKS,
  EXPECTED,
  auditDatabase,
  checkDatabaseCapabilities,
  computeOverallResult,
  getExitCode,
  matchesIndex,
  run,
  validateAuditTarget,
};
