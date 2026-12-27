const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const mongoose = require("mongoose");
const { MongoMemoryReplSet, MongoMemoryServer } = require("mongodb-memory-server");
const {
  EXPECTED,
  auditDatabase,
  checkDatabaseCapabilities,
  computeOverallResult,
  getExitCode,
  matchesIndex,
  run,
  validateAuditTarget,
} = require("../scripts/phase3-index-audit");

const AUDIT_SCRIPT_PATH = path.resolve(__dirname, "../scripts/phase3-index-audit.js");
const Property = require("../models/Property");
const PropertyTransaction = require("../models/PropertyTransaction");
const PropertyTransfer = require("../models/PropertyTransfer");
const { assertIdempotencyIndexReady } = require("../services/propertyTransactionService");
const { assertTransferIndexesReady } = require("../services/propertyTransferService");

const MongoClient = mongoose.mongo.MongoClient;

function localEnv(uri, extra = {}) {
  return {
    NODE_ENV: "test",
    MONGO_URI: uri,
    PHASE3_INDEX_AUDIT_ALLOWED_URI: uri,
    PHASE3_INDEX_AUDIT_TARGET: "non-production",
    ...extra,
  };
}

function databaseUri(baseUri, name) {
  const parsed = new URL(baseUri);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

async function withDatabase(name, callback) {
  const repl = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: "wiredTiger" },
  });
  const uri = databaseUri(repl.getUri(), name);
  const client = new MongoClient(uri);

  try {
    await client.connect();
    await callback(client.db(), { uri, client });
  } finally {
    await client.close().catch(() => {});
    await repl.stop();
  }
}

async function snapshotDatabase(db) {
  const collections = await db.listCollections({}, { nameOnly: false }).toArray();
  collections.sort((a, b) => a.name.localeCompare(b.name));

  const snapshot = [];
  for (const item of collections) {
    const collection = db.collection(item.name);
    const indexes = await collection.listIndexes().toArray();
    indexes.sort((a, b) => a.name.localeCompare(b.name));
    const documents = await collection.find({}).sort({ _id: 1 }).toArray();

    snapshot.push({
      name: item.name,
      options: item.options,
      indexes,
      documents,
    });
  }
  return snapshot;
}

async function createAllExpectedIndexes(db) {
  for (const [collectionName, expectedIndexes] of Object.entries(EXPECTED)) {
    const collection = db.collection(collectionName);
    await db.createCollection(collectionName);
    for (const def of expectedIndexes) {
      const options = { name: def.name };
      if (def.unique) options.unique = true;
      if (def.sparse) options.sparse = true;
      if (def.partialFilterExpression) options.partialFilterExpression = def.partialFilterExpression;
      await collection.createIndex(def.key, options);
    }
  }
}

test("audit target validation fails closed", () => {
  const uri = "mongodb://127.0.0.1:27017/hantiraad_phase3_test";
  const good = localEnv(uri);

  assert.equal(validateAuditTarget(good).database, "hantiraad_phase3_test");
  assert.equal(
    validateAuditTarget(localEnv("mongodb://[::1]:27017/hantiraad_phase3_test")).database,
    "hantiraad_phase3_test",
  );
  assert.equal(
    validateAuditTarget(localEnv("mongodb://staging-db.internal:27017/hantiraad_staging", {
      PHASE3_INDEX_AUDIT_NONPROD_HOSTS: "staging-db.internal",
    })).database,
    "hantiraad_staging",
  );

  assert.throws(
    () => validateAuditTarget({ ...good, MONGO_URI: "" }),
    /allowlisted/,
  );
  assert.throws(
    () => validateAuditTarget({ ...good, PHASE3_INDEX_AUDIT_ALLOWED_URI: "" }),
    /allowlisted/,
  );
  assert.throws(
    () => validateAuditTarget({ ...good, PHASE3_INDEX_AUDIT_ALLOWED_URI: "mongodb://127.0.0.1:27017/other_db" }),
    /allowlisted/,
  );
  assert.throws(
    () => validateAuditTarget({ ...good, PHASE3_INDEX_AUDIT_TARGET: "" }),
    /allowlisted/,
  );
  assert.throws(
    () => validateAuditTarget({ ...good, NODE_ENV: "production" }),
    /disabled in production/,
  );
  assert.throws(
    () => validateAuditTarget(localEnv(
      "mongodb://127.0.0.1:27017/hantiraad_production",
    )),
    /production/,
  );
  assert.throws(
    () => validateAuditTarget(localEnv(
      "mongodb://127.0.0.1:27017/my_prod_db",
    )),
    /production/,
  );
  assert.throws(
    () => validateAuditTarget(localEnv(
      "mongodb://127.0.0.1:27017/hantiraad-live",
    )),
    /production/,
  );
  assert.throws(
    () => validateAuditTarget(localEnv(
      "mongodb://hantiraad.mongodb.net:27017/hantiraad_test",
    )),
    /production/,
  );
  assert.throws(
    () => validateAuditTarget(localEnv(
      "mongodb://db.prod.example:27017/hantiraad_phase3_test",
      { PHASE3_INDEX_AUDIT_PRODUCTION_HOSTS: "prod.example" },
    )),
    /production/,
  );
  assert.throws(
    () => validateAuditTarget(localEnv(
      "mongodb://unapproved.invalid:27017/hantiraad_phase3_test",
    )),
    /non-production host allowlist/,
  );
  assert.throws(
    () => validateAuditTarget(localEnv("not-a-mongodb-uri")),
    /invalid/,
  );
  assert.throws(
    () => validateAuditTarget(localEnv("mongodb://127.0.0.1:27017/")),
    /host and database/,
  );
});

