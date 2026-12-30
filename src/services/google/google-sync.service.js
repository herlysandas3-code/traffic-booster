const crypto = require("crypto");
const { google } = require("googleapis");
const pool = require("../../config/database");
const logger = require("../../utils/logger");
const { normalizeCountryCode } = require("../../utils/countries");
const { enqueueJob, hasActiveJob } = require("../../jobs/job-queue");
const googleOAuth = require("./google.oauth");
const searchConsole = require("./search-console.client");
const ga4 = require("./ga4.client");
const {
  PROVIDERS,
  authorizedClientForRow,
  getIntegrationRow,
  markSynced
} = require("./google-integrations");

const SYNC_DAYS = 90;
const QUERY_SYNC_DAYS = 28;
const QUERY_RETENTION_DAYS = 90;
const MAX_QUERY_ROWS = 50000;
const AUTO_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;
const UPSERT_BATCH_SIZE = 500;

function utcDateMinus(days) {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - days);
  return date;
}

function formatDate(date) {
  return date.toISOString().slice(0, 10);
}

function formatGa4Date(date) {
  return formatDate(date).replace(/-/g, "");
}

function toDate(value) {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function toInteger(value, max = 4294967295) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    return 0;
  }
  return Math.min(Math.round(number), max);
}

function buildPlaceholders(count, columnsPerRow) {
  const row = `(${new Array(columnsPerRow).fill("?").join(", ")})`;
  return new Array(count).fill(row).join(", ");
}

async function syncSearchConsole(siteId) {
  const row = await getIntegrationRow("search_console", siteId);
  if (!row) {
    throw new Error("Search Console is not connected for this website.");
  }

  const client = authorizedClientForRow("search_console", row);
  // Search Console data is final after about two days.
  const end = utcDateMinus(2);
  const start = utcDateMinus(2 + SYNC_DAYS - 1);

  const rows = await searchConsole.queryDailyByCountry(
    client,
    row.external_id,
    formatDate(start),
    formatDate(end)
  );

  let stored = 0;
  for (let index = 0; index < rows.length; index += UPSERT_BATCH_SIZE) {
    const chunk = rows.slice(index, index + UPSERT_BATCH_SIZE);
    const values = [];
    const params = [];

    for (const item of chunk) {
      const keys = item.keys || [];
      const date = keys[0];
      if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        continue;
      }
      values.push("(?, ?, ?, ?, ?, ?, ?)");
      params.push(
        row.site_id,
        date,
        normalizeCountryCode(keys[1]),
        toInteger(item.clicks, 4294967295),
        toInteger(item.impressions, 4294967295),
        Number.isFinite(Number(item.ctr)) ? Math.max(0, Number(item.ctr)) : 0,
        Number.isFinite(Number(item.position))
          ? Math.max(0, Math.min(Number(item.position), 9999.99))
          : 0
      );
      stored += 1;
    }

    if (values.length === 0) {
      continue;
    }

    await pool.query(
      `INSERT INTO search_console_daily
         (site_id, metric_date, country, clicks, impressions, ctr, position)
       VALUES ${values.join(", ")}
       ON DUPLICATE KEY UPDATE
         clicks = VALUES(clicks),
         impressions = VALUES(impressions),
         ctr = VALUES(ctr),
         position = VALUES(position),
         synced_at = CURRENT_TIMESTAMP`,
      params
    );
  }

  // Phase 3: also store query + page rows for keyword research.
  const queryRows = await syncSearchConsoleQueries(client, row, end);

  await markSynced(row.id, {
    rows: stored,
    queries: queryRows,
    from: formatDate(start),
    to: formatDate(end)
  });
  return { rows: stored, queries: queryRows };
}

function hashText(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest("hex");
}

/**
 * Read-only Search Console query sync for the keyword research engine.
 * Stores daily clicks, impressions, CTR and position per query, page and
 * country for the last 28 days, then removes query rows older than 90 days.
 */
