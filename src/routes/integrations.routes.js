const crypto = require("crypto");
const express = require("express");
const env = require("../config/env");
const pool = require("../config/database");
const logger = require("../utils/logger");
const { requireAuth } = require("../middleware/auth");
const { oauthLimiter } = require("../middleware/rate-limit");
const bloggerOAuth = require("../services/blogger/blogger.oauth");
const {
  findMatchingBlog
} = require("../services/blogger/blogger.client");
const {
  encrypt,
  decrypt
} = require("../services/encryption.service");
const { AppError, asyncHandler, sendSuccess } = require("../utils/response");

const router = express.Router();
const PROVIDER = "blogger";
const STATE_TTL_MS = 10 * 60 * 1000;

function hashState(state) {
  return crypto.createHash("sha256").update(state, "utf8").digest("hex");
}

function mapIntegration(row) {
  return {
    id: row.id,
    siteId: row.site_id,
    provider: row.provider,
    accountEmail: row.account_email,
    externalId: row.external_id,
    status: row.status,
    lastError: row.last_error,
    lastConnectedAt: row.last_connected_at,
    updatedAt: row.updated_at
  };
}

function mapSite(row) {
  return {
    id: row.id,
    name: row.name,
    websiteUrl: row.website_url,
    platform: row.platform,
    externalBlogId: row.external_blog_id,
    adNetwork: row.ad_network,
    timezone: row.timezone
  };
}

async function getSiteById(siteId) {
  const [rows] = await pool.query(
    `SELECT id, name, website_url, platform, external_blog_id,
            ad_network, timezone
     FROM sites
     WHERE id = ?
     LIMIT 1`,
    [siteId]
  );
  return rows[0] || null;
}

function parseSiteId(value) {
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    return null;
  }
  const siteId = Number(value);
  return Number.isSafeInteger(siteId) && siteId > 0 ? siteId : null;
}

function buildDashboardRedirect(params = {}) {
  const url = new URL(`${env.DASHBOARD_URL}/dashboard/`);
  Object.entries(params).forEach(([key, value]) => {
    url.searchParams.set(key, value);
  });
  return url.toString();
}

/**
 * Locks and consumes a one-time OAuth state value.
 * Returns null when the state is missing, expired or already used.
 */
async function consumeOAuthState(stateHash, now) {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [rows] = await connection.query(
      `SELECT user_id, site_id, expires_at
       FROM oauth_states
       WHERE state_hash = ?
         AND provider = 'blogger'
         AND expires_at > ?
       FOR UPDATE`,
      [stateHash, now]
    );

    if (rows.length === 0) {
      await connection.commit();
      return null;
    }

    await connection.query(
      "DELETE FROM oauth_states WHERE state_hash = ?",
      [stateHash]
    );
    await connection.commit();
    return rows[0];
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

router.get(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
    const [rows] = await pool.query(
      `SELECT id, site_id, provider, account_email, external_id,
              status, last_error, last_connected_at, updated_at
       FROM integrations
       ORDER BY id ASC`
    );
    return sendSuccess(res, { integrations: rows.map(mapIntegration) });
  })
);

router.get(
  "/blogger/connect",
  requireAuth,
  oauthLimiter,
  asyncHandler(async (req, res) => {
    if (!bloggerOAuth.isConfigured()) {
      throw new AppError(
        503,
        "Google OAuth is not configured on the server. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET first.",
        "OAUTH_NOT_CONFIGURED"
      );
    }

    const siteId = parseSiteId(req.query.siteId);
    if (!siteId) {
      throw new AppError(
        400,
        "Register a website before connecting Blogger.",
        "SITE_REQUIRED"
      );
    }

    const site = await getSiteById(siteId);
    if (!site) {
      throw new AppError(404, "Website not found.", "SITE_NOT_FOUND");
    }

    const state = crypto.randomBytes(32).toString("base64url");
    const now = new Date();

    await pool.query("DELETE FROM oauth_states WHERE expires_at <= ?", [now]);
    await pool.query(
      `INSERT INTO oauth_states
         (state_hash, user_id, site_id, provider, expires_at)
       VALUES (?, ?, ?, 'blogger', ?)`,
      [
        hashState(state),
        req.user.id,
        site.id,
        new Date(now.getTime() + STATE_TTL_MS)
      ]
    );

    const authUrl = bloggerOAuth.buildAuthUrl(state);
    return res.redirect(authUrl);
  })
);

