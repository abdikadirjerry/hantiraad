const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "hantiraad-property-transactions-test-secret-2026";

const { app } = require("../server");
const User = require("../models/User");
const Property = require("../models/Property");
const AgentAccount = require("../models/AgentAccount");
const AgentSubscription = require("../models/AgentSubscription");
const AccountMembership = require("../models/AccountMembership");
const PropertyTransaction = require("../models/PropertyTransaction");
const { ensurePersonalAccount, createAgencyAccount } = require("../services/agentAccountService");
const { normalizeIdempotencyKey } = require("../services/propertyTransactionService");

let mongo;
let sequence = 0;

const tokenFor = (user) => jwt.sign({ id: String(user._id) }, process.env.JWT_SECRET, { expiresIn: "1h" });

async function makeAgent(label = "Agent") {
  sequence += 1;
  return User.create({
    name: `${label} ${sequence}`,
    email: `${label.toLowerCase()}-${sequence}@example.com`,
    phone: `+252610${String(sequence).padStart(6, "0")}`,
    password: "not-used-password-hash",
    role: "agent",
    isActive: true,
    agentApprovalStatus: "approved",
  });
}

async function makePersonal(user) {
  return ensurePersonalAccount(user);
}

async function makeAgencyWithRoles() {
  const owner = await makeAgent("Owner");
  const admin = await makeAgent("Admin");
  const member = await makeAgent("Member");
  const { account } = await createAgencyAccount(owner, "Payment API Agency");
  await AgentSubscription.updateOne({ accountId: account._id }, {
    $set: {
      planCode: "agency",
      status: "active",
      periodStartAt: new Date(Date.now() - 86400000),
      periodEndAt: new Date(Date.now() + 29 * 86400000),
      graceEndsAt: new Date(Date.now() + 32 * 86400000),
    },
  });
  await AccountMembership.create([
    { accountId: account._id, userId: admin._id, normalizedEmail: admin.email, role: "admin", status: "active", invitedBy: owner._id, acceptedAt: new Date() },
    { accountId: account._id, userId: member._id, normalizedEmail: member.email, role: "member", status: "active", invitedBy: owner._id, acceptedAt: new Date() },
  ]);
  return { owner, admin, member, account };
}

async function makeProperty(user, account, overrides = {}) {
  return Property.create({
    title: "Payment API Property",
    description: "A property fixture for the tenant-scoped Payment API tests.",
    price: 250000,
    listingType: "sale",
    propertyCategory: "house",
    location: { district: "Hodan", landmark: "Main road" },
    specifications: { bedrooms: 3, bathrooms: 2, areaSize: "140 sqm" },
    images: ["https://images.example/payment-api.jpg"],
    imagePublicIds: ["payment-api/property"],
    agent: user._id,
    accountId: account._id,
    status: "approved",
    availability: "available",
    ...overrides,
  });
}

function postPayment(user, accountId, body, key = "payment-key-001") {
  let call = request(app)
    .post("/api/property-transactions")
    .set("Authorization", `Bearer ${tokenFor(user)}`)
    .set("Idempotency-Key", key)
    .send(body);
  if (accountId) call = call.set("x-agent-account-id", String(accountId));
  return call;
}

function getWithContext(path, user, accountId) {
  return request(app)
    .get(path)
    .set("Authorization", `Bearer ${tokenFor(user)}`)
    .set("x-agent-account-id", String(accountId));
}

function postChild(path, user, accountId, body, key) {
  return request(app)
    .post(path)
    .set("Authorization", `Bearer ${tokenFor(user)}`)
    .set("x-agent-account-id", String(accountId))
    .set("Idempotency-Key", key)
    .send(body);
}

const paymentBody = (propertyId, overrides = {}) => ({
  propertyId: String(propertyId),
  transactionType: "sale",
  amountCents: "125000",
  currency: "USD",
  paymentMethod: "ZAAD",
  paymentDate: "2027-01-15",
  ...overrides,
});

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(mongo.getUri(), { dbName: "hantiraad_property_transactions_api_test" });
  await PropertyTransaction.createIndexes();
});

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  sequence = 0;
  await Promise.all([
    User.deleteMany({}),
    Property.deleteMany({}),
    AgentAccount.deleteMany({}),
    AgentSubscription.deleteMany({}),
    AccountMembership.deleteMany({}),
    PropertyTransaction.collection.deleteMany({}),
  ]);
});

test("creates confirmed Payments for personal Owner, Agency Owner, and Agency Admin; denies Agency Member and unauthenticated caller", async () => {
  const personalOwner = await makeAgent("Personal");
  const personal = await makePersonal(personalOwner);
  const personalProperty = await makeProperty(personalOwner, personal);
  const personalResponse = await postPayment(personalOwner, personal._id, paymentBody(personalProperty._id), "personal-key-01");
  assert.equal(personalResponse.status, 201);
  assert.equal(personalResponse.body.payment.status, "confirmed");
  assert.equal(personalResponse.body.payment.accountId, String(personal._id));
  assert.equal(personalResponse.body.payment.recordedBy, String(personalOwner._id));
  assert.equal(personalResponse.body.payment.amountCents, "125000");
  assert.match(personalResponse.body.message, /self-reported/);

  const { owner, admin, member, account } = await makeAgencyWithRoles();
  const ownerProperty = await makeProperty(owner, account);
  const adminProperty = await makeProperty(admin, account);
  assert.equal((await postPayment(owner, account._id, paymentBody(ownerProperty._id), "agency-owner-01")).status, 201);
  assert.equal((await postPayment(admin, account._id, paymentBody(adminProperty._id), "agency-admin-01")).status, 201);
  const memberProperty = await makeProperty(member, account);
  const denied = await postPayment(member, account._id, paymentBody(memberProperty._id), "agency-member-01");
  assert.equal(denied.status, 403);
  assert.equal(denied.body.code, "ACCOUNT_PERMISSION_DENIED");

  const globalAdmin = await User.create({
    name: "Global Admin",
    email: "global-admin@example.com",
    phone: "+252610099999",
    password: "not-used-password-hash",
    role: "admin",
    isActive: true,
  });
  const globalAdminResponse = await postPayment(globalAdmin, account._id, paymentBody(ownerProperty._id), "global-admin-01");
  assert.equal(globalAdminResponse.status, 403);
  assert.equal(globalAdminResponse.body.code, "FORBIDDEN");

  const unauthenticated = await request(app).post("/api/property-transactions").send(paymentBody(personalProperty._id));
  assert.equal(unauthenticated.status, 401);
});

