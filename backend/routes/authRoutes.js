const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");

const User = require("../models/User");
const { protect, authorize } = require("../middleware/authMiddleware");

const router = express.Router();

const createToken = (userId) => {
  return jwt.sign({ id: userId }, process.env.JWT_SECRET, {
    expiresIn: "7d",
  });
};

const getSafeUser = (user) => ({
  _id: user._id,
  name: user.name,
  email: user.email,
  phone: user.phone,
  role: user.role,
});

const normalizeEmail = (email) => {
  return typeof email === "string" ? email.trim().toLowerCase() : "";
};

const validateEmail = (email) => {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
};

// Register
router.post("/register", async (req, res, next) => {
  try {
    const { name, phone, password } = req.body;
    const email = normalizeEmail(req.body.email);

    if (typeof name !== "string" || name.trim().length < 3) {
      return res.status(400).json({
        message: "Name must contain at least 3 characters.",
      });
    }

    if (name.trim().length > 80) {
      return res.status(400).json({
        message: "Name cannot exceed 80 characters.",
      });
    }

    if (!validateEmail(email)) {
      return res.status(400).json({
        message: "Please provide a valid email address.",
      });
    }

    if (
      typeof phone !== "string" ||
      phone.replace(/\D/g, "").length < 7 ||
      phone.length > 20
    ) {
      return res.status(400).json({
        message: "Please provide a valid phone number.",
      });
    }

    if (
      typeof password !== "string" ||
      password.length < 8 ||
      password.length > 128
    ) {
      return res.status(400).json({
        message: "Password must contain between 8 and 128 characters.",
      });
    }

    const existingUser = await User.findOne({ email });

    if (existingUser) {
      return res.status(409).json({
        message: "An account with this email already exists.",
      });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    // Public registration must never create an admin account.
    const safeRole = req.body.role === "agent" ? "agent" : "user";

    const user = await User.create({
      name: name.trim(),
      email,
      phone: phone.trim(),
      password: hashedPassword,
      role: safeRole,
    });

    const token = createToken(user._id);

    return res.status(201).json({
      ...getSafeUser(user),
      token,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        message: "An account with this email already exists.",
      });
    }

    return next(error);
  }
});

// Login
router.post("/login", async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body.email);
    const { password } = req.body;

    if (!validateEmail(email) || typeof password !== "string") {
      return res.status(400).json({
        message: "Please provide a valid email and password.",
      });
    }

    const user = await User.findOne({ email }).select("+password");

    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({
        message: "Invalid email or password.",
      });
    }

    if (!user.isActive) {
      return res.status(403).json({
        message: "Your account has been deactivated.",
      });
    }

    const token = createToken(user._id);

    return res.json({
      ...getSafeUser(user),
      token,
    });
  } catch (error) {
    return next(error);
  }
});

// Admin: View all users
router.get("/users", protect, authorize("admin"), async (req, res, next) => {
  try {
    const users = await User.find()
      .select("-password")
      .sort({ createdAt: -1 });

    return res.json(users);
  } catch (error) {
    return next(error);
  }
});

// Admin: Activate or deactivate a user account
router.patch(
  "/users/:id/status",
  protect,
  authorize("admin"),
  async (req, res, next) => {
    try {
      const { id } = req.params;
      const { isActive } = req.body;

      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(400).json({
          message: "Invalid user ID.",
        });
      }

      if (typeof isActive !== "boolean") {
        return res.status(400).json({
          message: "isActive must be a boolean value.",
        });
      }

      const targetUser = await User.findById(id);

      if (!targetUser) {
        return res.status(404).json({
          message: "User not found.",
        });
      }

      // An administrator cannot deactivate their own account.
      if (
        !isActive &&
        targetUser._id.toString() === req.user._id.toString()
      ) {
        return res.status(400).json({
          message: "You cannot deactivate your own account.",
        });
      }

      // Never deactivate the final active administrator.
      if (
        !isActive &&
        targetUser.role === "admin" &&
        targetUser.isActive
      ) {
        const activeAdminCount = await User.countDocuments({
          role: "admin",
          isActive: true,
        });

        if (activeAdminCount <= 1) {
          return res.status(400).json({
            message: "The last active administrator cannot be deactivated.",
          });
        }
      }

      targetUser.isActive = isActive;
      await targetUser.save();

      return res.json({
        message: isActive
          ? "User account activated successfully."
          : "User account deactivated successfully.",
        user: {
          _id: targetUser._id,
          name: targetUser.name,
          email: targetUser.email,
          phone: targetUser.phone,
          role: targetUser.role,
          isActive: targetUser.isActive,
        },
      });
    } catch (error) {
      return next(error);
    }
  },
);

module.exports = router;