test("index matcher accepts exact definitions and rejects unsafe mismatches", () => {
  const expected = {
    key: { accountId: 1, idempotencyKey: 1 },
    name: "uniq_account_idempotency",
    unique: true,
  };

  assert.equal(matchesIndex({
    v: 2,
    key: { accountId: 1, idempotencyKey: 1 },
    name: "uniq_account_idempotency",
    unique: true,
  }, expected), true);

  assert.equal(matchesIndex({
    v: 2,
    key: { accountId: 1, idempotencyKey: 1 },
    name: "uniq_account_idempotency",
    unique: true,
    collation: { locale: "simple" },
  }, expected), true);

  // Wrong name
  assert.equal(matchesIndex({
    v: 2,
    key: { accountId: 1, idempotencyKey: 1 },
    name: "accountId_1_idempotencyKey_1",
    unique: true,
  }, expected), false);

  // Not unique
  assert.equal(matchesIndex({
    v: 2,
    key: { accountId: 1, idempotencyKey: 1 },
    name: "uniq_account_idempotency",
    unique: false,
  }, expected), false);

  // Sparse
  assert.equal(matchesIndex({
    v: 2,
    key: { accountId: 1, idempotencyKey: 1 },
    name: "uniq_account_idempotency",
    unique: true,
    sparse: true,
  }, expected), false);

  // Hidden
  assert.equal(matchesIndex({
    v: 2,
    key: { accountId: 1, idempotencyKey: 1 },
    name: "uniq_account_idempotency",
    unique: true,
    hidden: true,
  }, expected), false);

  // TTL
  assert.equal(matchesIndex({
    v: 2,
    key: { accountId: 1, idempotencyKey: 1 },
    name: "uniq_account_idempotency",
    unique: true,
    expireAfterSeconds: 3600,
  }, expected), false);

  // Reversed key order
  assert.equal(matchesIndex({
    v: 2,
    key: { idempotencyKey: 1, accountId: 1 },
    name: "uniq_account_idempotency",
    unique: true,
  }, expected), false);

  // Non-simple collation or extra collation property
  assert.equal(matchesIndex({
    v: 2,
    key: { accountId: 1, idempotencyKey: 1 },
    name: "uniq_account_idempotency",
    unique: true,
    collation: { locale: "en", strength: 1 },
  }, expected), false);

  assert.equal(matchesIndex({
    v: 2,
    key: { accountId: 1, idempotencyKey: 1 },
    name: "uniq_account_idempotency",
    unique: true,
    collation: { locale: "simple", strength: 1 },
  }, expected), false);

  // Unexpected partialFilterExpression
  assert.equal(matchesIndex({
    v: 2,
    key: { accountId: 1, idempotencyKey: 1 },
    name: "uniq_account_idempotency",
    unique: true,
    partialFilterExpression: { status: "confirmed" },
  }, expected), false);

  // Partial filter expression exact matching with key order independence
  const expectedPartial = {
    key: { propertyId: 1 },
    name: "uniq_pending_property_transfer",
    unique: true,
    partialFilterExpression: { state: "awaiting_target_acceptance", archivedAt: null },
  };
  assert.equal(matchesIndex({
    v: 2,
    key: { propertyId: 1 },
    name: "uniq_pending_property_transfer",
    unique: true,
    partialFilterExpression: { archivedAt: null, state: "awaiting_target_acceptance" },
  }, expectedPartial), true);
  assert.equal(matchesIndex({
    v: 2,
    key: { propertyId: 1 },
    name: "uniq_pending_property_transfer",
    unique: true,
    partialFilterExpression: { state: "completed" },
  }, expectedPartial), false);
});

