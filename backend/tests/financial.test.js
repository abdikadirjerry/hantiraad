const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "hantiraad-isolated-automated-test-secret-2026";

const { app } = require("../server");
const User = require("../models/User");
const Property = require("../models/Property");
const FinancialTransaction = require("../models/FinancialTransaction");

let mongoServer;
let admin;
let customer;

const createToken = (user) =>
  jwt.sign({ id: user._id.toString() }, process.env.JWT_SECRET, {
    expiresIn: "1h",
  });

const createUser = (overrides = {}) =>
  User.create({
    name: "Financial Test User",
    email: `financial-${new mongoose.Types.ObjectId()}@example.com`,
    phone: "+252610000000",
    password: "test-password-not-used-for-login",
    role: "user",
    isActive: true,
    ...overrides,
  });

const createTransaction = async (overrides = {}) =>
  FinancialTransaction.create({
    type: "platform_commission",
    amount: 100,
    description: "Verified platform commission test.",
    paymentDate: new Date("2026-01-15T10:00:00.000Z"),
    recordedBy: admin._id,
    ...overrides,
  });

const adminRequest = () => {
  const token = createToken(admin);
  const authorization = `Bearer ${token}`;

  return {
    get: (url) => request(app).get(url).set("Authorization", authorization),
    post: (url) => request(app).post(url).set("Authorization", authorization),
    patch: (url) => request(app).patch(url).set("Authorization", authorization),
  };
};

before(async () => {
  mongoServer = await MongoMemoryReplSet.create({
    replSet: {
      count: 1,
      storageEngine: "wiredTiger",
    },
  });

  await mongoose.connect(mongoServer.getUri(), {
    dbName: "hantiraad_financial_tests",
  });
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Property.deleteMany({}),
    FinancialTransaction.deleteMany({}),
  ]);

  admin = await createUser({
    name: "Test Administrator",
    role: "admin",
  });

  customer = await createUser({
    name: "Test Customer",
    role: "user",
  });
});

after(async () => {
  await mongoose.disconnect();

  if (mongoServer) {
    await mongoServer.stop();
  }
});

test("rejects financial summary without authentication", async () => {
  const response = await request(app).get("/api/financial/summary");

  assert.equal(response.status, 401);
});

test("prevents non-admin users from accessing financial records", async () => {
  const response = await request(app)
    .get("/api/financial/summary")
    .set("Authorization", `Bearer ${createToken(customer)}`);

  assert.equal(response.status, 403);
});

test("allows an administrator to create a pending transaction", async () => {
  const response = await adminRequest()
    .post("/api/financial/transactions")
    .send({
      type: "platform_commission",
      amount: 125.5,
      description: "Commission received from a property transaction.",
      reference: "COM-TEST-001",
    });

  assert.equal(response.status, 201);
  assert.equal(response.body.transaction.status, "pending");
  assert.equal(response.body.transaction.amount, 125.5);
  assert.equal(response.body.transaction.currency, "USD");
  assert.equal(
    response.body.transaction.recordedBy.toString(),
    admin._id.toString(),
  );

  assert.equal(await FinancialTransaction.countDocuments(), 1);
});

test("rejects invalid transaction types", async () => {
  const response = await adminRequest()
    .post("/api/financial/transactions")
    .send({
      type: "unknown_payment",
      amount: 100,
      description: "Invalid transaction test.",
    });

  assert.equal(response.status, 400);
  assert.equal(await FinancialTransaction.countDocuments(), 0);
});

test("rejects zero and negative transaction amounts", async () => {
  for (const amount of [0, -10]) {
    const response = await adminRequest()
      .post("/api/financial/transactions")
      .send({
        type: "subscription",
        amount,
        description: "Invalid amount test.",
      });

    assert.equal(response.status, 400);
  }

  assert.equal(await FinancialTransaction.countDocuments(), 0);
});

