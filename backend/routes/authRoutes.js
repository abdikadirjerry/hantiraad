const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");

const User = require("../models/User");
const { protect, authorize } = require("../middleware/authMiddleware");

const router = express.Router();

const createToken = (user) => {
  return jwt.sign(
    {
      id: user._id.toString(),
      tokenVersion: user.tokenVersion ?? 0,
    },
    process.env.JWT_SECRET,
    {
      expiresIn: "7d",
    },
  );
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

const validatePhone = (phone) => {
  return (
    typeof phone === "string" &&
    phone.replace(/\D/g, "").length >= 7 &&
    phone.trim().length <= 20
  );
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

    if (!validatePhone(phone)) {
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

    return res.status(201).json({
      ...getSafeUser(user),
      token: createToken(user),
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

    return res.json({
      ...getSafeUser(user),
      token: createToken(user),
    });
  } catch (error) {
    return next(error);
  }
});

// Get current user's profile
router.get("/me", protect, (req, res) => {
  return res.json(getSafeUser(req.user));
});

// Update current user's profile
router.put("/me", protect, async (req, res, next) => {
  try {
    const allowedFields = ["name", "phone"];
    const submittedFields = Object.keys(req.body || {});

    const hasInvalidField = submittedFields.some(
      (field) => !allowedFields.includes(field),
    );

    if (hasInvalidField || submittedFields.length === 0) {
      return res.status(400).json({
        message: "Only name and phone can be updated.",
      });
    }

    if (Object.prototype.hasOwnProperty.call(req.body, "name")) {
      const { name } = req.body;

      if (
        typeof name !== "string" ||
        name.trim().length < 3 ||
        name.trim().length > 80
      ) {
        return res.status(400).json({
          message: "Name must contain between 3 and 80 characters.",
        });
      }

      req.user.name = name.trim();
    }

    if (Object.prototype.hasOwnProperty.call(req.body, "phone")) {
      const { phone } = req.body;

      if (!validatePhone(phone)) {
        return res.status(400).json({
          message: "Please provide a valid phone number.",
        });
      }

      req.user.phone = phone.trim();
    }

    await req.user.save();

    return res.json({
      message: "Profile updated successfully.",
      user: getSafeUser(req.user),
    });
  } catch (error) {
    return next(error);
  }
});

// Change current user's password
router.patch("/me/password", protect, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (
      typeof currentPassword !== "string" ||
      typeof newPassword !== "string"
    ) {
      return res.status(400).json({
        message: "Current password and new password are required.",
      });
    }

    if (newPassword.length < 8 || newPassword.length > 128) {
      return res.status(400).json({
        message: "New password must contain between 8 and 128 characters.",
      });
    }

    const user = await User.findById(req.user._id).select("+password");

    if (!user) {
      return res.status(404).json({
        message: "User not found.",
      });
    }

    const passwordMatches = await bcrypt.compare(
      currentPassword,
      user.password,
    );

    if (!passwordMatches) {
      return res.status(400).json({
        message: "Current password is incorrect.",
      });
    }

    const samePassword = await bcrypt.compare(newPassword, user.password);

    if (samePassword) {
      return res.status(400).json({
        message: "New password must be different from the current password.",
      });
    }

    user.password = await bcrypt.hash(newPassword, 12);
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;

    await user.save();

    return res.json({
      message: "Password changed successfully. Please log in again.",
    });
  } catch (error) {
    return next(error);
  }
});

// Logout current session and invalidate its token
router.post("/logout", protect, async (req, res, next) => {
  try {
    await User.findByIdAndUpdate(req.user._id, {
      $inc: { tokenVersion: 1 },
    });

    return res.json({
      message: "Logged out successfully.",
    });
  } catch (error) {
    return next(error);
  }
});

// Admin: View all users
router.get("/users", protect, authorize("admin"), async (req, res, next) => {
  try {
    const users = await User.find().select("-password").sort({ createdAt: -1 });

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

      if (!isActive && targetUser._id.toString() === req.user._id.toString()) {
        return res.status(400).json({
          message: "You cannot deactivate your own account.",
        });
      }

      if (!isActive && targetUser.role === "admin" && targetUser.isActive) {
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
