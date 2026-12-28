const pool = require("../config/database");
const logger = require("../utils/logger");
const {
  recoverStaleJobs,
  claimNextJob,
  completeJob,
  failJob
} = require("./job-queue");

/**
 * Phase 1 has one safe test handler. AI, content and publishing handlers
 * are added in later phases. AUTO_PUBLISH stays disabled in Phase 1.
 */
const handlers = {
  "system.noop": async (job) => {
    await pool.query(
      `INSERT INTO automation_logs
         (job_id, agent_name, log_level, message, context)
       VALUES (?, 'system', 'info', ?, ?)`,
      [
        job.id,
        "Test job completed successfully. No website content was changed.",
        JSON.stringify({ jobType: job.jobType })
      ]
    );
    return { message: "Test job completed." };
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
