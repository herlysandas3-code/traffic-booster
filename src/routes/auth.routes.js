const express = require("express");
const { z } = require("zod");
const pool = require("../config/database");
const { requireAuth } = require("../middleware/auth");
const { loginLimiter } = require("../middleware/rate-limit");
const {
  verifyPassword
} = require("../services/password.service");
const {
  createSession,
  deleteSession,
  setSessionCookie,
  clearSessionCookie
} = require("../services/session.service");
const { AppError, asyncHandler, sendSuccess } = require("../utils/response");

const router = express.Router();

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  password: z.string().min(1).max(200)
});

router.post(
  "/login",
  loginLimiter,
  asyncHandler(async (req, res) => {
    const { email, password } = loginSchema.parse(req.body || {});

    const [rows] = await pool.query(
      `SELECT id, email, password_hash, role, is_active
       FROM users
       WHERE email = ?
       LIMIT 1`,
      [email]
    );

    const user = rows[0];
    const passwordValid =
      user && user.is_active === 1
        ? await verifyPassword(password, user.password_hash)
        : false;

    if (!passwordValid) {
      throw new AppError(
        401,
        "Invalid email or password.",
        "INVALID_CREDENTIALS"
      );
    }

    if (req.sessionToken) {
      await deleteSession(req.sessionToken);
    }

    const session = await createSession(user.id, {
      ipAddress: req.ip,
      userAgent: req.get("user-agent")
    });

    setSessionCookie(res, session.token, session.expiresAt);

    return sendSuccess(res, {
      user: {
        id: user.id,
        email: user.email,
        role: user.role
      }
    });
  })
);

router.post(
  "/logout",
  asyncHandler(async (req, res) => {
    if (req.sessionToken) {
      await deleteSession(req.sessionToken);
    }
    clearSessionCookie(res);
    return sendSuccess(res, { message: "Signed out." });
  })
);

router.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    return sendSuccess(res, { user: req.user });
  })
);

module.exports = router;
