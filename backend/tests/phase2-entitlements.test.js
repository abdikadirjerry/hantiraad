const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const { Writable } = require("node:stream");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "hantiraad-phase2-entitlements-test-secret-2026";
process.env.MOCK_SUBSCRIPTIONS_ENABLED = "true";

const { app } = require("../server");
const User = require("../models/User");
const Property = require("../models/Property");
const AgentAccount = require("../models/AgentAccount");
const AgentSubscription = require("../models/AgentSubscription");
const AccountMembership = require("../models/AccountMembership");
const SubscriptionPayment = require("../models/SubscriptionPayment");
const FeaturedCreditLedger = require("../models/FeaturedCreditLedger");
const CloudinaryCleanup = require("../models/CloudinaryCleanup");
const Inquiry = require("../models/Inquiry");
const { cloudinary } = require("../config/cloudinary");
const { processMockPayment, consumeFeaturedCredit } = require("../services/subscriptionService");
const { reconcileExpiredSubscriptions } = require("../services/subscriptionExpiryWorker");
const { reconcileAccountVisibility, ENTITLEMENT_HIDDEN_REASON_PLAN_LIMIT } = require("../services/entitlementService");
const { getGraceEnd } = require("../utils/subscriptionBilling");

let mongo;
let uploadSeq = 0;

const tokenFor = (user) =>
  jwt.sign({ id: String(user._id), tokenVersion: user.tokenVersion ?? 0 }, process.env.JWT_SECRET, { expiresIn: "1h" });

const jpg = Buffer.from([0xff, 0xd8, 0xff, 0x00]);
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.from("00000000")]);
const pdf = Buffer.from("%PDF-1.7\nprivate-document");

const baseFields = (overrides = {}) => ({
  title: "Phase 2 Test Property",
  description: "A comfortable test property with enough description characters for validation.",
  price: "85000",
  listingType: "sale",
  propertyCategory: "house",
  location: JSON.stringify({ district: "Hodan", landmark: "Main Road" }),
  specifications: JSON.stringify({ bedrooms: 3, bathrooms: 2, areaSize: "180 sqm" }),
  ...overrides,
});

const makeUser = (role = "agent", overrides = {}) =>
  User.create({
    name: `Phase2 ${role}`,
    email: `${role}-${new mongoose.Types.ObjectId()}@example.com`,
    phone: "+252610000999",
    password: "not-used-password-hash",
    role,
    isActive: true,
    ...(role === "agent" ? { agentApprovalStatus: "approved" } : {}),
    ...overrides,
  });

const makeAccountWithPlan = async (ownerUser, planCode = "free", { type = "personal", periodStartAt, periodEndAt, graceEndsAt, status, cancelAtPeriodEnd = false } = {}) => {
  const account = await AgentAccount.create({
    type,
    ownerUserId: ownerUser._id,
    name: type === "agency" ? "Phase 2 Agency" : "",
    status: "active",
  });
  const now = new Date();
  const start = periodStartAt || new Date(now.getTime() - 24 * 3600 * 1000);
  const end = periodEndAt || new Date(now.getTime() + 29 * 24 * 3600 * 1000);
  const grace = graceEndsAt || getGraceEnd(end);
  const subscription = await AgentSubscription.create({
    accountId: account._id,
    planCode,
    planVersion: 1,
    status: status || (planCode === "free" ? "free" : "active"),
    periodStartAt: planCode === "free" ? null : start,
    periodEndAt: planCode === "free" ? null : end,
    graceEndsAt: planCode === "free" ? null : grace,
    billingAnchorDay: planCode === "free" ? null : start.getUTCDate(),
    cancelAtPeriodEnd,
  });
  if (type === "agency") {
    await AccountMembership.create({
      accountId: account._id,
      userId: ownerUser._id,
      normalizedEmail: ownerUser.email.toLowerCase(),
      role: "owner",
      status: "active",
      invitedBy: ownerUser._id,
      acceptedAt: now,
    });
  }
  return { account, subscription };
};

const makePropertyDoc = (agentUser, account, overrides = {}) => {
  const imageCount = overrides.images ? overrides.images.length : 1;
  const images = overrides.images || Array.from({ length: imageCount }, (_, i) => `https://images.example/p-${i}.jpg`);
  const imagePublicIds = overrides.imagePublicIds || images.map((_, i) => `hantiraad_properties/p-${new mongoose.Types.ObjectId()}-${i}`);
  return Property.create({
    title: "Seeded Entitlement Listing",
    description: "A valid seeded listing for entitlement enforcement verification tests.",
    price: 75000,
    listingType: "sale",
    propertyCategory: "house",
    location: { district: "Hodan", landmark: "Central Road" },
    specifications: { bedrooms: 3, bathrooms: 2, areaSize: "160 sqm" },
    images,
    imagePublicIds,
    agent: agentUser._id,
    ...(account ? { accountId: account._id } : {}),
    status: "approved",
    availability: "available",
    ...overrides,
  });
};

const postCreate = (user, { accountId = null, fields = {}, imageCount = 1, video = false, docCount = 0 } = {}) => {
  let req = request(app).post("/api/properties").set("Authorization", `Bearer ${tokenFor(user)}`);
  if (accountId) req = req.set("x-agent-account-id", String(accountId));
  for (const [k, v] of Object.entries(baseFields(fields))) req = req.field(k, v);
  for (let i = 0; i < imageCount; i += 1) {
    req = req.attach("images", jpg, { filename: `img-${i}.jpg`, contentType: "image/jpeg" });
  }
  for (let i = 0; i < docCount; i += 1) {
    req = req.attach("documents", pdf, { filename: `doc-${i}.pdf`, contentType: "application/pdf" });
  }
  if (video) {
    req = req.attach("video", mp4, { filename: "tour.mp4", contentType: "video/mp4" });
  }
  return req;
};

cloudinary.uploader.upload_stream = (options, callback) =>
  new Writable({
    write(_chunk, _enc, done) { done(); },
    final(done) {
      done();
      uploadSeq += 1;
      callback(null, {
        public_id: options.public_id || `hantiraad_properties/p2-${uploadSeq}`,
        secure_url: `https://images.example/p2-${uploadSeq}.jpg`,
      });
    },
  });
