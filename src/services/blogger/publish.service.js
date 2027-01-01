const pool = require("../../config/database");
const env = require("../../config/env");
const logger = require("../../utils/logger");
const { AppError } = require("../../utils/response");
const bloggerOAuth = require("./blogger.oauth");
const {
  loadTokens,
  saveTokens,
  getIntegrationRow
} = require("../google/google-integrations");

/**
 * Phase 5 Blogger publishing.
 *
 * Publishing is manual only. Automatic publishing does not exist in this app.
 * One approved draft with a human rights confirmation can be sent to Blogger
 * when a human clicks Publish. Failed editorial checks need an explicit
 * override with a written reason. Each publish uses one job attempt, and a
 * draft can be published at most once.
 */

const PUBLISH_JOB_TYPE = "blogger.publish";
const MIN_OVERRIDE_REASON_LENGTH = 10;
const MAX_LABELS = 4;
const MAX_LABEL_LENGTH = 60;

function getPublishingStatus() {
  return {
    enabled: env.PUBLISHING_ENABLED,
    mode: "manual",
    autoPublish: false,
    minOverrideReasonLength: MIN_OVERRIDE_REASON_LENGTH
  };
}

function parseJson(value, fallback) {
  if (Array.isArray(value) || (value && typeof value === "object" && !Array.isArray(value))) {
    return value;
  }
  if (typeof value !== "string" || !value) {
    return fallback;
  }
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed) && Array.isArray(fallback)) {
      return parsed;
    }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && !Array.isArray(fallback)) {
      return parsed;
    }
    return fallback;
  } catch (error) {
    return fallback;
  }
}

function normalizeLabels(raw, fallbackText) {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === "string" && raw.trim()
      ? [raw]
      : fallbackText
        ? [fallbackText]
        : [];
  const seen = new Set();
  const labels = [];
  for (const item of list) {
    if (typeof item !== "string") {
      continue;
    }
    const label = item.trim().slice(0, MAX_LABEL_LENGTH);
    const key = label.toLowerCase();
    if (!label || seen.has(key)) {
      continue;
    }
    seen.add(key);
    labels.push(label);
    if (labels.length >= MAX_LABELS) {
      break;
    }
  }
  return labels;
}

async function activePublishJobId(articleId) {
  const id = Number(articleId);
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
    [PUBLISH_JOB_TYPE, `%"articleId":${id}%`]
  );
  return rows[0] ? rows[0].id : null;
}

async function loadPublishContext(siteId, articleId) {
  const [siteRows] = await pool.query(
    `SELECT id, name, website_url, external_blog_id
     FROM sites
     WHERE id = ?
     LIMIT 1`,
    [siteId]
  );
  const site = siteRows[0];
  if (!site) {
    throw new AppError(404, "Website not found.", "SITE_NOT_FOUND");
  }

  const [articleRows] = await pool.query(
    `SELECT id, site_id, opportunity_id, keyword, cluster, title,
            content_html, status, rights_verified, checks, labels,
            blogger_post_id, blogger_url, published_at, publish_status,
            publish_error, publish_attempts
     FROM articles
     WHERE id = ? AND site_id = ?
     LIMIT 1`,
    [articleId, siteId]
  );
  const article = articleRows[0];
  if (!article) {
    throw new AppError(404, "Draft not found.", "NOT_FOUND");
  }

  const integration = await getIntegrationRow("blogger", site.id);
  return { site, article, integration };
}

/**
 * Checks every rule before a publish request is accepted. The route calls it
 * before enqueueing a job, and the job calls it again before the Blogger call.
 */
