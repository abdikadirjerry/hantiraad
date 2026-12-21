const express = require("express");
const mongoose = require("mongoose");

const User = require("../models/User");

const Property = require("../models/Property");
const { protect, authorize } = require("../middleware/authMiddleware");
const { cloudinary, upload } = require("../config/cloudinary");

const router = express.Router();

const ALLOWED_LISTING_TYPES = ["rent", "sale"];
const ALLOWED_CATEGORIES = ["house", "land", "apartment"];
const ALLOWED_AVAILABILITY = ["available", "rented", "sold"];
const ALLOWED_STATUSES = ["pending", "approved", "rejected"];

const MAX_IMAGES = 5;

// Escape user-provided text before using it in a regular expression.
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Parse JSON fields sent through multipart/form-data.
const parseObjectField = (value, fieldName) => {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      const error = new Error(`${fieldName} must contain valid JSON.`);
      error.status = 400;
      throw error;
    }
  }

  if (
    value === undefined ||
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    const error = new Error(`${fieldName} must be a valid object.`);
    error.status = 400;
    throw error;
  }

  return value;
};

// Check actual image bytes instead of trusting MIME metadata.
const isValidImageSignature = (buffer, mimeType) => {
  if (!Buffer.isBuffer(buffer)) return false;

  // JPEG
  if (mimeType === "image/jpeg") {
    return (
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff
    );
  }

  // PNG
  if (mimeType === "image/png") {
    const signature = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);

    return buffer.length >= 8 && buffer.subarray(0, 8).equals(signature);
  }

  // WebP
  if (mimeType === "image/webp") {
    return (
      buffer.length >= 12 &&
      buffer.toString("ascii", 0, 4) === "RIFF" &&
      buffer.toString("ascii", 8, 12) === "WEBP"
    );
  }

  return false;
};

// Upload an image and retain its Cloudinary public ID.
const uploadToCloudinary = (buffer) =>
  new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "hantiraad_properties",
        resource_type: "image",
        allowed_formats: ["jpg", "jpeg", "png", "webp"],
      },
      (error, result) => {
        if (error) {
          return reject(error);
        }

        if (!result?.secure_url || !result?.public_id) {
          return reject(
            new Error("Cloudinary returned an invalid upload result."),
          );
        }

        resolve({
          url: result.secure_url,
          publicId: result.public_id,
        });
      },
    );

    stream.on("error", reject);
    stream.end(buffer);
  });

// Delete Cloudinary assets and detect failures.
// Cloudinary's "not found" response is accepted because it means
// the asset is already absent.
const deleteCloudinaryImages = async (publicIds = []) => {
  const uniquePublicIds = [
    ...new Set(
      publicIds.filter(
        (publicId) =>
          typeof publicId === "string" && publicId.trim().length > 0,
      ),
    ),
  ];

  if (uniquePublicIds.length === 0) {
    return;
  }

  const results = await Promise.allSettled(
    uniquePublicIds.map((publicId) =>
      cloudinary.uploader.destroy(publicId, {
        resource_type: "image",
        invalidate: true,
      }),
    ),
  );

  const failures = [];

  results.forEach((result, index) => {
    if (result.status === "rejected") {
      failures.push({
        publicId: uniquePublicIds[index],
        reason: result.reason?.message || "Cloudinary deletion failed.",
      });

      return;
    }

    const cloudinaryResult = result.value?.result;

    if (!["ok", "not found"].includes(cloudinaryResult)) {
      failures.push({
        publicId: uniquePublicIds[index],
        reason: `Unexpected Cloudinary response: ${cloudinaryResult || "unknown"}`,
      });
    }
  });

  if (failures.length > 0) {
    const error = new Error(
      "One or more property images could not be deleted from Cloudinary.",
    );

    error.status = 502;
    error.cleanupFailures = failures;

    throw error;
  }
};

const validateObjectId = (id) => mongoose.isValidObjectId(id);

