const express = require("express");
const mongoose = require("mongoose");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const User = require("../models/User");
const Property = require("../models/Property");
const PropertyTransaction = require("../models/PropertyTransaction");
const { protect, authorize } = require("../middleware/authMiddleware");
const { cloudinary, propertyUpload } = require("../config/cloudinary");
const CloudinaryCleanup = require("../models/CloudinaryCleanup");
const { isValidObjectId } = require("../utils/validators");
const { getRevenueSummary } = require("../services/propertyTransactionService");
const { resolveAccountContext, AccountAccessError } = require("../services/agentAccountService");
const {
  GLOBAL_MAX_IMAGES,
  EntitlementError,
  isActiveListingState,
  buildAccountOwnershipFilter,
  resolveAccountForProperty,
  resolveEffectiveEntitlementForProperty,
  resolveEffectiveEntitlementsForProperties,
  runWithAccountEntitlementLock,
  assertActiveListingQuota,
  assertImageEntitlementOnCreate,
  assertImageEntitlementOnEdit,
  assertVideoEntitlement,
  applyPublicMediaEntitlements,
  reconcileAccountVisibility,
} = require("../services/entitlementService");

const router = express.Router();

const requestedAccountId = (req) => req.get("x-agent-account-id") || req.query.accountId || req.body?.accountId;
const resolvePropertyAccount = async (req, res, next) => {
  if (req.user.role === "admin") return next();
  try {
    req.accountContext = await resolveAccountContext(req.user, requestedAccountId(req), "property");
    return next();
  } catch (error) {
    if (error instanceof AccountAccessError) return res.status(error.status).json({ code: error.code, message: error.message });
    return next(error);
  }
};
const authorizePropertyAccount = async (req, property) => {
  if (req.user.role === "admin") return true;
  const context = await resolveAccountContext(req.user, requestedAccountId(req), "property");
  if (property.accountId) {
    if (String(property.accountId) !== String(context.account._id)) return false;
  } else if (context.account.type !== "personal" || String(property.agent) !== String(req.user._id)) {
    return false;
  }
  req.accountContext = context;
  return true;
};
const sendAccountAccessError = (res, error) => {
  if (!(error instanceof AccountAccessError)) return false;
  res.status(error.status).json({ code: error.code, message: error.message });
  return true;
};
const sendEntitlementError = (res, error) => {
  if (!(error instanceof EntitlementError)) return false;
  const payload = { code: error.code, message: error.message };
  if (error.details !== undefined) payload.details = error.details;
  res.status(error.status).json(payload);
  return true;
};

const ALLOWED_LISTING_TYPES = ["rent", "sale"];
const ALLOWED_CATEGORIES = ["house", "land", "apartment"];
const ALLOWED_AVAILABILITY = ["available", "rented", "sold"];
const ALLOWED_STATUSES = ["pending", "approved", "rejected"];

const MAX_IMAGES = GLOBAL_MAX_IMAGES;
const MAX_DOCUMENTS = 5;
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const MAX_DOCUMENT_SIZE = 10 * 1024 * 1024;
const MAX_VIDEO_SIZE = 50 * 1024 * 1024;

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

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

const isValidImageSignature = (buffer, mimeType) => {
  if (!Buffer.isBuffer(buffer)) return false;

  if (mimeType === "image/jpeg") {
    return (
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff
    );
  }

  if (mimeType === "image/png") {
    const signature = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);

    return buffer.length >= 8 && buffer.subarray(0, 8).equals(signature);
  }

  if (mimeType === "image/webp") {
    return (
      buffer.length >= 12 &&
      buffer.toString("ascii", 0, 4) === "RIFF" &&
      buffer.toString("ascii", 8, 12) === "WEBP"
    );
  }

  return false;
};

const uploadToCloudinary = (buffer) =>
  new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "hantiraad_properties",
        resource_type: "image",
        allowed_formats: ["jpg", "jpeg", "png", "webp"],
      },
      (error, result) => {
        if (error) return reject(error);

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

const cleanDisplayFilename = (filename) => {
  const base = path.basename(String(filename || "document").replace(/\\/g, "/"));
  const safe = base.replace(/[\u0000-\u001f\u007f]/g, "_").trim().slice(0, 180);
  return safe || "document";
};

const propertyResponse = (property) => {
  const value = property.toObject ? property.toObject() : { ...property };
  value.documents = (value.documents || []).map(({ documentId, filename, mimeType, size }) => ({ documentId, filename, mimeType, size }));
  if (value.video) {
    const { videoId, filename, mimeType, size } = value.video;
    value.video = { videoId, filename, mimeType, size };
  }
  return value;
};

const isValidDocumentSignature = (buffer, mimeType) => {
  if (!Buffer.isBuffer(buffer)) return false;
  if (mimeType === "application/pdf") return buffer.length >= 5 && buffer.subarray(0, 5).toString("ascii") === "%PDF-";
  if (mimeType === "image/jpeg") return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mimeType === "image/png") return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return false;
};

const uploadPrivateDocument = (file) => new Promise((resolve, reject) => {
  const storageId = `hantiraad_private_documents/${randomUUID()}`;
  const stream = cloudinary.uploader.upload_stream({
    resource_type: "raw",
    type: "authenticated",
    public_id: storageId,
    overwrite: false,
  }, (error, result) => {
    if (error) return reject(error);
    if (!result?.public_id) return reject(new Error("Cloudinary returned an invalid private document result."));
    resolve({
      documentId: randomUUID(),
      storageId: result.public_id,
      filename: cleanDisplayFilename(file.originalname),
      mimeType: file.mimetype,
      size: file.size,
    });
  });
  stream.on("error", reject);
  stream.end(file.buffer);
});

const deletePrivateDocuments = async (storageIds = []) => {
  const results = await Promise.allSettled([...new Set(storageIds)].map((storageId) =>
    cloudinary.uploader.destroy(storageId, { resource_type: "raw", type: "authenticated", invalidate: true }),
  ));
  const failures = results.filter((result) => result.status === "rejected" || !["ok", "not found"].includes(result.value?.result));
  if (failures.length) throw new Error("One or more private documents could not be deleted from storage.");
};

const validateDocuments = (files) => files.every((file) =>
  file.size <= MAX_DOCUMENT_SIZE && isValidDocumentSignature(file.buffer, file.mimetype),
);

const isValidMp4Signature = (buffer, mimeType) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;
  const hasFtypBox = buffer.toString("ascii", 4, 8) === "ftyp";
  if (mimeType === "video/mp4") return hasFtypBox && buffer.toString("ascii", 8, 12) !== "qt  ";
  return mimeType === "video/quicktime" && hasFtypBox && buffer.toString("ascii", 8, 12) === "qt  ";
};

const uploadPrivateVideo = (file) => new Promise((resolve, reject) => {
  const storageId = `hantiraad_private_videos/${randomUUID()}`;
  const stream = cloudinary.uploader.upload_stream({
    resource_type: "video",
    type: "authenticated",
    public_id: storageId,
    overwrite: false,
  }, (error, result) => {
    if (error) return reject(error);
    if (!result?.public_id) return reject(new Error("Cloudinary returned an invalid private video result."));
    resolve({
      videoId: randomUUID(),
      storageId: result.public_id,
      filename: cleanDisplayFilename(file.originalname),
      mimeType: file.mimetype,
      size: file.size,
    });
  });
  stream.on("error", reject);
  stream.end(file.buffer);
});

const validateVideoFile = (file) =>
  file.size <= MAX_VIDEO_SIZE && isValidMp4Signature(file.buffer, file.mimetype);

const deletePrivateVideo = async (storageId) => {
  const result = await cloudinary.uploader.destroy(storageId, {
    resource_type: "video",
    type: "authenticated",
    invalidate: true,
  });
  if (!["ok", "not found"].includes(result?.result)) {
    throw new Error("The private property video could not be deleted from storage.");
  }
};

const createVideoAccessUrl = (video) => {
  const extension = video.mimeType === "video/quicktime" ? "mov" : "mp4";
  const expiresAt = Math.floor(Date.now() / 1000) + 300;
  return {
    url: cloudinary.utils.private_download_url(video.storageId, extension, {
      resource_type: "video",
      type: "authenticated",
      expires_at: expiresAt,
      attachment: false,
    }),
    expiresAt,
  };
};