test("rejects protected client fields and derives account and recorder from trusted context", async () => {
  const owner = await makeAgent();
  const account = await makePersonal(owner);
  const property = await makeProperty(owner, account);

  for (const protectedFields of [
    { accountId: new mongoose.Types.ObjectId() },
    { recordedBy: new mongoose.Types.ObjectId() },
    { status: "pending" },
    { confirmed: false },
  ]) {
    const response = await postPayment(owner, account._id, paymentBody(property._id, protectedFields), `protected-${Object.keys(protectedFields)[0]}`);
    assert.equal(response.status, 400);
    assert.equal(response.body.code, "VALIDATION_ERROR");
  }
  assert.equal(await PropertyTransaction.countDocuments({}), 0);
});

test("scopes property create and hides cross-account Payment, list, and property history lookups", async () => {
  const firstOwner = await makeAgent("First");
  const secondOwner = await makeAgent("Second");
  const firstAccount = await makePersonal(firstOwner);
  const secondAccount = await makePersonal(secondOwner);
  const firstProperty = await makeProperty(firstOwner, firstAccount);
  const secondProperty = await makeProperty(secondOwner, secondAccount);

  const foreignAccountContext = await postPayment(firstOwner, secondAccount._id, paymentBody(secondProperty._id), "foreign-context-01");
  assert.equal(foreignAccountContext.status, 403);
  assert.equal(foreignAccountContext.body.code, "ACCOUNT_FORBIDDEN");
  const foreignCreate = await postPayment(firstOwner, firstAccount._id, paymentBody(secondProperty._id), "foreign-prop-key");
  assert.equal(foreignCreate.status, 404);
  assert.equal(foreignCreate.body.code, "PROPERTY_NOT_FOUND");

  const created = await postPayment(secondOwner, secondAccount._id, paymentBody(secondProperty._id), "second-pay-key");
  assert.equal(created.status, 201);
  const foreignDetail = await getWithContext(`/api/property-transactions/${created.body.payment.id}`, firstOwner, firstAccount._id);
  assert.equal(foreignDetail.status, 404);
  assert.equal(foreignDetail.body.code, "TRANSACTION_NOT_FOUND");

  const firstList = await getWithContext("/api/property-transactions", firstOwner, firstAccount._id);
  assert.equal(firstList.status, 200);
  assert.equal(firstList.body.pagination.total, 0);
  const substitutedList = await request(app)
    .get(`/api/property-transactions?accountId=${secondAccount._id}`)
    .set("Authorization", `Bearer ${tokenFor(firstOwner)}`);
  assert.equal(substitutedList.status, 403);
  assert.equal(substitutedList.body.code, "ACCOUNT_FORBIDDEN");
  const secondList = await getWithContext("/api/property-transactions", secondOwner, secondAccount._id);
  assert.equal(secondList.body.pagination.total, 1);

  const foreignHistory = await getWithContext(`/api/property-transactions/properties/${secondProperty._id}/payments`, firstOwner, firstAccount._id);
  assert.equal(foreignHistory.status, 404);
  assert.equal(foreignHistory.body.code, "PROPERTY_NOT_FOUND");
  const ownHistory = await getWithContext(`/api/property-transactions/properties/${firstProperty._id}/payments`, firstOwner, firstAccount._id);
  assert.equal(ownHistory.status, 200);
  assert.equal(ownHistory.body.pagination.total, 0);
});

test("accepts Approved non-archived properties at each valid availability and rejects pending, rejected, and archived properties", async () => {
  const owner = await makeAgent();
  const account = await makePersonal(owner);
  const saleAvailable = await makeProperty(owner, account, { availability: "available" });
  const saleSold = await makeProperty(owner, account, { availability: "sold" });
  const rentRented = await makeProperty(owner, account, { listingType: "rent", availability: "rented" });
  for (const [property, type, key] of [
    [saleAvailable, "sale", "availability-a"],
    [saleSold, "sale", "availability-s"],
    [rentRented, "rent", "availability-r"],
  ]) {
    const response = await postPayment(owner, account._id, paymentBody(property._id, { transactionType: type }), key);
    assert.equal(response.status, 201);
  }

  const pending = await makeProperty(owner, account, { status: "pending" });
  const rejected = await makeProperty(owner, account, { status: "rejected" });
  for (const property of [pending, rejected]) {
    const response = await postPayment(owner, account._id, paymentBody(property._id), `ineligible-${property._id}`);
    assert.equal(response.status, 409);
    assert.equal(response.body.code, "PROPERTY_TRANSACTION_NOT_ALLOWED");
  }

  const archived = await makeProperty(owner, account);
  await Property.collection.updateOne({ _id: archived._id }, { $set: { archivedAt: new Date() } });
  const archivedResponse = await postPayment(owner, account._id, paymentBody(archived._id), "archived-key-01");
  assert.equal(archivedResponse.status, 409);
  assert.equal(archivedResponse.body.code, "PROPERTY_TRANSACTION_NOT_ALLOWED");
});

