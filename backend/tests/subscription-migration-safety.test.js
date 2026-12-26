const { test } = require("node:test");
const assert = require("node:assert/strict");
const { promisify } = require("node:util");
const { execFile } = require("node:child_process");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const execFileAsync = promisify(execFile);
const migration = require("../scripts/backfill-subscription-accounts-v1");

const migrationScript = require.resolve("../scripts/backfill-subscription-accounts-v1");
const databaseUri = (baseUri, name) => { const parsed = new URL(baseUri); parsed.pathname = `/${name}`; return parsed.toString(); };
const localEnv = (uri, extra = {}) => ({
  ...process.env,
  NODE_ENV: "test",
  MONGO_URI: uri,
  SUBSCRIPTION_MIGRATION_ALLOWED_URI: uri,
  SUBSCRIPTION_MIGRATION_TARGET: "non-production",
  ...extra,
});

test("migration target validation fails closed for unsafe or conflicting configurations", () => {
  const good = localEnv("mongodb://127.0.0.1:27017/hantiraad_phase1_test");
  assert.equal(migration.validateMigrationTarget(good).database, "hantiraad_phase1_test");
  assert.throws(() => migration.validateMigrationTarget({ ...good, MONGO_URI: "mongodb://unapproved.invalid:27017/hantiraad_phase1_test" }), /allowlisted/);
  assert.throws(() => migration.validateMigrationTarget(localEnv("mongodb://unapproved.invalid:27017/hantiraad_phase1_test")), /non-production host allowlist/);
  const productionDatabase = "mongodb://127.0.0.1:27017/hantiraad_production";
  assert.throws(() => migration.validateMigrationTarget(localEnv(productionDatabase)), /production database or host/);
  const productionHost = "mongodb://db.prod.example:27017/hantiraad_phase1_test";
  assert.throws(() => migration.validateMigrationTarget(localEnv(productionHost, { SUBSCRIPTION_MIGRATION_PRODUCTION_HOSTS: "prod.example" })), /production database or host/);
  assert.throws(() => migration.validateMigrationTarget(localEnv("not a mongodb uri")), /URI is invalid/);
  assert.throws(() => migration.validateMigrationTarget({ ...good, SUBSCRIPTION_MIGRATION_ALLOWED_URI: "" }), /allowlisted/);
  assert.throws(() => migration.validateMigrationTarget({ ...good, SUBSCRIPTION_MIGRATION_TARGET: "" }), /allowlisted/);
  assert.throws(() => migration.validateMigrationTarget({ ...good, MONGO_URI: "" }), /allowlisted/);
  assert.throws(() => migration.validateMigrationTarget({ ...good, NODE_ENV: "production" }), /disabled in production/);
  assert.throws(() => migration.validateMigrationTarget({ ...good, SUBSCRIPTION_MIGRATION_ALLOWED_URI: "mongodb://127.0.0.1:27017/other" }), /allowlisted/);
  assert.throws(() => migration.validateMigrationTarget(good, true), /APPLY_NON_PRODUCTION_BACKFILL_V1/);
  assert.doesNotThrow(() => migration.validateMigrationTarget({ ...good, SUBSCRIPTION_MIGRATION_CONFIRM: "APPLY_NON_PRODUCTION_BACKFILL_V1" }, true));
});

async function runDryRun(uri) {
  const result = await execFileAsync(process.execPath, [migrationScript], {
    cwd: require("node:path").resolve(__dirname, ".."),
    env: localEnv(uri),
    timeout: 30000,
    maxBuffer: 1024 * 1024,
  });
  assert.match(result.stdout, /"mode": "DRY_RUN"/);
  assert.doesNotMatch(result.stdout, /password|requestHash|secret/i);
}

async function snapshotDatabase(db) {
  const collections = (await db.listCollections({}, { nameOnly: false }).toArray()).sort((a, b) => a.name.localeCompare(b.name));
  const snapshot = [];
  for (const collection of collections) {
    const coll = db.collection(collection.name);
    const indexes = (await coll.listIndexes().toArray()).sort((a, b) => a.name.localeCompare(b.name));
    const documents = await coll.find({}).sort({ _id: 1 }).toArray();
    snapshot.push({ name: collection.name, options: collection.options, indexes, count: documents.length, documents });
  }
  return snapshot;
}

test("dry-run leaves an empty disposable database completely empty", async () => {
  const repl = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  const uri = databaseUri(repl.getUri(), "subscription_empty_audit");
  const client = new (require("mongodb").MongoClient)(uri);
  try {
    await client.connect();
    const before = await snapshotDatabase(client.db());
    assert.deepEqual(before, []);
    await client.close();
    await runDryRun(uri);
    await client.connect();
    assert.deepEqual(await snapshotDatabase(client.db()), before);
  } finally {
    await client.close().catch(() => {});
    await repl.stop();
  }
});

test("dry-run preserves existing disposable collections, indexes, counts and documents", async () => {
  const repl = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  const uri = databaseUri(repl.getUri(), "subscription_existing_audit");
  const client = new (require("mongodb").MongoClient)(uri);
  try {
    await client.connect();
    const db = client.db();
    for (const name of ["users", "properties", "agentaccounts", "agentsubscriptions", "accountmemberships", "financialtransactions", "unrelated_audit_collection"]) {
      await db.createCollection(name);
      await db.collection(name).createIndex({ auditMarker: 1 }, { name: "audit_marker_index" });
      await db.collection(name).insertOne({ _id: `${name}-row`, auditMarker: name, keep: { nested: true } });
    }
    const before = await snapshotDatabase(db);
    await client.close();
    await runDryRun(uri);
    await client.connect();
    assert.deepEqual(await snapshotDatabase(client.db()), before);
  } finally {
    await client.close().catch(() => {});
    await repl.stop();
  }
});