test("EXPECTED index definitions match actual Mongoose model schemas", async () => {
  const repl = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: "wiredTiger" },
  });
  const conn = await mongoose.createConnection(databaseUri(repl.getUri(), "phase3_schema_match_test"), {
    autoIndex: false,
    autoCreate: false,
  }).asPromise();

  try {
    const models = [
      ["properties", conn.model("Property", Property.schema)],
      ["propertytransactions", conn.model("PropertyTransaction", PropertyTransaction.schema)],
      ["propertytransfers", conn.model("PropertyTransfer", PropertyTransfer.schema)],
    ];

    for (const [, model] of models) {
      await model.createCollection();
      await model.createIndexes();
    }

    const report = await auditDatabase(conn.db);
    assert.equal(report.summary.missingCollections, 0);
    assert.equal(report.summary.missingOrMisconfiguredIndexes, 0);
    assert.equal(report.summary.duplicateGroups, 0);
    assert.equal(report.summary.excessDuplicateDocuments, 0);
    assert.equal(report.summary.invalidDocuments, 0);
    assert.equal(report.summary.indexAndDuplicatePreflightClear, true);
    assert.equal(report.summary.overallResult, "PASS");

    for (const [name, expectedList] of Object.entries(EXPECTED)) {
      const actualIndexes = await conn.db.collection(name).listIndexes().toArray();
      const nonIdIndexes = actualIndexes.filter((idx) => idx.name !== "_id_");
      assert.equal(
        nonIdIndexes.length,
        expectedList.length,
        `${name} schema index count must match EXPECTED`,
      );
      assert.deepEqual(report.collections[name].missingOrMisconfigured, []);
    }
  } finally {
    await conn.close().catch(() => {});
    await repl.stop();
  }
});

test("audit reports missing collections without creating or modifying them", async () => {
  await withDatabase("phase3_audit_empty_test", async (db) => {
    const before = await snapshotDatabase(db);
    assert.deepEqual(before, []);

    const report = await auditDatabase(db);

    assert.equal(report.mode, "READ_ONLY_DRY_RUN");
    assert.equal(report.summary.collectionsChecked, 3);
    assert.equal(report.summary.missingCollections, 3);
    assert.equal(report.summary.indexAndDuplicatePreflightClear, false);
    assert.equal(report.summary.overallResult, "FAIL");

    for (const name of Object.keys(EXPECTED)) {
      assert.equal(report.collections[name].exists, false);
    }

    assert.deepEqual(await snapshotDatabase(db), before);
  });
});

test("audit passes cleanly with exact indexes and valid printable ASCII keys (including internal spaces)", async () => {
  await withDatabase("phase3_audit_clean_test", async (db) => {
    await createAllExpectedIndexes(db);

    await db.collection("propertytransactions").insertMany([
      { accountId: "account-a", idempotencyKey: "12345678" }, // min length 8
      { accountId: "account-a", idempotencyKey: "x".repeat(128) }, // max length 128
      { accountId: "account-a", idempotencyKey: "key with internal spaces 01" },
      { accountId: "account-a", idempotencyKey: "!#$%&'()*+,-./09:;=?@AZ[]^_`az{|}~" },
    ]);

    await db.collection("propertytransfers").insertMany([
      {
        sourceAccountId: "source-a",
        idempotencyKey: "transfer key with spaces 01",
        propertyId: "property-a",
        state: "awaiting_target_acceptance",
      },
      {
        sourceAccountId: "source-a",
        idempotencyKey: "t".repeat(128),
        propertyId: "property-a",
        state: "completed",
      },
    ]);

    const before = await snapshotDatabase(db);
    const report = await auditDatabase(db);

    assert.equal(report.summary.missingCollections, 0);
    assert.equal(report.summary.missingOrMisconfiguredIndexes, 0);
    assert.equal(report.summary.duplicateGroups, 0);
    assert.equal(report.summary.excessDuplicateDocuments, 0);
    assert.equal(report.summary.invalidDocuments, 0);
    assert.equal(report.summary.indexAndDuplicatePreflightClear, true);
    assert.equal(report.summary.overallResult, "PASS");

    assert.deepEqual(await snapshotDatabase(db), before);
  });
});