test("rejects transaction amounts with more than two decimal places", async () => {
  const response = await adminRequest()
    .post("/api/financial/transactions")
    .send({
      type: "service_fee",
      amount: 10.123,
      description: "Invalid decimal precision test.",
    });

  assert.equal(response.status, 400);
});

test("rejects refunds without an original transaction", async () => {
  const response = await adminRequest()
    .post("/api/financial/transactions")
    .send({
      type: "refund",
      amount: 50,
      description: "Refund without original transaction.",
    });

  assert.equal(response.status, 400);
});

test("rejects a refund larger than its original verified transaction", async () => {
  const original = await createTransaction({
    status: "verified",
    verifiedBy: admin._id,
    verifiedAt: new Date(),
  });

  const response = await adminRequest()
    .post("/api/financial/transactions")
    .send({
      type: "refund",
      amount: 150,
      originalTransaction: original._id.toString(),
      description: "Refund exceeds original commission.",
    });

  assert.equal(response.status, 400);
});

test("allows an administrator to verify a pending transaction", async () => {
  const transaction = await createTransaction({
    status: "pending",
  });

  const response = await adminRequest().patch(
    `/api/financial/transactions/${transaction._id}/verify`,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.transaction.status, "verified");
  assert.equal(
    response.body.transaction.verifiedBy.toString(),
    admin._id.toString(),
  );
  assert.ok(response.body.transaction.verifiedAt);

  const saved = await FinancialTransaction.findById(transaction._id);

  assert.equal(saved.status, "verified");
});

test("does not allow a verified transaction to be verified again", async () => {
  const transaction = await createTransaction({
    status: "verified",
    verifiedBy: admin._id,
    verifiedAt: new Date(),
  });

  const response = await adminRequest().patch(
    `/api/financial/transactions/${transaction._id}/verify`,
  );

  assert.equal(response.status, 404);
});

test("allows an administrator to reject a pending transaction", async () => {
  const transaction = await createTransaction();

  const response = await adminRequest()
    .patch(`/api/financial/transactions/${transaction._id}/reject`)
    .send({
      reason: "Supporting payment evidence was not provided.",
    });

  assert.equal(response.status, 200);
  assert.equal(response.body.transaction.status, "rejected");
  assert.equal(
    response.body.transaction.rejectionReason,
    "Supporting payment evidence was not provided.",
  );
});

test("requires a rejection reason", async () => {
  const transaction = await createTransaction();

  const response = await adminRequest()
    .patch(`/api/financial/transactions/${transaction._id}/reject`)
    .send({
      reason: " ",
    });

  assert.equal(response.status, 400);
});

test("does not count pending transactions as platform revenue", async () => {
  await createTransaction({
    type: "platform_commission",
    amount: 500,
    status: "pending",
  });

  const response = await adminRequest().get("/api/financial/summary");

  assert.equal(response.status, 200);
  assert.equal(response.body.revenue.grossPlatformRevenue, 0);
  assert.equal(response.body.revenue.netPlatformRevenue, 0);
  assert.equal(response.body.transactions.pending, 1);
});

test("counts only verified platform revenue types", async () => {
  await createTransaction({
    type: "platform_commission",
    amount: 100,
    status: "verified",
    verifiedBy: admin._id,
    verifiedAt: new Date(),
  });

  await createTransaction({
    type: "subscription",
    amount: 50,
    status: "verified",
    verifiedBy: admin._id,
    verifiedAt: new Date(),
  });

  await createTransaction({
    type: "buyer_payment",
    amount: 1000,
    status: "verified",
    verifiedBy: admin._id,
    verifiedAt: new Date(),
  });

  await createTransaction({
    type: "seller_payout",
    amount: 700,
    status: "verified",
    verifiedBy: admin._id,
    verifiedAt: new Date(),
  });

  const response = await adminRequest().get("/api/financial/summary");

  assert.equal(response.status, 200);
  assert.equal(response.body.revenue.commission, 100);
  assert.equal(response.body.revenue.subscriptions, 50);
  assert.equal(response.body.revenue.grossPlatformRevenue, 150);
  assert.equal(response.body.payments.buyerPayments, 1000);
  assert.equal(response.body.payments.sellerPayouts, 700);
});

