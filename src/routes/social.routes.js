const express = require("express");
const logger = require("../utils/logger");
const { requireAuth } = require("../middleware/auth");
const { oauthLimiter } = require("../middleware/rate-limit");
const { AppError, asyncHandler, sendSuccess } = require("../utils/response");
const { enqueueJob } = require("../jobs/job-queue");
const {
  SHARE_JOB_TYPE,
  getSocialSettings,
  getPrimarySite,
  queueShare,
  testChannel,
  getSocialReport
} = require("../services/social/social.service");

const router = express.Router();
router.use(requireAuth);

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

router.get(
  "/report",
  asyncHandler(async (req, res) => {
    const site = await getPrimarySite();
    const report = await getSocialReport(site ? site.id : null);
    return sendSuccess(res, {
      site: site
        ? { id: site.id, name: site.name, websiteUrl: site.website_url }
        : null,
      ...report
    });
  })
);

router.post(
  "/channels/:channel/test",
  oauthLimiter,
  asyncHandler(async (req, res) => {
    const result = await testChannel(req.params.channel);
    return sendSuccess(res, result);
  })
);

router.post(
  "/shares",
  oauthLimiter,
  asyncHandler(async (req, res) => {
    const site = await getPrimarySite();
    if (!site) {
      throw new AppError(400, "Register your website first.", "SITE_REQUIRED");
    }

    const body = req.body || {};
    const postId = parseId(body.postId !== undefined ? body.postId : body.post_id);
    if (!postId) {
      throw new AppError(400, "Choose a live post to share.", "POST_REQUIRED");
    }
    const channel =
      typeof body.channel === "string" ? body.channel.trim().toLowerCase() : "";
    const note = typeof body.note === "string" ? body.note : "";

    const queued = await queueShare({
      siteId: site.id,
      postId,
      channel,
      note,
      requestedBy: req.user.id
    });

    if (!queued.created && !queued.retry) {
      return sendSuccess(res, {
        shareId: queued.shareId,
        jobId: null,
        message:
          "A share job is already queued for this post and channel. The cron worker runs it within five minutes."
      });
    }

    let jobId;
    try {
      jobId = await enqueueJob({
        jobType: SHARE_JOB_TYPE,
        payload: {
          source: "dashboard",
          siteId: site.id,
          shareId: queued.shareId,
          requestedBy: req.user.id
        },
        // One attempt only: a retry after an unclear network error could
        // create a duplicate social post.
        maxAttempts: 1
      });
    } catch (error) {
      await rollbackShare(site.id, queued.shareId, queued.created);
      throw error;
    }

    logger.info(
      {
        siteId: site.id,
        shareId: queued.shareId,
        channel: queued.context.definition.key,
        jobId
      },
      "Social share queued"
    );

    return sendSuccess(
      res,
      {
        shareId: queued.shareId,
        jobId,
        message: `Share queued for ${queued.context.definition.label}. The cron worker sends it within five minutes. Nothing is shared automatically.`
      },
      201
    );
  })
);

async function rollbackShare(siteId, shareId, created) {
  try {
    const pool = require("../config/database");
    if (created) {
      await pool.query(
        "DELETE FROM social_shares WHERE id = ? AND site_id = ? AND status = 'queued'",
        [shareId, siteId]
      );
    } else {
      await pool.query(
        "UPDATE social_shares SET status = 'failed', error_message = 'Share job could not be queued.' WHERE id = ? AND site_id = ? AND status = 'queued'",
        [shareId, siteId]
      );
    }
  } catch (error) {
    logger.warn(
      { shareId, message: error.message },
      "Social share rollback failed"
    );
  }
}

module.exports = router;