// --------------------------------------------------
// PUBLIC ROUTES
// --------------------------------------------------

// GET /api/properties
// Public property search and filtering.
router.get("/", async (req, res, next) => {
  try {
    const {
      keyword,
      listingType,
      propertyCategory,
      district,
      minPrice,
      maxPrice,
      sort = "newest",
      page = "1",
      limit = "12",
    } = req.query;

    const query = {
      status: "approved",
      availability: "available",
    };

    if (listingType) {
      if (!ALLOWED_LISTING_TYPES.includes(listingType)) {
        return res.status(400).json({
          message: "Invalid listing type.",
        });
      }

      query.listingType = listingType;
    }

    if (propertyCategory) {
      if (!ALLOWED_CATEGORIES.includes(propertyCategory)) {
        return res.status(400).json({
          message: "Invalid property category.",
        });
      }

      query.propertyCategory = propertyCategory;
    }

    if (district) {
      if (
        typeof district !== "string" ||
        district.trim().length === 0 ||
        district.length > 100
      ) {
        return res.status(400).json({
          message: "Invalid district filter.",
        });
      }

      query["location.district"] = new RegExp(
        escapeRegex(district.trim()),
        "i",
      );
    }

    if (keyword) {
      if (typeof keyword !== "string" || keyword.length > 100) {
        return res.status(400).json({
          message: "Invalid search keyword.",
        });
      }

      const safeKeyword = escapeRegex(keyword.trim());

      if (safeKeyword) {
        query.$or = [
          { title: { $regex: safeKeyword, $options: "i" } },
          { description: { $regex: safeKeyword, $options: "i" } },
          {
            "location.district": {
              $regex: safeKeyword,
              $options: "i",
            },
          },
          {
            "location.landmark": {
              $regex: safeKeyword,
              $options: "i",
            },
          },
        ];
      }
    }

    const priceFilter = {};

    if (minPrice !== undefined) {
      const minimum = Number(minPrice);

      if (!Number.isFinite(minimum) || minimum < 0) {
        return res.status(400).json({
          message: "Minimum price must be a valid non-negative number.",
        });
      }

      priceFilter.$gte = minimum;
    }

    if (maxPrice !== undefined) {
      const maximum = Number(maxPrice);

      if (!Number.isFinite(maximum) || maximum < 0) {
        return res.status(400).json({
          message: "Maximum price must be a valid non-negative number.",
        });
      }

      priceFilter.$lte = maximum;
    }

    if (
      priceFilter.$gte !== undefined &&
      priceFilter.$lte !== undefined &&
      priceFilter.$gte > priceFilter.$lte
    ) {
      return res.status(400).json({
        message: "Minimum price cannot exceed maximum price.",
      });
    }

    if (Object.keys(priceFilter).length > 0) {
      query.price = priceFilter;
    }

    const pageNumber = Number(page);
    const pageSize = Number(limit);

    if (
      !Number.isInteger(pageNumber) ||
      pageNumber < 1 ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 50
    ) {
      return res.status(400).json({
        message: "Invalid pagination values.",
      });
    }

    const sortOptions = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      "price-low": { price: 1, createdAt: -1 },
      "price-high": { price: -1, createdAt: -1 },
    };

    if (!sortOptions[sort]) {
      return res.status(400).json({
        message: "Invalid sorting option.",
      });
    }

    const skip = (pageNumber - 1) * pageSize;

    const [properties, total] = await Promise.all([
      Property.find(query)
        .select("-imagePublicIds -rejectionReason -__v")
        .populate("agent", "name phone email")
        .sort(sortOptions[sort])
        .skip(skip)
        .limit(pageSize)
        .lean(),

      Property.countDocuments(query),
    ]);

    // Keep the existing frontend-compatible array response.
    res.set("X-Total-Count", String(total));
    res.set("X-Current-Page", String(pageNumber));
    res.set("X-Total-Pages", String(Math.ceil(total / pageSize)));

    return res.json(properties);
  } catch (error) {
    return next(error);
  }
});