test("enforces Sale/Rent and Land Sale-only compatibility", async () => {
  const owner = await makeAgent();
  const account = await makePersonal(owner);
  const sale = await makeProperty(owner, account);
  const rent = await makeProperty(owner, account, { listingType: "rent" });
  const land = await makeProperty(owner, account, { propertyCategory: "land", listingType: "sale" });

  const saleAsRent = await postPayment(owner, account._id, paymentBody(sale._id, { transactionType: "rent" }), "mismatch-sale-1");
  const rentAsSale = await postPayment(owner, account._id, paymentBody(rent._id), "mismatch-rent-01");
  const landAsRent = await postPayment(owner, account._id, paymentBody(land._id, { transactionType: "rent" }), "land-rent-key-01");
  assert.equal(saleAsRent.status, 409);
  assert.equal(rentAsSale.status, 409);
  assert.equal(landAsRent.status, 409);
  assert.equal((await postPayment(owner, account._id, paymentBody(land._id), "land-sale-key-01")).status, 201);
});

test("validates amount, currency, method, date, rental period, and idempotency input", async () => {
  const owner = await makeAgent();
  const account = await makePersonal(owner);
  const property = await makeProperty(owner, account);
  const invalidBodies = [
    { amountCents: 12500 },
    { amountCents: Number.MAX_SAFE_INTEGER + 1 },
    { amountCents: "0" },
    { amountCents: "-1" },
    { amountCents: "1.5" },
    { amountCents: "01" },
    { amountCents: "1e3" },
    { amountCents: "10000000000001" },
    { currency: "EUR" },
    { currency: undefined },
    { paymentMethod: "Mobile Money" },
    { paymentDate: "2027-02-29" },
    { paymentDate: "2027-1-01" },
    { paymentDate: "2027-01-01T00:00:00Z" },
    { rentalPeriod: "2027-13", transactionType: "rent" },
    { rentalPeriod: "2027-1", transactionType: "rent" },
    { rentalPeriod: "2027-01", transactionType: "sale" },
  ];
  for (const [index, changes] of invalidBodies.entries()) {
    const response = await postPayment(owner, account._id, paymentBody(property._id, changes), `invalid-body-${String(index).padStart(2, "0")}`);
    assert.equal(response.status, 400, JSON.stringify(changes));
    assert.equal(response.body.code, "VALIDATION_ERROR");
  }

  const validMethods = ["ZAAD", "eDahab", "Bank Account", "Cash"];
  for (const [index, paymentMethod] of validMethods.entries()) {
    const response = await postPayment(owner, account._id, paymentBody(property._id, { paymentMethod }), `valid-method-${index}-01`);
    assert.equal(response.status, 201);
  }
  const maximumAmount = await postPayment(owner, account._id, paymentBody(property._id, { amountCents: "10000000000000" }), "maximum-cent-amount");
  assert.equal(maximumAmount.status, 201);
  assert.equal(maximumAmount.body.payment.amountCents, "10000000000000");
  const rent = await makeProperty(owner, account, { listingType: "rent" });
  const validRentPeriod = await postPayment(owner, account._id, paymentBody(rent._id, { transactionType: "rent", rentalPeriod: "2027-01" }), "valid-rent-period");
  assert.equal(validRentPeriod.status, 201);
  assert.equal(validRentPeriod.body.payment.rentalPeriod, "2027-01");
});

test("requires a trimmed printable ASCII idempotency header", async () => {
  const owner = await makeAgent();
  const account = await makePersonal(owner);
  const property = await makeProperty(owner, account);
  for (const value of [null, "", "        ", "nonascii-é"]) {
    let call = request(app).post("/api/property-transactions").set("Authorization", `Bearer ${tokenFor(owner)}`).set("x-agent-account-id", String(account._id)).send(paymentBody(property._id));
    if (value !== null) call = call.set("Idempotency-Key", value);
    const response = await call;
    assert.equal(response.status, 400);
    assert.equal(response.body.code, "VALIDATION_ERROR");
  }
  const trimmed = await postPayment(owner, account._id, paymentBody(property._id), "  internal space key  ");
  assert.equal(trimmed.status, 201);
  assert.equal(normalizeIdempotencyKey("internal space key"), "internal space key");
  for (const invalidKey of ["inside\nnewline", "internal\ttab", "nonascii-€", null]) {
    assert.throws(() => normalizeIdempotencyKey(invalidKey), /Idempotency-Key/);
  }
  for (const invalidKey of ["\u00a0abcdefgh\u00a0", "\u2003abcdefgh\u2003", "éabcdefgh", "abcdefgh\u00a0"]) {
    assert.throws(() => normalizeIdempotencyKey(invalidKey), /Idempotency-Key/);
  }
  assert.equal(normalizeIdempotencyKey("  ascii space key  "), "ascii space key");
});

