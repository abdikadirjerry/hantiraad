
const mongoose = require("mongoose");

const { isValidImageUrl } = require("../utils/validators");

const propertySchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, "Property title is required."],
      trim: true,
      minlength: 5,
      maxlength: 120,
    },

    description: {
      type: String,
      required: [true, "Property description is required."],
      trim: true,
      minlength: 15,
      maxlength: 5000,
    },

    price: {
      type: Number,
      required: [true, "Property price is required."],
      min: [1, "Price must be greater than zero."],
      max: [100000000000, "Price is too large."],
    },

    listingType: {
      type: String,
      enum: {
        values: ["rent", "sale"],
        message: "Listing type must be rent or sale.",
      },
      required: true,
    },

    propertyCategory: {
      type: String,
      enum: {
        values: ["house", "land", "apartment"],
        message: "Invalid property category.",
      },
      required: true,
    },

    location: {
      district: {
        type: String,
        required: [true, "Property district is required."],
        trim: true,
        minlength: 2,
        maxlength: 100,
      },

      landmark: {
        type: String,
        trim: true,
        maxlength: 200,
        default: "",
      },
    },

    specifications: {
      bedrooms: {
        type: Number,
        min: 0,
        max: 100,
        default: 0,
      },

      bathrooms: {
        type: Number,
        min: 0,
        max: 100,
        default: 0,
      },

      areaSize: {
        type: String,
        trim: true,
        maxlength: 100,
        default: "",
      },
    },

    // Public image URLs consumed by the existing frontend.
    images: {
      type: [
        {
          type: String,
          trim: true,
        },
      ],
      validate: [
        {
          validator: (images) => Array.isArray(images) && images.length <= 5,
          message: "A property cannot have more than 5 images.",
        },
        {
          validator: (images) =>
            Array.isArray(images) && images.every(isValidImageUrl),
          message: "Property image URLs must use HTTPS.",
        },
      ],
      default: [],
    },

    // Cloudinary identifiers used for secure asset cleanup.
    // Kept separate to preserve the existing images URL structure.
    imagePublicIds: {
      type: [
        {
          type: String,
          trim: true,
        },
      ],
      validate: {
        validator: (publicIds) => publicIds.length <= 5,
        message: "A property cannot have more than 5 image public IDs.",
      },
      default: [],
    },

    agent: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    // Administrative moderation status.
    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
      index: true,
    },

    // Property availability is independent of moderation.
    availability: {
      type: String,
      enum: ["available", "rented", "sold"],
      default: "available",
      index: true,
    },

    rejectionReason: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: "",
    },
  },
  {
    timestamps: true,
  },
);

// Land can only be listed for sale and has no bedrooms or bathrooms.
propertySchema.pre("validate", function () {
  if (this.propertyCategory === "land" && this.listingType === "rent") {
    this.invalidate(
      "listingType",
      "Land properties can only be listed for sale.",
    );
  }

  if (this.propertyCategory === "land" && this.availability === "rented") {
    this.invalidate(
      "availability",
      "Land properties cannot have rented availability.",
    );
  }

  if (this.listingType === "sale" && this.availability === "rented") {
    this.invalidate(
      "availability",
      "Sale properties cannot have rented availability.",
    );
  }

  if (this.listingType === "rent" && this.availability === "sold") {
    this.invalidate(
      "availability",
      "Rent properties cannot have sold availability.",
    );
  }

  if (this.propertyCategory === "land") {
    if (!this.specifications) {
      this.specifications = {};
    }

    this.specifications.bedrooms = 0;
    this.specifications.bathrooms = 0;
  }

  if (this.status !== "rejected") {
    this.rejectionReason = "";
  }
});

// Common public listing query.
propertySchema.index({
  status: 1,
  availability: 1,
  createdAt: -1,
});

// Common filtering combinations.
propertySchema.index({
  status: 1,
  availability: 1,
  propertyCategory: 1,
  listingType: 1,
  price: 1,
});

// Agent dashboard query.
propertySchema.index({
  agent: 1,
  createdAt: -1,
});

module.exports = mongoose.model("Property", propertySchema);