cloudinary.uploader.destroy = async () => ({ result: "ok" });
cloudinary.utils.private_download_url = (storageId, extension) =>
  `https://cloudinary.example/signed/${encodeURIComponent(storageId)}.${extension}`;

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(mongo.getUri(), { dbName: "hantiraad_phase2_entitlements" });
});

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  uploadSeq = 0;
  await Promise.all([
    User.deleteMany({}),
    Property.deleteMany({}),
    AgentAccount.deleteMany({}),
    AgentSubscription.deleteMany({}),
    AccountMembership.deleteMany({}),
    CloudinaryCleanup.deleteMany({}),
    Inquiry.deleteMany({}),
  ]);
  await Promise.all([
    SubscriptionPayment.collection.deleteMany({}),
    FeaturedCreditLedger.collection.deleteMany({}),
  ]);
});

// ---------------------------------------------------------------------------
// A. ACTIVE LISTING QUOTAS
// ---------------------------------------------------------------------------

test("Free allows exactly 3 active listings (pending counts) and rejects the 4th", async () => {
  const agent = await makeUser("agent");
  const { account } = await makeAccountWithPlan(agent, "free");

  for (let i = 0; i < 3; i += 1) {
    const res = await postCreate(agent, { fields: { title: `Free Listing ${i + 1}` } });
    assert.equal(res.status, 201);
  }
  assert.equal(await Property.countDocuments({ accountId: account._id, status: "pending", availability: "available" }), 3);

  const fourth = await postCreate(agent, { fields: { title: "Free Listing 4" } });
  assert.equal(fourth.status, 409);
  assert.equal(fourth.body.code, "LISTING_LIMIT_REACHED");
  assert.equal(fourth.body.details.limit, 3);
  assert.equal(await Property.countDocuments({ accountId: account._id }), 3);
  // Uploaded assets for rejected creation must be queued for cleanup.
  assert.equal(await CloudinaryCleanup.countDocuments({}), 0); // failed fast before upload
});

test("rejected, sold, and rented listings do not consume active quota", async () => {
  const agent = await makeUser("agent");
  const { account } = await makeAccountWithPlan(agent, "free");

  await makePropertyDoc(agent, account, { status: "rejected", availability: "available" });
  await makePropertyDoc(agent, account, { status: "approved", availability: "sold", listingType: "sale" });
  await makePropertyDoc(agent, account, { status: "approved", availability: "rented", listingType: "rent" });

  for (let i = 0; i < 3; i += 1) {
    const res = await postCreate(agent, { fields: { title: `Active Free ${i + 1}` } });
    assert.equal(res.status, 201);
  }

  const fourth = await postCreate(agent, { fields: { title: "Active Free 4" } });
  assert.equal(fourth.status, 409);
  assert.equal(fourth.body.code, "LISTING_LIMIT_REACHED");
});

test("Pro allows exactly 20 active listings and rejects the 21st", async () => {
  const agent = await makeUser("agent");
  const { account } = await makeAccountWithPlan(agent, "pro");

  await Promise.all(
    Array.from({ length: 19 }, (_, i) => makePropertyDoc(agent, account, { title: `Pro Seed ${i + 1}` })),
  );

  const twentieth = await postCreate(agent, { fields: { title: "Pro Listing 20" } });
  assert.equal(twentieth.status, 201);

  const twentyFirst = await postCreate(agent, { fields: { title: "Pro Listing 21" } });
  assert.equal(twentyFirst.status, 409);
  assert.equal(twentyFirst.body.code, "LISTING_LIMIT_REACHED");
  assert.equal(twentyFirst.body.details.limit, 20);
});

test("Agency allows exactly 100 active listings and rejects the 101st", async () => {
  const owner = await makeUser("agent");
  const { account } = await makeAccountWithPlan(owner, "agency", { type: "agency" });

  await Promise.all(
    Array.from({ length: 99 }, (_, i) => makePropertyDoc(owner, account, { title: `Agency Seed ${i + 1}` })),
  );

  const hundredth = await postCreate(owner, { accountId: account._id, fields: { title: "Agency Listing 100" } });
  assert.equal(hundredth.status, 201);

  const hundredFirst = await postCreate(owner, { accountId: account._id, fields: { title: "Agency Listing 101" } });
  assert.equal(hundredFirst.status, 409);
  assert.equal(hundredFirst.body.code, "LISTING_LIMIT_REACHED");
  assert.equal(hundredFirst.body.details.limit, 100);
});

test("relisting rented property and edit resetting sold to available enforce quota", async () => {
  const agent = await makeUser("agent");
  const { account } = await makeAccountWithPlan(agent, "free");

  for (let i = 0; i < 3; i += 1) {
    await makePropertyDoc(agent, account, { title: `Active Slot ${i + 1}` });
  }
  const rented = await makePropertyDoc(agent, account, { listingType: "rent", availability: "rented", status: "approved" });
  const relistRes = await request(app)
    .patch(`/api/properties/${rented._id}/availability`)
    .set("Authorization", `Bearer ${tokenFor(agent)}`)
    .send({ availability: "available" });
  assert.equal(relistRes.status, 409);
  assert.equal(relistRes.body.code, "LISTING_LIMIT_REACHED");
  assert.equal((await Property.findById(rented._id)).availability, "rented");

  const sold = await makePropertyDoc(agent, account, { listingType: "sale", availability: "sold", status: "approved" });
  const editRes = await request(app)
    .put(`/api/properties/${sold._id}`)
    .set("Authorization", `Bearer ${tokenFor(agent)}`)
    .field("title", "Edited Sold To Rent Listing")
    .field("description", "Switching from sale/sold to rent forces availability to available and must check quota.")
    .field("price", "1200")
    .field("listingType", "rent")
    .field("propertyCategory", "house")
    .field("location", JSON.stringify({ district: "Hodan" }))
    .field("specifications", JSON.stringify({ bedrooms: 2, bathrooms: 1, areaSize: "100 sqm" }))
    .field("keepImagePublicIds", JSON.stringify(sold.imagePublicIds));
  assert.equal(editRes.status, 409);
  assert.equal(editRes.body.code, "LISTING_LIMIT_REACHED");
  assert.equal((await Property.findById(sold._id)).availability, "sold");
});

