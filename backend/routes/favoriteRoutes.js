const express = require("express");
const mongoose = require("mongoose");

const User = require("../models/User");
const Property = require("../models/Property");
const { protect, authorize } = require("../middleware/authMiddleware");

const router = express.Router();

const isValidObjectId = (id) => /^[a-f\d]{24}$/i.test(id);

const favoritePropertyFields = [
  "title",
  "description",
  "price",
  "listingType",
  "propertyCategory",
  "location",
  "specifications",
  "images",
  "status",
  "availability",
  "createdAt",
].join(" ");

// All favorite endpoints are restricted to authenticated customers.
router.use(protect, authorize("user"));

// GET /api/favorites
// Return only the authenticated customer's saved properties.
router.get("/", async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id)
      .select("favorites")
      .populate({
        path: "favorites",
        select: favoritePropertyFields,
      });

    if (!user) {
      return res.status(404).json({
        message: "User account not found.",
      });
    }

    // Ignore references to properties that may have been deleted.
    const favorites = user.favorites.filter(Boolean);

    return res.status(200).json({
      success: true,
      count: favorites.length,
      favorites,
    });
  } catch (error) {
    return next(error);
  }
});

// POST /api/favorites/:propertyId
// Save an approved and available property.
router.post("/:propertyId", async (req, res, next) => {
  try {
    const { propertyId } = req.params;

    if (!isValidObjectId(propertyId)) {
      return res.status(400).json({
        message: "Invalid property ID.",
      });
    }

    const property = await Property.findById(propertyId).select(
      "_id status availability",
    );

    if (!property) {
      return res.status(404).json({
        message: "Property not found.",
      });
    }

    if (property.status !== "approved") {
      return res.status(400).json({
        message: "Only approved properties can be saved.",
      });
    }

    if (property.availability !== "available") {
      return res.status(400).json({
        message: "This property is no longer available.",
      });
    }

    const wasAlreadySaved = (req.user.favorites || []).some(
      (favoriteId) => favoriteId.toString() === propertyId,
    );

    const updatedUser = await User.findByIdAndUpdate(
      req.user._id,
      {
        $addToSet: {
          favorites: property._id,
        },
      },
      {
        returnDocument: "after",
        runValidators: true,
      },
    ).select("favorites");

    if (!updatedUser) {
      return res.status(404).json({
        message: "User account not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: wasAlreadySaved
        ? "This property is already in your favorites."
        : "Property added to favorites successfully.",
      alreadySaved: wasAlreadySaved,
      propertyId: property._id,
    });
  } catch (error) {
    return next(error);
  }
});

// DELETE /api/favorites/:propertyId
// Remove a property from the authenticated customer's favorites.
router.delete("/:propertyId", async (req, res, next) => {
  try {
    const { propertyId } = req.params;

    if (!isValidObjectId(propertyId)) {
      return res.status(400).json({
        message: "Invalid property ID.",
      });
    }

    const updatedUser = await User.findByIdAndUpdate(
      req.user._id,
      {
        $pull: {
          favorites: new mongoose.Types.ObjectId(propertyId),
        },
      },
      {
        returnDocument: "after",
      },
    ).select("favorites");

    if (!updatedUser) {
      return res.status(404).json({
        message: "User account not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Property removed from favorites.",
      propertyId,
    });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
