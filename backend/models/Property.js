const mongoose = require("mongoose");

const propertySchema = new mongoose.Schema(
  {
    title: { type: String, required: true },
    description: { type: String, required: true },
    price: { type: Number, required: true },
    listingType: {
      type: String,
      enum: ["rent", "sale"],
      required: true,
    },
    propertyCategory: {
      type: String,
      enum: ["house", "land", "apartment"],
      required: true,
    },
    location: {
      district: { type: String, required: true }, // Tusaale: Jigjiga Yar, Masalaha
      landmark: { type: String },
    },
    specifications: {
      bedrooms: { type: Number, default: 0 },
      bathrooms: { type: Number, default: 0 },
      areaSize: { type: String }, // Tusaale: "20m x 20m"
    },
    images: [{ type: String }], // URLs-ka sawirrada
    agent: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected", "closed"],
      default: "pending", // Admin ayaa ka dhigaya 'approved'
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Property", propertySchema);
