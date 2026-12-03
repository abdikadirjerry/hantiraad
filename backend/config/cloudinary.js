const cloudinary = require("cloudinary").v2;
const multer = require("multer");

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// Ku hay sawirka xusuusta ku meel gaarka ah (MemoryStorage) inta Cloudinary loo dirayo
const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // Ugu badnaan 5MB sawirkiiba
});

module.exports = { cloudinary, upload };
