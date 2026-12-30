const pool = require("../../config/database");
const logger = require("../../utils/logger");
const {
  TARGET_COUNTRIES,
  normalizeCountryCode
} = require("../../utils/countries");
const { blogIdentity } = require("../blogger/blogger.client");
const { parseMetadata } = require("../google/google-integrations");
const { enqueueJob, hasActiveJob } = require("../../jobs/job-queue");
const rules = require("./keyword-rules");

const ANALYSIS_DAYS = 28;
const MAX_ANALYZED_ROWS = 5000;
const MIN_IMPRESSIONS = 5;
const POST_INVENTORY_LIMIT = 1000;
const COMPETITOR_POST_LIMIT = 300;
const COMPETITOR_TOKEN_SAMPLE = 40;
const AUTO_ANALYSIS_INTERVAL_MS = 24 * 60 * 60 * 1000;
const UPSERT_BATCH_SIZE = 100;

function formatDate(date) {
  return date.toISOString().slice(0, 10);
}

function utcToday() {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

function parseJsonArray(value) {
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value !== "string" || !value) {
    return [];
  }
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

function parseLabels(value) {
  if (Array.isArray(value)) {
    return value.map(String);
  }
  if (typeof value !== "string" || !value) {
    return [];
  }
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch (error) {
    return [];
  }
}

function buildPlaceholders(count, columns) {
  const row = `(${new Array(columns).fill("?").join(", ")})`;
  return new Array(count).fill(row).join(", ");
}

async function loadPostIndex(siteId) {
  const [rows] = await pool.query(
    `SELECT blogger_post_id, title, url, labels, published_at
     FROM blogger_posts
     WHERE site_id = ?
     ORDER BY published_at DESC, id DESC
     LIMIT ${POST_INVENTORY_LIMIT}`,
    [siteId]
  );

  const byUrl = new Map();
  const posts = rows.map((row) => {
    const labels = parseLabels(row.labels);
    const urlKey = row.url ? blogIdentity(row.url) : "";
    const tokens = new Set([
      ...rules.tokenize(row.title),
      ...rules.tokenize(labels.join(" ")),
      ...rules.tokenize(urlKey.replace(/[./-]+/g, " "))
    ]);
    const post = {
      id: row.blogger_post_id,
      title: row.title,
      url: row.url,
      urlKey,
      labels,
      tokens
    };
    if (urlKey) {
      byUrl.set(urlKey, post);
    }
    return post;
  });

  return { posts, byUrl };
}

async function loadCompetitorTokens(siteId) {
  const [competitors] = await pool.query(
    "SELECT id, domain FROM competitors WHERE site_id = ? AND is_active = 1",
    [siteId]
  );
  if (competitors.length === 0) {
    return new Map();
  }

  const ids = competitors.map((row) => row.id);
  const [posts] = await pool.query(
    `SELECT competitor_id, title
     FROM competitor_posts
     WHERE competitor_id IN (?)
     ORDER BY published_at DESC, id DESC
     LIMIT ${COMPETITOR_POST_LIMIT * ids.length}`,
    [ids]
  );

  const tokenSets = new Map(competitors.map((row) => [row.id, []]));
  for (const post of posts) {
    const list = tokenSets.get(post.competitor_id);
    if (list && list.length < COMPETITOR_TOKEN_SAMPLE) {
      list.push(new Set(rules.tokenize(post.title)));
    }
  }

  const byDomain = new Map();
  for (const competitor of competitors) {
    const list = tokenSets.get(competitor.id) || [];
    // Keep one merged token set per competitor for the "covered by" check.
    const merged = new Set();
    for (const set of list) {
      for (const token of set) {
        merged.add(token);
      }
    }
    byDomain.set(competitor.domain, merged);
  }
  return byDomain;
}

function competitorDomainsCovering(keywordTokens, competitorTokenMap) {
  const matches = [];
  for (const [domain, set] of competitorTokenMap.entries()) {
    if (rules.titleCoversKeyword(set, keywordTokens)) {
      matches.push(domain);
    }
  }
  return matches;
}

function findMatchingPost(keywordTokens, pageKey, postIndex) {
  if (pageKey && postIndex.byUrl.has(pageKey)) {
    return postIndex.byUrl.get(pageKey);
  }
  if (keywordTokens.length === 0) {
    return null;
  }
  for (const post of postIndex.posts) {
    if (rules.titleCoversKeyword(post.tokens, keywordTokens)) {
      return post;
    }
  }
  return null;
}

function topClusterToken(keywordTokens, documentFrequency) {
  let best = null;
  let bestCount = 0;
  for (const token of new Set(keywordTokens)) {
    const count = documentFrequency.get(token) || 0;
    if (count > bestCount || (count === bestCount && best && token < best)) {
      best = token;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Reads stored Search Console query rows and rebuilds keyword opportunities
 * for the last 28 days. Status values (planned, ignored, done) are kept.
 */
async function analyzeSite(siteId) {
  const id = Number(siteId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error("siteId is required.");
  }

  // Whole seconds: the DATETIME columns store whole seconds, so this value
  // marks exactly the rows written by this run.
  const runStartedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
  const to = utcToday();
  const from = new Date(to.getTime() - (ANALYSIS_DAYS - 1) * 86400000);
  const fromStr = formatDate(from);
  const toStr = formatDate(to);

  const [queryRows] = await pool.query(
    `SELECT query_hash, MAX(query_text) AS query_text,
            page_hash, MAX(page_url) AS page_url, country,
            SUM(clicks) AS clicks, SUM(impressions) AS impressions,
            CASE WHEN SUM(impressions) > 0
                 THEN SUM(position * impressions) / SUM(impressions)
                 ELSE 0 END AS position
     FROM search_console_queries
     WHERE site_id = ?
       AND metric_date BETWEEN ? AND ?
     GROUP BY query_hash, page_hash, country
     ORDER BY SUM(impressions) DESC
     LIMIT ${MAX_ANALYZED_ROWS}`,
    [id, fromStr, toStr]
  );

  if (queryRows.length === 0) {
    const [deleted] = await pool.query(
      `DELETE FROM keyword_opportunities
       WHERE site_id = ? AND status = 'new' AND last_seen_at < ?`,
      [id, runStartedAt]
    );
    await saveAnalysisMeta(id, { keywords: 0, opportunities: 0 });
    return { keywords: 0, opportunities: 0, deleted: deleted.affectedRows || 0 };
  }

  const postIndex = await loadPostIndex(id);
  const hasPostInventory = postIndex.posts.length > 0;
  const competitorTokenMap = await loadCompetitorTokens(id);

  // Document frequency of query tokens controls the cluster fallback.
  const documentFrequency = new Map();
  for (const row of queryRows) {
    for (const token of new Set(rules.tokenize(row.query_text))) {
      documentFrequency.set(token, (documentFrequency.get(token) || 0) + 1);
    }
  }

  const opportunities = [];

  for (const row of queryRows) {
    const keyword = String(row.query_text || "").trim();
    const keywordTokens = rules.tokenize(keyword);
    if (!keyword || keywordTokens.length === 0) {
      continue;
    }

    const impressions = Number(row.impressions) || 0;
    if (impressions < MIN_IMPRESSIONS) {
      continue;
    }

    const clicks = Number(row.clicks) || 0;
    const position = Number(row.position) || 0;
    const country = normalizeCountryCode(row.country);
    const pageUrl = String(row.page_url || "").slice(0, 768);
    const pageKey = pageUrl ? blogIdentity(pageUrl) : "";
    const target = TARGET_COUNTRIES.includes(country);

    const matchedPost = findMatchingPost(keywordTokens, pageKey, postIndex);
    const isGap = hasPostInventory && !matchedPost;

    let cluster = "Other";
    if (matchedPost && matchedPost.labels.length > 0) {
      cluster = String(matchedPost.labels[0]).slice(0, 80);
    } else {
      const token = topClusterToken(keywordTokens, documentFrequency);
      if (token) {
        cluster = token.slice(0, 80);
      }
    }

    const competitorDomains = competitorDomainsCovering(
      keywordTokens,
      competitorTokenMap
    );

    const expectedCtrValue = rules.expectedCtr(position);
    const signals = rules.scoreKeyword({
      keyword,
      impressions,
      clicks,
      position,
      target,
      country,
      isGap,
      expectedCtrValue,
      competitorDomains
    });

    for (const signal of signals) {
      opportunities.push({
        fingerprint: rules.fingerprint(
          signal.type,
          keyword,
          pageUrl,
          country
        ),
        type: signal.type,
        keyword: keyword.slice(0, 500),
        pageUrl,
        country,
        intent: rules.classifyIntent(keyword),
        cluster,
        score: signal.score,
        clicks,
        impressions,
        ctr: impressions > 0 ? clicks / impressions : 0,
        position,
        reasons: signal.reasons
      });
    }
  }

  for (let index = 0; index < opportunities.length; index += UPSERT_BATCH_SIZE) {
    const chunk = opportunities.slice(index, index + UPSERT_BATCH_SIZE);
    const values = [];
    const params = [];

    for (const item of chunk) {
      values.push("(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
      params.push(
        id,
        item.fingerprint,
        item.type,
        item.keyword,
        item.pageUrl,
        item.country,
        item.intent,
        item.cluster,
        item.score,
        item.clicks,
        item.impressions,
        item.ctr,
        item.position,
        JSON.stringify(item.reasons),
        "new",
        runStartedAt
      );
    }

    if (values.length === 0) {
      continue;
    }

    await pool.query(
      `INSERT INTO keyword_opportunities
         (site_id, fingerprint, opportunity_type, keyword, page_url, country,
          intent, cluster, score, clicks, impressions, ctr, position, reasons,
          status, last_seen_at)
       VALUES ${values.join(", ")}
       ON DUPLICATE KEY UPDATE
         keyword = VALUES(keyword),
         page_url = VALUES(page_url),
         intent = VALUES(intent),
         cluster = VALUES(cluster),
         score = VALUES(score),
         clicks = VALUES(clicks),
         impressions = VALUES(impressions),
         ctr = VALUES(ctr),
         position = VALUES(position),
         reasons = VALUES(reasons),
         last_seen_at = VALUES(last_seen_at)`,
      params
    );
  }

  // Remove stale "new" rows that no longer apply. Planned, ignored and done
  // rows stay, so user decisions are never lost.
  const [deleted] = await pool.query(
    `DELETE FROM keyword_opportunities
     WHERE site_id = ? AND status = 'new' AND last_seen_at < ?`,
    [id, runStartedAt]
  );

  await saveAnalysisMeta(id, {
    keywords: queryRows.length,
    opportunities: opportunities.length
  });

  logger.info(
    {
      siteId: id,
      keywords: queryRows.length,
      opportunities: opportunities.length,
      removed: deleted.affectedRows || 0
    },
    "Keyword research analysis completed"
  );

  return {
    keywords: queryRows.length,
    opportunities: opportunities.length,
    deleted: deleted.affectedRows || 0
  };
}

async function saveAnalysisMeta(siteId, info) {
  const [rows] = await pool.query(
    `SELECT id, metadata
     FROM integrations
     WHERE site_id = ? AND provider = 'search_console'
     LIMIT 1`,
    [siteId]
  );
  if (!rows[0]) {
    return;
  }
  const metadata = parseMetadata(rows[0].metadata);
  metadata.research = {
    at: new Date().toISOString(),
    keywords: info.keywords,
    opportunities: info.opportunities
  };
  await pool.query("UPDATE integrations SET metadata = ? WHERE id = ?", [
    JSON.stringify(metadata),
    rows[0].id
  ]);
}

/**
 * Queues one analysis per site per day when Search Console is connected.
 * The cron worker calls this on every run.
 */
async function enqueueScheduledResearch(now = new Date()) {
  const threshold = new Date(now.getTime() - AUTO_ANALYSIS_INTERVAL_MS);
  const [rows] = await pool.query(
    `SELECT site_id, metadata
     FROM integrations
     WHERE provider = 'search_console'
       AND status = 'connected'`
  );

  let queued = 0;
  for (const row of rows) {
    const metadata = parseMetadata(row.metadata);
    const research = metadata.research;
    const lastAt = research && research.at ? new Date(research.at) : null;
    if (lastAt && !Number.isNaN(lastAt.getTime()) && lastAt > threshold) {
      continue;
    }
    if (await hasActiveJob("research.analyze", row.site_id)) {
      continue;
    }
    await enqueueJob({
      jobType: "research.analyze",
      payload: { source: "schedule", siteId: row.site_id }
    });
    queued += 1;
    logger.info(
      { siteId: row.site_id },
      "Scheduled keyword research analysis queued"
    );
  }
  return queued;
}

module.exports = {
  ANALYSIS_DAYS,
  MIN_IMPRESSIONS,
  analyzeSite,
  enqueueScheduledResearch
};