// GET /api/properties/:id
// Only approved and available properties are public.
router.get("/:id", async (req, res, next) => {
  try {
    if (!validateObjectId(req.params.id)) {
      return res.status(400).json({
        message: "Invalid property ID.",
      });
    }

    const property = await Property.findOne({
      _id: req.params.id,
      status: "approved",
      availability: "available",
    })
      .select("-imagePublicIds -rejectionReason -__v")
      .populate("agent", "name phone email");

    if (!property) {
      return res.status(404).json({
        message: "Property not found.",
      });
    }

    return res.json(property);
  } catch (error) {
    return next(error);
  }
});

// --------------------------------------------------
// AGENT AND ADMIN ROUTES
// --------------------------------------------------

// GET /api/properties/agent/my-properties
router.get(
  "/agent/my-properties",
  protect,
  authorize("agent", "admin"),
  async (req, res, next) => {
    try {
      const properties = await Property.find({
        agent: req.user._id,
      }).sort({ createdAt: -1 });

      return res.json(properties);
    } catch (error) {
      return next(error);
    }
  },
);

// POST /api/properties
// Create a property with secure image validation and cleanup.
router.post(
  "/",
  protect,
  authorize("agent", "admin"),
  upload.array("images", MAX_IMAGES),
  async (req, res, next) => {
    const files = req.files || [];
    let uploadedImages = [];

    try {
      if (files.length === 0) {
        return res.status(400).json({
          message: "At least one property image is required.",
        });
      }

      for (const file of files) {
        if (!isValidImageSignature(file.buffer, file.mimetype)) {
          return res.status(400).json({
            message: "An uploaded file is not a valid JPEG, PNG or WebP image.",
          });
        }
      }

      const location = parseObjectField(req.body.location, "Location");

      const specifications = parseObjectField(
        req.body.specifications || {},
        "Specifications",
      );

      const price = Number(req.body.price);

      if (
        !Number.isFinite(price) ||
        price < 1 ||
        price > 100000000000
      ) {
        return res.status(400).json({
          message: "Enter a valid property price.",
        });
      }

      const bedrooms = Number(specifications.bedrooms ?? 0);
      const bathrooms = Number(specifications.bathrooms ?? 0);
      const areaSize = specifications.areaSize ?? "";

      if (
        !Number.isInteger(bedrooms) ||
        bedrooms < 0 ||
        bedrooms > 100 ||
        !Number.isInteger(bathrooms) ||
        bathrooms < 0 ||
        bathrooms > 100
      ) {
        return res.status(400).json({
          message:
            "Bedrooms and bathrooms must be whole numbers between 0 and 100.",
        });
      }

      if (typeof areaSize !== "string" || areaSize.length > 100) {
        return res.status(400).json({
          message: "Area size must not exceed 100 characters.",
        });
      }

      if (
        typeof req.body.title !== "string" ||
        typeof req.body.description !== "string"
      ) {
        return res.status(400).json({
          message: "Title and description are required.",
        });
      }

      if (
        !ALLOWED_LISTING_TYPES.includes(req.body.listingType) ||
        !ALLOWED_CATEGORIES.includes(req.body.propertyCategory)
      ) {
        return res.status(400).json({
          message: "Invalid property category or listing type.",
        });
      }

      if (
        req.body.propertyCategory === "land" &&
        req.body.listingType !== "sale"
      ) {
        return res.status(400).json({
          message: "Land properties can only be listed for sale.",
        });
      }

      // allSettled waits for every upload, so successful uploads
      // are collected even if another upload fails.
      const uploadResults = await Promise.allSettled(
        files.map((file) => uploadToCloudinary(file.buffer)),
      );

      uploadedImages = uploadResults
        .filter((result) => result.status === "fulfilled")
        .map((result) => result.value);

      const uploadFailures = uploadResults.filter(
        (result) => result.status === "rejected",
      );

      if (uploadFailures.length > 0) {
        const cleanupIds = uploadedImages.map((image) => image.publicId);

        try {
          await deleteCloudinaryImages(cleanupIds);
        } catch (cleanupError) {
          console.error(
            "Cloudinary cleanup failed after an incomplete upload:",
            cleanupError.cleanupFailures || cleanupError.message,
          );
        }

        const error = new Error(
          "One or more images could not be uploaded. Please try again.",
        );

        error.status = 502;
        return next(error);
      }

      const property = await Property.create({
        title: req.body.title,
        description: req.body.description,
        price,
        listingType: req.body.listingType,
        propertyCategory: req.body.propertyCategory,
        location: {
          district: location.district,
          landmark: location.landmark || "",
        },
        specifications: {
          bedrooms,
          bathrooms,
          areaSize: areaSize.trim(),
        },
        images: uploadedImages.map((image) => image.url),
        imagePublicIds: uploadedImages.map((image) => image.publicId),
        agent: req.user._id,
        status: req.user.role === "admin" ? "approved" : "pending",
        availability: "available",
      });

      return res.status(201).json({
        message: "Property created successfully.",
        property,
      });
    } catch (error) {
      // If database creation fails, remove uploaded Cloudinary assets.
      if (uploadedImages.length > 0) {
        try {
          await deleteCloudinaryImages(
            uploadedImages.map((image) => image.publicId),
          );
        } catch (cleanupError) {
          console.error(
            "Cloudinary cleanup failed after property creation error:",
            cleanupError.cleanupFailures || cleanupError.message,
          );
        }
      }

      return next(error);
    }
  },
);

