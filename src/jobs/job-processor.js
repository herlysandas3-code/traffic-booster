const pool = require("../config/database");
const logger = require("../utils/logger");
const {
  recoverStaleJobs,
  claimNextJob,
  completeJob,
  failJob
} = require("./job-queue");
const {
  syncSearchConsole,
  syncGa4,
  importBloggerPosts
} = require("../services/google/google-sync.service");
const { analyzeSite } = require("../services/research/research.service");
const {
  fetchCompetitorPosts
} = require("../services/research/competitor.service");
const {
  generateArticleDraft
} = require("../services/ai/content.service");
const {
  publishArticle
} = require("../services/blogger/publish.service");
const {
  sharePostToChannel
} = require("../services/social/social.service");

async function writeJobLog(job, agentName, message, context = {}) {
  await pool.query(
    `INSERT INTO automation_logs
       (job_id, agent_name, log_level, message, context)
     VALUES (?, ?, 'info', ?, ?)`,
    [job.id, agentName, message, JSON.stringify({ jobType: job.jobType, ...context })]
  );
}

/**
 * Handlers: test jobs, Google report and query syncs, the existing Blogger
 * content import, keyword analysis, competitor public post fetches, Phase 4
 * AI draft generation, Phase 5 manual Blogger publishing and Phase 6 manual
 * social sharing. AI drafts are saved as local draft rows only. The only
 * handler that changes Blogger is "blogger.publish", and it runs only after
 * a human approves a draft and clicks Publish. The only handler that posts to
 * a social channel is "social.share", and it runs only after a human clicks
 * Share on one live post. AUTO_PUBLISH stays disabled.
 */
const handlers = {
  "system.noop": async (job) => {
    await writeJobLog(
      job,
      "system",
      "Test job completed successfully. No website content was changed."
    );
    return { message: "Test job completed." };
  },

  "search_console.sync": async (job) => {
    const result = await syncSearchConsole(job.payload.siteId);
    await writeJobLog(
      job,
      "analytics",
      `Search Console sync completed. ${result.rows} daily rows stored. No website content was changed.`,
      { rows: result.rows }
    );
    return { message: "Search Console sync completed.", rows: result.rows };
  },

  "ga4.sync": async (job) => {
    const result = await syncGa4(job.payload.siteId);
    await writeJobLog(
      job,
      "analytics",
      `Google Analytics 4 sync completed. ${result.rows} daily rows stored. No website content was changed.`,
      { rows: result.rows }
    );
    return { message: "Google Analytics 4 sync completed.", rows: result.rows };
  },

  "blogger.import_posts": async (job) => {
    const result = await importBloggerPosts(job.payload.siteId);
    await writeJobLog(
      job,
      "content",
      `Existing Blogger post import completed. ${result.rows} posts indexed (read-only).`,
      { rows: result.rows }
    );
    return {
      message: "Existing Blogger post import completed.",
      rows: result.rows
    };
  },

  "research.analyze": async (job) => {
    const result = await analyzeSite(job.payload.siteId);
    await writeJobLog(
      job,
      "research",
      `Keyword research analysis completed. ${result.keywords} keywords scored, ${result.opportunities} opportunities stored. No website content was changed.`,
      result
    );
    return {
      message: "Keyword research analysis completed.",
      ...result
    };
  },

  "competitors.fetch": async (job) => {
    const result = await fetchCompetitorPosts(job.payload.competitorId);
    await writeJobLog(
      job,
      "research",
      `Competitor public post list fetched for ${result.domain}. ${result.posts} posts stored (read-only, public feed or sitemap).`,
      result
    );
    return {
      message: `Competitor posts fetched for ${result.domain}.`,
      ...result
    };
  },

  "content.generate": async (job) => {
    const result = await generateArticleDraft({
      siteId: job.payload.siteId,
      opportunityId: job.payload.opportunityId,
      jobId: job.id
    });
    await writeJobLog(
      job,
      "content",
      `AI draft generated for "${result.keyword}": "${result.title}" (${result.wordCount} words, ${result.checksPassed}/${result.checksTotal} checks passed, cost $${result.costUsd.toFixed(4)}). Saved as a local draft only. Nothing was published.`,
      result
    );
    return {
      message:
        "AI article draft generated and saved as a local draft. No website content was changed.",
      ...result
    };
  },

  "blogger.publish": async (job) => {
    const result = await publishArticle({
      siteId: job.payload.siteId,
      articleId: job.payload.articleId,
      jobId: job.id,
      requestedBy: job.payload.requestedBy || null,
      overrideChecks: Boolean(job.payload.overrideChecks),
      overrideReason: job.payload.overrideReason || ""
    });
    await writeJobLog(
      job,
      "publisher",
      result.overrideChecks
        ? `Draft "${result.title}" published to Blogger with a check override (post ID ${result.bloggerPostId}).`
        : `Draft "${result.title}" published to Blogger after approval (post ID ${result.bloggerPostId}).`,
      result
    );
    return {
      message: "Draft published to Blogger.",
      ...result
    };
  },

  "social.share": async (job) => {
    const result = await sharePostToChannel({
      siteId: job.payload.siteId,
      shareId: job.payload.shareId,
      jobId: job.id
    });
    await writeJobLog(
      job,
      "social",
      `Post "${result.postTitle}" shared to ${result.channelLabel} after a manual click.`,
      result
    );
    return {
      message: `Post shared to ${result.channelLabel}.`,
      ...result
    };
  }
};

async function processJob(job) {
  const handler = handlers[job.jobType];
  if (!handler) {
    throw new Error(`No handler is registered for job type "${job.jobType}".`);
  }
  return handler(job);
}

async function processDueJobs({ limit = 20 } = {}) {
  await recoverStaleJobs();

  let processed = 0;
  const maxJobs = Math.min(Math.max(Number(limit) || 20, 1), 100);

  for (let index = 0; index < maxJobs; index += 1) {
    const job = await claimNextJob(new Date());
    if (!job) {
      break;
    }

    try {
      await processJob(job);
      await completeJob(job.id, new Date());
      logger.info(
        { jobId: job.id, jobType: job.jobType, attempts: job.attempts },
        "Automation job completed"
      );
    } catch (error) {
      const outcome = await failJob(job, error, new Date());
      logger.error(
        {
          jobId: job.id,
          jobType: job.jobType,
          attempts: job.attempts,
          willRetry: outcome.willRetry,
          message: error.message
        },
        "Automation job failed"
      );
    }

    processed += 1;
  }

  return processed;
}

module.exports = {
  handlers,
  processJob,
  processDueJobs
};
