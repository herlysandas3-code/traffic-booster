const express = require("express");
const { z } = require("zod");
const pool = require("../config/database");
const { requireAuth } = require("../middleware/auth");
const {
  normalizeWebsiteUrl
} = require("../services/blogger/blogger.client");
const { AppError, asyncHandler, sendSuccess } = require("../utils/response");

const router = express.Router();

const siteSchema = z.object({
  name: z.string().trim().min(2).max(120),
  websiteUrl: z.string().trim().min(4).max(500)
});

function mapSite(row) {
  return {
    id: row.id,
    name: row.name,
    websiteUrl: row.website_url,
    platform: row.platform,
    externalBlogId: row.external_blog_id,
    adNetwork: row.ad_network,
    timezone: row.timezone,
    createdAt: row.created_at
  };
}

router.use(requireAuth);

router.get(
  "/",
  asyncHandler(async (req, res) => {
    const [rows] = await pool.query(
      `SELECT id, name, website_url, platform, external_blog_id,
              ad_network, timezone, created_at
       FROM sites
       ORDER BY id ASC`
    );
    return sendSuccess(res, { sites: rows.map(mapSite) });
  })
);

router.post(
  "/",
  asyncHandler(async (req, res) => {
    const input = siteSchema.parse(req.body || {});
    const websiteUrl = normalizeWebsiteUrl(input.websiteUrl);

    const [existing] = await pool.query(
      "SELECT id FROM sites WHERE website_url = ? LIMIT 1",
      [websiteUrl]
    );
    if (existing.length > 0) {
      throw new AppError(
        409,
        "This website is already registered.",
        "SITE_EXISTS"
      );
    }

    const [result] = await pool.query(
      `INSERT INTO sites (name, website_url, platform, ad_network, timezone)
       VALUES (?, ?, 'blogger', 'adsterra', 'Asia/Dhaka')`,
      [input.name, websiteUrl]
    );

    const [rows] = await pool.query(
      `SELECT id, name, website_url, platform, external_blog_id,
              ad_network, timezone, created_at
       FROM sites
       WHERE id = ?`,
      [result.insertId]
    );

    return sendSuccess(res, { site: mapSite(rows[0]) }, 201);
  })
);

module.exports = router;
