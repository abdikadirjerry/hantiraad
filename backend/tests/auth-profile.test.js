const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const request = require("supertest");
const { MongoMemoryServer } = require("mongodb-memory-server");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "hantiraad-isolated-automated-test-secret-2026";

const { app } = require("../server");
const User = require("../models/User");

let mongoServer;
let user;
let token;

const createToken = (account) =>
  jwt.sign(
    {
      id: account._id.toString(),
      tokenVersion: account.tokenVersion ?? 0,
    },
    process.env.JWT_SECRET,
    { expiresIn: "1h" },
  );

const createUser = async () => {
  return User.create({
    name: "Test Customer",
    email: "customer@example.com",
    phone: "+252610000000",
    password: await bcrypt.hash("OriginalPassword123", 12),
    role: "user",
  });
};

before(async () => {
  mongoServer = await MongoMemoryServer.create();

  await mongoose.connect(mongoServer.getUri(), {
    dbName: "hantiraad_auth_profile_tests",
  });
});

beforeEach(async () => {
  await User.deleteMany({});

  user = await createUser();
  token = createToken(user);
});

after(async () => {
  await mongoose.disconnect();

  if (mongoServer) {
    await mongoServer.stop();
  }
});

const authenticatedRequest = (method, path, authToken = token) => {
  let req = request(app)[method](path);

  if (authToken) {
    req = req.set("Authorization", `Bearer ${authToken}`);
  }

  return req;
};

test("GET /me returns the authenticated user's safe profile", async () => {
  const response = await authenticatedRequest("get", "/api/auth/me");

  assert.equal(response.status, 200);
  assert.equal(response.body.name, user.name);
  assert.equal(response.body.email, user.email);
  assert.equal(response.body.role, "user");
  assert.equal(response.body.password, undefined);
  assert.equal(response.body.token, undefined);
});

test("GET /me rejects unauthenticated requests", async () => {
  const response = await authenticatedRequest("get", "/api/auth/me", null);

  assert.equal(response.status, 401);
});

test("PUT /me updates the user's name and phone", async () => {
  const response = await authenticatedRequest("put", "/api/auth/me").send({
    name: "Updated Customer",
    phone: "+252612345678",
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.user.name, "Updated Customer");
  assert.equal(response.body.user.phone, "+252612345678");

  const savedUser = await User.findById(user._id);

  assert.equal(savedUser.name, "Updated Customer");
  assert.equal(savedUser.phone, "+252612345678");
});

test("PUT /me rejects invalid names", async () => {
  const response = await authenticatedRequest("put", "/api/auth/me").send({
    name: "AB",
  });

  assert.equal(response.status, 400);
});

test("PUT /me rejects invalid phone numbers", async () => {
  const response = await authenticatedRequest("put", "/api/auth/me").send({
    phone: "123",
  });

  assert.equal(response.status, 400);
});

test("PUT /me prevents changing email or role", async () => {
  const response = await authenticatedRequest("put", "/api/auth/me").send({
    email: "attacker@example.com",
    role: "admin",
  });

  assert.equal(response.status, 400);

  const savedUser = await User.findById(user._id);

  assert.equal(savedUser.email, "customer@example.com");
  assert.equal(savedUser.role, "user");
});

test("PUT /me rejects empty profile updates", async () => {
  const response = await authenticatedRequest("put", "/api/auth/me").send({});

  assert.equal(response.status, 400);
});

test("password change rejects an incorrect current password", async () => {
  const response = await authenticatedRequest(
    "patch",
    "/api/auth/me/password",
  ).send({
    currentPassword: "WrongPassword123",
    newPassword: "NewPassword123",
  });

  assert.equal(response.status, 400);

  const savedUser = await User.findById(user._id).select("+password");

  assert.equal(
    await bcrypt.compare("OriginalPassword123", savedUser.password),
    true,
  );
});

test("password change rejects passwords shorter than 8 characters", async () => {
  const response = await authenticatedRequest(
    "patch",
    "/api/auth/me/password",
  ).send({
    currentPassword: "OriginalPassword123",
    newPassword: "Short1",
  });

  assert.equal(response.status, 400);
});

test("password change rejects the current password as the new password", async () => {
  const response = await authenticatedRequest(
    "patch",
    "/api/auth/me/password",
  ).send({
    currentPassword: "OriginalPassword123",
    newPassword: "OriginalPassword123",
  });

  assert.equal(response.status, 400);
});

test("password change updates the hash and invalidates the old token", async () => {
  const response = await authenticatedRequest(
    "patch",
    "/api/auth/me/password",
  ).send({
    currentPassword: "OriginalPassword123",
    newPassword: "NewSecurePassword123",
  });

  assert.equal(response.status, 200);

  const savedUser = await User.findById(user._id).select("+password");

  assert.equal(savedUser.tokenVersion, 1);

  assert.equal(
    await bcrypt.compare("NewSecurePassword123", savedUser.password),
    true,
  );

  const oldTokenResponse = await authenticatedRequest(
    "get",
    "/api/auth/me",
    token,
  );

  assert.equal(oldTokenResponse.status, 401);

  const loginResponse = await request(app).post("/api/auth/login").send({
    email: user.email,
    password: "NewSecurePassword123",
  });

  assert.equal(loginResponse.status, 200);
  assert.ok(loginResponse.body.token);
});

test("logout invalidates existing tokens", async () => {
  const response = await authenticatedRequest("post", "/api/auth/logout");

  assert.equal(response.status, 200);

  const savedUser = await User.findById(user._id);

  assert.equal(savedUser.tokenVersion, 1);

  const oldTokenResponse = await authenticatedRequest(
    "get",
    "/api/auth/me",
    token,
  );

  assert.equal(oldTokenResponse.status, 401);
});

test("logout rejects unauthenticated requests", async () => {
  const response = await authenticatedRequest(
    "post",
    "/api/auth/logout",
    null,
  );

  assert.equal(response.status, 401);
});

test("old tokens without tokenVersion remain compatible with existing accounts", async () => {
  const legacyToken = jwt.sign(
    { id: user._id.toString() },
    process.env.JWT_SECRET,
    { expiresIn: "1h" },
  );

  const response = await authenticatedRequest(
    "get",
    "/api/auth/me",
    legacyToken,
  );

  assert.equal(response.status, 200);
});