async function syncSearchConsoleQueries(client, row, end) {
  const start = new Date(end.getTime() - (QUERY_SYNC_DAYS - 1) * 86400000);

  const rows = await searchConsole.queryDailyByQuery(
    client,
    row.external_id,
    formatDate(start),
    formatDate(end),
    { maxRows: MAX_QUERY_ROWS }
  );

  let stored = 0;
  for (let index = 0; index < rows.length; index += UPSERT_BATCH_SIZE) {
    const chunk = rows.slice(index, index + UPSERT_BATCH_SIZE);
    const values = [];
    const params = [];

    for (const item of chunk) {
      const keys = item.keys || [];
      const date = keys[0];
      const query = typeof keys[1] === "string" ? keys[1].trim() : "";
      const page = typeof keys[2] === "string" ? keys[2].trim() : "";
      if (
        typeof date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        query.length === 0
      ) {
        continue;
      }
      const impressions = toInteger(item.impressions, 4294967295);
      if (impressions === 0) {
        continue;
      }
      const queryText = query.slice(0, 500);
      const pageUrl = page.slice(0, 768);

      values.push("(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
      params.push(
        row.site_id,
        date,
        hashText(queryText.toLowerCase()),
        hashText(pageUrl),
        queryText,
        pageUrl,
        normalizeCountryCode(keys[3]),
        toInteger(item.clicks, 4294967295),
        impressions,
        Number.isFinite(Number(item.ctr)) ? Math.max(0, Number(item.ctr)) : 0,
        Number.isFinite(Number(item.position))
          ? Math.max(0, Math.min(Number(item.position), 9999.99))
          : 0
      );
      stored += 1;
    }

    if (values.length === 0) {
      continue;
    }

    await pool.query(
      `INSERT INTO search_console_queries
         (site_id, metric_date, query_hash, page_hash, query_text, page_url,
          country, clicks, impressions, ctr, position)
       VALUES ${values.join(", ")}
       ON DUPLICATE KEY UPDATE
         query_text = VALUES(query_text),
         page_url = VALUES(page_url),
         clicks = VALUES(clicks),
         impressions = VALUES(impressions),
         ctr = VALUES(ctr),
         position = VALUES(position),
         synced_at = CURRENT_TIMESTAMP`,
      params
    );
  }

  await pool.query(
    "DELETE FROM search_console_queries WHERE site_id = ? AND metric_date < ?",
    [row.site_id, formatDate(utcDateMinus(QUERY_RETENTION_DAYS))]
  );

  return stored;
}

async function syncGa4(siteId) {
  const row = await getIntegrationRow("ga4", siteId);
  if (!row) {
    throw new Error("Google Analytics 4 is not connected for this website.");
  }

  const client = authorizedClientForRow("ga4", row);
  const end = utcDateMinus(1);
  const start = utcDateMinus(1 + SYNC_DAYS - 1);

  const rows = await ga4.runDailyCountryReport(
    client,
    row.external_id,
    formatGa4Date(start),
    formatGa4Date(end)
  );

  let stored = 0;
  for (let index = 0; index < rows.length; index += UPSERT_BATCH_SIZE) {
    const chunk = rows.slice(index, index + UPSERT_BATCH_SIZE);
    const values = [];
    const params = [];

    for (const item of chunk) {
      const dimensions = item.dimensionValues || [];
      const metrics = item.metricValues || [];
      const rawDate = dimensions[0] && dimensions[0].value;
      if (typeof rawDate !== "string" || !/^\d{8}$/.test(rawDate)) {
        continue;
      }
      const date = `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`;

      values.push("(?, ?, ?, ?, ?, ?, ?)");
      params.push(
        row.site_id,
        date,
        normalizeCountryCode(dimensions[1] && dimensions[1].value),
        toInteger(metrics[0] && metrics[0].value),
        toInteger(metrics[1] && metrics[1].value),
        toInteger(metrics[2] && metrics[2].value),
        toInteger(metrics[3] && metrics[3].value)
      );
      stored += 1;
    }

    if (values.length === 0) {
      continue;
    }

    await pool.query(
      `INSERT INTO analytics_daily
         (site_id, metric_date, country, sessions, users, pageviews, engaged_sessions)
       VALUES ${values.join(", ")}
       ON DUPLICATE KEY UPDATE
         sessions = VALUES(sessions),
         users = VALUES(users),
         pageviews = VALUES(pageviews),
         engaged_sessions = VALUES(engaged_sessions),
         synced_at = CURRENT_TIMESTAMP`,
      params
    );
  }

  await markSynced(row.id, {
    rows: stored,
    from: formatDate(start),
    to: formatDate(end)
  });
  return { rows: stored };
}

/**
 * Read-only import of existing Blogger posts (titles, URLs, labels, dates).
 * Post bodies are not fetched and nothing on the blog is changed.
 */
async function importBloggerPosts(siteId) {
  const row = await getIntegrationRow("blogger", siteId);
  if (!row || !row.external_id) {
    throw new Error("Blogger is not connected for this website.");
  }

  const client = authorizedClientForRow("blogger", row);
  const blogger = google.blogger({ version: "v3", auth: client });
  const blogId = row.external_id;

  const posts = [];
  let pageToken;
  for (let page = 0; page < 20; page += 1) {
    const response = await blogger.posts.list({
      blogId,
      maxResults: 100,
      fetchBodies: false,
      fetchImages: false,
      ...(pageToken ? { pageToken } : {})
    });

    const items = (response.data && response.data.items) || [];
    posts.push(...items);
    pageToken = response.data && response.data.nextPageToken;
    if (!pageToken) {
      break;
    }
  }

  let stored = 0;
  for (const post of posts) {
    if (!post || !post.id) {
      continue;
    }
    const title = String(post.title || "Untitled post").slice(0, 500);
    const status = String(post.status || "live").toLowerCase().slice(0, 30);
    const labels = Array.isArray(post.labels) ? post.labels : [];

    await pool.query(
      `INSERT INTO blogger_posts
         (site_id, blogger_post_id, title, url, status, labels,
          published_at, updated_at_remote, imported_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         title = VALUES(title),
         url = VALUES(url),
         status = VALUES(status),
         labels = VALUES(labels),
         published_at = VALUES(published_at),
         updated_at_remote = VALUES(updated_at_remote),
         imported_at = VALUES(imported_at)`,
      [
        row.site_id,
        String(post.id).slice(0, 100),
        title,
        post.url || null,
        status,
        JSON.stringify(labels),
        toDate(post.published),
        toDate(post.updated),
        new Date()
      ]
    );
    stored += 1;
  }

  await markSynced(row.id, {
    rows: stored,
    from: null,
    to: formatDate(new Date())
  });
  return { rows: stored, fetched: posts.length };
}

/**
 * Queues one sync job per connected provider whose data is older than a day.
 * The cron worker calls this on every run, so data refreshes daily by itself.
 */
async function enqueueScheduledSyncs(now = new Date()) {
  const threshold = new Date(now.getTime() - AUTO_SYNC_INTERVAL_MS);
  let queued = 0;

  for (const provider of Object.values(PROVIDERS)) {
    const [rows] = await pool.query(
      `SELECT site_id
       FROM integrations
       WHERE provider = ?
         AND status = 'connected'
         AND (last_synced_at IS NULL OR last_synced_at < ?)`,
      [provider.key, threshold]
    );

    for (const row of rows) {
      if (await hasActiveJob(provider.jobType, row.site_id)) {
        continue;
      }
      await enqueueJob({
        jobType: provider.jobType,
        payload: { source: "schedule", siteId: row.site_id }
      });
      queued += 1;
      logger.info(
        { jobType: provider.jobType, siteId: row.site_id },
        "Scheduled Google sync job queued"
      );
    }
  }

  return queued;
}

module.exports = {
  SYNC_DAYS,
  syncSearchConsole,
  syncGa4,
  importBloggerPosts,
  enqueueScheduledSyncs
};