// This route is reached by a top-level redirect from Google. It requires an
// existing admin session and a state value created by /blogger/connect.
router.get("/blogger/callback", oauthLimiter, async (req, res) => {
  const fail = (reason) => {
    logger.warn({ reason }, "Blogger OAuth callback did not connect");
    return res.redirect(
      buildDashboardRedirect({ blogger: "error", reason })
    );
  };

  try {
    if (req.query.error) {
      return fail(
        req.query.error === "access_denied" ? "denied" : "google_error"
      );
    }

    if (!bloggerOAuth.isConfigured()) {
      return fail("not_configured");
    }

    if (!req.user) {
      return fail("session");
    }

    const code = req.query.code;
    const state = req.query.state;
    if (
      typeof code !== "string" ||
      code.length === 0 ||
      code.length > 4096 ||
      typeof state !== "string" ||
      state.length < 20 ||
      state.length > 200
    ) {
      return fail("state");
    }

    const stateRow = await consumeOAuthState(hashState(state), new Date());
    if (!stateRow || Number(stateRow.user_id) !== Number(req.user.id)) {
      return fail("state");
    }

    const site = await getSiteById(stateRow.site_id);
    if (!site) {
      return fail("site_missing");
    }

    const tokens = await bloggerOAuth.exchangeCode(code);

    // Keep a previous refresh token if Google does not send a new one.
    const [existingRows] = await pool.query(
      `SELECT encrypted_tokens
       FROM integrations
       WHERE site_id = ? AND provider = ?
       LIMIT 1`,
      [site.id, PROVIDER]
    );

    let existingRefreshToken = null;
    if (existingRows[0] && existingRows[0].encrypted_tokens) {
      try {
        const existing = JSON.parse(
          decrypt(existingRows[0].encrypted_tokens)
        );
        existingRefreshToken = existing.refresh_token || null;
      } catch (error) {
        logger.warn(
          { siteId: site.id },
          "Existing Blogger tokens could not be read; reconnecting"
        );
      }
    }

    const credentials = { ...tokens };
    if (!credentials.refresh_token && existingRefreshToken) {
      credentials.refresh_token = existingRefreshToken;
    }

    if (!credentials.refresh_token) {
      return fail("no_refresh_token");
    }

    // Read-only call. No posts are created, updated or published here.
    const blogs = await bloggerOAuth.listBlogs(credentials);
    const matchedBlog = findMatchingBlog(blogs, site.website_url);

    if (!matchedBlog || !matchedBlog.id) {
      logger.warn(
        { siteId: site.id, blogCount: blogs.length },
        "No accessible Blogger blog matched the registered website"
      );
      return fail("no_matching_blog");
    }

    const encryptedTokens = encrypt(JSON.stringify(credentials));
    const now = new Date();
    const blogId = String(matchedBlog.id);

    await pool.query(
      `INSERT INTO integrations
         (site_id, provider, external_id, encrypted_tokens, status,
          last_error, last_connected_at)
       VALUES (?, ?, ?, ?, 'connected', NULL, ?)
       ON DUPLICATE KEY UPDATE
         external_id = VALUES(external_id),
         encrypted_tokens = VALUES(encrypted_tokens),
         status = 'connected',
         last_error = NULL,
         last_connected_at = VALUES(last_connected_at),
         updated_at = CURRENT_TIMESTAMP`,
      [site.id, PROVIDER, blogId, encryptedTokens, now]
    );

    await pool.query(
      "UPDATE sites SET external_blog_id = ? WHERE id = ?",
      [blogId, site.id]
    );

    logger.info(
      { siteId: site.id, blogId },
      "Blogger account connected (read-only verification)"
    );

    return res.redirect(buildDashboardRedirect({ blogger: "connected" }));
  } catch (error) {
    logger.error(
      { message: error.message, code: error.code },
      "Blogger OAuth callback failed"
    );
    return fail("oauth_failed");
  }
});

router.post(
  "/blogger/test",
  requireAuth,
  oauthLimiter,
  asyncHandler(async (req, res) => {
    const [rows] = await pool.query(
      `SELECT
         i.id AS integration_id,
         i.encrypted_tokens,
         i.last_connected_at,
         s.id AS site_id,
         s.name AS site_name,
         s.website_url,
         s.external_blog_id
       FROM integrations i
       INNER JOIN sites s ON s.id = i.site_id
       WHERE i.provider = ?
         AND i.status = 'connected'
       ORDER BY i.last_connected_at DESC, i.id DESC
       LIMIT 1`,
      [PROVIDER]
    );

    const row = rows[0];
    if (!row || !row.external_blog_id) {
      throw new AppError(
        404,
        "Connect a Blogger account first.",
        "NOT_CONNECTED"
      );
    }

    let tokens;
    try {
      tokens = JSON.parse(decrypt(row.encrypted_tokens));
    } catch (error) {
      throw new AppError(
        500,
        "Stored Blogger credentials could not be read. Reconnect the account.",
        "TOKEN_READ_FAILED"
      );
    }

    try {
      // Read-only call to verify access. No content is changed.
      const blog = await bloggerOAuth.getBlog(tokens, row.external_blog_id);
      if (!blog || !blog.id) {
        throw new Error("Blogger returned an empty blog response.");
      }

      await pool.query(
        `UPDATE integrations
         SET last_error = NULL, last_connected_at = ?
         WHERE id = ?`,
        [new Date(), row.integration_id]
      );

      return sendSuccess(res, {
        message:
          "Blogger connection is valid. Existing posts were not changed.",
        blog: {
          id: String(blog.id),
          name: blog.name || row.site_name,
          url: blog.url || row.website_url
        }
      });
    } catch (error) {
      await pool.query(
        "UPDATE integrations SET last_error = ? WHERE id = ?",
        [
          "Last connection test failed. Try again or reconnect Blogger.",
          row.integration_id
        ]
      );
      logger.warn(
        { siteId: row.site_id, message: error.message },
        "Blogger connection test failed"
      );
      throw new AppError(
        502,
        "Blogger connection test failed. Try again or reconnect your account.",
        "BLOG_TEST_FAILED"
      );
    }
  })
);

module.exports = router;