test("same-key same-payload replays original Payment; changed payload conflicts; accounts have independent keys", async () => {
  const firstOwner = await makeAgent("First");
  const secondOwner = await makeAgent("Second");
  const firstAccount = await makePersonal(firstOwner);
  const secondAccount = await makePersonal(secondOwner);
  const firstProperty = await makeProperty(firstOwner, firstAccount);
  const secondProperty = await makeProperty(secondOwner, secondAccount);
  const key = "shared-key-001";

  const first = await postPayment(firstOwner, firstAccount._id, paymentBody(firstProperty._id), key);
  const replay = await postPayment(firstOwner, firstAccount._id, paymentBody(firstProperty._id), ` ${key} `);
  assert.equal(first.status, 201);
  assert.equal(replay.status, 201);
  assert.equal(replay.body.replayed, true);
  assert.equal(replay.body.payment.id, first.body.payment.id);
  assert.equal(replay.body.payment.createdAt, first.body.payment.createdAt);

  const conflict = await postPayment(firstOwner, firstAccount._id, paymentBody(firstProperty._id, { amountCents: "125001" }), key);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, "IDEMPOTENCY_KEY_REUSED");

  const otherTenant = await postPayment(secondOwner, secondAccount._id, paymentBody(secondProperty._id), key);
  assert.equal(otherTenant.status, 201);
  assert.equal(await PropertyTransaction.countDocuments({ idempotencyKey: key }), 2);
});

test("reauthorizes an Agency caller before idempotent replay", async () => {
  const { admin, member, account } = await makeAgencyWithRoles();
  const property = await makeProperty(admin, account);
  const first = await postPayment(admin, account._id, paymentBody(property._id), "agency-replay-01");
  assert.equal(first.status, 201);
  await AccountMembership.updateOne({ accountId: account._id, userId: admin._id }, { $set: { status: "revoked", revokedAt: new Date() } });
  const replay = await postPayment(admin, account._id, paymentBody(property._id), "agency-replay-01");
  assert.equal(replay.status, 403);
  assert.equal(replay.body.code, "ACCOUNT_FORBIDDEN");
  assert.equal(await PropertyTransaction.countDocuments({}), 1);
  assert.equal(String(member.role), "agent");
});

test("concurrent duplicate requests create exactly one Payment", async () => {
  const owner = await makeAgent();
  const account = await makePersonal(owner);
  const property = await makeProperty(owner, account);
  const body = paymentBody(property._id);
  const responses = await Promise.all([
    postPayment(owner, account._id, body, "concurrent-key-01"),
    postPayment(owner, account._id, body, "concurrent-key-01"),
  ]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [201, 201]);
  assert.equal(responses.filter((response) => response.body.replayed === false).length, 1);
  assert.equal(await PropertyTransaction.countDocuments({ accountId: account._id, idempotencyKey: "concurrent-key-01" }), 1);
});

test("fails closed when the account-scoped unique idempotency index is missing", async () => {
  const owner = await makeAgent();
  const account = await makePersonal(owner);
  const property = await makeProperty(owner, account);
  await PropertyTransaction.collection.dropIndex("uniq_account_idempotency");
  try {
    const response = await postPayment(owner, account._id, paymentBody(property._id), "missing-index-01");
    assert.equal(response.status, 503);
    assert.equal(response.body.code, "PAYMENT_STORAGE_UNAVAILABLE");
    assert.equal(await PropertyTransaction.countDocuments({}), 0);
  } finally {
    await PropertyTransaction.collection.createIndex(
      { accountId: 1, idempotencyKey: 1 },
      { unique: true, name: "uniq_account_idempotency" },
    );
  }
});

test("does not expose Payment update or delete endpoints", async () => {
  const owner = await makeAgent();
  const account = await makePersonal(owner);
  const property = await makeProperty(owner, account);
  const created = await postPayment(owner, account._id, paymentBody(property._id), "immutable-api-01");
  const paymentId = created.body.payment.id;
  const update = await request(app)
    .patch(`/api/property-transactions/${paymentId}`)
    .set("Authorization", `Bearer ${tokenFor(owner)}`)
    .set("x-agent-account-id", String(account._id))
    .send({ amountCents: "1" });
  const remove = await request(app)
    .delete(`/api/property-transactions/${paymentId}`)
    .set("Authorization", `Bearer ${tokenFor(owner)}`)
    .set("x-agent-account-id", String(account._id));
  assert.equal(update.status, 404);
  assert.equal(remove.status, 404);
  assert.equal(await PropertyTransaction.countDocuments({ _id: paymentId }), 1);
});

test("lists, filters, paginates, and returns detail with canonical amounts", async () => {
  const owner = await makeAgent();
  const account = await makePersonal(owner);
  const firstProperty = await makeProperty(owner, account);
  const secondProperty = await makeProperty(owner, account, { listingType: "rent", availability: "rented" });
  await postPayment(owner, account._id, paymentBody(firstProperty._id, { paymentDate: "2027-01-01" }), "list-payment-001");
  const rentPayment = await postPayment(owner, account._id, paymentBody(secondProperty._id, { transactionType: "rent", paymentMethod: "Cash", paymentDate: "2027-02-01" }), "list-payment-002");

  const list = await getWithContext("/api/property-transactions?limit=1&page=1", owner, account._id);
  assert.equal(list.status, 200);
  assert.equal(list.body.payments.length, 1);
  assert.equal(list.body.payments[0].amountCents, "125000");
  assert.equal(list.body.pagination.total, 2);
  assert.equal(list.body.pagination.limit, 1);

  const filtered = await getWithContext(`/api/property-transactions?transactionType=rent&paymentMethod=Cash&fromDate=2027-02-01&toDate=2027-02-28&propertyId=${secondProperty._id}`, owner, account._id);
  assert.equal(filtered.status, 200);
  assert.equal(filtered.body.pagination.total, 1);
  assert.equal(filtered.body.payments[0].id, rentPayment.body.payment.id);

  const detail = await getWithContext(`/api/property-transactions/${rentPayment.body.payment.id}`, owner, account._id);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.payment.amountCents, "125000");
  assert.equal(detail.body.payment.status, "confirmed");

  for (const query of ["limit=0", "limit=101", "page=0", "fromDate=2027-02-30", "fromDate=2027-03-01&toDate=2027-02-01", "paymentMethod=Invalid", "unknown=1"]) {
    const invalid = await getWithContext(`/api/property-transactions?${query}`, owner, account._id);
    assert.equal(invalid.status, 400, query);
    assert.equal(invalid.body.code, "VALIDATION_ERROR");
  }
});