test("concurrent property creation cannot exceed the final available quota slot", async () => {
  const agent = await makeUser("agent");
  const { account } = await makeAccountWithPlan(agent, "free");

  await makePropertyDoc(agent, account, { title: "Existing Slot 1" });
  await makePropertyDoc(agent, account, { title: "Existing Slot 2" });

  const attempts = await Promise.allSettled([
    postCreate(agent, { fields: { title: "Concurrent Attempt A" } }),
    postCreate(agent, { fields: { title: "Concurrent Attempt B" } }),
    postCreate(agent, { fields: { title: "Concurrent Attempt C" } }),
  ]);

  const statuses = attempts.map((a) => (a.status === "fulfilled" ? a.value.status : -1));
  assert.equal(statuses.filter((s) => s === 201).length, 1, `Expected exactly 1 success, got ${JSON.stringify(statuses)}`);
  assert.equal(statuses.filter((s) => s === 409).length, 2, `Expected 2 quota conflicts, got ${JSON.stringify(statuses)}`);
  assert.equal(await Property.countDocuments({ accountId: account._id, availability: "available", status: { $in: ["pending", "approved"] } }), 3);
});

test("Agency members consume Agency quota and Property.agent never substitutes for account ownership", async () => {
  const owner = await makeUser("agent");
  const member = await makeUser("agent");
  const { account: agency } = await makeAccountWithPlan(owner, "agency", { type: "agency" });
  const { account: memberPersonal } = await makeAccountWithPlan(member, "free", { type: "personal" });

  await AccountMembership.create({
    accountId: agency._id,
    userId: member._id,
    normalizedEmail: member.email.toLowerCase(),
    role: "member",
    status: "active",
    invitedBy: owner._id,
    acceptedAt: new Date(),
  });

  // Member creates 4 listings under Agency (exceeds personal Free limit of 3, allowed on Agency!).
  for (let i = 0; i < 4; i += 1) {
    const res = await postCreate(member, { accountId: agency._id, fields: { title: `Agency Member Listing ${i + 1}` } });
    assert.equal(res.status, 201);
    assert.equal(String(res.body.property.accountId), String(agency._id));
    assert.equal(String(res.body.property.agent), String(member._id));
  }

  // Member's personal Free quota is still untouched (0/3 used) despite being Property.agent on 4 Agency listings!
  for (let i = 0; i < 3; i += 1) {
    const res = await postCreate(member, { accountId: memberPersonal._id, fields: { title: `Personal Listing ${i + 1}` } });
    assert.equal(res.status, 201);
  }
  const fourthPersonal = await postCreate(member, { accountId: memberPersonal._id, fields: { title: "Personal Listing 4" } });
  assert.equal(fourthPersonal.status, 409);
  assert.equal(fourthPersonal.body.code, "LISTING_LIMIT_REACHED");

  // Agency usage is 4, personal usage is 3.
  assert.equal(await Property.countDocuments({ accountId: agency._id }), 4);
  assert.equal(await Property.countDocuments({ accountId: memberPersonal._id }), 3);

  // Member cannot edit/delete an Agency listing using their personal account context even if they are Property.agent.
  const agencyProp = await Property.findOne({ accountId: agency._id, agent: member._id });
  const wrongCtx = await request(app)
    .delete(`/api/properties/${agencyProp._id}`)
    .set("Authorization", `Bearer ${tokenFor(member)}`)
    .set("x-agent-account-id", String(memberPersonal._id));
  assert.equal(wrongCtx.status, 403);
});

// ---------------------------------------------------------------------------
// B. IMAGE ENTITLEMENTS
// ---------------------------------------------------------------------------

test("image limits enforce Free=5, Pro/Agency=10, global max=10, and 5 MB per image", async () => {
  const freeAgent = await makeUser("agent");
  await makeAccountWithPlan(freeAgent, "free");

  assert.equal((await postCreate(freeAgent, { imageCount: 5 })).status, 201);
  const sixFree = await postCreate(freeAgent, { imageCount: 6 });
  assert.equal(sixFree.status, 403);
  assert.equal(sixFree.body.code, "IMAGE_LIMIT_EXCEEDED");
  assert.equal(sixFree.body.details.limit, 5);

  const proAgent = await makeUser("agent");
  await makeAccountWithPlan(proAgent, "pro");
  assert.equal((await postCreate(proAgent, { imageCount: 10 })).status, 201);

  const overSize = Buffer.alloc(5 * 1024 * 1024 + 1, 0);
  jpg.copy(overSize);
  const bigReq = request(app).post("/api/properties").set("Authorization", `Bearer ${tokenFor(proAgent)}`);
  for (const [k, v] of Object.entries(baseFields())) bigReq.field(k, v);
  bigReq.attach("images", overSize, { filename: "huge.jpg", contentType: "image/jpeg" });
  assert.equal((await bigReq).status, 400);

  // Global max 10 enforced even on Agency.
  const agencyOwner = await makeUser("agent");
  const { account: agency } = await makeAccountWithPlan(agencyOwner, "agency", { type: "agency" });
  const tenAgency = await postCreate(agencyOwner, { accountId: agency._id, imageCount: 10 });
  assert.equal(tenAgency.status, 201);

  const elevenAgency = await postCreate(agencyOwner, { accountId: agency._id, imageCount: 11 });
  assert.equal(elevenAgency.status, 400);
});