test("audit detects all invalid historical idempotency key classes without writes", async () => {
  await withDatabase("phase3_audit_invalid_keys_test", async (db) => {
    await createAllExpectedIndexes(db);

    const invalidCases = [
      // Missing / null keys
      { label: "missing", doc: { accountId: "acc-01" }, expected: "missingOrNull" },
      { label: "null", doc: { accountId: "acc-02", idempotencyKey: null }, expected: "missingOrNull" },
      // Non-string values
      { label: "number", doc: { accountId: "acc-03", idempotencyKey: 12345678 }, expected: "nonString" },
      { label: "boolean", doc: { accountId: "acc-04", idempotencyKey: true }, expected: "nonString" },
      { label: "object", doc: { accountId: "acc-05", idempotencyKey: { key: "abcdefgh" } }, expected: "nonString" },
      { label: "array", doc: { accountId: "acc-06", idempotencyKey: ["abcdefgh"] }, expected: "nonString" },
      // Length issues (empty, whitespace-only, too short, too long)
      { label: "empty", doc: { accountId: "acc-07", idempotencyKey: "" }, expected: "invalidLength" },
      { label: "too_short_7", doc: { accountId: "acc-08", idempotencyKey: "1234567" }, expected: "invalidLength" },
      { label: "too_long_129", doc: { accountId: "acc-09", idempotencyKey: "a".repeat(129) }, expected: "invalidLength" },
      // Whitespace-only (length 8 -> leading/trailing space)
      { label: "spaces_only_8", doc: { accountId: "acc-10", idempotencyKey: "        " }, expected: "leadingOrTrailingSpace" },
      // Leading / trailing ASCII spaces
      { label: "leading_space", doc: { accountId: "acc-11", idempotencyKey: " valid-key-01" }, expected: "leadingOrTrailingSpace" },
      { label: "trailing_space", doc: { accountId: "acc-12", idempotencyKey: "valid-key-01 " }, expected: "leadingOrTrailingSpace" },
      // Non-printable / control chars / trailing newline / Unicode
      { label: "unicode_accent", doc: { accountId: "acc-13", idempotencyKey: "key-with-\u00e9-01" }, expected: "nonPrintableOrNonAscii" },
      { label: "unicode_nbsp", doc: { accountId: "acc-14", idempotencyKey: "key\u00a0with-01" }, expected: "nonPrintableOrNonAscii" },
      { label: "unicode_emoji", doc: { accountId: "acc-15", idempotencyKey: "key-home-\ud83c\udfe0-01" }, expected: "nonPrintableOrNonAscii" },
      { label: "control_tab", doc: { accountId: "acc-16", idempotencyKey: "key\twith-01" }, expected: "nonPrintableOrNonAscii" },
      { label: "control_newline_mid", doc: { accountId: "acc-17", idempotencyKey: "key\nwith-01" }, expected: "nonPrintableOrNonAscii" },
      { label: "control_newline_end", doc: { accountId: "acc-18", idempotencyKey: "valid-key-01\n" }, expected: "nonPrintableOrNonAscii" },
      { label: "control_cr", doc: { accountId: "acc-19", idempotencyKey: "valid-key-01\r" }, expected: "nonPrintableOrNonAscii" },
      { label: "control_nul", doc: { accountId: "acc-20", idempotencyKey: "valid\u0000key-01" }, expected: "nonPrintableOrNonAscii" },
      { label: "control_del", doc: { accountId: "acc-21", idempotencyKey: "valid-key\u007f01" }, expected: "nonPrintableOrNonAscii" },
    ];

    const transactions = db.collection("propertytransactions");
    await transactions.insertMany([
      { accountId: "acc-valid", idempotencyKey: "valid key 01" },
      ...invalidCases.map((item) => item.doc),
    ]);

    const transfers = db.collection("propertytransfers");
    await transfers.insertMany([
      { sourceAccountId: "src-valid", idempotencyKey: "valid transfer key 01", propertyId: "prop-v", state: "completed" },
      { sourceAccountId: "src-01", idempotencyKey: "short", propertyId: "prop-1", state: "completed" },
      { sourceAccountId: "src-02", idempotencyKey: "t".repeat(129), propertyId: "prop-2", state: "completed" },
      { sourceAccountId: "src-03", idempotencyKey: "transfer-\u00e9-01", propertyId: "prop-3", state: "completed" },
      { sourceAccountId: "src-04", idempotencyKey: " transfer-key-01", propertyId: "prop-4", state: "completed" },
      { sourceAccountId: "src-05", idempotencyKey: "transfer-key-01\n", propertyId: "prop-5", state: "completed" },
      { sourceAccountId: "src-06", idempotencyKey: 99999999, propertyId: "prop-6", state: "completed" },
      { sourceAccountId: "src-07", propertyId: "prop-7", state: "completed" },
    ]);

    const before = await snapshotDatabase(db);
    const report = await auditDatabase(db);

    const paymentCheck = report.collections.propertytransactions
      .duplicateChecks.find((item) => item.name === "payment_idempotency");
    assert.equal(paymentCheck.duplicateGroups, 0);
    assert.equal(paymentCheck.excessDocuments, 0);
    assert.equal(paymentCheck.invalidDocuments, invalidCases.length);
    assert.equal(paymentCheck.invalidBreakdown.missingOrNull, 2);
    assert.equal(paymentCheck.invalidBreakdown.nonString, 4);
    assert.equal(paymentCheck.invalidBreakdown.invalidLength, 3);
    assert.equal(paymentCheck.invalidBreakdown.leadingOrTrailingSpace, 3);
    assert.equal(paymentCheck.invalidBreakdown.nonPrintableOrNonAscii, 9);
    assert.equal(paymentCheck.safe, false);

    const transferKeyCheck = report.collections.propertytransfers
      .duplicateChecks.find((item) => item.name === "transfer_source_idempotency");
    assert.equal(transferKeyCheck.duplicateGroups, 0);
    assert.equal(transferKeyCheck.invalidDocuments, 7);
    assert.equal(transferKeyCheck.invalidBreakdown.missingOrNull, 1);
    assert.equal(transferKeyCheck.invalidBreakdown.nonString, 1);
    assert.equal(transferKeyCheck.invalidBreakdown.invalidLength, 2);
    assert.equal(transferKeyCheck.invalidBreakdown.leadingOrTrailingSpace, 1);
    assert.equal(transferKeyCheck.invalidBreakdown.nonPrintableOrNonAscii, 2);
    assert.equal(transferKeyCheck.safe, false);

    assert.equal(report.summary.invalidDocuments, invalidCases.length + 7);
    assert.equal(report.summary.indexAndDuplicatePreflightClear, false);
    assert.equal(report.summary.overallResult, "FAIL");

    assert.deepEqual(await snapshotDatabase(db), before);
  });
});

