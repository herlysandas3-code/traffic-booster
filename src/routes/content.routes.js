const express = require("express");
const pool = require("../config/database");
const logger = require("../utils/logger");
const { requireAuth } = require("../middleware/auth");
const { AppError, asyncHandler, sendSuccess } = require("../utils/response");
const { enqueueJob, hasActiveJob } = require("../jobs/job-queue");
const {
  getBudgetStatus,
  estimatedDraftCostUsd
} = require("../services/ai/content.service");
const {
  PUBLISH_JOB_TYPE,
  getPublishingStatus,
  activePublishJobId,
  validatePublishRequest
} = require("../services/blogger/publish.service");

const router = express.Router();
router.use(requireAuth);

const DRAFT_STATUSES = ["draft", "approved", "rejected"];
const MAX_DRAFT_ROWS = 50;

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

function parseChecks(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value;
  }
  if (typeof value !== "string" || !value) {
    return { passed: false, total: 0, passedCount: 0, qualityScore: 0, items: [] };
  }
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : { passed: false, total: 0, passedCount: 0, qualityScore: 0, items: [] };
  } catch (error) {
    return { passed: false, total: 0, passedCount: 0, qualityScore: 0, items: [] };
  }
}

function mapDraft(row, { includeContent = false } = {}) {
  const checks = parseChecks(row.checks);
  const draft = {
    id: row.id,
    opportunityId: row.opportunity_id || null,
    keyword: row.keyword || null,
    title: row.title,
    status: row.status,
    metaDescription: row.meta_description || "",
    wordCount: Number(row.word_count) || 0,
    qualityScore: Number(row.quality_score) || 0,
    rightsVerified: Boolean(row.rights_verified),
    aiModel: row.ai_model || null,
    costUsd: Number(row.generation_cost_usd) || 0,
    publishStatus: row.publish_status || "not_published",
    publishError: row.publish_error || null,
    publishedAt: row.published_at || null,
    bloggerPostId: row.blogger_post_id || null,
    bloggerUrl: row.blogger_url || null,
    checksOverride: Boolean(row.checks_override),
    checks: {
      passed: Boolean(checks.passed),
      total: Number(checks.total) || 0,
      passedCount: Number(checks.passedCount) || 0,
      qualityScore: Number(checks.qualityScore) || 0,
      rightsNote: checks.rightsNote || "",
      items: Array.isArray(checks.items) ? checks.items : []
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
  if (includeContent) {
    draft.contentHtml = row.content_html || "";
  }
  return draft;
}

async function getPrimarySite() {
  const [rows] = await pool.query(
    "SELECT id, name, website_url, external_blog_id FROM sites ORDER BY id ASC LIMIT 1"
  );
  return rows[0]
    ? {
        id: rows[0].id,
        name: rows[0].name,
        websiteUrl: rows[0].website_url,
        externalBlogId: rows[0].external_blog_id || null
      }
    : null;
}

async function getPublishingOverview(siteId) {
  const status = getPublishingStatus();
  let bloggerConnected = false;
  let blogId = null;
  if (siteId) {
    const [rows] = await pool.query(
      `SELECT external_id
       FROM integrations
       WHERE site_id = ? AND provider = 'blogger' AND status = 'connected'
       LIMIT 1`,
      [siteId]
    );
    bloggerConnected = Boolean(rows[0] && rows[0].external_id);
    blogId = bloggerConnected ? rows[0].external_id : null;
  }
  return { ...status, bloggerConnected, blogId };
}

router.get(
  "/drafts",
  asyncHandler(async (req, res) => {
    const site = await getPrimarySite();
    const budget = await getBudgetStatus();

    let drafts = [];
    let totalDrafts = 0;
    let totalCostUsd = 0;
    let publishedDrafts = 0;

    if (site) {
      const [rows] = await pool.query(
        `SELECT id, opportunity_id, keyword, title, status, meta_description,
                word_count, quality_score, rights_verified, ai_model,
                generation_cost_usd, checks, publish_status, publish_error,
                checks_override, blogger_post_id, blogger_url, published_at,
                created_at, updated_at
         FROM articles
         WHERE site_id = ?
         ORDER BY id DESC
         LIMIT ${MAX_DRAFT_ROWS}`,
        [site.id]
      );
      drafts = rows.map((row) => mapDraft(row));

      const [[totals]] = await pool.query(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(generation_cost_usd), 0) AS cost,
                COALESCE(SUM(publish_status = 'published'), 0) AS published
         FROM articles
         WHERE site_id = ?`,
        [site.id]
      );
      totalDrafts = Number(totals.total) || 0;
      totalCostUsd = Number(Number(totals.cost).toFixed(6)) || 0;
      publishedDrafts = Number(totals.published) || 0;
    }

    return sendSuccess(res, {
      site,
      publishing: await getPublishingOverview(site ? site.id : null),
      budget,
      usage: {
        totalDrafts,
        publishedDrafts,
        totalCostUsd,
        todayRequests: budget.todayRequests,
        todayCostUsd: budget.spentTodayUsd
      },
      drafts
    });
  })
);

router.get(
  "/drafts/:id",
  asyncHandler(async (req, res) => {
    const site = await getPrimarySite();
    if (!site) {
      throw new AppError(400, "Register your website first.", "SITE_REQUIRED");
    }
    const draftId = parseId(req.params.id);
    if (!draftId) {
      throw new AppError(400, "Draft ID is not valid.", "INVALID_ID");
    }

    const [rows] = await pool.query(
      `SELECT id, opportunity_id, keyword, title, slug, status, content_html,
              meta_description, word_count, quality_score, rights_verified,
              ai_model, generation_cost_usd, checks, publish_status,
              publish_error, checks_override, blogger_post_id, blogger_url,
              published_at, created_at, updated_at
       FROM articles
       WHERE id = ? AND site_id = ?
       LIMIT 1`,
      [draftId, site.id]
    );
    if (!rows[0]) {
      throw new AppError(404, "Draft not found.", "NOT_FOUND");
    }

    const draft = mapDraft(rows[0], { includeContent: true });
    draft.slug = rows[0].slug || null;
    return sendSuccess(res, { draft });
  })
);

router.post(
  "/generate",
  asyncHandler(async (req, res) => {
    const site = await getPrimarySite();
    if (!site) {
      throw new AppError(400, "Register your website first.", "SITE_REQUIRED");
    }

    const opportunityId = parseId(
      req.body && req.body.opportunityId !== undefined
        ? req.body.opportunityId
        : req.body && req.body.opportunity_id
    );
    if (!opportunityId) {
      throw new AppError(
        400,
        "Choose a keyword opportunity first.",
        "OPPORTUNITY_REQUIRED"
      );
    }

    const [opportunityRows] = await pool.query(
      "SELECT id FROM keyword_opportunities WHERE id = ? AND site_id = ? LIMIT 1",
      [opportunityId, site.id]
    );
    if (!opportunityRows[0]) {
      throw new AppError(404, "Keyword opportunity not found.", "NOT_FOUND");
    }

    const budget = await getBudgetStatus();
    if (!budget.configured) {
      throw new AppError(
        503,
        "AI content is not configured. Add AI_API_KEY and AI_MODEL to the server .env file, then restart the app.",
        "AI_NOT_CONFIGURED"
      );
    }
    if (budget.dailyBudgetUsd <= 0) {
      throw new AppError(
        400,
        "AI generation is disabled because DAILY_AI_BUDGET_USD is 0.",
        "AI_DISABLED"
      );
    }
    if (
      budget.spentTodayUsd + estimatedDraftCostUsd() >
      budget.dailyBudgetUsd
    ) {
      throw new AppError(
        429,
        `Daily AI budget is reached ($${budget.spentTodayUsd.toFixed(4)} of $${budget.dailyBudgetUsd.toFixed(2)} used today). Try again tomorrow or raise DAILY_AI_BUDGET_USD.`,
        "AI_BUDGET_REACHED"
      );
    }

    const activeJobId = await hasActiveJob("content.generate", site.id);
    if (activeJobId) {
      return sendSuccess(res, {
        jobId: activeJobId,
        message:
          "An AI draft job is already queued. The cron worker runs it within five minutes."
      });
    }

    const jobId = await enqueueJob({
      jobType: "content.generate",
      payload: {
        source: "dashboard",
        siteId: site.id,
        opportunityId,
        requestedBy: req.user.id
      },
      // One attempt only: a retry could spend AI budget twice for one draft.
      maxAttempts: 1
    });

    logger.info(
      { siteId: site.id, opportunityId, jobId },
      "AI draft generation queued"
    );

    return sendSuccess(
      res,
      {
        jobId,
        message:
          "AI draft generation queued. The cron worker runs it within five minutes. The draft is saved locally only; nothing is published."
      },
      201
    );
  })
);

router.patch(
  "/drafts/:id",
  asyncHandler(async (req, res) => {
    const site = await getPrimarySite();
    if (!site) {
      throw new AppError(400, "Register your website first.", "SITE_REQUIRED");
    }
    const draftId = parseId(req.params.id);
    if (!draftId) {
      throw new AppError(400, "Draft ID is not valid.", "INVALID_ID");
    }

    const body = req.body || {};
    const status =
      typeof body.status === "string" ? body.status.trim().toLowerCase() : "";
    if (!DRAFT_STATUSES.includes(status)) {
      throw new AppError(
        400,
        `Status must be one of: ${DRAFT_STATUSES.join(", ")}.`,
        "INVALID_STATUS"
      );
    }

    const [rows] = await pool.query(
      "SELECT id, rights_verified, publish_status, blogger_post_id FROM articles WHERE id = ? AND site_id = ? LIMIT 1",
      [draftId, site.id]
    );
    if (!rows[0]) {
      throw new AppError(404, "Draft not found.", "NOT_FOUND");
    }
    if (rows[0].publish_status === "published" || rows[0].blogger_post_id) {
      throw new AppError(
        409,
        "This draft is already published to Blogger. Its local review state cannot be changed here.",
        "ALREADY_PUBLISHED"
      );
    }
    if (rows[0].publish_status === "queued") {
      throw new AppError(
        409,
        "A publish job is queued for this draft. Wait for the cron worker to finish first.",
        "PUBLISH_QUEUED"
      );
    }

    const rightsVerified =
      body.rightsVerified !== undefined
        ? Boolean(body.rightsVerified)
        : Boolean(rows[0].rights_verified);

    if (status === "approved" && !rightsVerified) {
      throw new AppError(
        400,
        "Confirm the accuracy and rights review before you approve this draft.",
        "RIGHTS_NOT_CONFIRMED"
      );
    }

    await pool.query(
      `UPDATE articles
       SET status = ?, rights_verified = ?
       WHERE id = ? AND site_id = ?`,
      [status, rightsVerified ? 1 : 0, draftId, site.id]
    );

    return sendSuccess(res, {
      draft: { id: draftId, status, rightsVerified },
      message: `Draft marked as ${status}. This is a local review state only; nothing was sent to Blogger.`
    });
  })
);

router.delete(
  "/drafts/:id",
  asyncHandler(async (req, res) => {
    const site = await getPrimarySite();
    if (!site) {
      throw new AppError(400, "Register your website first.", "SITE_REQUIRED");
    }
    const draftId = parseId(req.params.id);
    if (!draftId) {
      throw new AppError(400, "Draft ID is not valid.", "INVALID_ID");
    }

    const [result] = await pool.query(
      "DELETE FROM articles WHERE id = ? AND site_id = ?",
      [draftId, site.id]
    );
    if (!result.affectedRows) {
      throw new AppError(404, "Draft not found.", "NOT_FOUND");
    }

    return sendSuccess(res, {
      message:
        "Draft deleted from Traffic Booster. Your Blogger site was not touched."
    });
  })
);

router.post(
  "/drafts/:id/publish",
  asyncHandler(async (req, res) => {
    const site = await getPrimarySite();
    if (!site) {
      throw new AppError(400, "Register your website first.", "SITE_REQUIRED");
    }
    const draftId = parseId(req.params.id);
    if (!draftId) {
      throw new AppError(400, "Draft ID is not valid.", "INVALID_ID");
    }

    const body = req.body || {};
    const overrideChecks = Boolean(
      body.overrideChecks !== undefined
        ? body.overrideChecks
        : body.override_checks
    );
    const overrideReason =
      typeof body.overrideReason === "string"
        ? body.overrideReason
        : typeof body.override_reason === "string"
          ? body.override_reason
          : "";

    const context = await validatePublishRequest({
      siteId: site.id,
      articleId: draftId,
      overrideChecks,
      overrideReason
    });

    const existingJobId = await activePublishJobId(draftId);
    if (existingJobId) {
      return sendSuccess(res, {
        jobId: existingJobId,
        message:
          "A publish job is already queued for this draft. The cron worker runs it within five minutes."
      });
    }

    const [updated] = await pool.query(
      `UPDATE articles
       SET publish_status = 'queued',
           publish_error = NULL,
           publish_requested_at = ?,
           publish_requested_by = ?
       WHERE id = ? AND site_id = ?
         AND publish_status IN ('not_published', 'failed')
         AND blogger_post_id IS NULL`,
      [new Date(), req.user.id, draftId, site.id]
    );
    if (updated.affectedRows !== 1) {
      throw new AppError(
        409,
        "The draft state changed. Refresh the dashboard and try again.",
        "STATE_CHANGED"
      );
    }

    let jobId;
    try {
      jobId = await enqueueJob({
        jobType: PUBLISH_JOB_TYPE,
        payload: {
          source: "dashboard",
          siteId: site.id,
          articleId: draftId,
          requestedBy: req.user.id,
          overrideChecks: context.overrideChecks,
          overrideReason: context.overrideReason
        },
        // One attempt only: a retry after an unclear network error could
        // create a duplicate Blogger post.
        maxAttempts: 1
      });
    } catch (error) {
      await pool.query(
        `UPDATE articles
         SET publish_status = 'not_published'
         WHERE id = ? AND site_id = ? AND publish_status = 'queued'`,
        [draftId, site.id]
      );
      throw error;
    }

    logger.info(
      {
        siteId: site.id,
        articleId: draftId,
        jobId,
        overrideChecks: context.overrideChecks
      },
      "Blogger publish queued"
    );

    return sendSuccess(
      res,
      {
        jobId,
        message: context.overrideChecks
          ? "Publish queued with a check override. The cron worker sends it to Blogger within five minutes."
          : "Publish queued. The cron worker sends it to Blogger within five minutes."
      },
      201
    );
  })
);

module.exports = router;