test("downgrade preserves stored images, caps public responses, allows non-media edits and pure removals, and upgrade restores access", async () => {
  const agent = await makeUser("agent");
  const { account, subscription } = await makeAccountWithPlan(agent, "pro");

  const images = Array.from({ length: 8 }, (_, i) => `https://images.example/retained-${i}.jpg`);
  const imagePublicIds = images.map((_, i) => `hantiraad_properties/retained-${i}`);
  const property = await makePropertyDoc(agent, account, { images, imagePublicIds, status: "approved", availability: "available" });

  // While Pro, public sees all 8.
  const proDetail = await request(app).get(`/api/properties/${property._id}`).expect(200);
  assert.equal(proDetail.body.images.length, 8);

  // Downgrade to Free.
  await AgentSubscription.updateOne({ _id: subscription._id }, { $set: { planCode: "free", status: "expired", periodStartAt: null, periodEndAt: null, graceEndsAt: null } });

  // Stored images remain untouched (8).
  assert.equal((await Property.findById(property._id)).images.length, 8);
  assert.equal(await CloudinaryCleanup.countDocuments({}), 0);

  // Public list and detail expose only 5 in stable stored order.
  const freeList = await request(app).get("/api/properties").expect(200);
  assert.equal(freeList.body.length, 1);
  assert.deepEqual(freeList.body[0].images, images.slice(0, 5));

  const freeDetail = await request(app).get(`/api/properties/${property._id}`).expect(200);
  assert.deepEqual(freeDetail.body.images, images.slice(0, 5));

  // Owner still sees all 8 in management list.
  const ownerList = await request(app).get("/api/properties/agent/my-properties").set("Authorization", `Bearer ${tokenFor(agent)}`).expect(200);
  assert.equal(ownerList.body[0].images.length, 8);

  // Non-media edit succeeds even though property retains 8 images (> 5).
  const nonMediaEdit = await request(app)
    .put(`/api/properties/${property._id}`)
    .set("Authorization", `Bearer ${tokenFor(agent)}`)
    .field("title", "Updated Title With Retained Images")
    .field("description", "Updating title without adding images must succeed on downgraded Free plan.")
    .field("price", "90000")
    .field("listingType", "sale")
    .field("propertyCategory", "house")
    .field("location", JSON.stringify({ district: "Hodan" }))
    .field("specifications", JSON.stringify({ bedrooms: 3, bathrooms: 2, areaSize: "160 sqm" }))
    .field("keepImagePublicIds", JSON.stringify(imagePublicIds));
  assert.equal(nonMediaEdit.status, 200);
  assert.equal(nonMediaEdit.body.property.images.length, 8);

  // Adding a new image when total > 5 is rejected.
  const addOverLimit = await request(app)
    .put(`/api/properties/${property._id}`)
    .set("Authorization", `Bearer ${tokenFor(agent)}`)
    .field("title", "Add Image Over Limit")
    .field("description", "Trying to add an image while keeping 6 on Free plan must be rejected.")
    .field("price", "90000")
    .field("listingType", "sale")
    .field("propertyCategory", "house")
    .field("location", JSON.stringify({ district: "Hodan" }))
    .field("specifications", JSON.stringify({ bedrooms: 3, bathrooms: 2, areaSize: "160 sqm" }))
    .field("keepImagePublicIds", JSON.stringify(imagePublicIds.slice(0, 6)))
    .attach("images", jpg, { filename: "extra.jpg", contentType: "image/jpeg" });
  assert.equal(addOverLimit.status, 403);
  assert.equal(addOverLimit.body.code, "IMAGE_LIMIT_EXCEEDED");

  // Pure removal (8 -> 6, no new image) succeeds!
  const removeSome = await request(app)
    .put(`/api/properties/${property._id}`)
    .set("Authorization", `Bearer ${tokenFor(agent)}`)
    .field("title", "Pure Removal On Free")
    .field("description", "Removing 2 images leaving 6 with zero additions is permitted.")
    .field("price", "90000")
    .field("listingType", "sale")
    .field("propertyCategory", "house")
    .field("location", JSON.stringify({ district: "Hodan" }))
    .field("specifications", JSON.stringify({ bedrooms: 3, bathrooms: 2, areaSize: "160 sqm" }))
    .field("keepImagePublicIds", JSON.stringify(imagePublicIds.slice(0, 6)));
  assert.equal(removeSome.status, 200);
  assert.equal(removeSome.body.property.images.length, 6);

  // Re-approve and upgrade back to Pro -> all 6 retained images are publicly accessible without re-upload.
  await Property.updateOne({ _id: property._id }, { $set: { status: "approved" } });
  const now = new Date();
  await AgentSubscription.updateOne(
    { _id: subscription._id },
    { $set: { planCode: "pro", status: "active", periodStartAt: now, periodEndAt: new Date(now.getTime() + 30 * 86400000), graceEndsAt: getGraceEnd(new Date(now.getTime() + 30 * 86400000)) } },
  );
  const upgradedDetail = await request(app).get(`/api/properties/${property._id}`).expect(200);
  assert.equal(upgradedDetail.body.images.length, 6);
});

// ---------------------------------------------------------------------------
// C. VIDEO ENTITLEMENTS
// ---------------------------------------------------------------------------

test("Free cannot upload video; downgrade preserves video, blocks public playback, preserves owner/Admin access; upgrade restores playback", async () => {
  const freeAgent = await makeUser("agent");
  await makeAccountWithPlan(freeAgent, "free");

  const deniedCreate = await postCreate(freeAgent, { video: true });
  assert.equal(deniedCreate.status, 403);
  assert.equal(deniedCreate.body.code, "VIDEO_NOT_ENTITLED");

  const freeListing = await makePropertyDoc(freeAgent, await AgentAccount.findOne({ ownerUserId: freeAgent._id }), { status: "approved" });
  const deniedEdit = await request(app)
    .put(`/api/properties/${freeListing._id}`)
    .set("Authorization", `Bearer ${tokenFor(freeAgent)}`)
    .field("title", "Try Video On Free Edit")
    .field("description", "Free account attempting to attach video during property edit must be rejected.")
    .field("price", "80000")
    .field("listingType", "sale")
    .field("propertyCategory", "house")
    .field("location", JSON.stringify({ district: "Hodan" }))
    .field("specifications", JSON.stringify({ bedrooms: 2, bathrooms: 1, areaSize: "100 sqm" }))
    .field("keepImagePublicIds", JSON.stringify(freeListing.imagePublicIds))
    .attach("video", mp4, { filename: "blocked.mp4", contentType: "video/mp4" });
  assert.equal(deniedEdit.status, 403);
  assert.equal(deniedEdit.body.code, "VIDEO_NOT_ENTITLED");

  // Pro uploads video and plays publicly when approved+available+visible.
  const proAgent = await makeUser("agent");
  const admin = await makeUser("admin");
  const { account: proAccount, subscription } = await makeAccountWithPlan(proAgent, "pro");
  const created = await postCreate(proAgent, { video: true }).expect(201);
  const propId = created.body.property._id;

  // Pending -> denied public playback.
  await request(app).get(`/api/properties/${propId}/video`).expect(404);

  await Property.updateOne({ _id: propId }, { $set: { status: "approved" } });
  const pubPro = await request(app).get(`/api/properties/${propId}/video`).expect(200);
  assert.ok(pubPro.body.url);

  // Downgrade to Free: video NOT deleted, no cleanup job queued.
  await AgentSubscription.updateOne({ _id: subscription._id }, { $set: { planCode: "free", status: "expired", periodStartAt: null, periodEndAt: null, graceEndsAt: null } });
  const stored = await Property.findById(propId).select("+video.storageId");
  assert.ok(stored.video?.storageId);
  assert.equal(await CloudinaryCleanup.countDocuments({ resourceType: "video" }), 0);

  // Public playback denied on Free AND public detail omits video metadata.
  const pubFree = await request(app).get(`/api/properties/${propId}/video`);
  assert.equal(pubFree.status, 403);
  assert.equal(pubFree.body.code, "VIDEO_NOT_ENTITLED");
  const pubDetailFree = await request(app).get(`/api/properties/${propId}`).expect(200);
  assert.equal(Object.hasOwn(pubDetailFree.body, "video"), false);

  // Owner and Admin still have private playback access.
  await request(app).get(`/api/properties/videos/${propId}`).set("Authorization", `Bearer ${tokenFor(proAgent)}`).expect(200);
  await request(app).get(`/api/properties/videos/${propId}`).set("Authorization", `Bearer ${tokenFor(admin)}`).expect(200);

  // Upgrade back to Pro -> public playback restored without re-upload.
  const now = new Date();
  await AgentSubscription.updateOne(
    { _id: subscription._id },
    { $set: { planCode: "pro", status: "active", periodStartAt: now, periodEndAt: new Date(now.getTime() + 30 * 86400000), graceEndsAt: getGraceEnd(new Date(now.getTime() + 30 * 86400000)) } },
  );
  await request(app).get(`/api/properties/${propId}/video`).expect(200);

  // Hidden, rejected, sold, rented cannot play publicly.
  for (const patch of [
    { entitlementVisibility: "hidden", entitlementHiddenReason: "plan_limit" },
    { entitlementVisibility: "visible", entitlementHiddenReason: "", status: "rejected" },
    { status: "approved", availability: "sold" },
    { listingType: "rent", availability: "rented" },
  ]) {
    await Property.updateOne({ _id: propId }, { $set: patch });
    await request(app).get(`/api/properties/${propId}/video`).expect(404);
  }
  assert.ok(proAccount);
});

