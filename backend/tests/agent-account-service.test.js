const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const User = require("../models/User");
const AgentAccount = require("../models/AgentAccount");
const AgentSubscription = require("../models/AgentSubscription");
const AccountMembership = require("../models/AccountMembership");
const { ensurePersonalAccount, resolveAccountContext, createAgencyAccount, AccountAccessError } = require("../services/agentAccountService");

let mongo;
let owner;
let member;

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(mongo.getUri());
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Promise.all([User.deleteMany({}), AgentAccount.deleteMany({}), AgentSubscription.deleteMany({}), AccountMembership.deleteMany({})]);
  owner = await User.create({ name: "Account Owner", email: "owner@example.com", phone: "+252610000001", password: "hash", role: "agent", isActive: true, agentApprovalStatus: "approved" });
  member = await User.create({ name: "Account Member", email: "member@example.com", phone: "+252610000002", password: "hash", role: "agent", isActive: true, agentApprovalStatus: "approved" });
});

test("personal account creation is idempotent and begins Free", async () => {
  const first = await ensurePersonalAccount(owner);
  const second = await ensurePersonalAccount(owner);
  assert.equal(String(first._id), String(second._id));
  assert.equal(await AgentSubscription.countDocuments({ accountId: first._id }), 1);
});

test("one account resolves automatically; multiple accounts require an explicit authorized context", async () => {
  const personal = await ensurePersonalAccount(owner);
  assert.equal((await resolveAccountContext(owner, null)).account.id, personal.id);
  const agency = (await createAgencyAccount(owner, "Somali Realty")).account;
  await assert.rejects(resolveAccountContext(owner, null), (error) => error instanceof AccountAccessError && error.code === "ACCOUNT_CONTEXT_REQUIRED");
  const selected = await resolveAccountContext(owner, agency._id);
  assert.equal(String(selected.account._id), String(agency._id));
  await assert.rejects(resolveAccountContext(member, agency._id), (error) => error.code === "ACCOUNT_FORBIDDEN");
});

test("Agency membership never grants global role and membership role permissions are explicit", async () => {
  const { account } = await createAgencyAccount(owner, "Somali Realty");
  await AgentSubscription.updateOne({ accountId: account._id }, { $set: { planCode: "agency", status: "active", periodStartAt: new Date(), periodEndAt: new Date(Date.now() + 30 * 86400000), graceEndsAt: new Date(Date.now() + 33 * 86400000) } });
  await AccountMembership.create({ accountId: account._id, userId: member._id, normalizedEmail: member.email, role: "member", status: "active", invitedBy: owner._id, acceptedAt: new Date() });
  const context = await resolveAccountContext(member, account._id);
  assert.equal(context.role, "member");
  assert.equal(member.role, "agent");
  await assert.rejects(resolveAccountContext(member, account._id, "membership"), (error) => error.code === "ACCOUNT_PERMISSION_DENIED");
});

test("financial permission allows personal/Agency Owners and Agency Admins, denies Members, and stays distinct from read/property", async () => {
  const personal = await ensurePersonalAccount(owner);
  assert.equal((await resolveAccountContext(owner, personal._id, "financial")).role, "owner");

  const { account: agency } = await createAgencyAccount(owner, "Financial Permission Agency");
  await AgentSubscription.updateOne({ accountId: agency._id }, {
    $set: {
      planCode: "agency",
      status: "active",
      periodStartAt: new Date(),
      periodEndAt: new Date(Date.now() + 30 * 86400000),
      graceEndsAt: new Date(Date.now() + 33 * 86400000),
    },
  });
  const admin = await User.create({
    name: "Financial Admin",
    email: "financial-admin@example.com",
    phone: "+252610000003",
    password: "hash",
    role: "agent",
    isActive: true,
    agentApprovalStatus: "approved",
  });
  await AccountMembership.create([
    { accountId: agency._id, userId: admin._id, normalizedEmail: admin.email, role: "admin", status: "active", invitedBy: owner._id, acceptedAt: new Date() },
    { accountId: agency._id, userId: member._id, normalizedEmail: member.email, role: "member", status: "active", invitedBy: owner._id, acceptedAt: new Date() },
  ]);

  assert.equal((await resolveAccountContext(owner, agency._id, "financial")).role, "owner");
  assert.equal((await resolveAccountContext(admin, agency._id, "financial")).role, "admin");
  await assert.rejects(
    resolveAccountContext(member, agency._id, "financial"),
    (error) => error instanceof AccountAccessError && error.code === "ACCOUNT_PERMISSION_DENIED",
  );
  assert.equal((await resolveAccountContext(member, agency._id, "read")).role, "member");
  assert.equal((await resolveAccountContext(member, agency._id, "property")).role, "member");
  await assert.rejects(resolveAccountContext(owner, agency._id, "unknown-finance"), /Unknown account permission/);
});