test("property Payment history first checks account ownership and never returns foreign history", async () => {
  const firstOwner = await makeAgent("First");
  const secondOwner = await makeAgent("Second");
  const firstAccount = await makePersonal(firstOwner);
  const secondAccount = await makePersonal(secondOwner);
  const firstProperty = await makeProperty(firstOwner, firstAccount);
  const secondProperty = await makeProperty(secondOwner, secondAccount);
  await postPayment(secondOwner, secondAccount._id, paymentBody(secondProperty._id), "history-second-01");

  const foreign = await getWithContext(`/api/property-transactions/properties/${secondProperty._id}/payments`, firstOwner, firstAccount._id);
  assert.equal(foreign.status, 404);
  assert.equal(foreign.body.code, "PROPERTY_NOT_FOUND");
  const own = await getWithContext(`/api/property-transactions/properties/${firstProperty._id}/payments`, firstOwner, firstAccount._id);
  assert.equal(own.status, 200);
  assert.equal(own.body.pagination.total, 0);
});

test("delete archives a property with history, retains its financial record, and removes public visibility", async () => {
  const owner = await makeAgent("Archive");
  const account = await makePersonal(owner);
  const property = await makeProperty(owner, account);
  const payment = await postPayment(owner, account._id, paymentBody(property._id), "archive-history-payment-01");
  assert.equal(payment.status, 201);
  const deleted = await request(app).delete(`/api/properties/${property._id}`)
    .set("Authorization", `Bearer ${tokenFor(owner)}`)
    .set("x-agent-account-id", String(account._id));
  assert.equal(deleted.status, 200);
  assert.ok(deleted.body.archivedAt);
  const archived = await Property.findById(property._id);
  assert.ok(archived?.archivedAt);
  assert.equal(await PropertyTransaction.countDocuments({ propertyId: property._id, recordType: "payment" }), 1);
  const adjustment = await postChild(`/api/property-transactions/${payment.body.payment.id}/adjustments`, owner, account._id,
    { amountCents: "-5", adjustmentDate: "2027-01-16", reason: "Archive correction" }, "archive-adjustment-key-01");
  const refund = await postChild(`/api/property-transactions/${payment.body.payment.id}/refunds`, owner, account._id,
    { amountCents: "5", refundDate: "2027-01-17", paymentMethod: "Cash", reason: "Archive refund" }, "archive-refund-key-01");
  assert.equal(adjustment.status, 409);
  assert.equal(refund.status, 409);
  assert.equal(await PropertyTransaction.countDocuments({ propertyId: property._id, recordType: { $in: ["adjustment", "refund"] } }), 0);
  const publicDetail = await request(app).get(`/api/properties/${property._id}`);
  assert.equal(publicDetail.status, 404);
  const archivedList = await getWithContext("/api/properties/agent/archived-properties", owner, account._id);
  assert.equal(archivedList.status, 200);
  assert.equal(archivedList.body.length, 1);
});