// ---------------------------------------------------------------------------
// D. VISIBILITY, RECONCILIATION, GRACE, CANCELLATION, AND PUBLIC FILTERING
// ---------------------------------------------------------------------------

test("visibility hides oldest-first with deterministic _id tie-breaker, preserves unrelated hidden reason, and is idempotent", async () => {
  const agent = await makeUser("agent");
  const { account, subscription } = await makeAccountWithPlan(agent, "pro");

  const sameTime = new Date("2026-01-10T12:00:00.000Z");
  const older = await makePropertyDoc(agent, account, { title: "Oldest Listing", createdAt: new Date("2026-01-01T00:00:00.000Z") });
  const tieA = await makePropertyDoc(agent, account, { title: "Tie A", createdAt: sameTime });
  const tieB = await makePropertyDoc(agent, account, { title: "Tie B", createdAt: sameTime });
  const newest = await makePropertyDoc(agent, account, { title: "Newest Listing", createdAt: new Date("2026-01-20T00:00:00.000Z") });
  const adminHidden = await makePropertyDoc(agent, account, {
    title: "Admin Hidden Unrelated",
    createdAt: new Date("2025-12-01T00:00:00.000Z"),
    entitlementVisibility: "hidden",
    entitlementHiddenReason: "admin_policy",
  });

  // Ensure deterministic createdAt timestamps directly in collection.
  await Property.collection.updateOne({ _id: older._id }, { $set: { createdAt: new Date("2026-01-01T00:00:00.000Z") } });
  await Property.collection.updateOne({ _id: tieA._id }, { $set: { createdAt: sameTime } });
  await Property.collection.updateOne({ _id: tieB._id }, { $set: { createdAt: sameTime } });
  await Property.collection.updateOne({ _id: newest._id }, { $set: { createdAt: new Date("2026-01-20T00:00:00.000Z") } });
  await Property.collection.updateOne({ _id: adminHidden._id }, { $set: { createdAt: new Date("2025-12-01T00:00:00.000Z") } });

  const sortedTies = [tieA, tieB].sort((l, r) => String(l._id).localeCompare(String(r._id)));

  // Downgrade to Free (limit 3).
  await AgentSubscription.updateOne({ _id: subscription._id }, { $set: { planCode: "free", status: "expired", periodStartAt: null, periodEndAt: null, graceEndsAt: null } });

  const firstRun = await reconcileAccountVisibility(account._id);
  assert.equal(firstRun.hiddenCount, 1);
  assert.equal(firstRun.restoredCount, 0);
  assert.equal(firstRun.skippedUnrelated, 1);

  assert.equal((await Property.findById(older._id)).entitlementVisibility, "visible");
  assert.equal((await Property.findById(sortedTies[0]._id)).entitlementVisibility, "visible");
  assert.equal((await Property.findById(sortedTies[1]._id)).entitlementVisibility, "visible");
  const hiddenDoc = await Property.findById(newest._id);
  assert.equal(hiddenDoc.entitlementVisibility, "hidden");
  assert.equal(hiddenDoc.entitlementHiddenReason, ENTITLEMENT_HIDDEN_REASON_PLAN_LIMIT);
  assert.equal(hiddenDoc.status, "approved");
  assert.equal(hiddenDoc.availability, "available");

  // Unrelated admin hidden record untouched.
  const stillAdminHidden = await Property.findById(adminHidden._id);
  assert.equal(stillAdminHidden.entitlementVisibility, "hidden");
  assert.equal(stillAdminHidden.entitlementHiddenReason, "admin_policy");

  // Second run is strictly idempotent.
  const secondRun = await reconcileAccountVisibility(account._id);
  assert.equal(secondRun.hiddenCount, 0);
  assert.equal(secondRun.restoredCount, 0);

  // Upgrade back to Pro: restores ONLY the plan_limit listing, NOT admin_policy.
  const now = new Date();
  await AgentSubscription.updateOne(
    { _id: subscription._id },
    { $set: { planCode: "pro", status: "active", periodStartAt: now, periodEndAt: new Date(now.getTime() + 30 * 86400000), graceEndsAt: getGraceEnd(new Date(now.getTime() + 30 * 86400000)) } },
  );
  const upgradeRun = await reconcileAccountVisibility(account._id);
  assert.equal(upgradeRun.restoredCount, 1);
  assert.equal(upgradeRun.hiddenCount, 0);
  assert.equal((await Property.findById(newest._id)).entitlementVisibility, "visible");
  assert.equal((await Property.findById(adminHidden._id)).entitlementVisibility, "hidden");
  assert.equal((await Property.findById(adminHidden._id)).entitlementHiddenReason, "admin_policy");
});