// --------------------------------------------------
// EDIT PROPERTY
// PUT /api/properties/:id
// Only the property owner or an admin can edit it.
// --------------------------------------------------

router.put(
  "/:id",
  protect,
  authorize("agent", "admin"),
  upload.array("images", MAX_IMAGES),
  async (req, res, next) => {
    let uploadedImages = [];
    let databaseUpdated = false;

    try {
      if (!validateObjectId(req.params.id)) {
        return res.status(400).json({
          message: "Invalid property ID.",
        });
      }

      const property = await Property.findById(req.params.id);

      if (!property) {
        return res.status(404).json({
          message: "Property not found.",
        });
      }

      const isOwner = property.agent.toString() === req.user._id.toString();

      if (!isOwner && req.user.role !== "admin") {
        return res.status(403).json({
          message: "You cannot edit another user's property.",
        });
      }

      // Parse and validate the image IDs that the user wants to keep.
      let keepImagePublicIds;

      try {
        keepImagePublicIds = JSON.parse(req.body.keepImagePublicIds);
      } catch {
        return res.status(400).json({
          message: "keepImagePublicIds must contain a valid JSON array.",
        });
      }

      if (
        !Array.isArray(keepImagePublicIds) ||
        !keepImagePublicIds.every(
          (id) => typeof id === "string" && id.trim().length > 0,
        )
      ) {
        return res.status(400).json({
          message: "Invalid retained image identifiers.",
        });
      }

      if (new Set(keepImagePublicIds).size !== keepImagePublicIds.length) {
        return res.status(400).json({
          message: "Duplicate image identifiers are not allowed.",
        });
      }

      const existingImages = Array.isArray(property.images)
        ? property.images
        : [];

      const existingPublicIds = Array.isArray(property.imagePublicIds)
        ? property.imagePublicIds
        : [];

      // Prevent unsafe image mapping when stored arrays are inconsistent.
      // An empty public ID array is allowed for legacy properties.
      if (
        existingPublicIds.length > 0 &&
        existingPublicIds.length !== existingImages.length
      ) {
        return res.status(409).json({
          message:
            "This property's image records need maintenance before editing. Please contact an administrator.",
        });
      }

      const existingPublicIdSet = new Set(existingPublicIds);

      // Never allow a client to retain an image belonging to another property.
      const unknownPublicIds = keepImagePublicIds.filter(
        (id) => !existingPublicIdSet.has(id),
      );

      if (unknownPublicIds.length > 0) {
        return res.status(400).json({
          message:
            "One or more selected images do not belong to this property.",
        });
      }

      const keepSet = new Set(keepImagePublicIds);

      const retainedImages = [];
      const retainedPublicIds = [];

      existingImages.forEach((url, index) => {
        const publicId = existingPublicIds[index];

        // Keep legacy images in their original positions.
        if (!publicId) {
          retainedImages.push(url);
          retainedPublicIds.push(null);
          return;
        }

        // Keep Cloudinary images only when requested.
        if (keepSet.has(publicId)) {
          retainedImages.push(url);
          retainedPublicIds.push(publicId);
        }
      });

      const files = req.files || [];

      if (files.length > MAX_IMAGES) {
        return res.status(400).json({
          message: `You can upload a maximum of ${MAX_IMAGES} images.`,
        });
      }

      for (const file of files) {
        if (!isValidImageSignature(file.buffer, file.mimetype)) {
          return res.status(400).json({
            message: "An uploaded file is not a valid JPEG, PNG or WebP image.",
          });
        }
      }

      const totalImages = retainedImages.length + files.length;

      if (totalImages < 1) {
        return res.status(400).json({
          message: "A property must have at least one image.",
        });
      }

      if (totalImages > MAX_IMAGES) {
        return res.status(400).json({
          message: `A property cannot have more than ${MAX_IMAGES} images.`,
        });
      }

      // Validate property details.
      const { title, description } = req.body;
      const price = Number(req.body.price);

      if (
        typeof title !== "string" ||
        title.trim().length < 5 ||
        title.trim().length > 120
      ) {
        return res.status(400).json({
          message: "Title must contain between 5 and 120 characters.",
        });
      }

      if (
        typeof description !== "string" ||
        description.trim().length < 15 ||
        description.trim().length > 5000
      ) {
        return res.status(400).json({
          message: "Description must contain between 15 and 5000 characters.",
        });
      }

      if (!Number.isFinite(price) || price < 1 || price > 100000000000) {
        return res.status(400).json({
          message: "Enter a valid property price.",
        });
      }

      if (
        !ALLOWED_LISTING_TYPES.includes(req.body.listingType) ||
        !ALLOWED_CATEGORIES.includes(req.body.propertyCategory)
      ) {
        return res.status(400).json({
          message: "Invalid property category or listing type.",
        });
      }

      if (
        req.body.propertyCategory === "land" &&
        req.body.listingType !== "sale"
      ) {
        return res.status(400).json({
          message: "Land properties can only be listed for sale.",
        });
      }

      const location = parseObjectField(req.body.location, "Location");

      const specifications = parseObjectField(
        req.body.specifications,
        "Specifications",
      );

      if (
        typeof location.district !== "string" ||
        location.district.trim().length < 2 ||
        location.district.trim().length > 100
      ) {
        return res.status(400).json({
          message: "Enter a valid property district.",
        });
      }

      const landmark = location.landmark ?? "";

      if (typeof landmark !== "string" || landmark.length > 200) {
        return res.status(400).json({
          message: "Landmark must not exceed 200 characters.",
        });
      }

      const bedrooms = Number(specifications.bedrooms ?? 0);
      const bathrooms = Number(specifications.bathrooms ?? 0);
      const areaSize = specifications.areaSize ?? "";

      if (
        !Number.isInteger(bedrooms) ||
        bedrooms < 0 ||
        bedrooms > 100 ||
        !Number.isInteger(bathrooms) ||
        bathrooms < 0 ||
        bathrooms > 100
      ) {
        return res.status(400).json({
          message:
            "Bedrooms and bathrooms must be whole numbers between 0 and 100.",
        });
      }

      if (typeof areaSize !== "string" || areaSize.length > 100) {
        return res.status(400).json({
          message: "Area size must not exceed 100 characters.",
        });
      }

      // Upload new images only after all input validation succeeds.
      const uploadResults = await Promise.allSettled(
        files.map((file) => uploadToCloudinary(file.buffer)),
      );

      uploadedImages = uploadResults
        .filter((result) => result.status === "fulfilled")
        .map((result) => result.value);

      const uploadFailures = uploadResults.filter(
        (result) => result.status === "rejected",
      );

      if (uploadFailures.length > 0) {
        const error = new Error(
          "One or more images could not be uploaded. Please try again.",
        );

        error.status = 502;
        throw error;
      }

      // Build the final image arrays from trusted database records
      // and successful Cloudinary upload results.
      const finalImages = [
        ...retainedImages,
        ...uploadedImages.map((image) => image.url),
      ];

      const finalPublicIds = [
        ...retainedPublicIds,
        ...uploadedImages.map((image) => image.publicId),
      ];

      // Update only explicitly permitted fields.
      property.title = title.trim();
      property.description = description.trim();
      property.price = price;
      property.listingType = req.body.listingType;
      property.propertyCategory = req.body.propertyCategory;

      property.location = {
        district: location.district.trim(),
        landmark: landmark.trim(),
      };

      property.specifications = {
        bedrooms,
        bathrooms,
        areaSize: areaSize.trim(),
      };

      property.images = finalImages;
      property.imagePublicIds = finalPublicIds;

      // Availability remains unchanged.
      // Agent edits require fresh admin moderation.
      if (req.user.role === "agent") {
        property.status = "pending";
        property.rejectionReason = "";
      }

      await property.save();
      databaseUpdated = true;

      // Delete removed Cloudinary assets only after the database save.
      const removedPublicIds = existingPublicIds.filter(
        (id) => id && !keepSet.has(id),
      );

      let cleanupStatus = "completed";
      let cleanupFailures = [];

      if (removedPublicIds.length > 0) {
        try {
          await deleteCloudinaryImages(removedPublicIds);
        } catch (cleanupError) {
          cleanupStatus = "partial";
          cleanupFailures = cleanupError.cleanupFailures || [];

          console.error(
            "Cloudinary cleanup failed after property edit:",
            cleanupFailures,
          );
        }
      }

      return res.json({
        message:
          req.user.role === "agent"
            ? "Property updated successfully and submitted for admin approval."
            : "Property updated successfully.",
        property,
        cloudinaryCleanup: cleanupStatus,
        cleanupFailures,
      });
    } catch (error) {
      // Remove newly uploaded images if the database update failed.
      // Do not delete them after a successful database save.
      if (!databaseUpdated && uploadedImages.length > 0) {
        try {
          await deleteCloudinaryImages(
            uploadedImages.map((image) => image.publicId),
          );
        } catch (cleanupError) {
          console.error(
            "Cloudinary cleanup failed after property edit error:",
            cleanupError.cleanupFailures || cleanupError.message,
          );
        }
      }

      return next(error);
    }
  },
);