async function validatePublishRequest({
  siteId,
  articleId,
  overrideChecks = false,
  overrideReason = ""
}) {
  if (!env.PUBLISHING_ENABLED) {
    throw new AppError(
      403,
      "Publishing is disabled. Set PUBLISHING_ENABLED=true in the server .env file, then restart the app.",
      "PUBLISHING_DISABLED"
    );
  }

  const { site, article, integration } = await loadPublishContext(
    siteId,
    articleId
  );

  if (article.blogger_post_id) {
    throw new AppError(
      409,
      "This draft is already published to Blogger.",
      "ALREADY_PUBLISHED"
    );
  }

  if (article.status === "published" || article.publish_status === "published") {
    throw new AppError(
      409,
      "This draft is already published to Blogger.",
      "ALREADY_PUBLISHED"
    );
  }

  if (article.publish_status === "queued") {
    throw new AppError(
      409,
      "A publish job is already queued for this draft.",
      "PUBLISH_QUEUED"
    );
  }

  if (article.status !== "approved") {
    throw new AppError(
      400,
      "Approve the draft after your accuracy and rights review before you publish it.",
      "NOT_APPROVED"
    );
  }

  if (!Number(article.rights_verified)) {
    throw new AppError(
      400,
      "Confirm the accuracy and rights review before you publish this draft.",
      "RIGHTS_NOT_CONFIRMED"
    );
  }

  if (!String(article.title || "").trim()) {
    throw new AppError(400, "The draft has no title.", "CONTENT_MISSING");
  }
  if (!String(article.content_html || "").trim()) {
    throw new AppError(400, "The draft has no article text.", "CONTENT_MISSING");
  }

  const checks = parseJson(article.checks, {});
  const total = Number(checks.total) || 0;
  const passedCount = Number(checks.passedCount) || 0;
  const checksPassed = Boolean(checks.passed) || (total > 0 && passedCount === total);
  const failedCount = Math.max(0, total - passedCount);
  const override = Boolean(overrideChecks);
  const reason = String(overrideReason || "").trim().slice(0, 500);

  if (!checksPassed) {
    if (!override) {
      throw new AppError(
        400,
        `The draft failed ${failedCount} of ${total} editorial checks. Fix it and draft again, or send overrideChecks with a short reason to publish anyway.`,
        "CHECKS_FAILED"
      );
    }
    if (reason.length < MIN_OVERRIDE_REASON_LENGTH) {
      throw new AppError(
        400,
        `Write a short reason (at least ${MIN_OVERRIDE_REASON_LENGTH} characters) to override the failed checks.`,
        "OVERRIDE_REASON_REQUIRED"
      );
    }
  }

  if (!integration || !integration.external_id) {
    throw new AppError(
      400,
      "Connect Blogger in read-only mode first. Publishing needs the connected blog.",
      "NOT_CONNECTED"
    );
  }

  if (
    site.external_blog_id &&
    String(site.external_blog_id) !== String(integration.external_id)
  ) {
    throw new AppError(
      409,
      "The connected Blogger blog does not match the registered website. Reconnect Blogger, then try again.",
      "BLOG_MISMATCH"
    );
  }

  return {
    site,
    article,
    integration,
    checks: {
      passed: checksPassed,
      total,
      passedCount,
      failedCount
    },
    overrideChecks: !checksPassed && override,
    overrideReason: !checksPassed && override ? reason : ""
  };
}

