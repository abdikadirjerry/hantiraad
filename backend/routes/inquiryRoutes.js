const express = require("express");
const Inquiry = require("../models/Inquiry");
const Property = require("../models/Property");
const { protect, authorize } = require("../middleware/authMiddleware");

const router = express.Router();

// User: Dir codsi (Booking/Inquiry)
router.post("/", protect, async (req, res) => {
  try {
    const { propertyId, message, phone } = req.body;
    const property = await Property.findById(propertyId);
    if (!property)
      return res.status(404).json({ message: "Guriga lama helin" });

    const inquiry = await Inquiry.create({
      property: propertyId,
      user: req.user._id,
      agent: property.agent,
      message,
      phone: phone || req.user.phone,
    });
    res.status(201).json(inquiry);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
});

// Agent: Arag fariimaha loo soo diray
router.get("/agent", protect, authorize("agent", "admin"), async (req, res) => {
  const inquiries = await Inquiry.find({ agent: req.user._id })
    .populate("property", "title price location")
    .populate("user", "name email phone")
    .sort({ createdAt: -1 });
  res.json(inquiries);
});

// User: Arag codsiyadii uu diray
router.get("/my-inquiries", protect, async (req, res) => {
  const inquiries = await Inquiry.find({ user: req.user._id })
    .populate("property", "title price location images")
    .sort({ createdAt: -1 });
  res.json(inquiries);
});

// Agent & Admin: Beddel xaaladda codsiga (pending -> contacted / closed)
router.patch('/:id/status', protect, authorize('agent', 'admin'), async (req, res) => {
  try {
    const { status } = req.body;
    const inquiry = await Inquiry.findById(req.params.id);

    if (!inquiry) {
      return res.status(404).json({ message: 'Codsiga lama helin' });
    }

    // Hubi in dilaalkani leeyahay codsigan (ama uu Admin yahay)
    if (inquiry.agent.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Ma beddeli kartid codsi aadan lahayn' });
    }

    inquiry.status = status;
    await inquiry.save();

    res.json(inquiry);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
});

module.exports = router;