test("subtracts verified refunds from net platform revenue", async () => {
  const original = await createTransaction({
    type: "platform_commission",
    amount: 100,
    status: "verified",
    verifiedBy: admin._id,
    verifiedAt: new Date(),
  });

  await createTransaction({
    type: "refund",
    amount: 25,
    originalTransaction: original._id,
    status: "verified",
    verifiedBy: admin._id,
    verifiedAt: new Date(),
  });

  const response = await adminRequest().get("/api/financial/summary");

  assert.equal(response.status, 200);
  assert.equal(response.body.revenue.grossPlatformRevenue, 100);
  assert.equal(response.body.revenue.verifiedRefunds, 25);
  assert.equal(response.body.revenue.netPlatformRevenue, 75);
});

test("rejects invalid financial date filters", async () => {
  const response = await adminRequest().get(
    "/api/financial/summary?from=invalid-date",
  );

  assert.equal(response.status, 400);
});

test("lists transactions with pagination", async () => {
  await createTransaction();
  await createTransaction({
    type: "subscription",
    amount: 50,
  });

  const response = await adminRequest().get(
    "/api/financial/transactions?page=1&limit=1",
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.transactions.length, 1);
  assert.equal(response.body.pagination.total, 2);
  assert.equal(response.body.pagination.totalPages, 2);
});

test("exports transactions as CSV", async () => {
  await createTransaction();

  const response = await adminRequest().get("/api/financial/export");

  assert.equal(response.status, 200);
  assert.match(response.headers["content-type"], /text\/csv/);
  assert.match(response.text, /platform_commission/);
  assert.match(response.text, /USD/);
});