const authorizeDocumentProperty = async (req, res, next) => {
  try {
    if (!validateObjectId(req.params.propertyId)) {
      return res.status(400).json({ code: "INVALID_PROPERTY_ID", message: "Invalid property ID." });
    }
    const property = await Property.findById(req.params.propertyId).select("+documents.storageId +video.storageId");
    if (!property) return res.status(404).json({ code: "PROPERTY_NOT_FOUND", message: "Property not found." });
    if (!(await authorizePropertyAccount(req, property))) {
      return res.status(403).json({ code: "FORBIDDEN", message: "You cannot access media for another account's property." });
    }

    if (property.archivedAt) return res.status(409).json({ code: "PROPERTY_TRANSACTION_NOT_ALLOWED", message: "Archived properties cannot be edited or reactivated." });
    req.documentProperty = property;
    next();
  } catch (error) { if (!sendAccountAccessError(res, error)) next(error); }
};

const normalizePublicIds = (publicIds = []) => [
  ...new Set(
    publicIds.filter(
      (publicId) => typeof publicId === "string" && publicId.trim().length > 0,
    ),
  ),
];

const deleteCloudinaryImages = async (publicIds = []) => {
  const uniquePublicIds = normalizePublicIds(publicIds);

  if (uniquePublicIds.length === 0) return;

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

/*
 * Save a cleanup job before deleting Cloudinary assets.
 *
 * deleteOnlyIfPropertyMissing:
 * - true: used when a property is being deleted.
 * - false: used for orphaned uploads and images removed during editing.
 *
 * If MongoDB cannot save the job, attempt direct cleanup as a fallback.
 */
const queueCloudinaryCleanup = async (
  publicIds,
  { propertyId = null, deleteOnlyIfPropertyMissing = false, resourceType = "image" } = {},
) => {
  const uniquePublicIds = normalizePublicIds(publicIds);

  if (uniquePublicIds.length === 0) {
    return {
      status: "not_required",
      cleanupJobId: null,
      cleanupFailures: [],
    };
  }

  try {
    const cleanupJob = await CloudinaryCleanup.create({
      propertyId,
      publicIds: uniquePublicIds,
      deleteOnlyIfPropertyMissing,
      resourceType,
    });

    return {
      status: "queued",
      cleanupJobId: cleanupJob._id,
      cleanupFailures: [],
    };
  } catch (queueError) {
    console.error(
      "Could not save Cloudinary cleanup job. Attempting direct cleanup:",
      queueError.message,
    );

    try {
      if (resourceType === "raw") await deletePrivateDocuments(uniquePublicIds);
      else if (resourceType === "video") await Promise.all(uniquePublicIds.map(deletePrivateVideo));
      else await deleteCloudinaryImages(uniquePublicIds);

      return {
        status: "completed",
        cleanupJobId: null,
        cleanupFailures: [],
      };
    } catch (cleanupError) {
      const cleanupFailures = cleanupError.cleanupFailures || [
        {
          publicId: uniquePublicIds.join(", "),
          reason: cleanupError.message,
        },
      ];

      console.error(
        "Cloudinary fallback cleanup also failed:",
        cleanupFailures,
      );

      return {
        status: "failed",
        cleanupJobId: null,
        cleanupFailures,
      };
    }
  }
};

const reportCleanupFailure = (error, cleanupResult, context) => {
  if (cleanupResult?.status !== "failed") return;

  console.error(
    `${context}: Cloudinary cleanup could not be completed:`,
    cleanupResult.cleanupFailures,
  );

  error.cleanupWarning =
    "Some uploaded images could not be cleaned up. Please contact support if the problem continues.";
};

const validateObjectId = (id) => isValidObjectId(id);

const validatePropertyInput = (body) => {
  const errors = [];

  const { title, description, listingType, propertyCategory } = body;

  if (
    typeof title !== "string" ||
    title.trim().length < 5 ||
    title.trim().length > 120
  ) {
    errors.push("Title must contain between 5 and 120 characters.");
  }

  if (
    typeof description !== "string" ||
    description.trim().length < 15 ||
    description.trim().length > 5000
  ) {
    errors.push("Description must contain between 15 and 5000 characters.");
  }

  const price = Number(body.price);

  if (!Number.isFinite(price) || price < 1 || price > 100000000000) {
    errors.push("Enter a valid property price.");
  }

  if (
    !ALLOWED_LISTING_TYPES.includes(listingType) ||
    !ALLOWED_CATEGORIES.includes(propertyCategory)
  ) {
    errors.push("Invalid property category or listing type.");
  }

  if (propertyCategory === "land" && listingType !== "sale") {
    errors.push("Land properties can only be listed for sale.");
  }

  let location;
  let specifications;

  try {
    location = parseObjectField(body.location, "Location");
  } catch (error) {
    errors.push(error.message);
  }

  try {
    specifications = parseObjectField(
      body.specifications ?? {},
      "Specifications",
    );
  } catch (error) {
    errors.push(error.message);
  }

  if (location) {
    if (
      typeof location.district !== "string" ||
      location.district.trim().length < 2 ||
      location.district.trim().length > 100
    ) {
      errors.push("Enter a valid property district.");
    }

    const landmark = location.landmark ?? "";

    if (typeof landmark !== "string" || landmark.trim().length > 200) {
      errors.push("Landmark must not exceed 200 characters.");
    }
  }

  let bedrooms = 0;
  let bathrooms = 0;
  let areaSize = "";

  if (specifications) {
    bedrooms = Number(specifications.bedrooms ?? 0);
    bathrooms = Number(specifications.bathrooms ?? 0);
    areaSize = specifications.areaSize ?? "";

    if (
      !Number.isInteger(bedrooms) ||
      bedrooms < 0 ||
      bedrooms > 100 ||
      !Number.isInteger(bathrooms) ||
      bathrooms < 0 ||
      bathrooms > 100
    ) {
      errors.push(
        "Bedrooms and bathrooms must be whole numbers between 0 and 100.",
      );
    }

    if (typeof areaSize !== "string" || areaSize.trim().length > 100) {
      errors.push("Area size must not exceed 100 characters.");
    }
  }

  if (propertyCategory === "land") {
    bedrooms = 0;
    bathrooms = 0;
  }

  if (errors.length > 0) return { errors };

  return {
    errors: [],
    data: {
      title: title.trim(),
      description: description.trim(),
      price,
      listingType,
      propertyCategory,
      location: {
        district: location.district.trim(),
        landmark: (location.landmark ?? "").trim(),
      },
      specifications: {
        bedrooms,
        bathrooms,
        areaSize: areaSize.trim(),
      },
    },
  };
};

// --------------------------------------------------
// PUBLIC ROUTES
// --------------------------------------------------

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
      archivedAt: null,
      entitlementVisibility: mongoose.trusted({ $ne: "hidden" }),
    };

    if (listingType) {
      if (!ALLOWED_LISTING_TYPES.includes(listingType)) {
        return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid listing type." });
      }

      query.listingType = listingType;
    }

    if (propertyCategory) {
      if (!ALLOWED_CATEGORIES.includes(propertyCategory)) {
        return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid property category." });
      }

      query.propertyCategory = propertyCategory;
    }

    if (district) {
      if (
        typeof district !== "string" ||
        district.trim().length === 0 ||
        district.length > 100
      ) {
        return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid district filter." });
      }

      query["location.district"] = new RegExp(
        escapeRegex(district.trim()),
        "i",
      );
    }

    if (keyword) {
      if (typeof keyword !== "string" || keyword.length > 100) {
        return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid search keyword." });
      }

      const safeKeyword = escapeRegex(keyword.trim());

      if (safeKeyword) {
        const keywordPattern = mongoose.trusted({ $regex: safeKeyword, $options: "i" });
        query.$or = [
          { title: keywordPattern },
          { description: keywordPattern },
          { "location.district": keywordPattern },
          { "location.landmark": keywordPattern },
        ];
      }
    }

    const priceFilter = {};

    if (minPrice !== undefined) {
      const minimum = Number(minPrice);

      if (!Number.isFinite(minimum) || minimum < 0) {
        return res.status(400).json({
          code: "VALIDATION_ERROR", message: "Minimum price must be a valid non-negative number.",
        });
      }

      priceFilter.$gte = minimum;
    }

    if (maxPrice !== undefined) {
      const maximum = Number(maxPrice);

      if (!Number.isFinite(maximum) || maximum < 0) {
        return res.status(400).json({
          code: "VALIDATION_ERROR", message: "Maximum price must be a valid non-negative number.",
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
        code: "VALIDATION_ERROR", message: "Minimum price cannot exceed maximum price.",
      });
    }

    if (Object.keys(priceFilter).length > 0) {
      query.price = mongoose.trusted(priceFilter);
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
      return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid pagination values." });
    }

    const sortOptions = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      "price-low": { price: 1, createdAt: -1 },
      "price-high": { price: -1, createdAt: -1 },
    };

    if (!sortOptions[sort]) {
      return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid sorting option." });
    }

    const skip = (pageNumber - 1) * pageSize;

    const [properties, total] = await Promise.all([
      Property.find(query)
        .select("-imagePublicIds -documents -rejectionReason -__v")
        .populate("agent", "name phone email")
        .sort(sortOptions[sort])
        .skip(skip)
        .limit(pageSize)
        .lean(),
      Property.countDocuments(query),
    ]);

    const entitlements = await resolveEffectiveEntitlementsForProperties(properties);
    const publicProperties = properties.map((property) =>
      applyPublicMediaEntitlements(property, entitlements.get(String(property._id))?.plan),
    );

    res.set("X-Total-Count", String(total));
    res.set("X-Current-Page", String(pageNumber));
    res.set("X-Total-Pages", String(Math.ceil(total / pageSize)));

    return res.json(publicProperties);
  } catch (error) {
    return next(error);
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    if (!validateObjectId(req.params.id)) {
      return res.status(400).json({ code: "INVALID_PROPERTY_ID", message: "Invalid property ID." });
    }

    const property = await Property.findOne({
      _id: req.params.id,
      status: "approved",
      availability: "available",
      archivedAt: null,
      entitlementVisibility: mongoose.trusted({ $ne: "hidden" }),
    })
      .select("-imagePublicIds -documents -rejectionReason -__v")
      .populate("agent", "name phone email")
      .lean();

    if (!property) {
      return res.status(404).json({ code: "PROPERTY_NOT_FOUND", message: "Property not found." });
    }

    const entitlement = await resolveEffectiveEntitlementForProperty(property);
    return res.json(applyPublicMediaEntitlements(property, entitlement.plan));
  } catch (error) {
    return next(error);
  }
});