// DELETE /api/properties/:id
// Only the property owner or an admin can delete it.
router.delete(
  "/:id",
  protect,
  authorize("agent", "admin"),
  async (req, res, next) => {
    try {
      if (!validateObjectId(req.params.id)) {
        return res.status(400).json({
          message: "Invalid property ID.",
        });
      }

      const property = await Property.findById(req.params.id);

      if (!property) {
        return res.status(404).json({
          message: "Property not found.",
        });
      }

      const isOwner = property.agent.toString() === req.user._id.toString();

      if (!isOwner && req.user.role !== "admin") {
        return res.status(403).json({
          message: "You cannot delete another user's property.",
        });
      }

      const publicIds = Array.isArray(property.imagePublicIds)
        ? property.imagePublicIds
        : [];

      // Clean Cloudinary first. If cleanup fails, preserve the property
      // and its favorites references.
      if (publicIds.length > 0) {
        await deleteCloudinaryImages(publicIds);
      }

      // Delete the property from MongoDB.
      await property.deleteOne();

      // Remove the deleted property from every customer's favorites.
      // This cleanup must not turn a successful deletion into a failed
      // response because the property has already been deleted.
      let favoritesCleanup = "completed";

      try {
        await User.updateMany(
          { favorites: property._id },
          {
            $pull: {
              favorites: property._id,
            },
          },
        );
      } catch (cleanupError) {
        favoritesCleanup = "failed";

        console.error(
          "Favorites cleanup failed after property deletion:",
          cleanupError,
        );
      }

      return res.json({
        message: "Property deleted successfully.",
        cloudinaryCleanup:
          publicIds.length > 0
            ? "completed"
            : "not_available_for_legacy_images",
        favoritesCleanup,
      });
    } catch (error) {
      return next(error);
    }
  },
);