test("audit detects duplicate and missing financial idempotency data without writes", async () => {
  await withDatabase("phase3_audit_duplicates_test", async (db) => {
    const transactions = db.collection("propertytransactions");
    const transfers = db.collection("propertytransfers");

    await transactions.insertMany([
      { accountId: "account-a", idempotencyKey: "payment-key-01" },
      { accountId: "account-a", idempotencyKey: "payment-key-01" },
      { accountId: "account-a", idempotencyKey: "payment-key-01" },
      { accountId: "account-b" },
      // Duplicate invalid keys must be reported in both duplicate and invalid counts
      { accountId: "account-c", idempotencyKey: "bad" },
      { accountId: "account-c", idempotencyKey: "bad" },
    ]);

    await transfers.insertMany([
      {
        sourceAccountId: "source-a",
        idempotencyKey: "transfer-key-01",
        propertyId: "property-a",
        state: "awaiting_target_acceptance",
      },
      {
        sourceAccountId: "source-a",
        idempotencyKey: "transfer-key-01",
        propertyId: "property-b",
        state: "completed",
      },
      {
        sourceAccountId: "source-b",
        idempotencyKey: "transfer-key-02",
        propertyId: "property-a",
        state: "awaiting_target_acceptance",
      },
      {
        sourceAccountId: "source-c",
        propertyId: "property-c",
        state: "completed",
      },
    ]);

    const before = await snapshotDatabase(db);
    const report = await auditDatabase(db);

    const paymentCheck = report.collections.propertytransactions
      .duplicateChecks.find((item) => item.name === "payment_idempotency");

    const transferKeyCheck = report.collections.propertytransfers
      .duplicateChecks.find((item) => item.name === "transfer_source_idempotency");

    const pendingCheck = report.collections.propertytransfers
      .duplicateChecks.find((item) => item.name === "pending_property_transfer");

    assert.equal(paymentCheck.duplicateGroups, 2);
    assert.equal(paymentCheck.excessDocuments, 3);
    assert.equal(paymentCheck.invalidDocuments, 3);
    assert.equal(paymentCheck.safe, false);

    assert.equal(transferKeyCheck.duplicateGroups, 1);
    assert.equal(transferKeyCheck.excessDocuments, 1);
    assert.equal(transferKeyCheck.invalidDocuments, 1);
    assert.equal(transferKeyCheck.safe, false);

    assert.equal(pendingCheck.duplicateGroups, 1);
    assert.equal(pendingCheck.excessDocuments, 1);
    assert.equal(pendingCheck.invalidDocuments, 0);
    assert.equal(pendingCheck.safe, false);

    assert.equal(report.summary.duplicateGroups, 4);
    assert.equal(report.summary.excessDuplicateDocuments, 5);
    assert.equal(report.summary.invalidDocuments, 4);
    assert.equal(report.summary.indexAndDuplicatePreflightClear, false);
    assert.equal(report.summary.overallResult, "FAIL");

    assert.deepEqual(await snapshotDatabase(db), before);
  });
});

