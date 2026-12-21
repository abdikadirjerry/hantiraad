const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const { Writable } = require("node:stream");
const request = require("supertest");
const { MongoMemoryServer } = require("mongodb-memory-server");

// Use an isolated test secret before loading the Express application.
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "hantiraad-isolated-automated-test-secret-2026";

const { app } = require("../server");
const User = require("../models/User");
const Property = require("../models/Property");
const { cloudinary } = require("../config/cloudinary");

let mongoServer;
let agent;
let anotherAgent;
let admin;
let property;

let uploadCount = 0;
let deletedPublicIds = [];
let failUploadNumber = null;
let deleteShouldFail = false;

const createToken = (user) =>
  jwt.sign({ id: user._id.toString() }, process.env.JWT_SECRET, {
    expiresIn: "1h",
  });

const createUser = async (overrides = {}) => {
  return User.create({
    name: "Test Agent",
    email: `agent-${new mongoose.Types.ObjectId()}@example.com`,
    phone: "+252610000000",
    password: "test-password-not-used-for-login",
    role: "agent",
    isActive: true,
    ...overrides,
  });
};

const createProperty = async (overrides = {}) => {
  return Property.create({
    title: "Modern Family House",
    description:
      "A comfortable family property with spacious rooms and a good location.",
    price: 85000,
    listingType: "sale",
    propertyCategory: "house",
    location: {
      district: "Hodan",
      landmark: "Near main road",
    },
    specifications: {
      bedrooms: 3,
      bathrooms: 2,
      areaSize: "180 sqm",
    },
    images: ["https://example.com/first.jpg", "https://example.com/second.jpg"],
    imagePublicIds: [
      "hantiraad_properties/first",
      "hantiraad_properties/second",
    ],
    agent: agent._id,
    status: "approved",
    availability: "available",
    ...overrides,
  });
};

const validFields = (overrides = {}) => ({
  title: "Updated Modern Family House",
  description:
    "An updated comfortable family property with spacious rooms and excellent location.",
  price: "95000",
  listingType: "sale",
  propertyCategory: "house",
  location: JSON.stringify({
    district: "Hodan",
    landmark: "Near the main road",
  }),
  specifications: JSON.stringify({
    bedrooms: 4,
    bathrooms: 3,
    areaSize: "200 sqm",
  }),
  ...overrides,
});

const editRequest = (propertyId, token, fields = {}) => {
  let req = request(app).put(`/api/properties/${propertyId}`);

  if (token) {
    req = req.set("Authorization", `Bearer ${token}`);
  }

  for (const [key, value] of Object.entries(validFields(fields))) {
    req = req.field(key, value);
  }

  return req;
};

// Mock Cloudinary upload_stream.
cloudinary.uploader.upload_stream = (options, callback) => {
  const currentUpload = ++uploadCount;

  return new Writable({
    write(chunk, encoding, done) {
      done();
    },

    final(done) {
      done();

      if (currentUpload === failUploadNumber) {
        callback(new Error("Simulated Cloudinary upload failure"));
        return;
      }

      callback(null, {
        secure_url: `https://example.com/upload-${currentUpload}.jpg`,
        public_id: `hantiraad_properties/upload-${currentUpload}`,
      });
    },
  });
};

// Mock Cloudinary destroy.
cloudinary.uploader.destroy = async (publicId) => {
  deletedPublicIds.push(publicId);

  if (deleteShouldFail) {
    return { result: "error" };
  }

  return { result: "ok" };
};

before(async () => {
  mongoServer = await MongoMemoryServer.create();

  await mongoose.connect(mongoServer.getUri(), {
    dbName: "hantiraad_property_edit_tests",
  });
});

beforeEach(async () => {
  await Promise.all([User.deleteMany({}), Property.deleteMany({})]);

  uploadCount = 0;
  deletedPublicIds = [];
  failUploadNumber = null;
  deleteShouldFail = false;

  agent = await createUser();

  anotherAgent = await createUser({
    name: "Another Agent",
    role: "agent",
  });

  admin = await createUser({
    name: "Test Administrator",
    role: "admin",
  });

  property = await createProperty();
});

after(async () => {
  await mongoose.disconnect();

  if (mongoServer) {
    await mongoServer.stop();
  }
});

test("rejects property editing without authentication", async () => {
  const response = await editRequest(property._id.toString(), null);

  assert.equal(response.status, 401);
  assert.equal(
    response.body.message,
    "Authentication required. Please log in.",
  );
});

test("prevents another agent from editing the property", async () => {
  const response = await editRequest(
    property._id.toString(),
    createToken(anotherAgent),
  );

  assert.equal(response.status, 403);
  assert.equal(
    response.body.message,
    "You cannot edit another user's property.",
  );

  const unchanged = await Property.findById(property._id);

  assert.equal(unchanged.title, "Modern Family House");
  assert.equal(unchanged.status, "approved");
});

