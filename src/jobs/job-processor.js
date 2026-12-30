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

async function writeJobLog(job, agentName, message, context = {}) {
  await pool.query(
    `INSERT INTO automation_logs
       (job_id, agent_name, log_level, message, context)
     VALUES (?, ?, 'info', ?, ?)`,
    [job.id, agentName, message, JSON.stringify({ jobType: job.jobType, ...context })]
  );
}

/**
 * Handlers are read-only in Phase 2: test jobs, Google report syncs and the
 * existing Blogger content import. AI, content and publishing handlers arrive
 * in later phases. AUTO_PUBLISH stays disabled.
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