test("creates and reads Adjustments and Refunds for financial Owners/Admins and denies Member/global Admin", async () => {
  const personalOwner = await makeAgent("Personal");
  const personal = await makePersonal(personalOwner);
  const property = await makeProperty(personalOwner, personal);
  const payment = await postPayment(personalOwner, personal._id, paymentBody(property._id), "child-base-pay-01");
  const adjustmentBody = { amountCents: "-500", adjustmentDate: "2027-01-16", reason: "Price correction" };
  const refundBody = { amountCents: "250", refundDate: "2027-01-17", paymentMethod: "Cash", reason: "Partial refund" };
  const adjustment = await postChild(`/api/property-transactions/${payment.body.payment.id}/adjustments`, personalOwner, personal._id, adjustmentBody, "personal-adjust-01");
  const adjustmentReplay = await postChild(`/api/property-transactions/${payment.body.payment.id}/adjustments`, personalOwner, personal._id, adjustmentBody, " personal-adjust-01 ");
  const adjustmentConflict = await postChild(`/api/property-transactions/${payment.body.payment.id}/adjustments`, personalOwner, personal._id,
    { ...adjustmentBody, amountCents: "-501" }, "personal-adjust-01");
  const refund = await postChild(`/api/property-transactions/${payment.body.payment.id}/refunds`, personalOwner, personal._id, refundBody, "personal-refund-01");
  assert.equal(adjustment.status, 201);
  assert.equal(adjustment.body.adjustment.amountCents, "-500");
  assert.equal(adjustmentReplay.status, 200);
  assert.equal(adjustmentReplay.body.adjustment.id, adjustment.body.adjustment.id);
  assert.equal(adjustmentConflict.status, 409);
  const concurrentAdjustmentBody = { amountCents: "15", adjustmentDate: "2027-01-18", reason: "Concurrent adjustment" };
  const concurrentAdjustment = await Promise.all([
    postChild(`/api/property-transactions/${payment.body.payment.id}/adjustments`, personalOwner, personal._id, concurrentAdjustmentBody, "personal-adjust-race"),
    postChild(`/api/property-transactions/${payment.body.payment.id}/adjustments`, personalOwner, personal._id, concurrentAdjustmentBody, "personal-adjust-race"),
  ]);
  assert.deepEqual(concurrentAdjustment.map((response) => response.status).sort(), [200, 201]);
  assert.equal(new Set(concurrentAdjustment.map((response) => response.body.adjustment.id)).size, 1);
  assert.equal(refund.status, 201);
  assert.equal(refund.body.refund.amountCents, "250");
  assert.equal(refund.body.refund.recordedBy, String(personalOwner._id));
  assert.equal(refund.body.refund.accountId, String(personal._id));
  assert.equal(refund.body.refund.refundVersion, undefined);
  assert.equal((await getWithContext(`/api/property-transactions/adjustments/${adjustment.body.adjustment.id}`, personalOwner, personal._id)).status, 200);
  assert.equal((await getWithContext(`/api/property-transactions/refunds/${refund.body.refund.id}`, personalOwner, personal._id)).status, 200);

  const { owner, admin, member, account } = await makeAgencyWithRoles();
  const agencyProperty = await makeProperty(owner, account);
  const agencyPayment = await postPayment(owner, account._id, paymentBody(agencyProperty._id), "agency-child-pay-01");
  const agencyAdjustment = await postChild(`/api/property-transactions/${agencyPayment.body.payment.id}/adjustments`, owner, account._id,
    { amountCents: "50", adjustmentDate: "2027-01-16", reason: "Positive correction" }, "agency-adjust-01");
  const agencyAdminAdjustment = await postChild(`/api/property-transactions/${agencyPayment.body.payment.id}/adjustments`, admin, account._id,
    { amountCents: "25", adjustmentDate: "2027-01-16", reason: "Admin correction" }, "agency-admin-adjust");
  const agencyRefund = await postChild(`/api/property-transactions/${agencyPayment.body.payment.id}/refunds`, admin, account._id,
    { amountCents: "50", refundDate: "2027-01-17", paymentMethod: "ZAAD", reason: "Deposit returned" }, "agency-refund-01");
  const agencyOwnerRefund = await postChild(`/api/property-transactions/${agencyPayment.body.payment.id}/refunds`, owner, account._id,
    { amountCents: "25", refundDate: "2027-01-18", paymentMethod: "Cash", reason: "Owner refund" }, "agency-owner-refund");
  assert.equal(agencyAdjustment.status, 201);
  assert.equal(agencyAdminAdjustment.status, 201);
  assert.equal(agencyRefund.status, 201);
  assert.equal(agencyOwnerRefund.status, 201);
  assert.equal((await getWithContext(`/api/property-transactions/adjustments/${agencyAdjustment.body.adjustment.id}`, admin, account._id)).status, 200);
  assert.equal((await getWithContext(`/api/property-transactions/refunds/${agencyRefund.body.refund.id}`, owner, account._id)).status, 200);

  const deniedMember = await postChild(`/api/property-transactions/${agencyPayment.body.payment.id}/adjustments`, member, account._id,
    adjustmentBody, "agency-member-adj");
  assert.equal(deniedMember.status, 403);
  const globalAdmin = await User.create({ name: "Global Admin", email: "global-child-admin@example.com", phone: "+252610099998", password: "hash", role: "admin", isActive: true });
  assert.equal((await postChild(`/api/property-transactions/${agencyPayment.body.payment.id}/refunds`, globalAdmin, account._id, refundBody, "global-child-refund")).status, 403);
});

