const express = require("express");
const pool = require("../config/database");
const logger = require("../utils/logger");
const { requireAuth } = require("../middleware/auth");
const { AppError, asyncHandler, sendSuccess } = require("../utils/response");
const { TARGET_COUNTRIES } = require("../utils/countries");
const { parseMetadata } = require("../services/google/google-integrations");
const { enqueueJob, hasActiveJob } = require("../jobs/job-queue");
const { ANALYSIS_DAYS } = require("../services/research/research.service");
const {
  normalizeCompetitorDomain
} = require("../services/research/competitor.service");
const rules = require("../services/research/keyword-rules");

const router = express.Router();
router.use(requireAuth);

const OPPORTUNITY_TYPES = [
  "striking_distance",
  "low_ctr",
  "content_gap",
  "market_gap"
];
const OPPORTUNITY_STATUSES = ["new", "planned", "ignored", "done"];
const MAX_OPPORTUNITY_ROWS = 100;

let regionNames = null;
try {
  regionNames = new Intl.DisplayNames(["en"], { type: "region" });
} catch (error) {
  regionNames = null;
}

function countryName(code) {
  if (code === "ZZ") {
    return "Unknown";
  }
  try {
    const name = regionNames ? regionNames.of(code) : null;
    if (name && name !== code) {
      return name;
    }
  } catch (error) {
    // Fall back to the raw code below.
  }
  return code;
}