// Private document metadata and bytes are available only to the property owner
// or an authenticated admin. Customer routes never expose the storage IDs.
router.get("/documents/:propertyId", protect, authorize("agent", "admin"), authorizeDocumentProperty, (req, res) => {
  return res.json((req.documentProperty.documents || []).map(({ documentId, filename, mimeType, size }) => ({ documentId, filename, mimeType, size })));
});

router.get("/documents/:propertyId/:documentId", protect, authorize("agent", "admin"), authorizeDocumentProperty, async (req, res, next) => {
  try {
    const document = (req.documentProperty.documents || []).find((item) => item.documentId === req.params.documentId);
    if (!document?.storageId) return res.status(404).json({ code: "DOCUMENT_NOT_FOUND", message: "Property document not found." });
    const extension = document.mimeType === "application/pdf" ? "pdf" : document.mimeType === "image/png" ? "png" : "jpg";
    const signedUrl = cloudinary.utils.private_download_url(document.storageId, extension, {
      resource_type: "raw",
      type: "authenticated",
      expires_at: Math.floor(Date.now() / 1000) + 300,
      attachment: false,
    });
    const response = await fetch(signedUrl);
    if (!response.ok) return res.status(502).json({ code: "DOCUMENT_UNAVAILABLE", message: "The private document is temporarily unavailable." });
    res.set("Content-Type", document.mimeType);
    res.set("Content-Length", String(document.size));
    res.set("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(document.filename)}`);
    res.set("Cache-Control", "private, no-store");
    return res.send(Buffer.from(await response.arrayBuffer()));
  } catch (error) { return next(error); }
});

router.delete("/documents/:propertyId/:documentId", protect, authorize("agent", "admin"), authorizeDocumentProperty, async (req, res, next) => {
  try {
    const property = req.documentProperty;
    const document = (property.documents || []).find((item) => item.documentId === req.params.documentId);
    if (!document) return res.status(404).json({ code: "DOCUMENT_NOT_FOUND", message: "Property document not found." });
    const storageId = document.storageId;
    property.documents = property.documents.filter((item) => item.documentId !== req.params.documentId);
    await property.save();
    if (storageId) {
      await queueCloudinaryCleanup([storageId], { propertyId: property._id, deleteOnlyIfPropertyMissing: false, resourceType: "raw" });
    }
    return res.json({ message: "Property document removed." });
  } catch (error) { return next(error); }
});

router.get("/videos/:propertyId", protect, authorize("agent", "admin"), authorizeDocumentProperty, (req, res) => {
  if (!req.documentProperty.video?.storageId) {
    return res.status(404).json({ code: "VIDEO_NOT_FOUND", message: "Property video not found." });
  }
  return res.json(createVideoAccessUrl(req.documentProperty.video));
});

router.delete("/videos/:propertyId", protect, authorize("agent"), authorizeDocumentProperty, async (req, res, next) => {
  try {
    const property = req.documentProperty;
    if (!property.video) return res.status(404).json({ code: "VIDEO_NOT_FOUND", message: "Property video not found." });
    const storageId = property.video.storageId;
    property.video = undefined;
    await property.save();
    if (storageId) {
      await queueCloudinaryCleanup([storageId], { propertyId: property._id, deleteOnlyIfPropertyMissing: false, resourceType: "video" });
    }
    return res.json({ message: "Property video removed." });
  } catch (error) { return next(error); }
});

// Public video URLs are signed and issued only for approved, available properties.
router.get("/:id/video", async (req, res, next) => {
  try {
    if (!validateObjectId(req.params.id)) {
      return res.status(400).json({ code: "INVALID_PROPERTY_ID", message: "Invalid property ID." });
    }
    const property = await Property.findOne({
      _id: req.params.id,
      status: "approved",
      availability: "available",
      archivedAt: null,
      entitlementVisibility: mongoose.trusted({ $ne: "hidden" }),
    }).select("+video.storageId video.videoId video.filename video.mimeType video.size status availability accountId agent");
    if (!property?.video?.storageId) {
      return res.status(404).json({ code: "VIDEO_NOT_FOUND", message: "Approved property video not found." });
    }
    const entitlement = await resolveEffectiveEntitlementForProperty(property);
    if (!entitlement.limits.videoEnabled) {
      return res.status(403).json({ code: "VIDEO_NOT_ENTITLED", message: "Property video playback is not available on the current plan." });
    }
    return res.json(createVideoAccessUrl(property.video));
  } catch (error) { return next(error); }
});

// --------------------------------------------------
// AGENT AND ADMIN ROUTES
// --------------------------------------------------

router.get(
  "/agent/dashboard/metrics",
  protect,
  authorize("agent"),
  async (req, res, next) => {
    try {
      const context = await resolveAccountContext(
        req.user,
        requestedAccountId(req),
        "read",
      );
      const { effectivePlanCode } = context;
      if (!["free", "pro", "agency"].includes(effectivePlanCode)) {
        return res.status(503).json({
          code: "PLAN_ENTITLEMENT_UNAVAILABLE",
          message: "Dashboard metrics are unavailable because the effective plan could not be resolved.",
        });
      }

      // Match the existing /agent/my-properties ownership and status semantics:
      // count every property in this account, including pending/rejected and
      // sold/rented records. listingType alone selects the Sale/Rent buckets.
      const [counts = {}] = await Property.aggregate([
        { $match: { $and: [buildAccountOwnershipFilter(context.account), { archivedAt: null }] } },
        {
          $group: {
            _id: null,
            totalProperties: { $sum: 1 },
            totalSaleProperties: {
              $sum: { $cond: [{ $eq: ["$listingType", "sale"] }, 1, 0] },
            },
            totalRentProperties: {
              $sum: { $cond: [{ $eq: ["$listingType", "rent"] }, 1, 0] },
            },
          },
        },
      ]);

      const metrics = { totalProperties: counts.totalProperties || 0 };
      if (effectivePlanCode === "free" || effectivePlanCode === "agency") {
        metrics.totalSaleProperties = counts.totalSaleProperties || 0;
        metrics.totalRentProperties = counts.totalRentProperties || 0;
      }
      const maySeeFinancials = context.role === "owner" || context.role === "admin";
      if (effectivePlanCode !== "free" && maySeeFinancials) {
        try {
          const revenue = await getRevenueSummary(context.account);
          Object.assign(metrics, {
            grossPaymentsCents: revenue.grossPaymentsCents,
            adjustmentsCents: revenue.adjustmentsCents,
            refundsCents: revenue.refundsCents,
            netRevenueCents: revenue.netRevenueCents,
          });
          if (context.account.type === "agency") {
            metrics.saleRevenue = revenue.saleRevenue;
            metrics.rentRevenue = revenue.rentRevenue;
          }
        } catch {
          metrics.financialMetricsUnavailable = true;
        }
      }

      return res.json({
        accountId: String(context.account._id),
        planCode: effectivePlanCode,
        metrics,
      });
    } catch (error) {
      if (sendAccountAccessError(res, error)) return;
      return next(error);
    }
  },
);

router.get(
  "/agent/my-properties",
  protect,
  authorize("agent", "admin"),
  async (req, res, next) => {
    try {
      let query;
      if (req.user.role === "admin") query = {};
      else {
        const context = await resolveAccountContext(req.user, requestedAccountId(req), "read");
        query = { $and: [buildAccountOwnershipFilter(context.account), { archivedAt: null }] };
      }
      const properties = await Property.find(query).sort({ createdAt: -1 });

      return res.json(properties);
    } catch (error) {
      if (sendAccountAccessError(res, error)) return;
      return next(error);
    }
  },
);

router.get("/agent/archived-properties", protect, authorize("agent"), resolvePropertyAccount, async (req, res, next) => {
  try {
    const properties = await Property.find({ $and: [buildAccountOwnershipFilter(req.accountContext.account), { archivedAt: { $ne: null } }] }).sort({ archivedAt: -1, _id: -1 }).limit(100);
    return res.json(properties);
  } catch (error) { return next(error); }
});

// --------------------------------------------------
// CREATE PROPERTY
// --------------------------------------------------

router.post(
  "/",
  protect,
  authorize("agent", "admin"),
  resolvePropertyAccount,
  propertyUpload.fields([{ name: "images", maxCount: MAX_IMAGES }, { name: "documents", maxCount: MAX_DOCUMENTS }, { name: "video", maxCount: 1 }]),
  async (req, res, next) => {
    const files = req.files?.images || [];
    const documentFiles = req.files?.documents || [];
    const videoFiles = req.files?.video || [];
    let uploadedImages = [];
    let uploadedDocuments = [];
    let uploadedVideos = [];

    try {
      if (files.length === 0) {
        return res.status(400).json({
          code: "VALIDATION_ERROR", message: "At least one property image is required.",
        });
      }

      for (const file of files) {
        if (file.size > MAX_IMAGE_SIZE || !isValidImageSignature(file.buffer, file.mimetype)) {
          return res.status(400).json({
            code: "VALIDATION_ERROR", message: "An uploaded file is not a valid JPEG, PNG or WebP image.",
          });
        }
      }

      if (documentFiles.length > MAX_DOCUMENTS || !validateDocuments(documentFiles)) {
        return res.status(400).json({ code: "VALIDATION_ERROR", message: "Documents must be valid PDF, JPG or PNG files no larger than 10 MB each (maximum 5)." });
      }
      if (videoFiles.length > 1 || videoFiles.some((file) => !validateVideoFile(file))) {
        return res.status(400).json({ code: "VALIDATION_ERROR", message: "Upload one valid MP4 video no larger than 50 MB." });
      }
      if (req.user.role !== "agent" && videoFiles.length > 0) {
        return res.status(403).json({ code: "FORBIDDEN", message: "Only agents can upload property videos." });
      }

      const validation = validatePropertyInput(req.body);

      if (validation.errors.length > 0) {
        return res.status(400).json({
          code: "VALIDATION_ERROR", message: validation.errors[0],
          errors: validation.errors,
        });
      }

      const {
        title,
        description,
        price,
        listingType,
        propertyCategory,
        location,
        specifications,
      } = validation.data;

      if (req.accountContext) {
        assertImageEntitlementOnCreate({
          effectivePlan: req.accountContext.effectivePlan,
          incomingCount: files.length,
        });
        if (videoFiles.length > 0) {
          assertVideoEntitlement({ effectivePlan: req.accountContext.effectivePlan });
        }
        await assertActiveListingQuota(req.accountContext.account);
      }

      const uploadResults = await Promise.allSettled(
        files.map((file) => uploadToCloudinary(file.buffer)),
      );

      uploadedImages = uploadResults
        .filter((result) => result.status === "fulfilled")
        .map((result) => result.value);

      const uploadFailures = uploadResults.filter(
        (result) => result.status === "rejected",
      );

      const documentUploadResults = await Promise.allSettled(documentFiles.map(uploadPrivateDocument));
      uploadedDocuments = documentUploadResults.filter((result) => result.status === "fulfilled").map((result) => result.value);
      const documentUploadFailures = documentUploadResults.filter((result) => result.status === "rejected");
      const videoUploadResults = await Promise.allSettled(videoFiles.map(uploadPrivateVideo));
      uploadedVideos = videoUploadResults.filter((result) => result.status === "fulfilled").map((result) => result.value);
      const videoUploadFailures = videoUploadResults.filter((result) => result.status === "rejected");

      if (uploadFailures.length > 0 || documentUploadFailures.length > 0 || videoUploadFailures.length > 0) {
        const cleanupResult = await queueCloudinaryCleanup(
          uploadedImages.map((image) => image.publicId),
        );
        await queueCloudinaryCleanup(uploadedDocuments.map((document) => document.storageId), { resourceType: "raw" });
        await queueCloudinaryCleanup(uploadedVideos.map((video) => video.storageId), { resourceType: "video" });

        const error = new Error(
          documentUploadFailures.length > 0 || videoUploadFailures.length > 0
            ? "One or more property files could not be uploaded. Please try again."
            : "One or more images could not be uploaded. Please try again.",
        );

        error.status = 502;

        reportCleanupFailure(
          error,
          cleanupResult,
          "Partial property image upload",
        );

        return next(error);
      }

      const propertyData = {
        title,
        description,
        price,
        listingType,
        propertyCategory,
        location,
        specifications,
        images: uploadedImages.map((image) => image.url),
        imagePublicIds: uploadedImages.map((image) => image.publicId),
        documents: uploadedDocuments,
        video: uploadedVideos[0],
        agent: req.user._id,
        ...(req.accountContext ? { accountId: req.accountContext.account._id } : {}),
        status: req.user.role === "admin" ? "approved" : "pending",
        availability: "available",
      };

      const property = req.accountContext
        ? await runWithAccountEntitlementLock(
          req.accountContext.account._id,
          async ({ session, account, plan, planCode, limits }) => {
            assertImageEntitlementOnCreate({
              effectivePlan: plan,
              incomingCount: uploadedImages.length,
            });
            if (uploadedVideos.length > 0) {
              assertVideoEntitlement({ effectivePlan: plan });
            }
            await assertActiveListingQuota(account, {
              session,
              entitlement: { account, plan, planCode, limits },
            });
            const [created] = await Property.create([{ ...propertyData, accountId: account._id }], { session });
            return created;
          },
        )
        : await Property.create(propertyData);

      return res.status(201).json({
        message: "Property created successfully.",
        property: propertyResponse(property),
      });
    } catch (error) {
      if (uploadedImages.length > 0) {
        const cleanupResult = await queueCloudinaryCleanup(
          uploadedImages.map((image) => image.publicId),
        );

        reportCleanupFailure(error, cleanupResult, "Property creation failure");
      }
      if (uploadedDocuments.length > 0) {
        await queueCloudinaryCleanup(uploadedDocuments.map((document) => document.storageId), { resourceType: "raw" });
      }
      if (uploadedVideos.length > 0) {
        await queueCloudinaryCleanup(uploadedVideos.map((video) => video.storageId), { resourceType: "video" });
      }

      if (sendEntitlementError(res, error)) return;
      return next(error);
    }
  },
);

// --------------------------------------------------
// EDIT PROPERTY
// --------------------------------------------------

// Verify ID validity, existence, and ownership BEFORE Multer buffers uploads.
const authorizePropertyModification = async (req, res, next) => {
  try {
    if (!validateObjectId(req.params.id)) {
      return res.status(400).json({ code: "INVALID_PROPERTY_ID", message: "Invalid property ID." });
    }

    const property = await Property.findById(req.params.id).select("+documents.storageId +video.storageId");

    if (!property) {
      return res.status(404).json({ code: "PROPERTY_NOT_FOUND", message: "Property not found." });
    }

    if (!(await authorizePropertyAccount(req, property))) {
      const message = !property.accountId ? "You cannot edit another user's property." : "Selected account does not own this property.";
      return res.status(403).json({ code: "ACCOUNT_CONTEXT_MISMATCH", message });
    }

    if (property.archivedAt) return res.status(409).json({ code: "PROPERTY_TRANSACTION_NOT_ALLOWED", message: "Archived properties cannot be edited or reactivated." });

    req.propertyToEdit = property;
    return next();
  } catch (error) {
    if (sendAccountAccessError(res, error)) return;
    return next(error);
  }
};

router.put(
  "/:id",
  protect,
  authorize("agent", "admin"),
  authorizePropertyModification,
  propertyUpload.fields([{ name: "images", maxCount: MAX_IMAGES }, { name: "documents", maxCount: MAX_DOCUMENTS }, { name: "video", maxCount: 1 }]),
  async (req, res, next) => {
    let uploadedImages = [];
    let uploadedDocuments = [];
    let uploadedVideos = [];
    let databaseUpdated = false;

    try {
      const property = req.propertyToEdit;
      if (req.user.role === "agent" && property.accountId && String(property.accountId) !== String(req.accountContext.account._id)) {
        return res.status(403).json({ code: "ACCOUNT_CONTEXT_MISMATCH", message: "Property account ownership cannot be changed." });
      }

      let keepImagePublicIds;

      try {
        keepImagePublicIds = JSON.parse(req.body.keepImagePublicIds);
      } catch {
        return res.status(400).json({
          code: "VALIDATION_ERROR", message: "keepImagePublicIds must contain a valid JSON array.",
        });
      }

      if (
        !Array.isArray(keepImagePublicIds) ||
        !keepImagePublicIds.every(
          (id) => typeof id === "string" && id.trim().length > 0,
        )
      ) {
        return res.status(400).json({
          code: "VALIDATION_ERROR", message: "Invalid retained image identifiers.",
        });
      }

      if (new Set(keepImagePublicIds).size !== keepImagePublicIds.length) {
        return res.status(400).json({
          code: "VALIDATION_ERROR", message: "Duplicate image identifiers are not allowed.",
        });
      }

      const existingImages = Array.isArray(property.images)
        ? property.images
        : [];

      const existingPublicIds = Array.isArray(property.imagePublicIds)
        ? property.imagePublicIds
        : [];

      if (
        existingPublicIds.length > 0 &&
        existingPublicIds.length !== existingImages.length
      ) {
        return res.status(409).json({
          code: "CONFLICT", message:
            "This property's image records need maintenance before editing. Please contact an administrator.",
        });
      }

      const existingPublicIdSet = new Set(existingPublicIds);

      const unknownPublicIds = keepImagePublicIds.filter(
        (id) => !existingPublicIdSet.has(id),
      );

      if (unknownPublicIds.length > 0) {
        return res.status(400).json({
          code: "VALIDATION_ERROR", message:
            "One or more selected images do not belong to this property.",
        });
      }

      const keepSet = new Set(keepImagePublicIds);

      const retainedImages = [];
      const retainedPublicIds = [];

      existingImages.forEach((url, index) => {
        const publicId = existingPublicIds[index];

        if (!publicId) {
          retainedImages.push(url);
          retainedPublicIds.push(null);
          return;
        }

        if (keepSet.has(publicId)) {
          retainedImages.push(url);
          retainedPublicIds.push(publicId);
        }
      });

      const files = req.files || [];
      const imageFiles = files.images || [];
      const documentFiles = files.documents || [];
      const videoFiles = files.video || [];

      if (imageFiles.length > MAX_IMAGES) {
        return res.status(400).json({
          code: "VALIDATION_ERROR", message: `You can upload a maximum of ${MAX_IMAGES} images.`,
        });
      }

      for (const file of imageFiles) {
        if (file.size > MAX_IMAGE_SIZE || !isValidImageSignature(file.buffer, file.mimetype)) {
          return res.status(400).json({
            code: "VALIDATION_ERROR", message: "An uploaded file is not a valid JPEG, PNG or WebP image.",
          });
        }
      }

      if (documentFiles.length > MAX_DOCUMENTS || !validateDocuments(documentFiles)) {
        return res.status(400).json({ code: "VALIDATION_ERROR", message: "Documents must be valid PDF, JPG or PNG files no larger than 10 MB each (maximum 5)." });
      }

      if (videoFiles.length > 1 || videoFiles.some((file) => !validateVideoFile(file))) {
        return res.status(400).json({ code: "VALIDATION_ERROR", message: "Upload one valid MP4 video no larger than 50 MB." });
      }
      if (req.user.role !== "agent" && (videoFiles.length > 0 || req.body.removeVideo === "true")) {
        return res.status(403).json({ code: "FORBIDDEN", message: "Only the owning agent can change a property video." });
      }
      if (req.body.removeVideo !== undefined && !["true", "false"].includes(req.body.removeVideo)) {
        return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid video removal request." });
      }
      if (req.body.removeVideo === "true" && videoFiles.length > 0) {
        return res.status(400).json({ code: "VALIDATION_ERROR", message: "Remove the existing video or upload a replacement, not both." });
      }

      let removeDocumentIds = [];
      if (req.body.removeDocumentIds !== undefined) {
        try { removeDocumentIds = JSON.parse(req.body.removeDocumentIds); } catch {
          return res.status(400).json({ code: "VALIDATION_ERROR", message: "removeDocumentIds must contain a valid JSON array." });
        }
        if (!Array.isArray(removeDocumentIds) || !removeDocumentIds.every((id) => typeof id === "string") || new Set(removeDocumentIds).size !== removeDocumentIds.length) {
          return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid document identifiers." });
        }
      }
      const currentDocuments = Array.isArray(property.documents) ? property.documents : [];
      const currentDocumentIds = new Set(currentDocuments.map((document) => document.documentId));
      if (removeDocumentIds.some((id) => !currentDocumentIds.has(id))) {
        return res.status(400).json({ code: "VALIDATION_ERROR", message: "One or more selected documents do not belong to this property." });
      }
      const retainedDocuments = currentDocuments.filter((document) => !removeDocumentIds.includes(document.documentId));
      if (retainedDocuments.length + documentFiles.length > MAX_DOCUMENTS) {
        return res.status(400).json({ code: "VALIDATION_ERROR", message: "A property cannot have more than 5 documents." });
      }

      const totalImages = retainedImages.length + imageFiles.length;

      if (totalImages < 1) {
        return res.status(400).json({
          code: "VALIDATION_ERROR", message: "A property must have at least one image.",
        });
      }

      if (totalImages > MAX_IMAGES) {
        return res.status(400).json({
          code: "VALIDATION_ERROR", message: `A property cannot have more than ${MAX_IMAGES} images.`,
        });
      }

      const validation = validatePropertyInput(req.body);

      if (validation.errors.length > 0) {
        return res.status(400).json({
          code: "VALIDATION_ERROR", message: validation.errors[0],
          errors: validation.errors,
        });
      }

      const {
        title,
        description,
        price,
        listingType,
        propertyCategory,
        location,
        specifications,
      } = validation.data;

      const computeNextAvailability = (currentAvailability) =>
        (
          (listingType === "sale" && currentAvailability === "rented") ||
          (listingType === "rent" && currentAvailability === "sold") ||
          (propertyCategory === "land" && currentAvailability === "rented")
        )
          ? "available"
          : currentAvailability;

      const wasActiveBeforeEdit = isActiveListingState(property);
      const nextAvailabilityBeforeUpload = computeNextAvailability(property.availability);
      const willBeActiveBeforeUpload = req.user.role === "agent"
        ? nextAvailabilityBeforeUpload === "available"
        : isActiveListingState({ status: property.status, availability: nextAvailabilityBeforeUpload });

      if (req.user.role === "agent" && req.accountContext) {
        assertImageEntitlementOnEdit({
          effectivePlan: req.accountContext.effectivePlan,
          existingCount: existingImages.length,
          retainedCount: retainedImages.length,
          newCount: imageFiles.length,
        });
        if (videoFiles.length > 0) {
          assertVideoEntitlement({ effectivePlan: req.accountContext.effectivePlan });
        }
        if (!wasActiveBeforeEdit && willBeActiveBeforeUpload) {
          await assertActiveListingQuota(req.accountContext.account, {
            excludePropertyId: property._id,
          });
        }
      }

      const uploadResults = await Promise.allSettled(
        imageFiles.map((file) => uploadToCloudinary(file.buffer)),
      );

      uploadedImages = uploadResults
        .filter((result) => result.status === "fulfilled")
        .map((result) => result.value);

      const uploadFailures = uploadResults.filter(
        (result) => result.status === "rejected",
      );

      const documentUploadResults = await Promise.allSettled(documentFiles.map(uploadPrivateDocument));
      uploadedDocuments = documentUploadResults.filter((result) => result.status === "fulfilled").map((result) => result.value);
      const documentUploadFailures = documentUploadResults.filter((result) => result.status === "rejected");
      const videoUploadResults = await Promise.allSettled(videoFiles.map(uploadPrivateVideo));
      uploadedVideos = videoUploadResults.filter((result) => result.status === "fulfilled").map((result) => result.value);
      const videoUploadFailures = videoUploadResults.filter((result) => result.status === "rejected");

      if (uploadFailures.length > 0 || documentUploadFailures.length > 0 || videoUploadFailures.length > 0) {
        const error = new Error(
          documentUploadFailures.length > 0 || videoUploadFailures.length > 0
            ? "One or more property files could not be uploaded. Please try again."
            : "One or more images could not be uploaded. Please try again.",
        );

        error.status = 502;
        throw error;
      }

      const finalImages = [
        ...retainedImages,
        ...uploadedImages.map((image) => image.url),
      ];

      const finalPublicIds = [
        ...retainedPublicIds,
        ...uploadedImages.map((image) => image.publicId),
      ];

      const applyEditFields = (target) => {
        target.title = title;
        target.description = description;
        target.price = price;
        target.listingType = listingType;
        target.propertyCategory = propertyCategory;
        target.availability = computeNextAvailability(target.availability);
        target.location = location;
        target.specifications = specifications;
        target.images = finalImages;
        target.imagePublicIds = finalPublicIds;
        target.documents = [...retainedDocuments, ...uploadedDocuments];
        if (req.user.role === "agent" && !target.accountId) target.accountId = req.accountContext.account._id;
        const priorVideo = target.video;
        if (uploadedVideos.length > 0) target.video = uploadedVideos[0];
        else if (req.body.removeVideo === "true") target.video = undefined;

        if (req.user.role === "agent") {
          target.status = "pending";
          target.rejectionReason = "";
        }
        return priorVideo;
      };

      let savedProperty;
      let previousVideo;

      if (req.user.role === "agent" && req.accountContext) {
        const result = await runWithAccountEntitlementLock(
          req.accountContext.account._id,
          async ({ session, account, plan, planCode, limits }) => {
            const freshProperty = await Property.findById(property._id).select("+documents.storageId +video.storageId").session(session);
            if (!freshProperty) {
              throw new EntitlementError("PROPERTY_NOT_FOUND", "Property not found.", 404);
            }
            if (freshProperty.accountId) {
              if (String(freshProperty.accountId) !== String(account._id)) {
                throw new EntitlementError("ACCOUNT_CONTEXT_MISMATCH", "Property account ownership cannot be changed.", 403);
              }
            } else if (account.type !== "personal" || String(freshProperty.agent) !== String(req.user._id)) {
              throw new EntitlementError("ACCOUNT_CONTEXT_MISMATCH", "You cannot edit another user's property.", 403);
            }
            assertImageEntitlementOnEdit({
              effectivePlan: plan,
              existingCount: Array.isArray(freshProperty.images) ? freshProperty.images.length : 0,
              retainedCount: retainedImages.length,
              newCount: uploadedImages.length,
            });
            if (uploadedVideos.length > 0) {
              assertVideoEntitlement({ effectivePlan: plan });
            }
            const freshWasActive = isActiveListingState(freshProperty);
            const freshWillBeActive = computeNextAvailability(freshProperty.availability) === "available";
            if (!freshWasActive && freshWillBeActive) {
              await assertActiveListingQuota(account, {
                session,
                excludePropertyId: freshProperty._id,
                entitlement: { account, plan, planCode, limits },
              });
            }
            const priorVideo = applyEditFields(freshProperty);
            await freshProperty.save({ session });
            return { saved: freshProperty, priorVideo };
          },
        );
        savedProperty = result.saved;
        previousVideo = result.priorVideo;
      } else {
        const ownerAccount = await resolveAccountForProperty(property);
        if (ownerAccount) {
          const result = await runWithAccountEntitlementLock(
            ownerAccount._id,
            async ({ session, account }) => {
              const freshProperty = await Property.findById(property._id).select("+documents.storageId +video.storageId").session(session);
              if (!freshProperty) {
                throw new EntitlementError("PROPERTY_NOT_FOUND", "Property not found.", 404);
              }
              const freshWasActive = isActiveListingState(freshProperty);
              const priorVideo = applyEditFields(freshProperty);
              await freshProperty.save({ session });
              if (freshWasActive !== isActiveListingState(freshProperty)) {
                await reconcileAccountVisibility(account._id, { session });
              }
              return { saved: freshProperty, priorVideo };
            },
            { requireActiveAccount: false },
          );
          savedProperty = result.saved;
          previousVideo = result.priorVideo;
        } else {
          previousVideo = applyEditFields(property);
          await property.save();
          savedProperty = property;
        }
      }

      databaseUpdated = true;

      const removedPublicIds = existingPublicIds.filter(
        (id) => id && !keepSet.has(id),
      );
      const removedDocumentStorageIds = currentDocuments
        .filter((document) => removeDocumentIds.includes(document.documentId))
        .map((document) => document.storageId)
        .filter(Boolean);
      if (previousVideo?.storageId && (uploadedVideos.length > 0 || req.body.removeVideo === "true")) {
        await queueCloudinaryCleanup([previousVideo.storageId], { propertyId: savedProperty._id, deleteOnlyIfPropertyMissing: false, resourceType: "video" });
      }

      const cleanupResult = await queueCloudinaryCleanup(removedPublicIds, {
        propertyId: savedProperty._id,
        deleteOnlyIfPropertyMissing: false,
      });
      if (removedDocumentStorageIds.length > 0) {
        await queueCloudinaryCleanup(removedDocumentStorageIds, { propertyId: savedProperty._id, deleteOnlyIfPropertyMissing: false, resourceType: "raw" });
      }

      return res.json({
        message:
          req.user.role === "agent"
            ? "Property updated successfully and submitted for admin approval."
            : "Property updated successfully.",
        property: propertyResponse(savedProperty),
        cloudinaryCleanup:
          cleanupResult.status === "not_required"
            ? "completed"
            : cleanupResult.status,
        cleanupJobId: cleanupResult.cleanupJobId,
      });
    } catch (error) {
      if (!databaseUpdated && uploadedImages.length > 0) {
        const cleanupResult = await queueCloudinaryCleanup(
          uploadedImages.map((image) => image.publicId),
          {
            propertyId: req.params.id,
            deleteOnlyIfPropertyMissing: false,
          },
        );

        reportCleanupFailure(error, cleanupResult, "Property editing failure");
      }
      if (!databaseUpdated && uploadedDocuments.length > 0) {
        await queueCloudinaryCleanup(uploadedDocuments.map((document) => document.storageId), { propertyId: req.params.id, deleteOnlyIfPropertyMissing: false, resourceType: "raw" });
      }
      if (!databaseUpdated && uploadedVideos.length > 0) {
        await queueCloudinaryCleanup(uploadedVideos.map((video) => video.storageId), { propertyId: req.params.id, deleteOnlyIfPropertyMissing: false, resourceType: "video" });
      }

      if (sendEntitlementError(res, error)) return;
      return next(error);
    }
  },
);

// --------------------------------------------------
// DELETE PROPERTY
// --------------------------------------------------

router.delete(
  "/:id",
  protect,
  authorize("agent", "admin"),
  async (req, res, next) => {
    let cleanupJob = null;
    let documentCleanupJob = null;
    let videoCleanupJob = null;

    try {
      if (!validateObjectId(req.params.id)) {
        return res.status(400).json({ code: "INVALID_PROPERTY_ID", message: "Invalid property ID." });
      }

      const property = await Property.findById(req.params.id).select("+documents.storageId +video.storageId");

      if (!property) {
        return res.status(404).json({ code: "PROPERTY_NOT_FOUND", message: "Property not found." });
      }

      if (!(await authorizePropertyAccount(req, property))) {
        return res.status(403).json({
          code: "FORBIDDEN", message: !property.accountId ? "You cannot delete another user's property." : "You cannot delete another account's property.",
        });
      }

      if (property.archivedAt) return res.status(409).json({ code: "PROPERTY_TRANSACTION_NOT_ALLOWED", message: "Archived properties cannot be reactivated." });

      const wasActive = isActiveListingState(property);
      const ownerAccountForReconcile = await resolveAccountForProperty(property);
      const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : "";
      let archivedAt = null;
      const removeOrArchive = async (session, account = null) => {
        const fresh = await Property.findOne({ _id: property._id, archivedAt: null }).select("+financialVersion").session(session);
        if (!fresh) throw new EntitlementError("PROPERTY_NOT_FOUND", "Property not found.", 404);
        const historyExists = await PropertyTransaction.exists({ propertyId: fresh._id }).session(session);
        if (historyExists) {
          fresh.archivedAt = new Date();
          fresh.archivedBy = req.user._id;
          fresh.archiveReason = reason;
          fresh.financialVersion = (fresh.financialVersion || 0) + 1;
          await fresh.save({ session });
          archivedAt = fresh.archivedAt;
          if (wasActive && account) {
            await reconcileAccountVisibility(account._id, { session });
          }
          return;
        }
        fresh.financialVersion = (fresh.financialVersion || 0) + 1;
        await fresh.save({ session });
        await fresh.deleteOne({ session });
        if (wasActive && account) await reconcileAccountVisibility(account._id, { session });
      };
      if (ownerAccountForReconcile) {
        await runWithAccountEntitlementLock(ownerAccountForReconcile._id, ({ session, account }) => removeOrArchive(session, account), { requireActiveAccount: false });
      } else {
        const session = await mongoose.startSession();
        try { await session.withTransaction(() => removeOrArchive(session)); }
        finally { await session.endSession(); }
      }
      if (archivedAt) return res.json({ message: "Property archived; financial history is preserved.", archivedAt });

      const publicIds = normalizePublicIds(
        Array.isArray(property.imagePublicIds) ? property.imagePublicIds : [],
      );
      const documentStorageIds = normalizePublicIds((property.documents || []).map((document) => document.storageId));
      const videoStorageId = property.video?.storageId;

      if (publicIds.length > 0) {
        cleanupJob = await CloudinaryCleanup.create({
          propertyId: property._id,
          publicIds,
        });
      }
      if (documentStorageIds.length > 0) {
        documentCleanupJob = await CloudinaryCleanup.create({
          propertyId: property._id,
          publicIds: documentStorageIds,
          resourceType: "raw",
        });
      }
      if (videoStorageId) {
        videoCleanupJob = await CloudinaryCleanup.create({
          propertyId: property._id,
          publicIds: [videoStorageId],
          resourceType: "video",
        });
      }

      let favoritesCleanup = "completed";

      try {
        await User.updateMany(
          { favorites: property._id },
          { $pull: { favorites: property._id } },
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
          publicIds.length > 0 ? "queued" : "not_available_for_legacy_images",
        cleanupJobId: cleanupJob?._id || null,
        documentCleanupJobId: documentCleanupJob?._id || null,
        videoCleanupJobId: videoCleanupJob?._id || null,
        favoritesCleanup,
      });
    } catch (error) {
      if (sendEntitlementError(res, error)) return;
      if (sendAccountAccessError(res, error)) return;
      return next(error);
    }
  },
);

// --------------------------------------------------
// PROPERTY AVAILABILITY
// --------------------------------------------------

router.patch(
  "/:id/availability",
  protect,
  authorize("agent", "admin"),
  async (req, res, next) => {
    try {
      if (!validateObjectId(req.params.id)) {
        return res.status(400).json({ code: "INVALID_PROPERTY_ID", message: "Invalid property ID." });
      }

      const { availability } = req.body || {};

      if (!ALLOWED_AVAILABILITY.includes(availability)) {
        return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid availability value." });
      }

      const property = await Property.findById(req.params.id);

      if (!property) {
        return res.status(404).json({ code: "PROPERTY_NOT_FOUND", message: "Property not found." });
      }

      if (property.archivedAt) return res.status(409).json({ code: "PROPERTY_TRANSACTION_NOT_ALLOWED", message: "Archived properties cannot be reactivated." });

      if (!(await authorizePropertyAccount(req, property))) {
        return res.status(403).json({
          code: "FORBIDDEN", message: "You cannot update another account's property.",
        });
      }

      if (req.user.role === "agent" && property.status !== "approved") {
        return res.status(409).json({
          code: "PROPERTY_AVAILABILITY_APPROVAL_REQUIRED",
          message: "Only approved properties can have their availability changed.",
        });
      }

      if (
        !ALLOWED_CATEGORIES.includes(property.propertyCategory) ||
        !ALLOWED_LISTING_TYPES.includes(property.listingType)
      ) {
        return res.status(409).json({
          code: "PROPERTY_AVAILABILITY_TRANSITION_INVALID",
          message: "The property's category or listing type is invalid.",
        });
      }

      if (
        (property.propertyCategory === "land" && property.listingType !== "sale") ||
        (property.propertyCategory === "land" && availability === "rented") ||
        (property.listingType === "sale" && availability === "rented") ||
        (property.listingType === "rent" && availability === "sold")
      ) {
        return res.status(400).json({
          code: "PROPERTY_AVAILABILITY_TRANSITION_INVALID",
          message: "This availability value is not valid for the property's listing type.",
        });
      }

      if (!ALLOWED_AVAILABILITY.includes(property.availability)) {
        return res.status(409).json({
          code: "PROPERTY_AVAILABILITY_TRANSITION_INVALID",
          message: "The property's current availability is invalid.",
        });
      }

      if (req.user.role === "agent" && availability !== property.availability) {
        const allowedAgentTransitions = {
          sale: { available: ["sold"], sold: [] },
          rent: { available: ["rented"], rented: ["available"] },
        };
        const allowedNextValues = allowedAgentTransitions[property.listingType]?.[
          property.availability
        ] || [];

        if (!allowedNextValues.includes(availability)) {
          if (property.availability === "sold") {
            return res.status(409).json({
              code: "PROPERTY_AVAILABILITY_SOLD_TERMINAL",
              message: "Sold properties cannot be reopened by an agent.",
            });
          }

          return res.status(409).json({
            code: "PROPERTY_AVAILABILITY_TRANSITION_INVALID",
            message: "This availability transition is not allowed.",
          });
        }
      }

      const wasActive = isActiveListingState(property);
      const willBeActive = isActiveListingState({ status: property.status, availability });
      const ownerAccount = req.accountContext?.account || await resolveAccountForProperty(property);
      let updatedProperty;

      if (req.user.role === "agent" && !wasActive && willBeActive) {
        updatedProperty = await runWithAccountEntitlementLock(
          req.accountContext.account._id,
          async ({ session, account, plan, planCode, limits }) => {
            const freshProperty = await Property.findById(property._id).session(session);
            if (!freshProperty) {
              throw new EntitlementError("PROPERTY_NOT_FOUND", "Property not found.", 404);
            }
            if (freshProperty.status !== "approved") {
              throw new EntitlementError(
                "PROPERTY_AVAILABILITY_APPROVAL_REQUIRED",
                "Only approved properties can have their availability changed.",
                409,
              );
            }
            if (freshProperty.availability === "sold") {
              throw new EntitlementError(
                "PROPERTY_AVAILABILITY_SOLD_TERMINAL",
                "Sold properties cannot be reopened by an agent.",
                409,
              );
            }
            if (!isActiveListingState(freshProperty)) {
              await assertActiveListingQuota(account, {
                session,
                excludePropertyId: freshProperty._id,
                entitlement: { account, plan, planCode, limits },
              });
            }
            freshProperty.availability = availability;
            await freshProperty.save({ session });
            return freshProperty;
          },
        );
      } else if (wasActive !== willBeActive && ownerAccount) {
        updatedProperty = await runWithAccountEntitlementLock(
          ownerAccount._id,
          async ({ session, account }) => {
            const freshProperty = await Property.findById(property._id).session(session);
            if (!freshProperty) {
              throw new EntitlementError("PROPERTY_NOT_FOUND", "Property not found.", 404);
            }
            if (req.user.role === "agent") {
              if (freshProperty.status !== "approved") {
                throw new EntitlementError(
                  "PROPERTY_AVAILABILITY_APPROVAL_REQUIRED",
                  "Only approved properties can have their availability changed.",
                  409,
                );
              }
              if (freshProperty.availability === "sold" && availability !== "sold") {
                throw new EntitlementError(
                  "PROPERTY_AVAILABILITY_SOLD_TERMINAL",
                  "Sold properties cannot be reopened by an agent.",
                  409,
                );
              }
            }
            const freshWasActive = isActiveListingState(freshProperty);
            freshProperty.availability = availability;
            await freshProperty.save({ session });
            if (freshWasActive !== isActiveListingState(freshProperty)) {
              await reconcileAccountVisibility(account._id, { session });
            }
            return freshProperty;
          },
          { requireActiveAccount: req.user.role === "agent" },
        );
      } else {
        property.availability = availability;
        await property.save();
        updatedProperty = property;
      }

      return res.json({
        message: "Property availability updated.",
        property: updatedProperty,
      });
    } catch (error) {
      if (sendEntitlementError(res, error)) return;
      if (sendAccountAccessError(res, error)) return;
      return next(error);
    }
  },
);

// --------------------------------------------------
// ADMIN ROUTES
// --------------------------------------------------

router.get(
  "/admin/all",
  protect,
  authorize("admin"),
  async (req, res, next) => {
    try {
      const page = Number(req.query.page ?? 1);
      const limit = Number(req.query.limit ?? 20);
      const { status, search, visibility } = req.query;
      if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        return res.status(400).json({ code: "VALIDATION_ERROR", message: "Page must be positive and limit must be between 1 and 100." });
      }
      if (status && !ALLOWED_STATUSES.includes(status)) {
        return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid property status filter." });
      }
      if (visibility && !["visible", "hidden"].includes(visibility)) {
        return res.status(400).json({ code: "VALIDATION_ERROR", message: "Visibility must be visible or hidden." });
      }
      if (search !== undefined && (typeof search !== "string" || search.length > 100)) {
        return res.status(400).json({ code: "VALIDATION_ERROR", message: "Search must be 100 characters or fewer." });
      }
      const filter = {};
      if (status) filter.status = status;
      if (visibility === "hidden") filter.entitlementVisibility = "hidden";
      if (visibility === "visible") filter.entitlementVisibility = mongoose.trusted({ $ne: "hidden" });
      if (search?.trim()) {
        const safe = escapeRegex(search.trim());
        const searchPattern = mongoose.trusted({ $regex: safe, $options: "i" });
        const matchingAgents = await User.find({ name: searchPattern }).distinct("_id");
        filter.$and = [{ $or: [
          { title: searchPattern },
          { "location.district": searchPattern },
          { agent: mongoose.trusted({ $in: matchingAgents }) },
        ] }];
      }
      const [properties, total, summaryRows] = await Promise.all([Property.find(filter)
        .populate("agent", "name email phone")
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit).lean(), Property.countDocuments(filter), Property.aggregate([
          { $group: { _id: null, pendingCount: { $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] } }, approvedCount: { $sum: { $cond: [{ $eq: ["$status", "approved"] }, 1, 0] } }, houses: { $sum: { $cond: [{ $eq: ["$propertyCategory", "house"] }, 1, 0] } }, lands: { $sum: { $cond: [{ $eq: ["$propertyCategory", "land"] }, 1, 0] } }, apartments: { $sum: { $cond: [{ $eq: ["$propertyCategory", "apartment"] }, 1, 0] } }, rent: { $sum: { $cond: [{ $eq: ["$listingType", "rent"] }, 1, 0] } }, sale: { $sum: { $cond: [{ $eq: ["$listingType", "sale"] }, 1, 0] } } } },
        ])]);

      const AgentAccount = require("../models/AgentAccount");
      const AgentSubscription = require("../models/AgentSubscription");
      const { getPlan } = require("../config/subscriptionPlans");
      const { resolveEffectivePlan } = require("../utils/subscriptionBilling");
      const ownerIds = properties.map((property) => property.agent?._id).filter(Boolean);
      const accounts = await AgentAccount.find({ $or: [
        { _id: mongoose.trusted({ $in: properties.map((property) => property.accountId).filter(Boolean) }) },
        { type: "personal", ownerUserId: mongoose.trusted({ $in: ownerIds }) },
      ] }).select("type ownerUserId name status").lean();
      const accountById = new Map(accounts.map((account) => [String(account._id), account]));
      const personalByOwner = new Map(accounts.filter((account) => account.type === "personal").map((account) => [String(account.ownerUserId), account]));
      const accountIds = accounts.map((account) => account._id);
      const [subscriptions, usageRows] = await Promise.all([
        AgentSubscription.find({ accountId: mongoose.trusted({ $in: accountIds }) }).lean(),
        Property.aggregate([
          { $match: { accountId: { $in: accountIds }, archivedAt: null, availability: "available", status: { $in: ["pending", "approved"] } } },
          { $group: { _id: "$accountId", activeListings: { $sum: 1 } } },
        ]),
      ]);
      const subscriptionByAccount = new Map(subscriptions.map((subscription) => [String(subscription.accountId), subscription]));
      const usageByAccount = new Map(usageRows.map((row) => [String(row._id), row.activeListings]));
      const legacyUsageRows = await Property.aggregate([
        { $match: { accountId: { $exists: false }, archivedAt: null, agent: { $in: ownerIds }, availability: "available", status: { $in: ["pending", "approved"] } } },
        { $group: { _id: "$agent", activeListings: { $sum: 1 } } },
      ]);
      const legacyUsageByOwner = new Map(legacyUsageRows.map((row) => [String(row._id), row.activeListings]));
      const now = new Date();
      const enrichedProperties = properties.map((property) => {
        const foundAccount = property.accountId ? accountById.get(String(property.accountId)) : personalByOwner.get(String(property.agent?._id));
        const account = foundAccount || (!property.accountId && property.agent ? { _id: null, type: "personal", name: "", ownerUserId: property.agent._id, status: "active", legacyUnbackfilled: true } : null);
        const subscription = account ? subscriptionByAccount.get(String(account._id)) : null;
        const effective = resolveEffectivePlan(subscription, now);
        const plan = getPlan(effective.planCode);
        const hidden = property.entitlementVisibility === "hidden";
        return {
          ...property,
          entitlementVisibility: hidden ? "hidden" : "visible",
          entitlementHiddenReason: hidden ? (property.entitlementHiddenReason || "plan_limit") : null,
          entitlementSummary: {
            account: account ? { _id: account._id, type: account.type, name: account.name, ownerUserId: account.ownerUserId, status: account.status, legacyUnbackfilled: account.legacyUnbackfilled || false } : null,
            effectivePlan: effective.planCode,
            quota: plan.activeListings,
            usage: account ? (account.legacyUnbackfilled ? (legacyUsageByOwner.get(String(account.ownerUserId)) || 0) : (usageByAccount.get(String(account._id)) || 0)) : null,
            reason: hidden ? (property.entitlementHiddenReason || "plan_limit") : null,
          },
        };
      });

      return res.json({ properties: enrichedProperties, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }, summary: summaryRows[0] || {} });
    } catch (error) {
      return next(error);
    }
  },
);

