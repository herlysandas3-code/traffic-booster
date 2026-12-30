const crypto = require("crypto");
const express = require("express");
const env = require("../config/env");
const pool = require("../config/database");
const logger = require("../utils/logger");
const { requireAuth } = require("../middleware/auth");
const { oauthLimiter } = require("../middleware/rate-limit");
const { AppError, asyncHandler, sendSuccess } = require("../utils/response");
const { encrypt, decrypt } = require("../services/encryption.service");
const googleOAuth = require("../services/google/google.oauth");
const {
  PROVIDERS,
  authorizedClientForRow,
  getIntegrationRow
} = require("../services/google/google-integrations");
const { enqueueJob, hasActiveJob } = require("../jobs/job-queue");

const router = express.Router();
const STATE_TTL_MS = 10 * 60 * 1000;

// Query parameter used on the dashboard redirect after OAuth.
const RESULT_PARAM = {
  search_console: "searchconsole",
  ga4: "ga4"
};

function hashState(state) {
  return crypto.createHash("sha256").update(state, "utf8").digest("hex");
}

function parseSiteId(value) {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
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

async function createOAuthState(provider, userId, siteId) {
  const state = crypto.randomBytes(32).toString("base64url");
  const now = new Date();

  await pool.query("DELETE FROM oauth_states WHERE expires_at <= ?", [now]);
  await pool.query(
    `INSERT INTO oauth_states
       (state_hash, user_id, site_id, provider, expires_at)
     VALUES (?, ?, ?, ?, ?)`,
    [
      hashState(state),
      userId,
      siteId,
      provider,
      new Date(now.getTime() + STATE_TTL_MS)
    ]
  );
  return state;
}

/**
 * Locks and consumes a one-time OAuth state value for one provider.
 * Returns null when the state is missing, expired, used or from another provider.
 */
async function consumeOAuthState(provider, stateHash, now) {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [rows] = await connection.query(
      `SELECT user_id, site_id, expires_at
       FROM oauth_states
       WHERE state_hash = ?
         AND provider = ?
         AND expires_at > ?
       FOR UPDATE`,
      [stateHash, provider, now]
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

async function readPreviousRefreshToken(siteId, provider) {
  const [rows] = await pool.query(
    `SELECT encrypted_tokens
     FROM integrations
     WHERE site_id = ? AND provider = ?
     LIMIT 1`,
    [siteId, provider]
  );
  if (!rows[0] || !rows[0].encrypted_tokens) {
    return null;
  }
  try {
    const existing = JSON.parse(decrypt(rows[0].encrypted_tokens));
    return existing.refresh_token || null;
  } catch (error) {
    logger.warn(
      { siteId, provider },
      "Existing Google tokens could not be read; reconnecting"
    );
    return null;
  }
}

function failRedirect(res, providerKey, reason) {
  logger.warn(
    { provider: providerKey, reason },
    "Google OAuth callback did not connect"
  );
  return res.redirect(
    buildDashboardRedirect({
      [RESULT_PARAM[providerKey]]: "error",
      reason
    })
  );
}

function handleConnect(provider) {
  return asyncHandler(async (req, res) => {
    if (!googleOAuth.isConfigured()) {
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
        "Register a website before connecting Google.",
        "SITE_REQUIRED"
      );
    }

    const site = await getSiteById(siteId);
    if (!site) {
      throw new AppError(404, "Website not found.", "SITE_NOT_FOUND");
    }

    const state = await createOAuthState(provider.key, req.user.id, site.id);
    return res.redirect(googleOAuth.buildAuthUrl(provider.key, state));
  });
}

function handleCallback(provider) {
  return async (req, res) => {
    try {
      if (req.query.error) {
        return failRedirect(
          res,
          provider.key,
          req.query.error === "access_denied" ? "denied" : "google_error"
        );
      }

      if (!googleOAuth.isConfigured()) {
        return failRedirect(res, provider.key, "not_configured");
      }

      if (!req.user) {
        return failRedirect(res, provider.key, "session");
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
        return failRedirect(res, provider.key, "state");
      }

      const stateRow = await consumeOAuthState(
        provider.key,
        hashState(state),
        new Date()
      );
      if (!stateRow || Number(stateRow.user_id) !== Number(req.user.id)) {
        return failRedirect(res, provider.key, "state");
      }

      const site = await getSiteById(stateRow.site_id);
      if (!site) {
        return failRedirect(res, provider.key, "site_missing");
      }

      const tokens = await googleOAuth.exchangeCode(provider.key, code);

      // Keep a previous refresh token if Google does not send a new one.
      const credentials = { ...tokens };
      if (!credentials.refresh_token) {
        credentials.refresh_token = await readPreviousRefreshToken(
          site.id,
          provider.key
        );
      }
      if (!credentials.refresh_token) {
        return failRedirect(res, provider.key, "no_refresh_token");
      }

      const client = googleOAuth.createAuthorizedClient(
        provider.key,
        credentials
      );

      let result;
      try {
        // Read-only calls: list properties and match the registered website.
        result = await provider.connect(client, site);
      } catch (error) {
        if (error && error.code === "NO_MATCHING_PROPERTY") {
          logger.warn(
            { siteId: site.id, provider: provider.key },
            "No matching Google property for the registered website"
          );
          return failRedirect(res, provider.key, "no_matching_property");
        }
        throw error;
      }

      const finalTokens = { ...credentials, ...(client.credentials || {}) };
      const encryptedTokens = encrypt(JSON.stringify(finalTokens));
      const now = new Date();

      await pool.query(
        `INSERT INTO integrations
           (site_id, provider, external_id, encrypted_tokens, status,
            last_error, last_connected_at, metadata, last_synced_at)
         VALUES (?, ?, ?, ?, 'connected', NULL, ?, ?, NULL)
         ON DUPLICATE KEY UPDATE
           external_id = VALUES(external_id),
           encrypted_tokens = VALUES(encrypted_tokens),
           status = 'connected',
           last_error = NULL,
           last_connected_at = VALUES(last_connected_at),
           metadata = VALUES(metadata),
           last_synced_at = NULL,
           updated_at = CURRENT_TIMESTAMP`,
        [
          site.id,
          provider.key,
          result.externalId,
          encryptedTokens,
          now,
          JSON.stringify(result.metadata || {})
        ]
      );

      logger.info(
        {
          siteId: site.id,
          provider: provider.key,
          property: result.externalId
        },
        "Google integration connected (read-only)"
      );

      try {
        await enqueueJob({
          jobType: provider.jobType,
          payload: { source: "connect", siteId: site.id }
        });
      } catch (error) {
        logger.warn(
          { provider: provider.key, message: error.message },
          "First Google sync job could not be queued"
        );
      }

      return res.redirect(
        buildDashboardRedirect({ [RESULT_PARAM[provider.key]]: "connected" })
      );
    } catch (error) {
      logger.error(
        { provider: provider.key, message: error.message, code: error.code },
        "Google OAuth callback failed"
      );
      return failRedirect(res, provider.key, "oauth_failed");
    }
  };
}

function handleTest(provider) {
  return asyncHandler(async (req, res) => {
    const row = await getIntegrationRow(provider.key);
    if (!row || !row.external_id) {
      throw new AppError(
        404,
        `Connect ${provider.label} first.`,
        "NOT_CONNECTED"
      );
    }

    const client = authorizedClientForRow(provider.key, row);
    try {
      // Read-only verification call.
      const result = await provider.test(client, row);
      await pool.query(
        `UPDATE integrations
         SET last_error = NULL, last_connected_at = ?
         WHERE id = ?`,
        [new Date(), row.id]
      );
      return sendSuccess(res, {
        message: result.message,
        property: result.property || null
      });
    } catch (error) {
      await pool.query(
        "UPDATE integrations SET last_error = ? WHERE id = ?",
        [
          `Last connection test failed. Try again or reconnect ${provider.label}.`,
          row.id
        ]
      );
      logger.warn(
        {
          siteId: row.site_id,
          provider: provider.key,
          message: error.message
        },
        "Google connection test failed"
      );
      throw new AppError(
        502,
        `${provider.label} connection test failed. Try again or reconnect your account.`,
        "GOOGLE_TEST_FAILED"
      );
    }
  });
}

function handleSync(provider) {
  return asyncHandler(async (req, res) => {
    const siteId =
      parseSiteId(req.body && req.body.siteId) ||
      parseSiteId(req.query.siteId);

    const row = await getIntegrationRow(provider.key, siteId);
    if (!row) {
      throw new AppError(
        404,
        `Connect ${provider.label} first.`,
        "NOT_CONNECTED"
      );
    }

    const activeJobId = await hasActiveJob(provider.jobType, row.site_id);
    if (activeJobId) {
      return sendSuccess(res, {
        jobId: activeJobId,
        message: `${provider.label} sync is already queued. The cron worker runs it within five minutes.`
      });
    }

    const jobId = await enqueueJob({
      jobType: provider.jobType,
      payload: {
        source: "dashboard",
        siteId: row.site_id,
        requestedBy: req.user.id
      }
    });

    return sendSuccess(
      res,
      {
        jobId,
        message: `${provider.label} sync queued. The cron worker runs it within five minutes.`
      },
      201
    );
  });
}

for (const provider of Object.values(PROVIDERS)) {
  router.get(
    `/${provider.slug}/connect`,
    requireAuth,
    oauthLimiter,
    handleConnect(provider)
  );
  router.get(
    `/${provider.slug}/callback`,
    oauthLimiter,
    handleCallback(provider)
  );
  router.post(
    `/${provider.slug}/test`,
    requireAuth,
    oauthLimiter,
    handleTest(provider)
  );
  router.post(
    `/${provider.slug}/sync`,
    requireAuth,
    oauthLimiter,
    handleSync(provider)
  );
}

router.post(
  "/blogger/import",
  requireAuth,
  oauthLimiter,
  asyncHandler(async (req, res) => {
    const siteId = parseSiteId(req.body && req.body.siteId);
    const row = await getIntegrationRow("blogger", siteId);
    if (!row) {
      throw new AppError(
        404,
        "Connect Blogger first.",
        "NOT_CONNECTED"
      );
    }

    const activeJobId = await hasActiveJob("blogger.import_posts", row.site_id);
    if (activeJobId) {
      return sendSuccess(res, {
        jobId: activeJobId,
        message:
          "An existing post import is already queued. The cron worker runs it within five minutes."
      });
    }

    const jobId = await enqueueJob({
      jobType: "blogger.import_posts",
      payload: {
        source: "dashboard",
        siteId: row.site_id,
        requestedBy: req.user.id
      }
    });

    return sendSuccess(
      res,
      {
        jobId,
        message:
          "Existing post import queued. The cron worker runs it within five minutes."
      },
      201
    );
  })
);

module.exports = router;