test("neutralizes CSV formula injection in exported transactions", async () => {
  const formulaPayer = await createUser({
    name: '=HYPERLINK("https://evil.example","Click")',
  });

  await createTransaction({
    payer: formulaPayer._id,
    reference: "+1+1",
    description: '-2+3; @SUM(A1:A2) "quoted"',
  });

  // Insert raw records bypassing Mongoose `trim: true` so leading control
  // characters, newlines, NBSP, and spaces are verified end-to-end.
  await FinancialTransaction.collection.insertMany([
    {
      type: "platform_commission",
      amount: 100,
      currency: "USD",
      status: "pending",
      paymentDate: new Date("2026-01-15T10:00:00.000Z"),
      recordedBy: admin._id,
      reference: "\t=cmd|'/C calc'!A0",
      description: "   @cmd|'/C calc'!A0",
    },
    {
      type: "platform_commission",
      amount: 100,
      currency: "USD",
      status: "pending",
      paymentDate: new Date("2026-01-15T10:00:00.000Z"),
      recordedBy: admin._id,
      reference: "\r=1+1",
      description: "Normal rent payment - January",
    },
    {
      type: "platform_commission",
      amount: 100,
      currency: "USD",
      status: "pending",
      paymentDate: new Date("2026-01-15T10:00:00.000Z"),
      recordedBy: admin._id,
      reference: "\n=1+1",
      description: "\v=1+1",
    },
    {
      type: "platform_commission",
      amount: 100,
      currency: "USD",
      status: "pending",
      paymentDate: new Date("2026-01-15T10:00:00.000Z"),
      recordedBy: admin._id,
      reference: "\f=1+1",
      description: "\u00a0=1+1",
    },
    {
      type: "platform_commission",
      amount: 100,
      currency: "USD",
      status: "pending",
      paymentDate: new Date("2026-01-15T10:00:00.000Z"),
      recordedBy: admin._id,
      reference: "\u0000=1+1",
      description: "\t =1+1",
    },
    {
      type: "platform_commission",
      amount: 100,
      currency: "USD",
      status: "pending",
      paymentDate: new Date("2026-01-15T10:00:00.000Z"),
      recordedBy: admin._id,
      reference: "\nleading-newline",
      description: "Clean printable description",
    },
  ]);

  const response = await adminRequest().get("/api/financial/export");

  assert.equal(response.status, 200);
  assert.match(response.headers["content-type"], /text\/csv/);

  // Leading formula triggers and control characters must be prefixed with `'`.
  assert.ok(
    response.text.includes('"\'=HYPERLINK(""https://evil.example"",""Click"")"'),
    "Expected payer name formula to be neutralized.",
  );
  assert.ok(
    response.text.includes('"\'+1+1"'),
    "Expected leading + formula to be neutralized.",
  );
  assert.ok(
    response.text.includes('"\'-2+3; @SUM(A1:A2) ""quoted"""'),
    "Expected leading - formula and inner quotes to be neutralized.",
  );
  assert.ok(
    response.text.includes('"\'\t=cmd|\'/C calc\'!A0"'),
    "Expected leading tab formula to be neutralized.",
  );
  assert.ok(
    response.text.includes('"\'   @cmd|\'/C calc\'!A0"'),
    "Expected leading whitespace + @ formula to be neutralized.",
  );
  assert.ok(
    response.text.includes('"\'\r=1+1"'),
    "Expected leading CR formula to be neutralized.",
  );
  assert.ok(
    response.text.includes('"\'\n=1+1"'),
    "Expected leading LF formula to be neutralized.",
  );
  assert.ok(
    response.text.includes('"\'\v=1+1"'),
    "Expected leading vertical tab formula to be neutralized.",
  );
  assert.ok(
    response.text.includes('"\'\f=1+1"'),
    "Expected leading form feed formula to be neutralized.",
  );
  assert.ok(
    response.text.includes('"\'\u00a0=1+1"'),
    "Expected leading non-breaking space + formula to be neutralized.",
  );
  assert.ok(
    response.text.includes('"\'\u0000=1+1"'),
    "Expected leading NUL + formula to be neutralized.",
  );
  assert.ok(
    response.text.includes('"\'\t =1+1"'),
    "Expected leading tab + space + formula to be neutralized.",
  );
  assert.ok(
    response.text.includes('"\'\nleading-newline"'),
    "Expected leading newline control character to be neutralized.",
  );
  // Benign printable values must remain untouched.
  assert.ok(
    response.text.includes('"Normal rent payment - January"'),
    "Expected benign inner hyphen to remain untouched.",
  );
  assert.ok(
    response.text.includes('"Clean printable description"'),
    "Expected clean description to remain untouched.",
  );
});

test("exports headers-only CSV when no transactions match", async () => {
  const response = await adminRequest().get("/api/financial/export");

  assert.equal(response.status, 200);
  assert.match(response.headers["content-type"], /text\/csv/);

  const lines = response.text.replace(/^\uFEFF/, "").trim().split("\n");
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^"Date","Type","Amount"/);
});

test("exports exactly 10,000 matching transactions completely", async () => {
  const records = Array.from({ length: 10000 }, (_, index) => ({
    type: "platform_commission", amount: 1, currency: "USD", status: "pending",
    paymentDate: new Date("2026-01-15T10:00:00.000Z"), recordedBy: admin._id,
    reference: `EXPORT-${index}`,
  }));
  await FinancialTransaction.collection.insertMany(records, { ordered: false });
  const response = await adminRequest().get("/api/financial/export");
  assert.equal(response.status, 200);
  assert.ok(response.text.includes("EXPORT-0"));
  assert.ok(response.text.includes("EXPORT-9999"));
});