test("validates Adjustment and Refund amounts, dates, reasons, methods, and original Payment ownership", async () => {
  const owner = await makeAgent();
  const account = await makePersonal(owner);
  const otherOwner = await makeAgent("Other");
  const otherAccount = await makePersonal(otherOwner);
  const property = await makeProperty(owner, account);
  const foreignProperty = await makeProperty(otherOwner, otherAccount);
  const payment = await postPayment(owner, account._id, paymentBody(property._id), "validation-parent-01");
  const foreignPayment = await postPayment(otherOwner, otherAccount._id, paymentBody(foreignProperty._id), "validation-foreign-01");
  const childPath = `/api/property-transactions/${payment.body.payment.id}/adjustments`;
  const noKey = await request(app).post(childPath).set("Authorization", `Bearer ${tokenFor(owner)}`).set("x-agent-account-id", String(account._id))
    .send({ amountCents: "1", adjustmentDate: "2027-01-16", reason: "Missing key" });
  assert.equal(noKey.status, 400);
  for (const invalidKey of ["", "        ", "\u00a0child-key-01", "child-key-€", "child\tkey-01"]) {
    assert.throws(() => normalizeIdempotencyKey(invalidKey), /Idempotency-Key/);
  }

  for (const body of [
    { amountCents: "0", adjustmentDate: "2027-01-16", reason: "Invalid zero" },
    { amountCents: "1.5", adjustmentDate: "2027-01-16", reason: "Fractional" },
    { amountCents: "-10000000000001", adjustmentDate: "2027-01-16", reason: "Over limit" },
    { amountCents: "1", adjustmentDate: "2027-02-30", reason: "Bad date" },
    { amountCents: "1", adjustmentDate: "2027-01-16", reason: "  " },
  ].entries()) {
    const [index, invalidBody] = body;
    assert.equal((await postChild(`/api/property-transactions/${payment.body.payment.id}/adjustments`, owner, account._id, invalidBody, `bad-adjustment-${index}`)).status, 400);
  }
  for (const body of [
    { amountCents: "0", refundDate: "2027-01-16", paymentMethod: "Cash", reason: "Invalid zero" },
    { amountCents: "-1", refundDate: "2027-01-16", paymentMethod: "Cash", reason: "Negative" },
    { amountCents: "1.5", refundDate: "2027-01-16", paymentMethod: "Cash", reason: "Fractional" },
    { amountCents: "1", refundDate: "2027-02-30", paymentMethod: "Cash", reason: "Bad date" },
    { amountCents: "1", refundDate: "2027-01-16", paymentMethod: "Cheque", reason: "Bad method" },
    { amountCents: "1", refundDate: "2027-01-16", paymentMethod: "Cash", reason: "  " },
  ].entries()) {
    const [index, invalidBody] = body;
    assert.equal((await postChild(`/api/property-transactions/${payment.body.payment.id}/refunds`, owner, account._id, invalidBody, `bad-refund-${index}`)).status, 400);
  }
  const foreignOriginal = await postChild(`/api/property-transactions/${foreignPayment.body.payment.id}/adjustments`, owner, account._id,
    { amountCents: "1", adjustmentDate: "2027-01-16", reason: "Foreign reference" }, "foreign-original-adj");
  assert.equal(foreignOriginal.status, 404);
  const wrongTenantDetail = await getWithContext(`/api/property-transactions/refunds/${foreignPayment.body.payment.id}`, owner, account._id);
  assert.equal(wrongTenantDetail.status, 404);

  const adjustment = await postChild(`/api/property-transactions/${payment.body.payment.id}/adjustments`, owner, account._id,
    { amountCents: "1", adjustmentDate: "2027-01-16", reason: "Direct adjustment" }, "direct-adjustment-01");
  const adjustmentAsOriginal = await postChild(`/api/property-transactions/${adjustment.body.adjustment.id}/refunds`, owner, account._id,
    { amountCents: "1", refundDate: "2027-01-17", paymentMethod: "Cash", reason: "Wrong parent type" }, "wrong-parent-refund");
  assert.equal(adjustmentAsOriginal.status, 404);
});

test("refund caps include only previous Refunds, accept partial/full remaining balance, and failed attempts leave no record", async () => {
  const owner = await makeAgent();
  const account = await makePersonal(owner);
  const property = await makeProperty(owner, account);
  const payment = await postPayment(owner, account._id, paymentBody(property._id, { amountCents: "100" }), "refund-cap-payment");
  const adjustment = await postChild(`/api/property-transactions/${payment.body.payment.id}/adjustments`, owner, account._id,
    { amountCents: "-10000", adjustmentDate: "2027-01-16", reason: "Does not affect refund cap" }, "refund-cap-adjust");
  assert.equal(adjustment.status, 201);
  const first = await postChild(`/api/property-transactions/${payment.body.payment.id}/refunds`, owner, account._id,
    { amountCents: "60", refundDate: "2027-01-17", paymentMethod: "Cash", reason: "First portion" }, "refund-cap-first");
  const remaining = await postChild(`/api/property-transactions/${payment.body.payment.id}/refunds`, owner, account._id,
    { amountCents: "40", refundDate: "2027-01-18", paymentMethod: "ZAAD", reason: "Remaining balance" }, "refund-cap-last");
  const countBeforeFailure = await PropertyTransaction.countDocuments({ accountId: account._id, recordType: "refund" });
  const over = await postChild(`/api/property-transactions/${payment.body.payment.id}/refunds`, owner, account._id,
    { amountCents: "1", refundDate: "2027-01-19", paymentMethod: "Cash", reason: "Over refund" }, "refund-cap-over");
  const countAfterFailedRefund = await PropertyTransaction.countDocuments({ accountId: account._id, recordType: "refund" });
  const fullPayment = await postPayment(owner, account._id, paymentBody(property._id, { amountCents: "25" }), "refund-full-payment");
  const fullRefund = await postChild(`/api/property-transactions/${fullPayment.body.payment.id}/refunds`, owner, account._id,
    { amountCents: "25", refundDate: "2027-01-19", paymentMethod: "eDahab", reason: "Full refund" }, "refund-full-key");
  assert.equal(first.status, 201);
  assert.equal(remaining.status, 201);
  assert.equal(over.status, 409);
  assert.equal(over.body.code, "REFUND_LIMIT_EXCEEDED");
  assert.equal(countAfterFailedRefund, countBeforeFailure);
  assert.equal(fullRefund.status, 201);
  assert.equal(await PropertyTransaction.countDocuments({ accountId: account._id, recordType: "refund" }), countBeforeFailure + 1);
});