router.patch(
  "/:id/status",
  protect,
  authorize("admin"),
  async (req, res, next) => {
    try {
      if (!validateObjectId(req.params.id)) {
        return res.status(400).json({ code: "INVALID_PROPERTY_ID", message: "Invalid property ID." });
      }

      const { status, rejectionReason } = req.body;

      if (!ALLOWED_STATUSES.includes(status)) {
        return res.status(400).json({ code: "VALIDATION_ERROR", message: "Invalid moderation status." });
      }

      if (status === "rejected") {
        if (
          typeof rejectionReason !== "string" ||
          rejectionReason.trim().length < 5 ||
          rejectionReason.trim().length > 1000
        ) {
          return res.status(400).json({
            code: "VALIDATION_ERROR", message:
              "Rejection reason must contain between 5 and 1000 characters.",
          });
        }
      }

      const property = await Property.findById(req.params.id);

      if (!property) {
        return res.status(404).json({ code: "PROPERTY_NOT_FOUND", message: "Property not found." });
      }

      if (property.archivedAt) return res.status(409).json({ code: "PROPERTY_TRANSACTION_NOT_ALLOWED", message: "Archived properties cannot be reactivated." });

      const ownerAccount = await resolveAccountForProperty(property);
      let updatedProperty;

      const applyModerationFields = (target) => {
        target.status = status;
        target.rejectionReason =
          status === "rejected" ? rejectionReason.trim() : "";
        if (status === "approved") {
          target.availability = "available";
        }
      };

      if (ownerAccount) {
        updatedProperty = await runWithAccountEntitlementLock(
          ownerAccount._id,
          async ({ session, account }) => {
            const freshProperty = await Property.findById(property._id).session(session);
            if (!freshProperty) {
              throw new EntitlementError("PROPERTY_NOT_FOUND", "Property not found.", 404);
            }
            const freshWasActive = isActiveListingState(freshProperty);
            applyModerationFields(freshProperty);
            await freshProperty.save({ session });
            if (freshWasActive !== isActiveListingState(freshProperty)) {
              await reconcileAccountVisibility(account._id, { session });
            }
            return freshProperty;
          },
          { requireActiveAccount: false },
        );
      } else {
        applyModerationFields(property);
        await property.save();
        updatedProperty = property;
      }

      return res.json({
        message: `Property ${status} successfully.`,
        property: updatedProperty,
      });
    } catch (error) {
      if (sendEntitlementError(res, error)) return;
      return next(error);
    }
  },
);

module.exports = router;