test("overallResult and CLI exit code fail closed unless preflight and transaction probe pass", () => {
  const clearSummary = { indexAndDuplicatePreflightClear: true };
  const passingCapabilities = {
    supportsTransactions: true,
    transactionProbe: { status: "passed" },
  };

  assert.equal(computeOverallResult(clearSummary, passingCapabilities), "PASS");
  assert.equal(getExitCode({ summary: clearSummary, capabilities: passingCapabilities }), 0);

  const failingCases = [
    ["preflight not clear", { indexAndDuplicatePreflightClear: false }, passingCapabilities],
    ["missing summary", undefined, passingCapabilities],
    ["missing capabilities", clearSummary, undefined],
    ["transactions unsupported", clearSummary, { supportsTransactions: false, transactionProbe: { status: "passed" } }],
    ["probe failed", clearSummary, { supportsTransactions: true, transactionProbe: { status: "failed" } }],
    ["probe skipped_no_client", clearSummary, { supportsTransactions: true, transactionProbe: { status: "skipped_no_client" } }],
    ["probe skipped_no_collection", clearSummary, { supportsTransactions: true, transactionProbe: { status: "skipped_no_collection" } }],
    ["probe unsupported_topology", clearSummary, { supportsTransactions: false, transactionProbe: { status: "unsupported_topology" } }],
    ["probe not_run", clearSummary, { supportsTransactions: true, transactionProbe: { status: "not_run" } }],
    ["probe unknown status", clearSummary, { supportsTransactions: true, transactionProbe: { status: "mystery_state" } }],
    ["probe missing status", clearSummary, { supportsTransactions: true, transactionProbe: {} }],
    ["probe missing object", clearSummary, { supportsTransactions: true }],
  ];

  for (const [label, summary, capabilities] of failingCases) {
    assert.equal(
      computeOverallResult(summary, capabilities),
      "FAIL",
      `expected FAIL for ${label}`,
    );
    assert.equal(
      getExitCode({ summary, capabilities }),
      1,
      `expected exit code 1 for ${label}`,
    );
  }
});