test("refund idempotency replays, conflicts, reauthorizes, and serializes concurrent distinct refunds", async () => {
  const owner = await makeAgent();
  const account = await makePersonal(owner);
  const property = await makeProperty(owner, account);
  const payment = await postPayment(owner, account._id, paymentBody(property._id, { amountCents: "100" }), "refund-idem-payment");
  const path = `/api/property-transactions/${payment.body.payment.id}/refunds`;
  const refundBody = { amountCents: "25", refundDate: "2027-01-17", paymentMethod: "Cash", reason: "Refund portion" };
  const first = await postChild(path, owner, account._id, refundBody, "refund-idem-key-01");
  const replay = await postChild(path, owner, account._id, refundBody, " refund-idem-key-01 ");
  const conflict = await postChild(path, owner, account._id, { ...refundBody, amountCents: "26" }, "refund-idem-key-01");
  assert.equal(first.status, 201);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.refund.id, first.body.refund.id);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, "IDEMPOTENCY_KEY_REUSED");

  const { admin, account: agency } = await makeAgencyWithRoles();
  const agencyProperty = await makeProperty(admin, agency);
  const agencyPayment = await postPayment(admin, agency._id, paymentBody(agencyProperty._id), "revoked-refund-pay");
  const agencyPath = `/api/property-transactions/${agencyPayment.body.payment.id}/refunds`;
  const agencyBody = { ...refundBody, amountCents: "1" };
  await postChild(agencyPath, admin, agency._id, agencyBody, "revoked-refund-key");
  await AccountMembership.updateOne({ accountId: agency._id, userId: admin._id }, { $set: { status: "revoked", revokedAt: new Date() } });
  const revokedReplay = await postChild(agencyPath, admin, agency._id, agencyBody, "revoked-refund-key");
  assert.equal(revokedReplay.status, 403);

  const concurrentPayment = await postPayment(owner, account._id, paymentBody(property._id, { amountCents: "100" }), "refund-concurrency-pay");
  const concurrentPath = `/api/property-transactions/${concurrentPayment.body.payment.id}/refunds`;
  const concurrentBody = { amountCents: "60", refundDate: "2027-01-18", paymentMethod: "Cash", reason: "Concurrent refund" };
  const concurrent = await Promise.all([
    postChild(concurrentPath, owner, account._id, concurrentBody, "refund-concurrent-a"),
    postChild(concurrentPath, owner, account._id, concurrentBody, "refund-concurrent-b"),
  ]);
  assert.deepEqual(concurrent.map((response) => response.status).sort(), [201, 409]);
  assert.equal(concurrent.filter((response) => response.status === 201).length, 1);
  assert.equal(concurrent.filter((response) => response.status === 409).length, 1);
  assert.equal(concurrent.find((response) => response.status === 409).body.code, "REFUND_LIMIT_EXCEEDED");
  const persistedRefundCount = await PropertyTransaction.countDocuments({
    accountId: account._id,
    originalPaymentId: new mongoose.Types.ObjectId(concurrentPayment.body.payment.id),
    recordType: "refund",
  });
  assert.equal(persistedRefundCount, 1);
  const [refundTotal] = await PropertyTransaction.aggregate([
    { $match: { accountId: account._id, originalPaymentId: new mongoose.Types.ObjectId(concurrentPayment.body.payment.id), recordType: "refund" } },
    { $group: { _id: null, totalCents: { $sum: "$amountCents" } } },
  ]);
  const { serializeFinancialCents } = require("../utils/financialSerialization");
  assert.equal(serializeFinancialCents(refundTotal.totalCents), "60");

  const duplicatePayment = await postPayment(owner, account._id, paymentBody(property._id, { amountCents: "100" }), "refund-duplicate-parent");
  const duplicatePath = `/api/property-transactions/${duplicatePayment.body.payment.id}/refunds`;
  const duplicateBody = { amountCents: "10", refundDate: "2027-01-20", paymentMethod: "Cash", reason: "Concurrent retry" };
  const duplicateResponses = await Promise.all([
    postChild(duplicatePath, owner, account._id, duplicateBody, "refund-concurrent-same"),
    postChild(duplicatePath, owner, account._id, duplicateBody, "refund-concurrent-same"),
  ]);
  assert.deepEqual(duplicateResponses.map((response) => response.status).sort(), [200, 201]);
  assert.equal(new Set(duplicateResponses.map((response) => response.body.refund.id)).size, 1);
});

test("Adjustment and Refund history is account-scoped, paginated, and immutable", async () => {
  const owner = await makeAgent();
  const account = await makePersonal(owner);
  const property = await makeProperty(owner, account);
  const payment = await postPayment(owner, account._id, paymentBody(property._id), "related-records-pay");
  const adjustment = await postChild(`/api/property-transactions/${payment.body.payment.id}/adjustments`, owner, account._id,
    { amountCents: "5", adjustmentDate: "2027-01-16", reason: "Related adjustment" }, "related-records-adj");
  const refund = await postChild(`/api/property-transactions/${payment.body.payment.id}/refunds`, owner, account._id,
    { amountCents: "5", refundDate: "2027-01-17", paymentMethod: "Cash", reason: "Related refund" }, "related-records-refund");
  const related = await getWithContext(`/api/property-transactions/${payment.body.payment.id}/adjustments-refunds?limit=1&page=1`, owner, account._id);
  assert.equal(related.status, 200);
  assert.equal(related.body.pagination.total, 2);
  assert.equal(related.body.records.length, 1);
  const update = await request(app).patch(`/api/property-transactions/adjustments/${adjustment.body.adjustment.id}`).set("Authorization", `Bearer ${tokenFor(owner)}`).set("x-agent-account-id", String(account._id)).send({ amountCents: "9" });
  const remove = await request(app).delete(`/api/property-transactions/refunds/${refund.body.refund.id}`).set("Authorization", `Bearer ${tokenFor(owner)}`).set("x-agent-account-id", String(account._id));
  assert.equal(update.status, 404);
  assert.equal(remove.status, 404);
});
