const mongoose = require("mongoose");

const cloudinaryCleanupSchema = new mongoose.Schema(
  {
    propertyId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    publicIds: {
      type: [String],
      required: true,
      validate: {
        validator: (ids) =>
          Array.isArray(ids) &&
          ids.length > 0 &&
          ids.every((id) => typeof id === "string" && id.trim().length > 0),
        message: "At least one valid Cloudinary public ID is required.",
      },
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    nextAttemptAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    lockedUntil: {
      type: Date,
      default: null,
    },
    lastError: {
      type: String,
      default: "",
      maxlength: 2000,
    },
  },
  {
    timestamps: true,
  },
);

cloudinaryCleanupSchema.index({
  nextAttemptAt: 1,
  lockedUntil: 1,
});

module.exports = mongoose.model("CloudinaryCleanup", cloudinaryCleanupSchema);