function round(value, places = 2) {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

function parseId(value) {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    return null;
  }
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function parseReasons(value) {
  if (Array.isArray(value)) {
    return value.map(String);
  }
  if (typeof value !== "string" || !value) {
    return [];
  }
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch (error) {
    return [];
  }
}

function parseStatusFilter(value) {
  if (value === "all") {
    return { clause: "", params: [] };
  }
  if (typeof value === "string" && OPPORTUNITY_STATUSES.includes(value)) {
    return { clause: "AND status = ?", params: [value] };
  }
  return { clause: "AND status IN ('new', 'planned')", params: [] };
}

async function getPrimarySite() {
  const [rows] = await pool.query(
    "SELECT id, name, website_url FROM sites ORDER BY id ASC LIMIT 1"
  );
  return rows[0]
    ? {
        id: rows[0].id,
        name: rows[0].name,
        websiteUrl: rows[0].website_url
      }
    : null;
}

async function getSearchConsoleIntegration(siteId) {
  const [rows] = await pool.query(
    `SELECT id, status, metadata
     FROM integrations
     WHERE site_id = ? AND provider = 'search_console'
     LIMIT 1`,
    [siteId]
  );
  return rows[0] || null;
}

router.get(
  "/report",
  asyncHandler(async (req, res) => {
    const site = await getPrimarySite();
    const to = new Date();
    to.setUTCHours(0, 0, 0, 0);
    const from = new Date(to.getTime() - (ANALYSIS_DAYS - 1) * 86400000);
    const fromStr = from.toISOString().slice(0, 10);
    const toStr = to.toISOString().slice(0, 10);

    const report = {
      site,
      window: { from: fromStr, to: toStr, days: ANALYSIS_DAYS },
      connected: false,
      keywordsIndexed: 0,
      lastAnalysisAt: null,
      summary: {
        opportunities: 0,
        planned: 0,
        byType: [],
        byIntent: []
      },
      opportunities: [],
      clusters: [],
      markets: [],
      competitors: []
    };

    if (!site) {
      return sendSuccess(res, report);
    }

    const integration = await getSearchConsoleIntegration(site.id);
    if (integration && integration.status === "connected") {
      report.connected = true;
      const metadata = parseMetadata(integration.metadata);
      report.lastAnalysisAt =
        metadata.research && metadata.research.at ? metadata.research.at : null;
    }

    const [[keywordCount]] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM search_console_queries
       WHERE site_id = ? AND metric_date BETWEEN ? AND ?`,
      [site.id, fromStr, toStr]
    );
    report.keywordsIndexed = Number(keywordCount.total || 0);

    // ---- Summary over all stored opportunities ----
    const [summaryRows] = await pool.query(
      `SELECT opportunity_type, intent, status, COUNT(*) AS total
       FROM keyword_opportunities
       WHERE site_id = ?
       GROUP BY opportunity_type, intent, status`,
      [site.id]
    );

    const typeCounts = new Map();
    const intentCounts = new Map();
    let totalOpportunities = 0;
    let planned = 0;
    for (const row of summaryRows) {
      const count = Number(row.total) || 0;
      totalOpportunities += count;
      if (row.status === "planned") {
        planned += count;
      }
      typeCounts.set(
        row.opportunity_type,
        (typeCounts.get(row.opportunity_type) || 0) + count
      );
      intentCounts.set(row.intent, (intentCounts.get(row.intent) || 0) + count);
    }
    report.summary = {
      opportunities: totalOpportunities,
      planned,
      byType: [...typeCounts.entries()]
        .map(([type, count]) => ({ type, count }))
        .sort((a, b) => b.count - a.count),
      byIntent: [...intentCounts.entries()]
        .map(([intent, count]) => ({ intent, count }))
        .sort((a, b) => b.count - a.count)
    };

    // ---- Filtered opportunity list ----
    const typeFilter =
      typeof req.query.type === "string" &&
      OPPORTUNITY_TYPES.includes(req.query.type)
        ? req.query.type
        : null;
    const countryFilter =
      typeof req.query.country === "string" &&
      /^[A-Za-z]{2}$/.test(req.query.country)
        ? req.query.country.toUpperCase()
        : null;
    const statusFilter = parseStatusFilter(req.query.status);
    const requestedLimit = Number(req.query.limit);
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(MAX_OPPORTUNITY_ROWS, Math.max(1, Math.round(requestedLimit)))
      : 25;

    let where = "WHERE site_id = ?";
    const params = [site.id];
    if (typeFilter) {
      where += " AND opportunity_type = ?";
      params.push(typeFilter);
    }
    if (countryFilter) {
      where += " AND country = ?";
      params.push(countryFilter);
    }
    where += ` ${statusFilter.clause}`;
    params.push(...statusFilter.params);

    const [opportunityRows] = await pool.query(
      `SELECT id, opportunity_type, keyword, page_url, country, intent, cluster,
              score, clicks, impressions, ctr, position, reasons, status,
              last_seen_at, updated_at
       FROM keyword_opportunities
       ${where}
       ORDER BY score DESC, impressions DESC, id ASC
       LIMIT ${limit}`,
      params
    );

    report.opportunities = opportunityRows.map((row) => ({
      id: row.id,
      type: row.opportunity_type,
      keyword: row.keyword,
      page: row.page_url || null,
      country: row.country,
      countryName: countryName(row.country),
      target: TARGET_COUNTRIES.includes(row.country),
      intent: row.intent,
      cluster: row.cluster,
      score: Number(row.score) || 0,
      clicks: Number(row.clicks) || 0,
      impressions: Number(row.impressions) || 0,
      ctr: Number(row.ctr) || 0,
      position: Number(row.position) || 0,
      reasons: parseReasons(row.reasons),
      status: row.status,
      updatedAt: row.updated_at
    }));

    // ---- Topic clusters ----
    const [clusterRows] = await pool.query(
      `SELECT cluster,
              COUNT(DISTINCT keyword) AS keywords,
              COUNT(*) AS opportunities,
              SUM(impressions) AS impressions,
              SUM(clicks) AS clicks,
              AVG(position) AS position,
              MAX(score) AS top_score
       FROM keyword_opportunities
       WHERE site_id = ?
         AND status <> 'ignored'
         AND cluster IS NOT NULL
         AND cluster <> ''
       GROUP BY cluster
       ORDER BY top_score DESC, impressions DESC
       LIMIT 15`,
      [site.id]
    );

    report.clusters = clusterRows.map((row) => ({
      cluster: row.cluster,
      keywords: Number(row.keywords) || 0,
      opportunities: Number(row.opportunities) || 0,
      impressions: Number(row.impressions) || 0,
      clicks: Number(row.clicks) || 0,
      position: round(Number(row.position) || 0, 2),
      topScore: Number(row.top_score) || 0
    }));

    // ---- Country market view from stored query rows ----
    const [marketRows] = await pool.query(
      `SELECT country,
              SUM(clicks) AS clicks,
              SUM(impressions) AS impressions,
              CASE WHEN SUM(impressions) > 0
                   THEN SUM(position * impressions) / SUM(impressions)
                   ELSE 0 END AS position
       FROM search_console_queries
       WHERE site_id = ?
         AND metric_date BETWEEN ? AND ?
       GROUP BY country
       ORDER BY impressions DESC
       LIMIT 20`,
      [site.id, fromStr, toStr]
    );

    const [countryOpportunityRows] = await pool.query(
      `SELECT country, COUNT(*) AS total
       FROM keyword_opportunities
       WHERE site_id = ? AND status <> 'ignored'
       GROUP BY country`,
      [site.id]
    );
    const opportunitiesByCountry = new Map(
      countryOpportunityRows.map((row) => [row.country, Number(row.total) || 0])
    );

    report.markets = marketRows
      .map((row) => {
        const impressions = Number(row.impressions) || 0;
        const clicks = Number(row.clicks) || 0;
        return {
          code: row.country,
          name: countryName(row.country),
          target: TARGET_COUNTRIES.includes(row.country),
          clicks,
          impressions,
          ctr: impressions > 0 ? round(clicks / impressions, 4) : 0,
          position: round(Number(row.position) || 0, 2),
          opportunities: opportunitiesByCountry.get(row.country) || 0
        };
      })
      .sort((a, b) => {
        if (a.target !== b.target) {
          return a.target ? -1 : 1;
        }
        return b.impressions - a.impressions;
      });

    // ---- Competitors and topic overlap ----
    const [competitorRows] = await pool.query(
      `SELECT id, domain, label, is_active, last_fetched_at, last_error
       FROM competitors
       WHERE site_id = ?
       ORDER BY id ASC`,
      [site.id]
    );

    if (competitorRows.length > 0) {
      const [competitorPosts] = await pool.query(
        `SELECT competitor_id, url, title
         FROM competitor_posts
         WHERE site_id = ?
         ORDER BY published_at DESC, id DESC
         LIMIT 3000`,
        [site.id]
      );
      const postsByCompetitor = new Map();
      for (const post of competitorPosts) {
        const list = postsByCompetitor.get(post.competitor_id) || [];
        if (list.length < 300) {
          list.push(post);
        }
        postsByCompetitor.set(post.competitor_id, list);
      }

      const [keywordRows] = await pool.query(
        `SELECT DISTINCT keyword, opportunity_type
         FROM keyword_opportunities
         WHERE site_id = ? AND status <> 'ignored'
         LIMIT 1000`,
        [site.id]
      );

      const gapKeywords = [];
      const otherKeywords = [];
      const seenKeywords = new Set();
      for (const row of keywordRows) {
        const key = String(row.keyword).toLowerCase();
        const tokens = rules.tokenize(row.keyword);
        if (tokens.length === 0) {
          continue;
        }
        if (row.opportunity_type === "content_gap") {
          if (!seenKeywords.has(`gap|${key}`)) {
            seenKeywords.add(`gap|${key}`);
            gapKeywords.push({ keyword: row.keyword, tokens });
          }
        } else if (!seenKeywords.has(`other|${key}`)) {
          seenKeywords.add(`other|${key}`);
          otherKeywords.push({ keyword: row.keyword, tokens });
        }
      }

      report.competitors = competitorRows.map((row) => {
        const posts = postsByCompetitor.get(row.id) || [];
        const gapTopics = [];
        const gapSeen = new Set();
        const sharedKeywords = new Set();

        for (const post of posts) {
          const titleTokens = new Set(rules.tokenize(post.title));
          if (titleTokens.size === 0) {
            continue;
          }
          let isGapTopic = false;
          for (const item of gapKeywords) {
            if (rules.titleCoversKeyword(titleTokens, item.tokens)) {
              isGapTopic = true;
              break;
            }
          }
          if (isGapTopic) {
            if (
              gapTopics.length < 8 &&
              !gapSeen.has(post.title.toLowerCase())
            ) {
              gapSeen.add(post.title.toLowerCase());
              gapTopics.push({ title: post.title, url: post.url || null });
            }
          } else {
            for (const item of otherKeywords) {
              if (
                !sharedKeywords.has(item.keyword.toLowerCase()) &&
                rules.titleCoversKeyword(titleTokens, item.tokens)
              ) {
                sharedKeywords.add(item.keyword.toLowerCase());
              }
            }
          }
        }

        return {
          id: row.id,
          domain: row.domain,
          label: row.label,
          isActive: Boolean(row.is_active),
          postCount: posts.length,
          lastFetchedAt: row.last_fetched_at,
          lastError: row.last_error,
          sharedTopics: sharedKeywords.size,
          gapTopics
        };
      });
    }

    return sendSuccess(res, report);
  })
);

router.post(
  "/analyze",
  asyncHandler(async (req, res) => {
    const site = await getPrimarySite();
    if (!site) {
      throw new AppError(
        400,
        "Register your website first.",
        "SITE_REQUIRED"
      );
    }

    const integration = await getSearchConsoleIntegration(site.id);
    if (!integration || integration.status !== "connected") {
      throw new AppError(
        400,
        "Connect Search Console first. Keyword research reads stored Search Console query data.",
        "NOT_CONNECTED"
      );
    }

    const activeJobId = await hasActiveJob("research.analyze", site.id);
    if (activeJobId) {
      return sendSuccess(res, {
        jobId: activeJobId,
        message:
          "Keyword research analysis is already queued. The cron worker runs it within five minutes."
      });
    }

    const jobId = await enqueueJob({
      jobType: "research.analyze",
      payload: {
        source: "dashboard",
        siteId: site.id,
        requestedBy: req.user.id
      }
    });

    return sendSuccess(
      res,
      {
        jobId,
        message:
          "Keyword research analysis queued. The cron worker runs it within five minutes. Click Sync now on Search Console first if query data is missing."
      },
      201
    );
  })
);

function mapCompetitor(row) {
  return {
    id: row.id,
    domain: row.domain,
    label: row.label || null,
    isActive: Boolean(row.is_active),
    lastFetchedAt: row.last_fetched_at || null,
    lastError: row.last_error || null
  };
}

router.post(
  "/competitors",
  asyncHandler(async (req, res) => {
    const site = await getPrimarySite();
    if (!site) {
      throw new AppError(400, "Register your website first.", "SITE_REQUIRED");
    }

    const body = req.body || {};
    const domain = normalizeCompetitorDomain(body.domain);
    const label =
      typeof body.label === "string" && body.label.trim().length > 0
        ? body.label.trim().slice(0, 255)
        : null;

    let competitorId;
    try {
      const [result] = await pool.query(
        `INSERT INTO competitors (site_id, domain, label, is_active)
         VALUES (?, ?, ?, 1)`,
        [site.id, domain, label]
      );
      competitorId = result.insertId;
    } catch (error) {
      if (error && error.code === "ER_DUP_ENTRY") {
        throw new AppError(
          409,
          "This competitor domain is already in the list.",
          "COMPETITOR_EXISTS"
        );
      }
      throw error;
    }

    const jobId = await enqueueJob({
      jobType: "competitors.fetch",
      payload: {
        source: "dashboard",
        siteId: site.id,
        competitorId,
        requestedBy: req.user.id
      }
    });

    logger.info({ siteId: site.id, domain }, "Competitor added");

    return sendSuccess(
      res,
      {
        competitor: mapCompetitor({
          id: competitorId,
          domain,
          label,
          is_active: 1,
          last_fetched_at: null,
          last_error: null
        }),
        jobId,
        message:
          "Competitor added. Its public post list is queued and the cron worker fetches it within five minutes (read-only)."
      },
      201
    );
  })
);

router.post(
  "/competitors/:id/fetch",
  asyncHandler(async (req, res) => {
    const site = await getPrimarySite();
    if (!site) {
      throw new AppError(400, "Register your website first.", "SITE_REQUIRED");
    }
    const competitorId = parseId(req.params.id);
    if (!competitorId) {
      throw new AppError(400, "Competitor ID is not valid.", "INVALID_ID");
    }

    const [rows] = await pool.query(
      "SELECT id FROM competitors WHERE id = ? AND site_id = ? LIMIT 1",
      [competitorId, site.id]
    );
    if (!rows[0]) {
      throw new AppError(404, "Competitor not found.", "NOT_FOUND");
    }

    const jobId = await enqueueJob({
      jobType: "competitors.fetch",
      payload: {
        source: "dashboard",
        siteId: site.id,
        competitorId,
        requestedBy: req.user.id
      }
    });

    return sendSuccess(
      res,
      {
        jobId,
        message:
          "Competitor fetch queued. The cron worker runs it within five minutes."
      },
      201
    );
  })
);

router.delete(
  "/competitors/:id",
  asyncHandler(async (req, res) => {
    const site = await getPrimarySite();
    if (!site) {
      throw new AppError(400, "Register your website first.", "SITE_REQUIRED");
    }
    const competitorId = parseId(req.params.id);
    if (!competitorId) {
      throw new AppError(400, "Competitor ID is not valid.", "INVALID_ID");
    }

    const [result] = await pool.query(
      "DELETE FROM competitors WHERE id = ? AND site_id = ?",
      [competitorId, site.id]
    );
    if (!result.affectedRows) {
      throw new AppError(404, "Competitor not found.", "NOT_FOUND");
    }

    return sendSuccess(res, {
      message: "Competitor removed with its stored public post list."
    });
  })
);

router.patch(
  "/opportunities/:id",
  asyncHandler(async (req, res) => {
    const site = await getPrimarySite();
    if (!site) {
      throw new AppError(400, "Register your website first.", "SITE_REQUIRED");
    }
    const opportunityId = parseId(req.params.id);
    if (!opportunityId) {
      throw new AppError(400, "Opportunity ID is not valid.", "INVALID_ID");
    }

    const status =
      req.body && typeof req.body.status === "string"
        ? req.body.status.trim().toLowerCase()
        : "";
    if (!OPPORTUNITY_STATUSES.includes(status)) {
      throw new AppError(
        400,
        `Status must be one of: ${OPPORTUNITY_STATUSES.join(", ")}.`,
        "INVALID_STATUS"
      );
    }

    const [rows] = await pool.query(
      "SELECT id FROM keyword_opportunities WHERE id = ? AND site_id = ? LIMIT 1",
      [opportunityId, site.id]
    );
    if (!rows[0]) {
      throw new AppError(404, "Opportunity not found.", "NOT_FOUND");
    }

    await pool.query(
      "UPDATE keyword_opportunities SET status = ? WHERE id = ? AND site_id = ?",
      [status, opportunityId, site.id]
    );

    return sendSuccess(res, {
      opportunity: { id: opportunityId, status },
      message: `Opportunity marked as ${status}.`
    });
  })
);

module.exports = router;