test("CLI exits 0 with PASS only when indexes, data, topology, and transaction probe all pass", async () => {
  await withDatabase("phase3_audit_cli_pass_test", async (db, { uri }) => {
    await createAllExpectedIndexes(db);
    await db.collection("propertytransactions").insertOne({
      accountId: "account-pass",
      idempotencyKey: "valid pass key 01",
    });

    const before = await snapshotDatabase(db);
    const cli = spawnSync(process.execPath, [AUDIT_SCRIPT_PATH], {
      env: { ...process.env, ...localEnv(uri) },
      encoding: "utf8",
    });

    assert.equal(cli.status, 0, cli.stderr || cli.stdout);
    const parsed = JSON.parse(cli.stdout);
    assert.equal(parsed.summary.indexAndDuplicatePreflightClear, true);
    assert.equal(parsed.capabilities.supportsTransactions, true);
    assert.equal(parsed.capabilities.transactionProbe.status, "passed");
    assert.equal(parsed.summary.overallResult, "PASS");
    assert.equal(cli.stdout.includes(uri), false);

    assert.deepEqual(await snapshotDatabase(db), before);
  });
});

test("CLI exits 1 with FAIL on standalone MongoDB even when indexes and data are clean", async () => {
  const standalone = await MongoMemoryServer.create();
  const uri = databaseUri(standalone.getUri(), "phase3_audit_cli_standalone_test");
  const client = new MongoClient(uri);

  try {
    await client.connect();
    const db = client.db();
    await createAllExpectedIndexes(db);
    const before = await snapshotDatabase(db);

    const cli = spawnSync(process.execPath, [AUDIT_SCRIPT_PATH], {
      env: { ...process.env, ...localEnv(uri) },
      encoding: "utf8",
    });

    assert.equal(cli.status, 1, cli.stdout);
    const parsed = JSON.parse(cli.stdout);
    assert.equal(parsed.summary.indexAndDuplicatePreflightClear, true);
    assert.equal(parsed.capabilities.supportsTransactions, false);
    assert.equal(parsed.capabilities.transactionProbe.status, "unsupported_topology");
    assert.equal(parsed.summary.overallResult, "FAIL");
    assert.equal(cli.stdout.includes(uri), false);

    assert.deepEqual(await snapshotDatabase(db), before);
  } finally {
    await client.close().catch(() => {});
    await standalone.stop();
  }
});

test("CLI exits 1 with FAIL when replica-set probe is skipped due to no collections", async () => {
  await withDatabase("phase3_audit_cli_empty_repl_test", async (db, { uri }) => {
    const before = await snapshotDatabase(db);
    assert.deepEqual(before, []);

    const cli = spawnSync(process.execPath, [AUDIT_SCRIPT_PATH], {
      env: { ...process.env, ...localEnv(uri) },
      encoding: "utf8",
    });

    assert.equal(cli.status, 1, cli.stdout);
    const parsed = JSON.parse(cli.stdout);
    assert.equal(parsed.summary.indexAndDuplicatePreflightClear, false);
    assert.equal(parsed.capabilities.supportsTransactions, true);
    assert.equal(parsed.capabilities.transactionProbe.status, "skipped_no_collection");
    assert.equal(parsed.summary.overallResult, "FAIL");
    assert.deepEqual(await snapshotDatabase(db), before);
  });
});

test("capability check verifies replica-set transaction support read-only", async () => {
  await withDatabase("phase3_audit_capabilities_replset_test", async (db, { client, uri }) => {
    await db.createCollection("propertytransactions");
    const before = await snapshotDatabase(db);

    const capabilities = await checkDatabaseCapabilities(db, { client });
    assert.equal(capabilities.topology.type, "replica_set");
    assert.equal(capabilities.topology.sessionsSupported, true);
    assert.equal(typeof capabilities.serverVersion, "string");
    assert.equal(capabilities.supportsTransactions, true);
    assert.equal(capabilities.transactionProbe.status, "passed");
    assert.equal(capabilities.transactionProbe.collection, "propertytransactions");

    assert.deepEqual(await snapshotDatabase(db), before);

    // Exercise run() end-to-end against disposable non-production URI without writes.
    const originalLog = console.log;
    let logged = "";
    console.log = (value) => { logged += String(value); };
    try {
      const report = await run({ env: localEnv(uri) });
      assert.equal(report.mode, "READ_ONLY_DRY_RUN");
      assert.equal(report.capabilities.supportsTransactions, true);
      assert.equal(report.summary.overallResult, "FAIL"); // missing indexes & collections
      assert.ok(logged.includes("\"READ_ONLY_DRY_RUN\""));
      assert.equal(logged.includes(uri), false);
    } finally {
      console.log = originalLog;
    }

    assert.deepEqual(await snapshotDatabase(db), before);
  });
});

