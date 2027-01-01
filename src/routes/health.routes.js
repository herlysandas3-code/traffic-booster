const express = require("express");
const pool = require("../config/database");
const env = require("../config/env");

const router = express.Router();

router.get("/", async (req, res) => {
  const base = {
    success: true,
    application: "Traffic Booster",
    version: "1.5.0",
    phase: 6,
    autoPublish: false,
    publishing: {
      enabled: env.PUBLISHING_ENABLED,
      mode: "manual"
    },
    social: {
      enabled: env.SOCIAL_SHARE_ENABLED,
      mode: "manual",
      autoShare: false,
      dailyLimit: env.SOCIAL_DAILY_LIMIT
    },
    timestamp: new Date().toISOString()
  };

  try {
    await pool.query("SELECT 1");
    return res.status(200).json({
      ...base,
      status: "operational",
      database: "connected",
      environment: env.NODE_ENV
    });
  } catch (error) {
    return res.status(503).json({
      ...base,
      success: false,
      status: "degraded",
      database: "disconnected"
    });
  }
});

module.exports = router;
