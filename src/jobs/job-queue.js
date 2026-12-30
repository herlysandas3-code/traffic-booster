const crypto = require("crypto");
const pool = require("../config/database");

const DEFAULT_MAX_ATTEMPTS = 3;
const STALE_JOB_MS = 30 * 60 * 1000;
const RETRY_BASE_MS = 5 * 60 * 1000;

function parsePayload(value) {
  if (value === null || value === undefined) {
    return {};
  }
  if (typeof value === "object") {
    return value;
  }
  try {
    return JSON.parse(value);
  } catch (error) {
    return {};
  }
}

function mapJob(row, { includePayload = false } = {}) {
  const job = {
    id: row.id,
    jobType: row.job_type,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    scheduledAt: row.scheduled_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    errorMessage: row.error_message,
    createdAt: row.created_at
  };
  if (includePayload) {
    job.payload = parsePayload(row.payload);
  }
  return job;
}

async function enqueueJob({
  jobType,
  payload = {},
  scheduledAt = new Date(),
  maxAttempts = DEFAULT_MAX_ATTEMPTS
}) {
  if (typeof jobType !== "string" || jobType.length === 0) {
    throw new Error("jobType is required.");
  }

  const [result] = await pool.query(
    `INSERT INTO automation_jobs
       (job_type, payload, status, attempts, max_attempts, scheduled_at)
     VALUES (?, ?, 'pending', 0, ?, ?)`,
    [jobType, JSON.stringify(payload || {}), maxAttempts, scheduledAt]
  );

  return result.insertId;
}

/**
 * Releases jobs left in "running" by a crashed worker.
 * Jobs under the retry limit become pending again. Others are marked failed.
 */
async function recoverStaleJobs(now = new Date()) {
  const staleBefore = new Date(now.getTime() - STALE_JOB_MS);

  await pool.query(
    `UPDATE automation_jobs
     SET
       status = CASE
         WHEN attempts >= max_attempts THEN 'failed'
         ELSE 'pending'
       END,
       scheduled_at = CASE
         WHEN attempts >= max_attempts THEN scheduled_at
         ELSE ?
       END,
       completed_at = CASE
         WHEN attempts >= max_attempts THEN ?
         ELSE completed_at
       END,
       error_message = CASE
         WHEN attempts >= max_attempts THEN 'Job stopped responding and reached the retry limit.'
         ELSE error_message
       END
     WHERE status = 'running'
       AND started_at < ?`,
    [now, now, staleBefore]
  );
}

/**
 * Atomically claims one due job with a row lock.
 * Only a single cron run can hold the claim at a time.
 */
async function claimNextJob(now = new Date()) {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [rows] = await connection.query(
      `SELECT id, job_type, payload, status, attempts, max_attempts,
              scheduled_at, started_at, completed_at, error_message, created_at
       FROM automation_jobs
       WHERE status = 'pending'
         AND scheduled_at <= ?
       ORDER BY scheduled_at ASC, id ASC
       LIMIT 1
       FOR UPDATE`,
      [now]
    );

    if (rows.length === 0) {
      await connection.commit();
      return null;
    }

    const row = rows[0];
    const attempts = row.attempts + 1;

    await connection.query(
      `UPDATE automation_jobs
       SET status = 'running',
           attempts = ?,
           started_at = ?,
           completed_at = NULL,
           error_message = NULL
       WHERE id = ?`,
      [attempts, now, row.id]
    );

    await connection.commit();

    return mapJob(
      {
        ...row,
        status: "running",
        attempts,
        started_at: now,
        completed_at: null,
        error_message: null
      },
      { includePayload: true }
    );
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function completeJob(jobId, now = new Date()) {
  await pool.query(
    `UPDATE automation_jobs
     SET status = 'completed',
         completed_at = ?,
         error_message = NULL
     WHERE id = ?`,
    [now, jobId]
  );
}

async function failJob(job, error, now = new Date()) {
  const message = String((error && error.message) || error || "Job failed.")
    .slice(0, 2000);

  if (job.attempts >= job.maxAttempts) {
    await pool.query(
      `UPDATE automation_jobs
       SET status = 'failed',
           completed_at = ?,
           error_message = ?
       WHERE id = ?`,
      [now, message, job.id]
    );
    return { willRetry: false };
  }

  const delayMs = RETRY_BASE_MS * Math.pow(2, Math.max(0, job.attempts - 1));
  const nextRun = new Date(now.getTime() + delayMs);

  await pool.query(
    `UPDATE automation_jobs
     SET status = 'pending',
         scheduled_at = ?,
         completed_at = NULL,
         error_message = ?
     WHERE id = ?`,
    [nextRun, message, job.id]
  );
  return { willRetry: true, nextRun };
}

/**
 * Returns the id of a pending or running job of this type for the site, or null.
 * Payloads are always written with JSON.stringify, so the "siteId":N fragment
 * is stable for this lookup.
 */
async function hasActiveJob(jobType, siteId) {
  const id = Number(siteId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return null;
  }
  const [rows] = await pool.query(
    `SELECT id
     FROM automation_jobs
     WHERE job_type = ?
       AND status IN ('pending', 'running')
       AND payload LIKE ?
     ORDER BY id DESC
     LIMIT 1`,
    [jobType, `%"siteId":${id}%`]
  );
  return rows[0] ? rows[0].id : null;
}

async function listRecentJobs(limit = 20) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const [rows] = await pool.query(
    `SELECT id, job_type, status, attempts, max_attempts,
            scheduled_at, started_at, completed_at, error_message, created_at
     FROM automation_jobs
     ORDER BY id DESC
     LIMIT ${safeLimit}`
  );
  return rows.map((row) => mapJob(row));
}

function newJobKey() {
  return crypto.randomUUID();
}

module.exports = {
  enqueueJob,
  recoverStaleJobs,
  claimNextJob,
  completeJob,
  failJob,
  hasActiveJob,
  listRecentJobs,
  newJobKey,
  parsePayload
};