test("capability check reports standalone MongoDB as unsupported for transactions", async () => {
  const standalone = await MongoMemoryServer.create();
  const uri = databaseUri(standalone.getUri(), "phase3_audit_capabilities_standalone_test");
  const client = new MongoClient(uri);

  try {
    await client.connect();
    const db = client.db();
    const capabilities = await checkDatabaseCapabilities(db, { client });
    assert.equal(capabilities.topology.type, "standalone");
    assert.equal(capabilities.supportsTransactions, false);
    assert.equal(capabilities.transactionProbe.status, "unsupported_topology");
  } finally {
    await client.close().catch(() => {});
    await standalone.stop();
  }
});

test("payment and transfer index-readiness checks reject misconfigured index options", async () => {
  const originalTxIndexes = PropertyTransaction.collection.indexes;
  const originalTransferIndexes = PropertyTransfer.collection.indexes;

  const badTransactionIndexSets = [
    [],
    [{ v: 2, key: { accountId: 1, idempotencyKey: 1 }, name: "wrong_name", unique: true }],
    [{ v: 2, key: { accountId: 1, idempotencyKey: 1 }, name: "uniq_account_idempotency", unique: true, hidden: true }],
    [{ v: 2, key: { accountId: 1, idempotencyKey: 1 }, name: "uniq_account_idempotency", unique: true, expireAfterSeconds: 60 }],
    [{ v: 2, key: { accountId: 1, idempotencyKey: 1 }, name: "uniq_account_idempotency", unique: true, sparse: true }],
    [{ v: 2, key: { accountId: 1, idempotencyKey: 1 }, name: "uniq_account_idempotency", unique: true, collation: { locale: "simple", strength: 1 } }],
  ];

  const goodPending = {
    v: 2,
    key: { propertyId: 1 },
    name: "uniq_pending_property_transfer",
    unique: true,
    partialFilterExpression: { state: "awaiting_target_acceptance" },
  };
  const goodSourceKey = {
    v: 2,
    key: { sourceAccountId: 1, idempotencyKey: 1 },
    name: "uniq_transfer_source_idempotency",
    unique: true,
  };

  const badTransferIndexSets = [
    [goodPending, { ...goodSourceKey, name: "wrong_name" }],
    [goodPending, { ...goodSourceKey, hidden: true }],
    [goodPending, { ...goodSourceKey, expireAfterSeconds: 60 }],
    [{ ...goodPending, name: "wrong_pending_name" }, goodSourceKey],
    [{ ...goodPending, partialFilterExpression: { state: "completed" } }, goodSourceKey],
    [{ ...goodPending, collation: { locale: "en" } }, goodSourceKey],
  ];

  try {
    for (const indexSet of badTransactionIndexSets) {
      PropertyTransaction.collection.indexes = async () => indexSet;
      await assert.rejects(
        assertIdempotencyIndexReady(),
        (error) => error.code === "PAYMENT_STORAGE_UNAVAILABLE" && error.status === 503,
      );
    }

    PropertyTransaction.collection.indexes = async () => [{
      v: 2,
      key: { accountId: 1, idempotencyKey: 1 },
      name: "uniq_account_idempotency",
      unique: true,
    }];
    await assert.doesNotReject(assertIdempotencyIndexReady());

    for (const indexSet of badTransferIndexSets) {
      PropertyTransfer.collection.indexes = async () => indexSet;
      await assert.rejects(
        assertTransferIndexesReady(),
        (error) => error.code === "TRANSFER_STORAGE_UNAVAILABLE" && error.status === 503,
      );
    }

    PropertyTransfer.collection.indexes = async () => [goodPending, goodSourceKey];
    await assert.doesNotReject(assertTransferIndexesReady());
  } finally {
    PropertyTransaction.collection.indexes = originalTxIndexes;
    PropertyTransfer.collection.indexes = originalTransferIndexes;
  }
});
