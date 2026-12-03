const express = require("express");
const Property = require("../models/Property");
const { protect, authorize } = require("../middleware/authMiddleware");
const { cloudinary, upload } = require("../config/cloudinary");

const router = express.Router();

// Helper function: U dir sawirka Cloudinary
const uploadToCloudinary = (fileBuffer) => {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder: "hantiraad_properties" },
      (error, result) => {
        if (error) reject(error);
        else resolve(result.secure_url);
      },
    );
    stream.end(fileBuffer);
  });
};

// Public: Soo saar dhammaan guryaha la ansixiyay
router.get("/", async (req, res) => {
  try {
    const { listingType, propertyCategory, district, maxPrice } = req.query;
    let query = { status: "approved" };

    if (listingType) query.listingType = listingType;
    if (propertyCategory) query.propertyCategory = propertyCategory;
    if (district)
      query["location.district"] = { $regex: district, $options: "i" };
    if (maxPrice) query.price = { $lte: Number(maxPrice) };

    const properties = await Property.find(query)
      .populate("agent", "name phone email")
      .sort({ createdAt: -1 });
    res.json(properties);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Public: Hal guri faahfaahintiisa
router.get("/:id", async (req, res) => {
  try {
    const property = await Property.findById(req.params.id).populate(
      "agent",
      "name phone email",
    );
    if (!property) return res.status(404).json({ message: "Lama helin" });
    res.json(property);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Agent & Admin: Soo geli guri ama dhul cusub + Sawirro (ilaa 5 sawir)
router.post(
  "/",
  protect,
  authorize("agent", "admin"),
  upload.array("images", 5),
  async (req, res) => {
    try {
      // 1. Soo saar URLs-ka sawirrada laga soo diray kombiyuutarka/moobilka
      let imageUrls = [];
      if (req.files && req.files.length > 0) {
        const uploadPromises = req.files.map((file) =>
          uploadToCloudinary(file.buffer),
        );
        imageUrls = await Promise.all(uploadPromises);
      }

      // 2. Xogta FormData waxay ku timaadaa String ahaan, markaa u beddel qaabkii saxda ahaa
      const location =
        typeof req.body.location === "string"
          ? JSON.parse(req.body.location)
          : req.body.location;
      const specifications =
        typeof req.body.specifications === "string"
          ? JSON.parse(req.body.specifications)
          : req.body.specifications;

      const property = await Property.create({
        title: req.body.title,
        description: req.body.description,
        price: Number(req.body.price),
        listingType: req.body.listingType,
        propertyCategory: req.body.propertyCategory,
        location,
        specifications,
        images: imageUrls,
        agent: req.user._id,
        status: req.user.role === "admin" ? "approved" : "pending",
      });

      res.status(201).json(property);
    } catch (error) {
      res.status(400).json({ message: error.message });
    }
  },
);

// Agent: Soo saar hantida uu isagu soo geliyay
router.get(
  "/agent/my-properties",
  protect,
  authorize("agent", "admin"),
  async (req, res) => {
    const properties = await Property.find({ agent: req.user._id }).sort({
      createdAt: -1,
    });
    res.json(properties);
  },
);

// Admin: Soo saar dhammaan guryaha
router.get("/admin/all", protect, authorize("admin"), async (req, res) => {
  const properties = await Property.find()
    .populate("agent", "name email phone")
    .sort({ createdAt: -1 });
  res.json(properties);
});

// Admin: Ansixi ama diid guri
router.patch("/:id/status", protect, authorize("admin"), async (req, res) => {
  try {
    const { status } = req.body;
    const property = await Property.findByIdAndUpdate(
      req.params.id,
      { status },
      { new: true },
    );
    res.json(property);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
});

// Tirtir guri
router.delete(
  "/:id",
  protect,
  authorize("agent", "admin"),
  async (req, res) => {
    try {
      const property = await Property.findById(req.params.id);
      if (!property) return res.status(404).json({ message: "Lama helin" });

      if (
        property.agent.toString() !== req.user._id.toString() &&
        req.user.role !== "admin"
      ) {
        return res
          .status(403)
          .json({ message: "Ma tirtiri kartid hanti aadan lahayn" });
      }

      await property.deleteOne();
      res.json({ message: "Waa la tirtiray" });
    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  },
);

module.exports = router;