test("allows the owner to retain one image and remove another", async () => {
  const response = await editRequest(
    property._id.toString(),
    createToken(agent),
    {
      keepImagePublicIds: JSON.stringify(["hantiraad_properties/first"]),
    },
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.property.title, "Updated Modern Family House");
  assert.deepEqual(response.body.property.images, [
    "https://example.com/first.jpg",
  ]);
  assert.deepEqual(response.body.property.imagePublicIds, [
    "hantiraad_properties/first",
  ]);
  assert.equal(response.body.property.status, "pending");
  assert.equal(response.body.property.availability, "available");
  assert.deepEqual(deletedPublicIds, ["hantiraad_properties/second"]);
  assert.equal(response.body.cloudinaryCleanup, "completed");
});

test("uploads a new image and retains the selected existing image", async () => {
  const response = await editRequest(
    property._id.toString(),
    createToken(agent),
    {
      keepImagePublicIds: JSON.stringify(["hantiraad_properties/first"]),
    },
  ).attach("images", Buffer.from([0xff, 0xd8, 0xff, 0x00]), {
    filename: "new-property.jpg",
    contentType: "image/jpeg",
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.property.images.length, 2);
  assert.equal(response.body.property.imagePublicIds.length, 2);

  assert.equal(
    response.body.property.images[0],
    "https://example.com/first.jpg",
  );

  assert.equal(
    response.body.property.images[1],
    "https://example.com/upload-1.jpg",
  );

  assert.equal(
    response.body.property.imagePublicIds[1],
    "hantiraad_properties/upload-1",
  );

  assert.equal(uploadCount, 1);
  assert.deepEqual(deletedPublicIds, ["hantiraad_properties/second"]);
});

test("preserves legacy images without Cloudinary public IDs", async () => {
  property = await createProperty({
    images: [
      "https://legacy.example.com/old-one.jpg",
      "https://example.com/second.jpg",
    ],
    imagePublicIds: ["hantiraad_properties/second"],
  });

  // This is an inconsistent mapping, so the route must reject it.
  const mismatchResponse = await editRequest(
    property._id.toString(),
    createToken(agent),
    {
      keepImagePublicIds: JSON.stringify(["hantiraad_properties/second"]),
    },
  );

  assert.equal(mismatchResponse.status, 409);

  // A completely legacy property has no public ID mapping.
  property.images = [
    "https://legacy.example.com/old-one.jpg",
    "https://legacy.example.com/old-two.jpg",
  ];
  property.imagePublicIds = [];
  await property.save();

  const response = await editRequest(
    property._id.toString(),
    createToken(agent),
    {
      keepImagePublicIds: JSON.stringify([]),
    },
  );

  assert.equal(response.status, 200);
  assert.deepEqual(response.body.property.images, [
    "https://legacy.example.com/old-one.jpg",
    "https://legacy.example.com/old-two.jpg",
  ]);

  assert.equal(response.body.property.imagePublicIds.length, 2);
  assert.equal(response.body.property.imagePublicIds[0], null);
  assert.equal(response.body.property.imagePublicIds[1], null);
});

test("rejects an invalid image signature", async () => {
  const response = await editRequest(
    property._id.toString(),
    createToken(agent),
    {
      keepImagePublicIds: JSON.stringify(["hantiraad_properties/first"]),
    },
  ).attach("images", Buffer.from("this is not a real image"), {
    filename: "fake.jpg",
    contentType: "image/jpeg",
  });

  assert.equal(response.status, 400);
  assert.match(response.body.message, /valid JPEG, PNG or WebP/i);
  assert.equal(uploadCount, 0);
});

test("rejects duplicate retained image IDs", async () => {
  const response = await editRequest(
    property._id.toString(),
    createToken(agent),
    {
      keepImagePublicIds: JSON.stringify([
        "hantiraad_properties/first",
        "hantiraad_properties/first",
      ]),
    },
  );

  assert.equal(response.status, 400);
  assert.match(response.body.message, /Duplicate image identifiers/i);
});

test("rejects an image ID that does not belong to the property", async () => {
  const response = await editRequest(
    property._id.toString(),
    createToken(agent),
    {
      keepImagePublicIds: JSON.stringify(["someone-elses-image"]),
    },
  );

  assert.equal(response.status, 400);
  assert.match(response.body.message, /do not belong to this property/i);
});

test("rejects editing when no images remain", async () => {
  const response = await editRequest(
    property._id.toString(),
    createToken(agent),
    {
      keepImagePublicIds: JSON.stringify([]),
    },
  );

  assert.equal(response.status, 400);
  assert.match(response.body.message, /at least one image/i);
});

test("rejects land properties listed for rent", async () => {
  const response = await editRequest(
    property._id.toString(),
    createToken(agent),
    {
      propertyCategory: "land",
      listingType: "rent",
      keepImagePublicIds: JSON.stringify(["hantiraad_properties/first"]),
    },
  );

  assert.equal(response.status, 400);
  assert.equal(uploadCount, 0);
});

test("rejects malformed retained image JSON", async () => {
  const response = await editRequest(
    property._id.toString(),
    createToken(agent),
    {
      keepImagePublicIds: "not-json",
    },
  );

  assert.equal(response.status, 400);
  assert.match(response.body.message, /valid JSON array/i);
});

test("cleans up successfully uploaded files if another upload fails", async () => {
  // First upload succeeds; second upload fails.
  failUploadNumber = 2;

  const response = await editRequest(
    property._id.toString(),
    createToken(agent),
    {
      keepImagePublicIds: JSON.stringify(["hantiraad_properties/first"]),
    },
  )
    .attach("images", Buffer.from([0xff, 0xd8, 0xff, 0x00]), {
      filename: "first.jpg",
      contentType: "image/jpeg",
    })
    .attach("images", Buffer.from([0xff, 0xd8, 0xff, 0x01]), {
      filename: "second.jpg",
      contentType: "image/jpeg",
    });

  assert.equal(response.status, 502);
  assert.equal(uploadCount, 2);

  const unchanged = await Property.findById(property._id);

  assert.equal(unchanged.title, "Modern Family House");
  assert.equal(unchanged.status, "approved");

  // The first successful upload must be deleted.
  assert.deepEqual(deletedPublicIds, ["hantiraad_properties/upload-1"]);

  // The existing removed image must not be deleted,
  // because the database update did not succeed.
  assert.equal(deletedPublicIds.includes("hantiraad_properties/second"), false);
});

test("keeps the database update when Cloudinary image cleanup fails", async () => {
  deleteShouldFail = true;

  const response = await editRequest(
    property._id.toString(),
    createToken(agent),
    {
      keepImagePublicIds: JSON.stringify(["hantiraad_properties/first"]),
    },
  );

  // The property update succeeds even though image cleanup fails.
  assert.equal(response.status, 200);
  assert.equal(response.body.cloudinaryCleanup, "partial");

  // The removed image was sent for deletion.
  assert.deepEqual(deletedPublicIds, ["hantiraad_properties/second"]);

  // Database must retain the successful property edit.
  const updatedProperty = await Property.findById(property._id);

  assert.equal(updatedProperty.images.length, 1);
  assert.equal(updatedProperty.imagePublicIds.length, 1);
  assert.deepEqual(updatedProperty.imagePublicIds, [
    "hantiraad_properties/first",
  ]);

  assert.equal(updatedProperty.status, "pending");
});

test("admin can edit a property without resetting its approval status", async () => {
  const response = await editRequest(
    property._id.toString(),
    createToken(admin),
    {
      keepImagePublicIds: JSON.stringify([
        "hantiraad_properties/first",
        "hantiraad_properties/second",
      ]),
    },
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.property.status, "approved");
  assert.equal(response.body.property.title, "Updated Modern Family House");
});

test("rejects property deletion without authentication", async () => {
  const response = await request(app).delete(`/api/properties/${property._id}`);

  assert.equal(response.status, 401);

  const existingProperty = await Property.findById(property._id);

  assert.ok(existingProperty);
});

test("prevents another agent from deleting the property", async () => {
  const response = await request(app)
    .delete(`/api/properties/${property._id}`)
    .set("Authorization", `Bearer ${createToken(anotherAgent)}`);

  assert.equal(response.status, 403);
  assert.equal(
    response.body.message,
    "You cannot delete another user's property.",
  );

  const existingProperty = await Property.findById(property._id);

  assert.ok(existingProperty);
});

test("removes a deleted property from all customers' favorites", async () => {
  const customerOne = await createUser({
    name: "First Customer",
    role: "user",
  });

  const customerTwo = await createUser({
    name: "Second Customer",
    role: "user",
  });

  await Promise.all([
    User.updateOne(
      { _id: customerOne._id },
      { $addToSet: { favorites: property._id } },
    ),
    User.updateOne(
      { _id: customerTwo._id },
      { $addToSet: { favorites: property._id } },
    ),
  ]);

  const response = await request(app)
    .delete(`/api/properties/${property._id}`)
    .set("Authorization", `Bearer ${createToken(agent)}`);

  assert.equal(response.status, 200);
  assert.equal(response.body.message, "Property deleted successfully.");
  assert.equal(response.body.favoritesCleanup, "completed");

  const [deletedProperty, updatedCustomerOne, updatedCustomerTwo] =
    await Promise.all([
      Property.findById(property._id),
      User.findById(customerOne._id),
      User.findById(customerTwo._id),
    ]);

  assert.equal(deletedProperty, null);
  assert.equal(updatedCustomerOne.favorites.length, 0);
  assert.equal(updatedCustomerTwo.favorites.length, 0);
});

test("does not delete property or favorites when Cloudinary cleanup fails", async () => {
  const customer = await createUser({
    name: "Favorites Customer",
    role: "user",
  });

  await User.updateOne(
    { _id: customer._id },
    { $addToSet: { favorites: property._id } },
  );

  deleteShouldFail = true;

  const response = await request(app)
    .delete(`/api/properties/${property._id}`)
    .set("Authorization", `Bearer ${createToken(agent)}`);

  assert.notEqual(response.status, 200);

  const [existingProperty, updatedCustomer] = await Promise.all([
    Property.findById(property._id),
    User.findById(customer._id),
  ]);

  assert.ok(existingProperty);

  assert.equal(updatedCustomer.favorites.length, 1);
  assert.equal(
    updatedCustomer.favorites[0].toString(),
    property._id.toString(),
  );
});
