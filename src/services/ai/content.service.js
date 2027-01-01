const pool = require("../../config/database");
const env = require("../../config/env");
const logger = require("../../utils/logger");
const rules = require("../research/keyword-rules");
const ai = require("./ai.client");

/**
 * Phase 4 content production. Generates one original article draft from a
 * keyword opportunity, saves it as a local draft in `articles` and never
 * sends anything to Blogger. Every call is limited by DAILY_AI_BUDGET_USD.
 */

const MAX_OUTPUT_TOKENS = 2200;
const TEMPERATURE = 0.6;
const ESTIMATED_INPUT_TOKENS = 2000;
const MIN_WORDS = 600;
const MAX_WORDS = 3500;
const MAX_HTML_CHARS = 60000;
const EXISTING_TITLE_LIMIT = 200;
const RECENT_DRAFT_LIMIT = 10;
const SHINGLE_SIZE = 8;
const CLUSTER_KEYWORD_LIMIT = 8;
const PLACEHOLDER_PATTERN =
  /\b(lorem ipsum|as an ai|language model|insert .{0,30} here|todo|placeholder text)\b|\[[^\]]{1,40}\]/i;

function round(value, places = 6) {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

function utcDayStart(now = new Date()) {
  const date = new Date(now.getTime());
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

function parseJsonObject(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value;
  }
  if (typeof value !== "string" || !value) {
    return {};
  }
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    return {};
  }
}

function safeHost(value) {
  try {
    return new URL(value).host;
  } catch (error) {
    return "";
  }
}

function estimatedDraftCostUsd() {
  const inputCost =
    (ESTIMATED_INPUT_TOKENS * env.AI_INPUT_PRICE_PER_MTOK) / 1000000;
  const outputCost =
    (MAX_OUTPUT_TOKENS * env.AI_OUTPUT_PRICE_PER_MTOK) / 1000000;
  return round(inputCost + outputCost);
}

function getAiStatus() {
  return {
    configured: ai.isConfigured(),
    provider: "OpenAI-compatible chat completions",
    model: env.AI_MODEL || null,
    baseHost: safeHost(env.AI_API_BASE_URL),
    pricing: {
      inputPerMillionUsd: env.AI_INPUT_PRICE_PER_MTOK,
      outputPerMillionUsd: env.AI_OUTPUT_PRICE_PER_MTOK
    }
  };
}

async function getBudgetStatus() {
  const dayStart = utcDayStart();
  const [[today]] = await pool.query(
    `SELECT COALESCE(SUM(cost_usd), 0) AS spent, COUNT(*) AS requests
     FROM ai_usage
     WHERE created_at >= ?`,
    [dayStart]
  );
  const spentTodayUsd = round(Number(today.spent) || 0);
  const dailyBudgetUsd = Number(env.DAILY_AI_BUDGET_USD) || 0;
  const estimate = estimatedDraftCostUsd();
  return {
    ...getAiStatus(),
    dailyBudgetUsd,
    spentTodayUsd,
    remainingUsd: Math.max(0, round(dailyBudgetUsd - spentTodayUsd)),
    estimatedDraftCostUsd: estimate,
    todayRequests: Number(today.requests) || 0
  };
}

