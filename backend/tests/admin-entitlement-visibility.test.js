const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { MongoMemoryServer } = require("mongodb-memory-server");
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "hantiraad-phase1-admin-visibility-test-secret";
const { app } = require("../server");
const User = require("../models/User");
const Property = require("../models/Property");
const AgentAccount = require("../models/AgentAccount");
const AgentSubscription = require("../models/AgentSubscription");

let mongo;
let agent;
let admin;
let account;
let hiddenProperty;
let visibleProperty;
let adminToken;
const propertyData = (agentId, accountId, title, visibility, status = "approved") => ({ title, description: "A sufficiently detailed listing for Admin entitlement visibility testing.", price: 80000, listingType: "sale", propertyCategory: "house", location: { district: "Hodan", landmark: "Market" }, specifications: { bedrooms: 4, bathrooms: 3, areaSize: "180 sqm" }, images: ["https://example.com/home.jpg"], imagePublicIds: ["admin-visible/home"], agent: agentId, accountId, entitlementVisibility: visibility, entitlementHiddenReason: visibility === "hidden" ? "plan_limit" : "", status, availability: "available" });

before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Promise.all([User.deleteMany({}), Property.deleteMany({}), AgentAccount.deleteMany({}), AgentSubscription.deleteMany({})]);
  agent = await User.create({ name: "Listing Agent", email: "listing-agent@example.com", phone: "+252610000301", password: "hash", role: "agent", isActive: true, agentApprovalStatus: "approved" });
  admin = await User.create({ name: "Visibility Admin", email: "visibility-admin@example.com", phone: "+252610000302", password: "hash", role: "admin", isActive: true });
  account = await AgentAccount.create({ type: "personal", ownerUserId: agent._id });
  await AgentSubscription.create({ accountId: account._id, planCode: "free", planVersion: 1, status: "free" });
  hiddenProperty = await Property.create(propertyData(agent._id, account._id, "Hidden listing under plan", "hidden", "pending"));
  visibleProperty = await Property.create(propertyData(agent._id, account._id, "Visible listing under plan", "visible", "approved"));
  adminToken = jwt.sign({ id: String(admin._id) }, process.env.JWT_SECRET);
});

test("Admin sees hidden properties with owner, effective plan, quota, usage and reason", async () => {
  const response = await request(app).get("/api/properties/admin/all?visibility=hidden").set("Authorization", `Bearer ${adminToken}`);
  assert.equal(response.status, 200);
  assert.equal(response.body.properties.length, 1);
  const item = response.body.properties[0];
  assert.equal(String(item._id), String(hiddenProperty._id));
  assert.equal(item.status, "pending");
  assert.equal(item.availability, "available");
  assert.equal(item.entitlementVisibility, "hidden");
  assert.equal(item.entitlementHiddenReason, "plan_limit");
  assert.equal(item.entitlementSummary.effectivePlan, "free");
  assert.equal(item.entitlementSummary.quota, 3);
  assert.equal(item.entitlementSummary.usage, 2);
  assert.equal(String(item.entitlementSummary.account.ownerUserId), String(agent._id));
});

test("visibility filter is validated and cannot be used by an Agent", async () => {
  const invalid = await request(app).get("/api/properties/admin/all?visibility=all").set("Authorization", `Bearer ${adminToken}`);
  assert.equal(invalid.status, 400);
  const agentToken = jwt.sign({ id: String(agent._id) }, process.env.JWT_SECRET);
  const forbidden = await request(app).get("/api/properties/admin/all?visibility=hidden").set("Authorization", `Bearer ${agentToken}`);
  assert.equal(forbidden.status, 403);
});
