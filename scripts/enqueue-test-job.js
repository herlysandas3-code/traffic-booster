/* Queues one safe system.noop job. Run the cron worker to process it. */
const pool = require("../src/config/database");
const { enqueueJob } = require("../src/jobs/job-queue");

async function main() {
  const jobId = await enqueueJob({
    jobType: "system.noop",
    payload: { source: "cli" }
  });
  console.log(`Queued test job #${jobId}.`);
  console.log(
    "Run the cron worker (or wait for cron) to process it. It does not change website content."
  );
}

main()
  .catch((error) => {
    console.error(`Could not queue test job: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
