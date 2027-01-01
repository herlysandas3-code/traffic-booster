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

router.get(
  "/drafts",
  asyncHandler(async (req, res) => {
    const site = await getPrimarySite();
    const budget = await getBudgetStatus();

    let drafts = [];
    let totalDrafts = 0;
    let totalCostUsd = 0;

    if (site) {
      const [rows] = await pool.query(
        `SELECT id, opportunity_id, keyword, title, status, meta_description,
                word_count, quality_score, rights_verified, ai_model,
                generation_cost_usd, checks, created_at, updated_at
         FROM articles
         WHERE site_id = ?
         ORDER BY id DESC
         LIMIT ${MAX_DRAFT_ROWS}`,
        [site.id]
      );
      drafts = rows.map((row) => mapDraft(row));

      const [[totals]] = await pool.query(
        `SELECT COUNT(*) AS total, COALESCE(SUM(generation_cost_usd), 0) AS cost
         FROM articles
         WHERE site_id = ?`,
        [site.id]
      );
      totalDrafts = Number(totals.total) || 0;
      totalCostUsd = Number(Number(totals.cost).toFixed(6)) || 0;
    }

    return sendSuccess(res, {
      site,
      budget,
      usage: {
        totalDrafts,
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
              ai_model, generation_cost_usd, checks, created_at, updated_at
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
      "SELECT id, rights_verified FROM articles WHERE id = ? AND site_id = ? LIMIT 1",
      [draftId, site.id]
    );
    if (!rows[0]) {
      throw new AppError(404, "Draft not found.", "NOT_FOUND");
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

module.exports = router;