test("hidden properties do not leak from public list/search/detail/video/favorites/inquiries while owner and Admin retain access", async () => {
  const agent = await makeUser("agent");
  const admin = await makeUser("admin");
  const customer = await makeUser("user");
  const { account } = await makeAccountWithPlan(agent, "free");

  const visible = await makePropertyDoc(agent, account, { title: "Unique Visible Villa" });
  const hidden = await makePropertyDoc(agent, account, {
    title: "Unique Hidden Mansion",
    entitlementVisibility: "hidden",
    entitlementHiddenReason: "plan_limit",
  });

  // Add hidden property to customer favorites before it was hidden.
  await User.updateOne({ _id: customer._id }, { $addToSet: { favorites: { $each: [visible._id, hidden._id] } } });

  // Public list, search, pagination counts.
  const listRes = await request(app).get("/api/properties?limit=10&page=1").expect(200);
  assert.equal(listRes.body.length, 1);
  assert.equal(listRes.body[0]._id, String(visible._id));
  assert.equal(listRes.headers["x-total-count"], "1");
  assert.equal(listRes.headers["x-total-pages"], "1");

  const searchRes = await request(app).get("/api/properties?keyword=Hidden").expect(200);
  assert.equal(searchRes.body.length, 0);
  assert.equal(searchRes.headers["x-total-count"], "0");

  // Direct detail and video blocked.
  await request(app).get(`/api/properties/${hidden._id}`).expect(404);
  await request(app).get(`/api/properties/${hidden._id}/video`).expect(404);

  // Favorites exclude hidden on GET and reject adding hidden on POST.
  const favGet = await request(app).get("/api/favorites").set("Authorization", `Bearer ${tokenFor(customer)}`).expect(200);
  assert.equal(favGet.body.favorites.length, 1);
  assert.equal(favGet.body.favorites[0]._id, String(visible._id));
  await request(app).post(`/api/favorites/${hidden._id}`).set("Authorization", `Bearer ${tokenFor(customer)}`).expect(404);

  // Inquiry creation blocked for hidden property.
  await request(app)
    .post("/api/inquiries")
    .set("Authorization", `Bearer ${tokenFor(customer)}`)
    .send({ propertyId: String(hidden._id), message: "Trying to inquire on a hidden property.", phone: customer.phone })
    .expect(404);

  // Owner retains access to both.
  const ownerRes = await request(app).get("/api/properties/agent/my-properties").set("Authorization", `Bearer ${tokenFor(agent)}`).expect(200);
  assert.equal(ownerRes.body.length, 2);

  // Admin retains access to both and sees hidden marker.
  const adminRes = await request(app).get("/api/properties/admin/all?visibility=hidden").set("Authorization", `Bearer ${tokenFor(admin)}`).expect(200);
  assert.equal(adminRes.body.properties.length, 1);
  assert.equal(String(adminRes.body.properties[0]._id), String(hidden._id));

  // Admin moderation does NOT clear entitlementVisibility: "hidden".
  await request(app)
    .patch(`/api/properties/${hidden._id}/status`)
    .set("Authorization", `Bearer ${tokenFor(admin)}`)
    .send({ status: "approved" })
    .expect(200);
  assert.equal((await Property.findById(hidden._id)).entitlementVisibility, "hidden");
});

test("grace period keeps entitlements active; grace expiry, cancellation, upgrade during grace, and scheduled downgrade reconcile visibility", async () => {
  const agent = await makeUser("agent");
  const start = new Date("2026-01-01T00:00:00.000Z");
  const end = new Date("2026-02-01T00:00:00.000Z");
  const graceEnd = getGraceEnd(end);
  const { account, subscription } = await makeAccountWithPlan(agent, "pro", { periodStartAt: start, periodEndAt: end, graceEndsAt: graceEnd });

  const listings = [];
  for (let i = 0; i < 5; i += 1) {
    const p = await makePropertyDoc(agent, account, { title: `Transition Listing ${i + 1}` });
    await Property.collection.updateOne({ _id: p._id }, { $set: { createdAt: new Date(Date.UTC(2026, 0, 10 + i)) } });
    listings.push(p);
  }

  // During grace (end + 1h), paid plan remains effective -> all 5 stay visible.
  const duringGrace = new Date(end.getTime() + 3600 * 1000);
  const graceResult = await reconcileAccountVisibility(account._id, { now: duringGrace });
  assert.equal(graceResult.planCode, "pro");
  assert.equal(graceResult.hiddenCount, 0);

  // At grace expiry (worker runs), drops to Free and hides newest 2.
  const expiredWorker = await reconcileExpiredSubscriptions(graceEnd);
  assert.equal(expiredWorker.expired, 1);
  assert.equal(await Property.countDocuments({ accountId: account._id, entitlementVisibility: "hidden" }), 2);
  assert.equal((await Property.findById(listings[3]._id)).entitlementVisibility, "hidden");
  assert.equal((await Property.findById(listings[4]._id)).entitlementVisibility, "hidden");

  // Upgrade during/after grace via processMockPayment restores all 5 atomically!
  const freshSub = await AgentSubscription.findById(subscription._id);
  const renewNow = new Date(graceEnd.getTime() + 3600 * 1000);
  await processMockPayment({
    accountContext: { account, subscription: freshSub, role: "owner" },
    provider: "zaad",
    targetPlanCode: "pro",
    outcome: "success",
    idempotencyKey: "phase2-restore-upgrade-001",
    userId: agent._id,
    now: renewNow,
  });
  assert.equal(await Property.countDocuments({ accountId: account._id, entitlementVisibility: "hidden" }), 0);

  // Selling an active listing on a downgraded Free account restores next eligible hidden listing.
  const updatedSub = await AgentSubscription.findById(subscription._id);
  await AgentSubscription.updateOne({ _id: updatedSub._id }, { $set: { planCode: "free", status: "expired", periodStartAt: null, periodEndAt: null, graceEndsAt: null } });
  await reconcileAccountVisibility(account._id);
  assert.equal(await Property.countDocuments({ accountId: account._id, entitlementVisibility: "hidden" }), 2);

  await request(app)
    .patch(`/api/properties/${listings[0]._id}/availability`)
    .set("Authorization", `Bearer ${tokenFor(agent)}`)
    .send({ availability: "sold" })
    .expect(200);
  assert.equal(await Property.countDocuments({ accountId: account._id, entitlementVisibility: "hidden" }), 1);
  assert.equal((await Property.findById(listings[3]._id)).entitlementVisibility, "visible");
  assert.equal((await Property.findById(listings[4]._id)).entitlementVisibility, "hidden");
});

