require("dotenv").config();
const mongoose = require("mongoose");
// Model compilation and ordinary reads must never create collections or indexes.
mongoose.set("autoCreate", false);
mongoose.set("autoIndex", false);

const KNOWN_PRODUCTION_HOSTS = ["hantiraad.mongodb.net", "cluster0.mongodb.net"];
const PRODUCTION_DB_NAMES = new Set(["prod", "production", "live", "hantiraad_prod", "hantiraad_production"]);

function validateMigrationTarget(env = process.env, apply = false) {
  const uri = env.MONGO_URI;
  const allowedUri = env.SUBSCRIPTION_MIGRATION_ALLOWED_URI;
  if (!uri || !allowedUri || uri !== allowedUri || env.SUBSCRIPTION_MIGRATION_TARGET !== "non-production") {
    throw new Error("Migration target is not explicitly allowlisted for non-production use.");
  }
  if (env.NODE_ENV === "production") throw new Error("Subscription backfill is disabled in production.");
  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    throw new Error("The allowlisted MongoDB target URI is invalid.");
  }
  if (!["mongodb:", "mongodb+srv:"].includes(parsed.protocol) || !parsed.hostname || !parsed.pathname || parsed.pathname === "/") {
    throw new Error("The allowlisted MongoDB target URI must identify a host and database.");
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const database = decodeURIComponent(parsed.pathname.slice(1)).toLowerCase();
  const configuredProductionHosts = (env.SUBSCRIPTION_MIGRATION_PRODUCTION_HOSTS || "")
    .split(",").map((value) => value.trim().toLowerCase()).filter(Boolean);
  const productionHost = [...KNOWN_PRODUCTION_HOSTS, ...configuredProductionHosts].some((candidate) => host === candidate || host.endsWith(`.${candidate}`));
  const localHost = ["localhost", "127.0.0.1", "::1"].includes(host);
  if (productionHost || PRODUCTION_DB_NAMES.has(database) || /(^|[_-])(prod|production|live)([_-]|$)/.test(database)) {
    throw new Error("The MongoDB target is identified as a production database or host.");
  }
  if (!localHost && env.SUBSCRIPTION_MIGRATION_NONPROD_HOSTS) {
    const allowedHosts = env.SUBSCRIPTION_MIGRATION_NONPROD_HOSTS.split(",").map((value) => value.trim().toLowerCase()).filter(Boolean);
    if (!allowedHosts.includes(host)) throw new Error("The MongoDB host is not in the non-production host allowlist.");
  } else if (!localHost && !env.SUBSCRIPTION_MIGRATION_NONPROD_HOSTS) {
    throw new Error("A non-production host allowlist is required for non-local MongoDB targets.");
  }
  if (apply && env.SUBSCRIPTION_MIGRATION_CONFIRM !== "APPLY_NON_PRODUCTION_BACKFILL_V1") {
    throw new Error("Apply requires SUBSCRIPTION_MIGRATION_CONFIRM=APPLY_NON_PRODUCTION_BACKFILL_V1.");
  }
  return { uri, database };
}

const User = require("../models/User");
const Property = require("../models/Property");
const AgentAccount = require("../models/AgentAccount");
const AgentSubscription = require("../models/AgentSubscription");
const AccountMembership = require("../models/AccountMembership");
const FinancialTransaction = require("../models/FinancialTransaction");
const { buildSubscriptionBackfillReport } = require("../services/subscriptionBackfill");
const { ensurePersonalAccount } = require("../services/agentAccountService");

async function run({ env = process.env, apply = process.argv.includes("--apply") } = {}) {
  const target = validateMigrationTarget(env, apply);
  await mongoose.connect(target.uri, { serverSelectionTimeoutMS: 5000, autoCreate: false, autoIndex: false });
  try {
    const [users, accounts, memberships, properties, subscriptions, legacyTransactions] = await Promise.all([
      User.find({ role: "agent" }).select("_id role isVerified agentApprovalStatus").lean(),
      AgentAccount.find({}).lean(),
      AccountMembership.find({}).lean(),
      Property.find({}).select("_id agent accountId status availability createdAt").lean(),
      AgentSubscription.find({}).lean(),
      FinancialTransaction.find({}).select("_id type status").lean(),
    ]);
    const report = buildSubscriptionBackfillReport({ users, accounts, memberships, properties, subscriptions });
    report.counts.legacyTransactions = legacyTransactions.length;
    report.counts.legacyTransactionsByStatus = legacyTransactions.reduce((result, item) => {
      result[item.status] = (result[item.status] || 0) + 1;
      if (item.type === "subscription") result.legacySubscriptionType = (result.legacySubscriptionType || 0) + 1;
      return result;
    }, {});
    console.log(JSON.stringify({ mode: apply ? "APPLY" : "DRY_RUN", database: mongoose.connection.name, ...report }, null, 2));
    if (!apply) return;
    if (!report.safeToApply) throw new Error("Conflicts exist. Apply stopped without writes.");
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        for (const agent of users) {
          const account = await ensurePersonalAccount({ ...agent, _id: agent._id, role: "agent" }, { session });
          await Property.updateMany({ agent: agent._id, accountId: { $exists: false } }, { $set: { accountId: account._id } }, { session });
        }
      });
    } finally { await session.endSession(); }
  } finally { await mongoose.disconnect(); }
}

if (require.main === module) {
  run().catch((error) => {
    // Mongo driver errors can contain connection strings; never print their text.
    const safeMessage = error.message === "Conflicts exist. Apply stopped without writes."
      ? error.message
      : "Target validation or database operation failed; connection details were suppressed.";
    console.error("Subscription account backfill stopped:", safeMessage);
    process.exitCode = 1;
  });
}

module.exports = { run, validateMigrationTarget };
