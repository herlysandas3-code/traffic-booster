const express = require("express");
const env = require("../config/env");
const pool = require("../config/database");
const { requireAuth } = require("../middleware/auth");
const { listRecentJobs } = require("../jobs/job-queue");
const { asyncHandler, sendSuccess } = require("../utils/response");

const router = express.Router();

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

router.get(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
    const [siteRows] = await pool.query(
      `SELECT id, name, website_url, platform, external_blog_id,
              ad_network, timezone, created_at
       FROM sites
       ORDER BY id ASC
       LIMIT 1`
    );

    const site = siteRows[0] ? mapSite(siteRows[0]) : null;
    let integration = null;

    if (site) {
      const [integrationRows] = await pool.query(
        `SELECT id, site_id, provider, account_email, external_id,
                status, last_error, last_connected_at, updated_at
         FROM integrations
         WHERE site_id = ? AND provider = 'blogger'
         LIMIT 1`,
        [site.id]
      );
      integration = integrationRows[0]
        ? mapIntegration(integrationRows[0])
        : null;
    }

    const [[counts]] = await pool.query(
      `SELECT
         (SELECT COUNT(*) FROM articles) AS articles,
         (SELECT COUNT(*) FROM automation_jobs WHERE status = 'pending') AS pending_jobs,
         (SELECT COUNT(*) FROM automation_jobs WHERE status = 'running') AS running_jobs,
         (SELECT COUNT(*) FROM automation_jobs WHERE status = 'completed') AS completed_jobs,
         (SELECT COUNT(*) FROM automation_jobs WHERE status = 'failed') AS failed_jobs`
    );

    const recentJobs = await listRecentJobs(8);

    return sendSuccess(res, {
      application: {
        name: "Traffic Booster",
        version: "1.0.0",
        phase: 1
      },
      site,
      integration,
      stats: {
        articles: Number(counts.articles || 0),
        pendingJobs: Number(counts.pending_jobs || 0),
        runningJobs: Number(counts.running_jobs || 0),
        completedJobs: Number(counts.completed_jobs || 0),
        failedJobs: Number(counts.failed_jobs || 0)
      },
      recentJobs,
      settings: {
        // Phase 1 never publishes automatically, regardless of environment.
        autoPublish: false,
        paidTraffic: false,
        targetCountries: ["US", "GB", "CA", "AU"],
        dailyAiBudgetUsd: env.DAILY_AI_BUDGET_USD,
        timezone: site ? site.timezone : "Asia/Dhaka"
      },
      googleOAuthConfigured: env.googleConfigured
    });
  })
);

module.exports = router;