// PATCH /api/properties/:id/availability
// Availability is separate from admin moderation.
router.patch(
  "/:id/availability",
  protect,
  authorize("agent", "admin"),
  async (req, res, next) => {
    try {
      if (!validateObjectId(req.params.id)) {
        return res.status(400).json({
          message: "Invalid property ID.",
        });
      }

      const { availability } = req.body;

      if (!ALLOWED_AVAILABILITY.includes(availability)) {
        return res.status(400).json({
          message: "Invalid availability value.",
        });
      }

      const property = await Property.findById(req.params.id);

      if (!property) {
        return res.status(404).json({
          message: "Property not found.",
        });
      }

      const isOwner = property.agent.toString() === req.user._id.toString();

      if (!isOwner && req.user.role !== "admin") {
        return res.status(403).json({
          message: "You cannot update another user's property.",
        });
      }

      property.availability = availability;
      await property.save();

      return res.json({
        message: "Property availability updated.",
        property,
      });
    } catch (error) {
      return next(error);
    }
  },
);

// --------------------------------------------------
// ADMIN ROUTES
// --------------------------------------------------

// GET /api/properties/admin/all
router.get(
  "/admin/all",
  protect,
  authorize("admin"),
  async (req, res, next) => {
    try {
      const properties = await Property.find()
        .populate("agent", "name email phone")
        .sort({ createdAt: -1 });

      return res.json(properties);
    } catch (error) {
      return next(error);
    }
  },
);

// PATCH /api/properties/:id/status
// Admin moderation with a required reason for rejection.
router.patch(
  "/:id/status",
  protect,
  authorize("admin"),
  async (req, res, next) => {
    try {
      if (!validateObjectId(req.params.id)) {
        return res.status(400).json({
          message: "Invalid property ID.",
        });
      }

      const { status, rejectionReason } = req.body;

      if (!ALLOWED_STATUSES.includes(status)) {
        return res.status(400).json({
          message: "Invalid moderation status.",
        });
      }

      if (status === "rejected") {
        if (
          typeof rejectionReason !== "string" ||
          rejectionReason.trim().length < 5 ||
          rejectionReason.trim().length > 1000
        ) {
          return res.status(400).json({
            message:
              "Rejection reason must contain between 5 and 1000 characters.",
          });
        }
      }

      const property = await Property.findById(req.params.id);

      if (!property) {
        return res.status(404).json({
          message: "Property not found.",
        });
      }

      property.status = status;
      property.rejectionReason =
        status === "rejected" ? rejectionReason.trim() : "";

      await property.save();

      return res.json({
        message: `Property ${status} successfully.`,
        property,
      });
    } catch (error) {
      return next(error);
    }
  },
);

module.exports = router;
