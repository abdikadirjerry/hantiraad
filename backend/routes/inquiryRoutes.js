const express = require("express");
const mongoose = require("mongoose");

const Inquiry = require("../models/Inquiry");
const Property = require("../models/Property");
const { protect, authorize } = require("../middleware/authMiddleware");

const router = express.Router();

const asyncHandler = (handler) => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

const isValidPhone = (phone) => {
  if (typeof phone !== "string") return false;

  const trimmedPhone = phone.trim();
  const digits = trimmedPhone.replace(/\D/g, "");

  return (
    /^[+0-9()\s-]+$/.test(trimmedPhone) &&
    digits.length >= 7 &&
    digits.length <= 15
  );
};

// Customer: create an inquiry for an approved and available property.
router.post(
  "/",
  protect,
  authorize("user"),
  asyncHandler(async (req, res) => {
    const { propertyId, message, phone } = req.body || {};

    if (
      typeof propertyId !== "string" ||
      !mongoose.isValidObjectId(propertyId)
    ) {
      return res.status(400).json({
        message: "Please provide a valid property ID.",
      });
    }

    if (typeof message !== "string") {
      return res.status(400).json({
        message: "Please provide a valid message.",
      });
    }

    const trimmedMessage = message.trim();

    if (trimmedMessage.length < 10 || trimmedMessage.length > 1000) {
      return res.status(400).json({
        message: "Message must contain between 10 and 1000 characters.",
      });
    }

    const submittedPhone =
      typeof phone === "string" && phone.trim() ? phone.trim() : req.user.phone;

    if (!isValidPhone(submittedPhone)) {
      return res.status(400).json({
        message: "Please provide a valid phone number.",
      });
    }

    const property = await Property.findById(propertyId);

    if (!property) {
      return res.status(404).json({
        message: "Property not found.",
      });
    }

    if (
      property.status !== "approved" ||
      property.availability !== "available"
    ) {
      return res.status(400).json({
        message: "This property is not currently available for inquiries.",
      });
    }

    const inquiry = await Inquiry.create({
      property: property._id,
      user: req.user._id,
      agent: property.agent,
      message: trimmedMessage,
      phone: submittedPhone,
    });

    return res.status(201).json({
      message: "Your inquiry has been submitted successfully.",
      inquiry,
    });
  }),
);

// Agent: view their own inquiries.
// Admin: view all inquiries.
router.get(
  "/agent",
  protect,
  authorize("agent", "admin"),
  asyncHandler(async (req, res) => {
    const filter = req.user.role === "admin" ? {} : { agent: req.user._id };

    const inquiries = await Inquiry.find(filter)
      .populate("property", "title price location")
      .populate("user", "name email phone")
      .populate("agent", "name email phone")
      .sort({ createdAt: -1 });

    return res.json(inquiries);
  }),
);

// Customer: view only their own inquiries.
router.get(
  "/my-inquiries",
  protect,
  authorize("user"),
  asyncHandler(async (req, res) => {
    const inquiries = await Inquiry.find({ user: req.user._id })
      .populate("property", "title price location images")
      .sort({ createdAt: -1 });

    return res.json(inquiries);
  }),
);

// Agent/Admin: update inquiry status.
router.patch(
  "/:id/status",
  protect,
  authorize("agent", "admin"),
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { status } = req.body || {};

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        message: "Invalid inquiry ID.",
      });
    }

    if (!["contacted", "closed"].includes(status)) {
      return res.status(400).json({
        message: "Invalid inquiry status.",
      });
    }

    const inquiry = await Inquiry.findById(id);

    if (!inquiry) {
      return res.status(404).json({
        message: "Inquiry not found.",
      });
    }

    if (
      req.user.role !== "admin" &&
      inquiry.agent.toString() !== req.user._id.toString()
    ) {
      return res.status(403).json({
        message: "You cannot update an inquiry that does not belong to you.",
      });
    }

    if (inquiry.status === "closed" && status !== "closed") {
      return res.status(400).json({
        message: "A closed inquiry cannot be reopened.",
      });
    }

    inquiry.status = status;
    await inquiry.save();

    return res.json({
      message: "Inquiry status updated successfully.",
      inquiry,
    });
  }),
);

module.exports = router;