test("rejects exports above 10,000 records without returning a partial CSV", async () => {
  const records = Array.from({ length: 10001 }, (_, index) => ({
    type: "platform_commission", amount: 1, currency: "USD", status: "pending",
    paymentDate: new Date("2026-01-15T10:00:00.000Z"), recordedBy: admin._id,
    reference: `OVERFLOW-${index}`,
  }));
  await FinancialTransaction.collection.insertMany(records, { ordered: false });
  const response = await adminRequest().get("/api/financial/export");
  assert.equal(response.status, 400);
  assert.equal(response.body.code, "EXPORT_LIMIT_EXCEEDED");
  assert.match(response.body.message, /narrow the filters or date range/i);
  assert.doesNotMatch(response.headers["content-type"] || "", /text\/csv/);
});

test("returns the normal query error response when export count fails", async () => {
  const originalCount = FinancialTransaction.countDocuments;
  FinancialTransaction.countDocuments = () => Promise.reject(new Error("count query failed"));
  try {
    const response = await adminRequest().get("/api/financial/export");
    assert.equal(response.status, 500);
  } finally {
    FinancialTransaction.countDocuments = originalCount;
  }
});

test("filters exported CSV transactions by date range", async () => {
  await createTransaction({
    paymentDate: new Date("2026-01-10T10:00:00.000Z"),
    reference: "IN-RANGE-REF",
    description: "January in-range payment",
  });

  await createTransaction({
    paymentDate: new Date("2026-03-10T10:00:00.000Z"),
    reference: "OUT-RANGE-REF",
    description: "March out-of-range payment",
  });

  const response = await adminRequest().get(
    "/api/financial/export?from=2026-01-01&to=2026-01-31",
  );

  assert.equal(response.status, 200);
  assert.ok(response.text.includes("IN-RANGE-REF"));
  assert.ok(!response.text.includes("OUT-RANGE-REF"));
});

test("rejects unauthenticated and non-admin CSV export requests", async () => {
  const unauthResponse = await request(app).get("/api/financial/export");
  assert.equal(unauthResponse.status, 401);

  const userResponse = await request(app)
    .get("/api/financial/export")
    .set("Authorization", `Bearer ${createToken(customer)}`);
  assert.equal(userResponse.status, 403);
});

// Concurrent refund verification must never exceed the original amount.
test("prevents concurrent refunds from exceeding the original transaction amount", async () => {
  const original = await createTransaction({
    type: "platform_commission",
    amount: 100,
    status: "verified",
    verifiedBy: admin._id,
    verifiedAt: new Date(),
  });

  const refundA = await createTransaction({
    type: "refund",
    amount: 70,
    originalTransaction: original._id,
    status: "pending",
    description: "First concurrent refund test.",
  });

  const refundB = await createTransaction({
    type: "refund",
    amount: 70,
    originalTransaction: original._id,
    status: "pending",
    description: "Second concurrent refund test.",
  });

  const adminApi = adminRequest();

  const responses = await Promise.all([
    adminApi.patch(`/api/financial/transactions/${refundA._id}/verify`),
    adminApi.patch(`/api/financial/transactions/${refundB._id}/verify`),
  ]);

  const successfulResponses = responses.filter(
    (response) => response.status === 200,
  );

  const rejectedResponses = responses.filter(
    (response) => response.status === 400,
  );

  assert.equal(
    successfulResponses.length,
    1,
    "Exactly one concurrent refund should be verified.",
  );

  assert.equal(
    rejectedResponses.length,
    1,
    "The other refund should be rejected because it exceeds the remaining balance.",
  );

  const savedRefunds = await FinancialTransaction.find({
    originalTransaction: original._id,
    type: "refund",
  });

  const verifiedRefunds = savedRefunds.filter(
    (refund) => refund.status === "verified",
  );

  const pendingRefunds = savedRefunds.filter(
    (refund) => refund.status === "pending",
  );

  const verifiedTotal = verifiedRefunds.reduce(
    (total, refund) => total + refund.amount,
    0,
  );

  assert.equal(verifiedRefunds.length, 1);
  assert.equal(pendingRefunds.length, 1);
  assert.equal(verifiedTotal, 70);
  assert.ok(
    verifiedTotal <= 100,
    "Verified refunds must never exceed the original transaction amount.",
  );
});