test("legacy properties without accountId or entitlementVisibility remain publicly visible and owner-accessible", async () => {
  const agent = await makeUser("agent");
  const legacyId = new mongoose.Types.ObjectId();
  const now = new Date();
  await Property.collection.insertOne({
    _id: legacyId,
    title: "Legacy Pre-Subscription House",
    description: "Legacy property inserted directly without accountId or entitlementVisibility fields.",
    price: 55000,
    listingType: "sale",
    propertyCategory: "house",
    location: { district: "Karaan", landmark: "" },
    specifications: { bedrooms: 2, bathrooms: 1, areaSize: "100 sqm" },
    images: ["https://images.example/legacy-1.jpg", "https://images.example/legacy-2.jpg"],
    imagePublicIds: ["hantiraad_properties/legacy-1", "hantiraad_properties/legacy-2"],
    agent: agent._id,
    status: "approved",
    availability: "available",
    createdAt: now,
    updatedAt: now,
  });

  const list = await request(app).get("/api/properties").expect(200);
  assert.equal(list.body.length, 1);
  assert.equal(list.body[0]._id, String(legacyId));
  await request(app).get(`/api/properties/${legacyId}`).expect(200);

  const mine = await request(app).get("/api/properties/agent/my-properties").set("Authorization", `Bearer ${tokenFor(agent)}`).expect(200);
  assert.equal(mine.body.length, 1);
  assert.equal(mine.body[0]._id, String(legacyId));
});

test("private documents are unaffected by image limits or Free plan status and featured credits cannot target hidden listings", async () => {
  const agent = await makeUser("agent");
  const { account, subscription } = await makeAccountWithPlan(agent, "free");

  // 5 images + 2 private documents succeed on Free.
  const created = await postCreate(agent, { imageCount: 5, docCount: 2 }).expect(201);
  assert.equal(created.body.property.images.length, 5);
  assert.equal(created.body.property.documents.length, 2);

  // Featured credit cannot be consumed on an entitlement-hidden property.
  const now = new Date();
  const end = new Date(now.getTime() + 30 * 86400000);
  const proSub = await AgentSubscription.findByIdAndUpdate(
    subscription._id,
    { planCode: "pro", status: "active", periodStartAt: now, periodEndAt: end, graceEndsAt: getGraceEnd(end), billingAnchorDay: now.getUTCDate() },
    { returnDocument: "after" },
  );
  await FeaturedCreditLedger.create({
    accountId: account._id,
    periodStartAt: now,
    periodEndAt: end,
    eventType: "grant",
    delta: 2,
    paymentId: new mongoose.Types.ObjectId(),
    actorUserId: agent._id,
    idempotencyKey: "phase2-credit-seed-001",
    reason: "test",
  });
  const hidden = await makePropertyDoc(agent, account, {
    status: "approved",
    availability: "available",
    entitlementVisibility: "hidden",
    entitlementHiddenReason: "plan_limit",
  });
  await assert.rejects(
    consumeFeaturedCredit({ context: { account, subscription: proSub, role: "owner" }, propertyId: hidden._id, idempotencyKey: "phase2-feature-hidden-001", actorUserId: agent._id }),
    (err) => err.code === "PROPERTY_NOT_FEATUREABLE",
  );
});

