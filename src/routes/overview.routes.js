const express = require("express");
const env = require("../config/env");
const pool = require("../config/database");
const { requireAuth } = require("../middleware/auth");
const { listRecentJobs } = require("../jobs/job-queue");
const {
  parseMetadata
} = require("../services/google/google-integrations");
const { TARGET_COUNTRIES } = require("../utils/countries");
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
    lastSyncedAt: row.last_synced_at,
    metadata: parseMetadata(row.metadata),
    updatedAt: row.updated_at
  };
}

function mapPost(row) {
  return {
    id: row.id,
    bloggerPostId: row.blogger_post_id,
    title: row.title,
    url: row.url,
    status: row.status,
    labels: parseLabels(row.labels),
    publishedAt: row.published_at,
    importedAt: row.imported_at
  };
}

function parseLabels(value) {
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value !== "string" || !value) {
    return [];
  }
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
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

    const integrations = {
      blogger: null,
      search_console: null,
      ga4: null
    };

    if (site) {
      const [integrationRows] = await pool.query(
        `SELECT id, site_id, provider, account_email, external_id,
                status, last_error, last_connected_at, last_synced_at,
                metadata, updated_at
         FROM integrations
         WHERE site_id = ?
           AND provider IN ('blogger', 'search_console', 'ga4')
         ORDER BY id ASC`,
        [site.id]
      );
      for (const row of integrationRows) {
        integrations[row.provider] = mapIntegration(row);
      }
    }

    const [[counts]] = await pool.query(
      `SELECT
         (SELECT COUNT(*) FROM articles) AS articles,
         (SELECT COUNT(*) FROM articles WHERE publish_status = 'published') AS published_articles,
         (SELECT COUNT(*) FROM automation_jobs WHERE status = 'pending') AS pending_jobs,
         (SELECT COUNT(*) FROM automation_jobs WHERE status = 'running') AS running_jobs,
         (SELECT COUNT(*) FROM automation_jobs WHERE status = 'completed') AS completed_jobs,
         (SELECT COUNT(*) FROM automation_jobs WHERE status = 'failed') AS failed_jobs,
         (SELECT COUNT(*) FROM blogger_posts) AS imported_posts,
         (SELECT COUNT(*) FROM social_shares WHERE status = 'sent') AS social_shares_sent,
         (SELECT COUNT(*) FROM social_shares WHERE status = 'queued') AS social_shares_queued`
    );

    let recentPosts = [];
    if (site) {
      const [postRows] = await pool.query(
        `SELECT id, blogger_post_id, title, url, status, labels,
                published_at, imported_at
         FROM blogger_posts
         WHERE site_id = ?
         ORDER BY published_at DESC, id DESC
         LIMIT 8`,
        [site.id]
      );
      recentPosts = postRows.map(mapPost);
    }

    const recentJobs = await listRecentJobs(8);
    const bloggerIntegration = integrations.blogger;
    const lastImport =
      bloggerIntegration && bloggerIntegration.metadata
        ? bloggerIntegration.metadata.lastSync || null
        : null;

    return sendSuccess(res, {
      application: {
        name: "Traffic Booster",
        version: "1.5.0",
        phase: 6
      },
      site,
      integration: bloggerIntegration,
      integrations,
      stats: {
        articles: Number(counts.articles || 0),
        publishedArticles: Number(counts.published_articles || 0),
        pendingJobs: Number(counts.pending_jobs || 0),
        runningJobs: Number(counts.running_jobs || 0),
        completedJobs: Number(counts.completed_jobs || 0),
        failedJobs: Number(counts.failed_jobs || 0),
        importedPosts: Number(counts.imported_posts || 0),
        socialSharesSent: Number(counts.social_shares_sent || 0),
        socialSharesQueued: Number(counts.social_shares_queued || 0)
      },
      content: {
        importedPosts: Number(counts.imported_posts || 0),
        lastImportAt:
          lastImport && lastImport.at
            ? lastImport.at
            : bloggerIntegration
              ? bloggerIntegration.lastSyncedAt
              : null,
        recentPosts
      },
      recentJobs,
      settings: {
        // Phase 5 never publishes automatically, regardless of environment.
        // Blogger publishing is manual only, after approval, checks and a
        // human click. PUBLISHING_ENABLED is the kill switch.
        autoPublish: false,
        publishingEnabled: env.PUBLISHING_ENABLED,
        publishingMode: "manual",
        socialShareEnabled: env.SOCIAL_SHARE_ENABLED,
        socialShareMode: "manual",
        autoShare: false,
        socialDailyLimit: env.SOCIAL_DAILY_LIMIT,
        paidTraffic: false,
        targetCountries: TARGET_COUNTRIES,
        dailyAiBudgetUsd: env.DAILY_AI_BUDGET_USD,
        timezone: site ? site.timezone : "Asia/Dhaka"
      },
      googleOAuthConfigured: env.googleConfigured,
      googleRedirectUris: {
        blogger: env.GOOGLE_REDIRECT_URI,
        searchConsole: `${env.APP_URL}/api/integrations/search-console/callback`,
        ga4: `${env.APP_URL}/api/integrations/ga4/callback`
      }
    });
  })
);

module.exports = router;
