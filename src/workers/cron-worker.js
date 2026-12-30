#!/usr/bin/env node
require("../config/env");
const pool = require("../config/database");
const logger = require("../utils/logger");
const { processDueJobs } = require("../jobs/job-processor");
const {
  enqueueScheduledSyncs
} = require("../services/google/google-sync.service");

async function main() {
  // Queue daily Google syncs for connected providers, then process the queue.
  let queued = 0;
  try {
    queued = await enqueueScheduledSyncs();
  } catch (error) {
    logger.warn(
      { message: error.message },
      "Scheduled Google sync enqueue failed; job processing continues"
    );
  }

  const processed = await processDueJobs({ limit: 20 });
  logger.info({ queued, processed }, "Cron worker run finished");
}

main()
  .catch((error) => {
    logger.error({ err: error }, "Cron worker run failed");
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