test("Agency->Pro scheduled downgrade, Pro->Agency upgrade, cancellation+grace, Agency->Free, delete restoration, and concurrent reconciliation", async () => {
  const owner = await makeUser("agent");
  // Place the current Agency period so it just ended relative to wall-clock time,
  // ensuring the activated Pro period [end, end + ~1 month) is active during HTTP DELETE.
  const wallNow = new Date();
  const start = new Date(Date.UTC(wallNow.getUTCFullYear(), wallNow.getUTCMonth() - 1, wallNow.getUTCDate() - 1));
  const end = new Date(Date.UTC(wallNow.getUTCFullYear(), wallNow.getUTCMonth(), wallNow.getUTCDate() - 1));
  const midPeriod = new Date(start.getTime() + Math.floor((end.getTime() - start.getTime()) / 2));
  const { account: agency, subscription } = await makeAccountWithPlan(owner, "agency", {
    type: "agency",
    periodStartAt: start,
    periodEndAt: end,
    graceEndsAt: getGraceEnd(end),
  });

  // Seed 22 Agency listings with strictly ordered createdAt timestamps.
  const seeded = [];
  for (let i = 0; i < 22; i += 1) {
    const doc = await makePropertyDoc(owner, agency, { title: `Agency Tier Listing ${i + 1}` });
    await Property.collection.updateOne({ _id: doc._id }, { $set: { createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)) } });
    seeded.push(doc);
  }

  // Schedule paid downgrade Agency -> Pro via Phase 1 processMockPayment.
  const scheduled = await processMockPayment({
    accountContext: { account: agency, subscription, role: "owner" },
    provider: "edahab",
    targetPlanCode: "pro",
    outcome: "success",
    idempotencyKey: "phase2-agency-to-pro-001",
    userId: owner._id,
    now: midPeriod,
  });
  assert.equal(scheduled.payment.action, "scheduled_downgrade");
  // Before period end, still Agency -> all 22 visible.
  assert.equal((await reconcileAccountVisibility(agency._id, { now: new Date(end.getTime() - 3600 * 1000) })).hiddenCount, 0);

  // Worker activates scheduled downgrade at period end -> hides newest 2 (Pro limit 20).
  const activated = await reconcileExpiredSubscriptions(end);
  assert.equal(activated.activated, 1);
  assert.equal(await Property.countDocuments({ accountId: agency._id, entitlementVisibility: "hidden" }), 2);
  assert.equal((await Property.findById(seeded[20]._id)).entitlementVisibility, "hidden");
  assert.equal((await Property.findById(seeded[21]._id)).entitlementVisibility, "hidden");

  // Deleting an active visible listing restores the next oldest hidden listing (seeded[20]).
  await request(app)
    .delete(`/api/properties/${seeded[0]._id}`)
    .set("Authorization", `Bearer ${tokenFor(owner)}`)
    .set("x-agent-account-id", String(agency._id))
    .expect(200);
  assert.equal((await Property.findById(seeded[20]._id)).entitlementVisibility, "visible");
  assert.equal((await Property.findById(seeded[21]._id)).entitlementVisibility, "hidden");

  // Concurrent recalculation calls remain idempotent and uncorrupted.
  const concurrentRuns = await Promise.all([
    reconcileAccountVisibility(agency._id, { now: wallNow }),
    reconcileAccountVisibility(agency._id, { now: wallNow }),
  ]);
  assert.equal(concurrentRuns.reduce((sum, r) => sum + r.hiddenCount + r.restoredCount, 0), 0);

  // Pro -> Agency upgrade mid-period restores the remaining hidden listing atomically.
  const proSub = await AgentSubscription.findById(subscription._id);
  await processMockPayment({
    accountContext: { account: agency, subscription: proSub, role: "owner" },
    provider: "zaad",
    targetPlanCode: "agency",
    outcome: "success",
    idempotencyKey: "phase2-pro-to-agency-001",
    userId: owner._id,
    now: wallNow,
  });
  assert.equal(await Property.countDocuments({ accountId: agency._id, entitlementVisibility: "hidden" }), 0);

  // Cancellation preserves Agency through period + 72h grace, then Agency -> Free hides excess down to 3.
  const agencySub = await AgentSubscription.findById(subscription._id);
  const cancelledSub = await AgentSubscription.findByIdAndUpdate(
    agencySub._id,
    { $set: { cancelAtPeriodEnd: true } },
    { returnDocument: "after" },
  );
  const cancelGraceTime = new Date(cancelledSub.graceEndsAt.getTime() - 1000);
  assert.equal((await reconcileAccountVisibility(agency._id, { now: cancelGraceTime })).hiddenCount, 0);

  await reconcileExpiredSubscriptions(cancelledSub.graceEndsAt);
  assert.equal(await Property.countDocuments({ accountId: agency._id, entitlementVisibility: "visible" }), 3);
  assert.equal(await Property.countDocuments({ accountId: agency._id, entitlementVisibility: "hidden", entitlementHiddenReason: ENTITLEMENT_HIDDEN_REASON_PLAN_LIMIT }), 18);
});

test("Admin approving a rejected listing beyond Free quota preserves moderation and reconciles visibility", async () => {
  const agent = await makeUser("agent");
  const admin = await makeUser("admin");
  const { account } = await makeAccountWithPlan(agent, "free");

  for (let i = 0; i < 3; i += 1) {
    const p = await makePropertyDoc(agent, account, { title: `Existing Visible ${i + 1}` });
    await Property.collection.updateOne({ _id: p._id }, { $set: { createdAt: new Date(Date.UTC(2026, 0, 1 + i)) } });
  }
  const rejected = await makePropertyDoc(agent, account, { title: "Re-approved 4th", status: "rejected", rejectionReason: "Unclear photo" });
  await Property.collection.updateOne({ _id: rejected._id }, { $set: { createdAt: new Date(Date.UTC(2026, 0, 10)) } });

  const modRes = await request(app)
    .patch(`/api/properties/${rejected._id}/status`)
    .set("Authorization", `Bearer ${tokenFor(admin)}`)
    .send({ status: "approved" });
  assert.equal(modRes.status, 200);
  const after = await Property.findById(rejected._id);
  assert.equal(after.status, "approved");
  assert.equal(after.availability, "available");
  assert.equal(after.entitlementVisibility, "hidden");
  assert.equal(after.entitlementHiddenReason, ENTITLEMENT_HIDDEN_REASON_PLAN_LIMIT);
  assert.equal(await Property.countDocuments({ accountId: account._id, entitlementVisibility: "visible" }), 3);
});

test("downgraded Agency blocks members from accessing Agency listings while Owner retains full access", async () => {
  const owner = await makeUser("agent");
  const member = await makeUser("agent");
  const { account: agency, subscription } = await makeAccountWithPlan(owner, "agency", { type: "agency" });
  await AccountMembership.create({
    accountId: agency._id,
    userId: member._id,
    normalizedEmail: member.email.toLowerCase(),
    role: "member",
    status: "active",
    invitedBy: owner._id,
    acceptedAt: new Date(),
  });
  await makePropertyDoc(member, agency, {
    title: "Hidden Agency Listing",
    entitlementVisibility: "hidden",
    entitlementHiddenReason: "plan_limit",
  });

  // Active Agency: member can see Agency listing including hidden ones.
  const memberActive = await request(app)
    .get("/api/properties/agent/my-properties")
    .set("Authorization", `Bearer ${tokenFor(member)}`)
    .set("x-agent-account-id", String(agency._id))
    .expect(200);
  assert.equal(memberActive.body.length, 1);

  // Downgrade Agency to Free: member is denied, Owner still retains access.
  await AgentSubscription.updateOne({ _id: subscription._id }, { $set: { planCode: "free", status: "expired", periodStartAt: null, periodEndAt: null, graceEndsAt: null } });
  const memberDowngraded = await request(app)
    .get("/api/properties/agent/my-properties")
    .set("Authorization", `Bearer ${tokenFor(member)}`)
    .set("x-agent-account-id", String(agency._id));
  assert.equal(memberDowngraded.status, 403);
  assert.equal(memberDowngraded.body.code, "AGENCY_PLAN_REQUIRED");

  const ownerDowngraded = await request(app)
    .get("/api/properties/agent/my-properties")
    .set("Authorization", `Bearer ${tokenFor(owner)}`)
    .set("x-agent-account-id", String(agency._id))
    .expect(200);
  assert.equal(ownerDowngraded.body.length, 1);
  assert.equal(ownerDowngraded.body[0].entitlementVisibility, "hidden");
});
