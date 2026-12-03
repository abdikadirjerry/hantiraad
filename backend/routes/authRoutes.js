const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { protect, authorize } = require("../middleware/authMiddleware");

const router = express.Router();

// Register oo leh Server-side Validation
router.post("/register", async (req, res) => {
  try {
    const { name, email, phone, password, role } = req.body;

    if (!name || name.trim().length < 3) {
      return res
        .status(400)
        .json({ message: "Magacu waa inuu ka koobnaadaa ugu yaraan 3 xaraf." });
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!email || !emailRegex.test(email)) {
      return res.status(400).json({ message: "Fadlan gali email sax ah." });
    }
    if (!phone || phone.replace(/\D/g, "").length < 7) {
      return res
        .status(400)
        .json({ message: "Fadlan gali lambar telefoon oo sax ah." });
    }
    if (!password || password.length < 6) {
      return res.status(400).json({
        message: "Password-ku waa inuu ka koobnaadaa ugu yaraan 6 xaraf.",
      });
    }

    const userExists = await User.findOne({ email: email.toLowerCase() });
    if (userExists)
      return res
        .status(400)
        .json({ message: "Email-kan horay ayaa loo diiwaangeliyay." });

    const salt = await bcrypt.genSalt(12); // Strong hashing
    const hashedPassword = await bcrypt.hash(password, salt);
    const safeRole = role === "agent" ? "agent" : "user";

    const user = await User.create({
      name: name.trim(),
      email: email.toLowerCase().trim(),
      phone: phone.trim(),
      password: hashedPassword,
      role: safeRole,
    });

    const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, {
      expiresIn: "7d",
    });
    res.status(201).json({
      _id: user._id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      token,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Login
router.post("/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email });

    if (user && (await bcrypt.compare(password, user.password))) {
      const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, {
        expiresIn: "30d",
      });
      res.json({
        _id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        token,
      });
    } else {
      res.status(401).json({ message: "Email ama Password waa khalad" });
    }
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Admin: Soo saar dhammaan isticmaalayaasha
router.get("/users", protect, authorize("admin"), async (req, res) => {
  const users = await User.find().select("-password");
  res.json(users);
});

module.exports = router;