function htmlToText(html) {
  return String(html || "")
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function countWords(text) {
  if (!text) {
    return 0;
  }
  return text.split(/\s+/).filter(Boolean).length;
}

function sanitizeArticleHtml(html) {
  let out = String(html || "");
  out = out.replace(
    /<(script|style|iframe|object|embed|form|link|meta)[\s\S]*?<\/\1>/gi,
    ""
  );
  out = out.replace(
    /<(script|style|iframe|object|embed|form|link|meta)\b[^>]*\/?>/gi,
    ""
  );
  out = out.replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  out = out.replace(
    /(href|src)\s*=\s*("javascript:[^"]*"|'javascript:[^']*')/gi,
    '$1="#"'
  );
  return out.trim().slice(0, MAX_HTML_CHARS);
}

function slugify(title, fallback) {
  const base = String(title || "")
    .toLowerCase()
    .replace(/['"]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return base || fallback;
}

function buildShingles(text) {
  const words = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const shingles = new Set();
  for (let index = 0; index + SHINGLE_SIZE <= words.length; index += 1) {
    shingles.add(words.slice(index, index + SHINGLE_SIZE).join(" "));
  }
  return shingles;
}

function normalizeTitle(title) {
  return String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function parseDraftResponse(content) {
  let text = String(content || "").trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    text = fence[1].trim();
  }
  if (!text.startsWith("{")) {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      text = text.slice(start, end + 1);
    }
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error("The AI response was not valid JSON. Try again.");
  }

  const title = typeof data.title === "string" ? data.title.trim() : "";
  const metaDescription =
    typeof data.metaDescription === "string"
      ? data.metaDescription.trim()
      : typeof data.meta_description === "string"
        ? data.meta_description.trim()
        : "";
  const htmlRaw =
    typeof data.html === "string"
      ? data.html
      : typeof data.content === "string"
        ? data.content
        : "";
  const labels = Array.isArray(data.labels)
    ? data.labels
        .filter((item) => typeof item === "string" && item.trim())
        .map((item) => item.trim().slice(0, 60))
        .slice(0, 4)
    : [];

  if (!title || !htmlRaw.trim()) {
    throw new Error("The AI response was missing the title or the article text.");
  }

  return {
    title: title.slice(0, 500),
    metaDescription: metaDescription.slice(0, 500),
    html: sanitizeArticleHtml(htmlRaw),
    labels
  };
}

function runEditorialChecks({
  title,
  metaDescription,
  html,
  keyword,
  existingTitles,
  existingShingles
}) {
  const text = htmlToText(html);
  const wordCount = countWords(text);
  const h2Count = (String(html).match(/<h2\b/gi) || []).length;
  const keywordTokens = rules.tokenize(keyword);
  const titleTokens = new Set(rules.tokenize(title));
  const titleShare =
    keywordTokens.length > 0
      ? keywordTokens.filter((token) => titleTokens.has(token)).length /
        keywordTokens.length
      : 1;
  const bodyLower = text.toLowerCase();
  const coverage =
    keywordTokens.length > 0
      ? keywordTokens.filter((token) => bodyLower.includes(token)).length /
        keywordTokens.length
      : 1;

  const normalizedTitle = normalizeTitle(title);
  const duplicateTitle =
    normalizedTitle.length > 0 && existingTitles.has(normalizedTitle);

  const draftShingles = buildShingles(text);
  let repeatedPassage = false;
  for (const shingle of draftShingles) {
    if (existingShingles.has(shingle)) {
      repeatedPassage = true;
      break;
    }
  }

  const placeholderMatch = PLACEHOLDER_PATTERN.exec(`${title}\n${text}`);

  const items = [
    {
      id: "word_count",
      label: "Article length",
      passed: wordCount >= MIN_WORDS && wordCount <= MAX_WORDS,
      detail: `${wordCount} words (target ${MIN_WORDS}-${MAX_WORDS}).`
    },
    {
      id: "structure",
      label: "Heading structure",
      passed: h2Count >= 2,
      detail: `${h2Count} subheadings found (need at least 2).`
    },
    {
      id: "title",
      label: "Title and keyword",
      passed: title.length >= 20 && title.length <= 120 && titleShare >= 0.5,
      detail: `${title.length} characters; ${Math.round(titleShare * 100)}% of keyword words in the title.`
    },
    {
      id: "meta",
      label: "Meta description",
      passed:
        metaDescription.length >= 50 && metaDescription.length <= 160,
      detail: `${metaDescription.length} characters (target 50-160).`
    },
    {
      id: "keyword_coverage",
      label: "Keyword coverage",
      passed: coverage >= 0.8,
      detail: `${Math.round(coverage * 100)}% of keyword words appear in the text.`
    },
    {
      id: "duplicate",
      label: "Duplicate check",
      passed: !duplicateTitle && !repeatedPassage,
      detail: duplicateTitle
        ? "The title matches an existing post or draft."
        : repeatedPassage
          ? "The draft repeats an 8-word passage from an earlier draft."
          : "No repeated title or 8-word passage found."
    },
    {
      id: "originality",
      label: "Placeholder and AI text",
      passed: !placeholderMatch,
      detail: placeholderMatch
        ? "Placeholder or AI wording was found in the draft."
        : "No placeholder or AI wording found."
    }
  ];

  const passedCount = items.filter((item) => item.passed).length;
  return {
    wordCount,
    passed: passedCount === items.length,
    total: items.length,
    passedCount,
    qualityScore: round((passedCount / items.length) * 100, 2),
    items
  };
}

function buildPrompt({
  site,
  opportunity,
  relatedKeywords,
  existingTitles
}) {
  const reasons = parseJsonArray(opportunity.reasons);
  const system =
    `You are a careful editor for ${site.name}. ` +
    "Write original, accurate, helpful articles in clear English. " +
    "Never copy text from other websites. " +
    "Never invent quotes, statistics, sources, release dates, cast lists or facts. " +
    "If a fact is uncertain, say what is known and do not guess. " +
    "You write drafts only; a human reviews every draft before anything is used. " +
    "Do not mention that you are an AI. Return only valid JSON.";

  const lines = [
    `Write one original article draft for the website ${site.website_url}.`,
    `Target keyword: "${opportunity.keyword}".`,
    `Search intent: ${opportunity.intent || "unknown"}.`,
    `Opportunity type: ${opportunity.opportunity_type}.`,
    opportunity.cluster ? `Topic cluster: ${opportunity.cluster}.` : null,
    opportunity.country ? `Target market: ${opportunity.country}.` : null,
    reasons.length > 0
      ? `Why this keyword was chosen: ${reasons.join("; ")}.`
      : null,
    relatedKeywords.length > 0
      ? `Related keywords you may cover naturally: ${relatedKeywords.join(", ")}.`
      : null,
    existingTitles.length > 0
      ? `Existing titles on this website. Do not reuse or copy them:\n${existingTitles
          .slice(0, 40)
          .map((title) => `- ${title}`)
          .join("\n")}`
      : null,
    "Length: 900 to 1500 words.",
    "Use only these HTML tags: h2, h3, p, ul, ol, li, strong, em, a, blockquote. " +
      "Do not include html, head, body, script, style, iframe, images or tables.",
    "Return a JSON object with exactly these keys:",
    '  "title": string, 20-110 characters, includes the main keyword words',
    '  "metaDescription": string, 120-158 characters',
    '  "html": string, the article body as semantic HTML',
    '  "labels": array of 2-4 short topic labels'
  ].filter(Boolean);

  return [
    { role: "system", content: system },
    { role: "user", content: lines.join("\n") }
  ];
}

async function loadExistingTitles(siteId) {
  const [posts] = await pool.query(
    `SELECT title FROM blogger_posts
     WHERE site_id = ?
     ORDER BY published_at DESC, id DESC
     LIMIT ${EXISTING_TITLE_LIMIT}`,
    [siteId]
  );
  const [drafts] = await pool.query(
    `SELECT title FROM articles
     WHERE site_id = ?
     ORDER BY id DESC
     LIMIT ${EXISTING_TITLE_LIMIT}`,
    [siteId]
  );

  const titles = [];
  const normalized = new Set();
  for (const row of [...posts, ...drafts]) {
    const title = String(row.title || "").trim();
    if (!title) {
      continue;
    }
    titles.push(title);
    normalized.add(normalizeTitle(title));
  }
  return { titles, normalized };
}

async function loadRecentDraftShingles(siteId) {
  const [rows] = await pool.query(
    `SELECT content_html FROM articles
     WHERE site_id = ? AND content_html IS NOT NULL AND content_html <> ''
     ORDER BY id DESC
     LIMIT ${RECENT_DRAFT_LIMIT}`,
    [siteId]
  );
  const shingles = new Set();
  for (const row of rows) {
    for (const shingle of buildShingles(htmlToText(row.content_html))) {
      shingles.add(shingle);
    }
  }
  return shingles;
}

async function generateArticleDraft({ siteId, opportunityId, jobId = null }) {
  const id = Number(siteId);
  const oppId = Number(opportunityId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error("siteId is required.");
  }
  if (!Number.isSafeInteger(oppId) || oppId <= 0) {
    throw new Error("opportunityId is required.");
  }

  const status = getAiStatus();
  if (!status.configured) {
    throw new Error(
      "AI content is not configured. Add AI_API_KEY and AI_MODEL to the server .env file, then restart the app."
    );
  }

  const budget = await getBudgetStatus();
  if (budget.dailyBudgetUsd <= 0) {
    throw new Error(
      "AI generation is disabled because DAILY_AI_BUDGET_USD is 0."
    );
  }
  if (
    budget.spentTodayUsd + budget.estimatedDraftCostUsd >
    budget.dailyBudgetUsd
  ) {
    throw new Error(
      `Daily AI budget is reached ($${budget.spentTodayUsd.toFixed(4)} of $${budget.dailyBudgetUsd.toFixed(2)} used today). Try again tomorrow or raise DAILY_AI_BUDGET_USD.`
    );
  }

  const [siteRows] = await pool.query(
    "SELECT id, name, website_url FROM sites WHERE id = ? LIMIT 1",
    [id]
  );
  const site = siteRows[0];
  if (!site) {
    throw new Error("Website not found.");
  }

  const [opportunityRows] = await pool.query(
    `SELECT id, keyword, opportunity_type, intent, cluster, page_url,
            country, score, reasons
     FROM keyword_opportunities
     WHERE id = ? AND site_id = ?
     LIMIT 1`,
    [oppId, id]
  );
  const opportunity = opportunityRows[0];
  if (!opportunity) {
    throw new Error("Keyword opportunity not found.");
  }

  let relatedKeywords = [];
  if (opportunity.cluster) {
    const [relatedRows] = await pool.query(
      `SELECT keyword
       FROM keyword_opportunities
       WHERE site_id = ?
         AND cluster = ?
         AND keyword <> ?
         AND status <> 'ignored'
       ORDER BY score DESC
       LIMIT ${CLUSTER_KEYWORD_LIMIT}`,
      [id, opportunity.cluster, opportunity.keyword]
    );
    relatedKeywords = relatedRows.map((row) => row.keyword);
  }

  const existing = await loadExistingTitles(id);
  const existingShingles = await loadRecentDraftShingles(id);

  const messages = buildPrompt({
    site,
    opportunity,
    relatedKeywords,
    existingTitles: existing.titles
  });

  const result = await ai.chatCompletion({
    messages,
    maxTokens: MAX_OUTPUT_TOKENS,
    temperature: TEMPERATURE
  });

  const parsed = parseDraftResponse(result.content);
  const checks = runEditorialChecks({
    title: parsed.title,
    metaDescription: parsed.metaDescription,
    html: parsed.html,
    keyword: opportunity.keyword,
    existingTitles: existing.normalized,
    existingShingles
  });

  const checksPayload = {
    passed: checks.passed,
    total: checks.total,
    passedCount: checks.passedCount,
    qualityScore: checks.qualityScore,
    items: checks.items,
    rightsNote:
      "Automated checks only. A human must confirm accuracy and rights before approval."
  };

  const slug = slugify(parsed.title, `draft-${oppId}`);
  const [inserted] = await pool.query(
    `INSERT INTO articles
       (site_id, opportunity_id, keyword, intent, cluster, title, slug,
        content_html, meta_description, status, rights_verified, quality_score,
        ai_model, word_count, checks, generation_cost_usd, source, labels)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', 0, ?, ?, ?, ?, ?, 'ai', ?)`,
    [
      id,
      oppId,
      String(opportunity.keyword).slice(0, 500),
      opportunity.intent || "unknown",
      opportunity.cluster || null,
      parsed.title,
      slug,
      parsed.html,
      parsed.metaDescription,
      checks.qualityScore,
      result.model,
      checks.wordCount,
      JSON.stringify(checksPayload),
      result.costUsd,
      JSON.stringify(parsed.labels || [])
    ]
  );
  const articleId = inserted.insertId;

  await pool.query(
    `INSERT INTO ai_usage
       (site_id, job_id, article_id, opportunity_id, provider, model, purpose,
        input_tokens, output_tokens, cost_usd, status)
     VALUES (?, ?, ?, ?, 'openai-compatible', ?, 'article_draft', ?, ?, ?, 'completed')`,
    [
      id,
      jobId ? Number(jobId) : null,
      articleId,
      oppId,
      result.model,
      result.promptTokens,
      result.completionTokens,
      result.costUsd
    ]
  );

  logger.info(
    {
      siteId: id,
      opportunityId: oppId,
      articleId,
      keyword: opportunity.keyword,
      words: checks.wordCount,
      qualityScore: checks.qualityScore,
      costUsd: result.costUsd
    },
    "AI article draft generated (local draft only)"
  );

  return {
    articleId,
    opportunityId: oppId,
    keyword: opportunity.keyword,
    title: parsed.title,
    wordCount: checks.wordCount,
    qualityScore: checks.qualityScore,
    checksPassed: checks.passedCount,
    checksTotal: checks.total,
    costUsd: result.costUsd,
    model: result.model
  };
}

module.exports = {
  MIN_WORDS,
  MAX_WORDS,
  MAX_OUTPUT_TOKENS,
  getAiStatus,
  getBudgetStatus,
  estimatedDraftCostUsd,
  sanitizeArticleHtml,
  parseDraftResponse,
  runEditorialChecks,
  htmlToText,
  countWords,
  generateArticleDraft
};
