#!/usr/bin/env node
require("../config/env");
const pool = require("../config/database");
const logger = require("../utils/logger");
const { processDueJobs } = require("../jobs/job-processor");

async function main() {
  const processed = await processDueJobs({ limit: 20 });
  logger.info({ processed }, "Cron worker run finished");
}

main()
  .catch((error) => {
    logger.error({ err: error }, "Cron worker run failed");
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
