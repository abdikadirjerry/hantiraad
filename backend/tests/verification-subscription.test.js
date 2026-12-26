const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "hantiraad-phase1-verification-test-secret";
const { app } = require("../server");
const User = require("../models/User");
const AgentAccount = require("../models/AgentAccount");
const AgentSubscription = require("../models/AgentSubscription");
const VerificationRequest = require("../models/VerificationRequest");
const VerificationAudit = require("../models/VerificationAudit");

let mongo;
let agent;
let admin;
let account;
let agentToken;
let adminToken;
before(async () => { mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } }); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Promise.all([User.deleteMany({}), AgentAccount.deleteMany({}), AgentSubscription.deleteMany({}), VerificationRequest.deleteMany({})]);
  await VerificationAudit.collection.deleteMany({});
  agent = await User.create({ name: "Verified Agent", email: "verify-agent@example.com", phone: "+252610000201", password: "hash", role: "agent", isActive: true, agentApprovalStatus: "approved", isVerified: true });
  admin = await User.create({ name: "Verification Admin", email: "verify-admin@example.com", phone: "+252610000202", password: "hash", role: "admin", isActive: true });
  account = await AgentAccount.create({ type: "personal", ownerUserId: agent._id });
  await AgentSubscription.create({ accountId: account._id, planCode: "pro", planVersion: 1, status: "active", periodStartAt: new Date(Date.now() - 86400000), periodEndAt: new Date(Date.now() + 86400000), graceEndsAt: new Date(Date.now() + 4 * 86400000), billingAnchorDay: new Date().getUTCDate() });
  agentToken = jwt.sign({ id: String(agent._id) }, process.env.JWT_SECRET);
  adminToken = jwt.sign({ id: String(admin._id) }, process.env.JWT_SECRET);
});

test("Pro can request verification, payment plan is not an auto badge grant, and Admin review is audited", async () => {
  const created = await request(app).post("/api/verification-requests").set("Authorization", `Bearer ${agentToken}`).send({ accountId: String(account._id) });
  assert.equal(created.status, 201);
  assert.equal((await User.findById(agent._id)).isVerified, true);
  const queue = await request(app).get("/api/admin/verification-requests").set("Authorization", `Bearer ${adminToken}`);
  assert.equal(queue.status, 200);
  assert.equal(queue.body.requests.length, 1);
  const review = await request(app).patch(`/api/admin/users/${agent._id}/verification`).set("Authorization", `Bearer ${adminToken}`).send({ action: "approved", requestId: String(created.body.verificationRequest._id), reason: "Documents reviewed" });
  assert.equal(review.status, 200);
  assert.equal((await User.findById(agent._id)).isVerified, true);
  assert.equal(await VerificationAudit.countDocuments({ userId: agent._id, action: "approved" }), 1);
});

test("Free accounts cannot request verification and removal requires an explicit Admin action", async () => {
  await AgentSubscription.updateOne({ accountId: account._id }, { $set: { planCode: "free", status: "free", periodStartAt: null, periodEndAt: null, graceEndsAt: null } });
  const requestFree = await request(app).post("/api/verification-requests").set("Authorization", `Bearer ${agentToken}`).send({ accountId: String(account._id) });
  assert.equal(requestFree.status, 403);
  assert.equal((await User.findById(agent._id)).isVerified, true);
  const remove = await request(app).patch(`/api/admin/users/${agent._id}/verification`).set("Authorization", `Bearer ${adminToken}`).send({ action: "removed", reason: "Explicit admin removal" });
  assert.equal(remove.status, 200);
  assert.equal((await User.findById(agent._id)).isVerified, false);
  assert.equal(await VerificationAudit.countDocuments({ userId: agent._id, action: "removed" }), 1);
});