function toDateTime(value) {
  if (!value) {
    return new Date();
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

async function recordPublishLog(connection, entry) {
  await connection.query(
    `INSERT INTO publish_log
       (site_id, article_id, job_id, action, result, message,
        blogger_post_id, blogger_url, override_checks, override_reason,
        requested_by)
     VALUES (?, ?, ?, 'publish', ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.siteId,
      entry.articleId,
      entry.jobId || null,
      entry.result,
      entry.message ? String(entry.message).slice(0, 500) : null,
      entry.bloggerPostId || null,
      entry.bloggerUrl || null,
      entry.overrideChecks ? 1 : 0,
      entry.overrideReason ? String(entry.overrideReason).slice(0, 500) : null,
      entry.requestedBy || null
    ]
  );
}

/**
 * Job handler for blogger.publish. Sends one approved draft to Blogger and
 * stores the resulting post ID and URL locally. There is no retry: an
 * ambiguous network failure could otherwise create a duplicate post.
 */
async function publishArticle({
  siteId,
  articleId,
  jobId = null,
  requestedBy = null,
  overrideChecks = false,
  overrideReason = ""
}) {
  const context = await validatePublishRequest({
    siteId,
    articleId,
    overrideChecks,
    overrideReason
  });
  const { site, article, integration } = context;

  if (article.publish_status !== "queued") {
    throw new Error(
      "Publish job started for a draft that is not in the queued state."
    );
  }

  const tokens = loadTokens(integration);
  const labels = normalizeLabels(
    parseJson(article.labels, []),
    article.cluster || article.keyword || ""
  );

  let remote;
  try {
    remote = await bloggerOAuth.insertPost({
      tokens,
      blogId: String(integration.external_id),
      title: article.title,
      content: article.content_html,
      labels,
      onTokens: (fresh) => {
        saveTokens(integration.id, fresh).catch((error) => {
          logger.warn(
            { siteId: site.id, message: error.message },
            "Refreshed Blogger tokens could not be saved"
          );
        });
      }
    });
  } catch (error) {
    const message = String(
      (error && error.message) || "Blogger did not accept the post."
    ).slice(0, 500);
    await pool.query(
      `UPDATE articles
       SET publish_status = 'failed',
           publish_error = ?,
           publish_attempts = publish_attempts + 1
       WHERE id = ? AND site_id = ? AND publish_status = 'queued'`,
      [message, article.id, site.id]
    );
    try {
      await recordPublishLog(pool, {
        siteId: site.id,
        articleId: article.id,
        jobId,
        result: "failed",
        message,
        overrideChecks: context.overrideChecks,
        overrideReason: context.overrideReason,
        requestedBy
      });
    } catch (logError) {
      logger.warn(
        { articleId: article.id, message: logError.message },
        "Publish failure log could not be stored"
      );
    }
    throw new Error(`Blogger publish failed: ${message}`);
  }

  const bloggerPostId = remote && remote.id ? String(remote.id) : null;
  if (!bloggerPostId) {
    const message = "Blogger returned an empty post ID.";
    await pool.query(
      `UPDATE articles
       SET publish_status = 'failed',
           publish_error = ?,
           publish_attempts = publish_attempts + 1
       WHERE id = ? AND site_id = ? AND publish_status = 'queued'`,
      [message, article.id, site.id]
    );
    await recordPublishLog(pool, {
      siteId: site.id,
      articleId: article.id,
      jobId,
      result: "failed",
      message,
      overrideChecks: context.overrideChecks,
      overrideReason: context.overrideReason,
      requestedBy
    });
    throw new Error(`Blogger publish failed: ${message}`);
  }

  const bloggerUrl = remote.url || null;
  const publishedAt = toDateTime(remote.published);
  const postedTitle = remote.title || article.title;

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    const [update] = await connection.query(
      `UPDATE articles
       SET status = 'published',
           publish_status = 'published',
           publish_error = NULL,
           blogger_post_id = ?,
           blogger_url = ?,
           published_at = ?,
           checks_override = ?,
           publish_attempts = publish_attempts + 1
       WHERE id = ? AND site_id = ? AND publish_status = 'queued'`,
      [
        bloggerPostId,
        bloggerUrl,
        publishedAt,
        context.overrideChecks ? 1 : 0,
        article.id,
        site.id
      ]
    );
    if (update.affectedRows !== 1) {
      throw new Error(
        "The draft changed while the publish job was running. Check Blogger before you try again."
      );
    }

    await connection.query(
      `INSERT INTO blogger_posts
         (site_id, blogger_post_id, title, url, status, labels,
          published_at, updated_at_remote, imported_at)
       VALUES (?, ?, ?, ?, 'live', ?, ?, ?, NOW())
       ON DUPLICATE KEY UPDATE
         title = VALUES(title),
         url = VALUES(url),
         status = 'live',
         labels = VALUES(labels),
         published_at = VALUES(published_at),
         updated_at_remote = VALUES(updated_at_remote)`,
      [
        site.id,
        bloggerPostId,
        postedTitle,
        bloggerUrl,
        JSON.stringify(labels),
        publishedAt,
        publishedAt
      ]
    );

    if (article.opportunity_id) {
      await connection.query(
        `UPDATE keyword_opportunities
         SET status = 'done'
         WHERE id = ? AND site_id = ?`,
        [article.opportunity_id, site.id]
      );
    }

    await recordPublishLog(connection, {
      siteId: site.id,
      articleId: article.id,
      jobId,
      result: "success",
      message: context.overrideChecks
        ? `Published with a check override: ${context.overrideReason}`
        : "Published after approval and rights confirmation.",
      bloggerPostId,
      bloggerUrl,
      overrideChecks: context.overrideChecks,
      overrideReason: context.overrideReason,
      requestedBy
    });

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  logger.info(
    {
      siteId: site.id,
      articleId: article.id,
      bloggerPostId,
      overrideChecks: context.overrideChecks
    },
    "Draft published to Blogger"
  );

  return {
    articleId: article.id,
    title: postedTitle,
    bloggerPostId,
    bloggerUrl,
    publishedAt: publishedAt.toISOString(),
    checksPassed: context.checks.passed,
    overrideChecks: context.overrideChecks,
    labels
  };
}

module.exports = {
  PUBLISH_JOB_TYPE,
  MIN_OVERRIDE_REASON_LENGTH,
  getPublishingStatus,
  activePublishJobId,
  validatePublishRequest,
  publishArticle,
  normalizeLabels
};
