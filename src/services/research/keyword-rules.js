const crypto = require("crypto");

/**
 * Pure helpers for Phase 3 keyword research. No network or database calls.
 * Intent and scores are simple, documented rules built from Search Console
 * metrics. They are not Google data and they do not promise rankings.
 */

const STOPWORDS = new Set(
  (
    "a an the and or but if of to in on for with at by from as is are was were " +
    "be been being this that these those it its i you your my me we our they " +
    "their he she his her them what which who whom how why when where do does " +
    "did done have has had can could will would should shall may might must not " +
    "no yes so than then there here about into over under up down out off again " +
    "more most some any all both each few other such only own same too very " +
    "just also"
  ).split(/\s+/)
);

const NAVIGATIONAL_WORDS = ["login", "signin", "official", "portal"];
const TRANSACTIONAL_WORDS = [
  "watch",
  "stream",
  "streaming",
  "download",
  "downloads",
  "online",
  "free",
  "buy",
  "price",
  "pricing",
  "cheap",
  "order",
  "subscribe",
  "ticket",
  "tickets",
  "shop",
  "store",
  "torrent",
  "mp3"
];
const COMMERCIAL_WORDS = [
  "best",
  "top",
  "review",
  "reviews",
  "vs",
  "versus",
  "compare",
  "comparison",
  "alternative",
  "alternatives",
  "ranking",
  "recommendation",
  "recommendations",
  "picks"
];
const INFORMATIONAL_WORDS = [
  "how",
  "why",
  "what",
  "when",
  "where",
  "who",
  "guide",
  "tutorial",
  "tips",
  "meaning",
  "explained",
  "explanation",
  "cast",
  "release",
  "date",
  "plot",
  "ending",
  "story",
  "summary",
  "synopsis",
  "wiki",
  "biography",
  "age",
  "worth"
];

// Expected click-through rate by average position (industry-style estimates).
const CTR_CURVE = [0.28, 0.15, 0.1, 0.07, 0.05, 0.04, 0.035, 0.03, 0.028, 0.025];

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 1 && !STOPWORDS.has(token));
}

function uniqueTokens(text) {
  return [...new Set(tokenize(text))];
}

/**
 * Classifies a query by simple keyword rules. Returns one intent string.
 * Question words such as "how" are stopwords for matching, so intent checks
 * use the raw words instead of the token list.
 */
function classifyIntent(query) {
  const words = String(query || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 0);
  if (words.length === 0) {
    return "unknown";
  }
  const has = (list) => words.some((word) => list.includes(word));
  if (has(NAVIGATIONAL_WORDS)) {
    return "navigational";
  }
  if (has(TRANSACTIONAL_WORDS)) {
    return "transactional";
  }
  if (has(COMMERCIAL_WORDS)) {
    return "commercial";
  }
  if (has(INFORMATIONAL_WORDS)) {
    return "informational";
  }
  return "unknown";
}

/** Expected CTR for an average position. Estimated, not Google data. */
function expectedCtr(position) {
  const value = Number(position);
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  const slot = Math.min(10, Math.max(1, Math.round(value)));
  if (slot <= 10) {
    return CTR_CURVE[slot - 1];
  }
  return 0.01;
}

/** Returns 0..1. Impressions above the cap count as 1. */
function logScale(impressions, cap = 2000) {
  const value = Math.max(0, Number(impressions) || 0);
  if (value <= 0) {
    return 0;
  }
  return Math.min(1, Math.log10(value + 1) / Math.log10(cap + 1));
}

function clampScore(value) {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.round(Math.min(100, Math.max(0, value)) * 100) / 100;
}

function fingerprint(type, keyword, page, country) {
  return crypto
    .createHash("sha256")
    .update(
      `${type}|${String(keyword).toLowerCase()}|${String(page || "").toLowerCase()}|${country}`
    )
    .digest("hex");
}

function hashText(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest("hex");
}

/** True when the keyword tokens are empty or all appear in the title tokens. */
function titleCoversKeyword(titleTokens, keywordTokens) {
  if (!keywordTokens || keywordTokens.length === 0) {
    return false;
  }
  return keywordTokens.every((token) => titleTokens.has(token));
}

/**
 * Scores one aggregated keyword row and returns the opportunity types that
 * apply. Each result is { type, score, reasons }.
 */
function scoreKeyword(metrics) {
  const {
    keyword,
    impressions,
    clicks,
    position,
    target,
    country,
    isGap,
    expectedCtrValue,
    competitorDomains
  } = metrics;

  const results = [];
  const ctr = impressions > 0 ? clicks / impressions : 0;
  const scale = logScale(impressions, 2000);
  const targetText = target ? `Target market: ${country}` : null;
  const gapText = isGap ? "No matching post found in the existing content inventory" : null;
  const competitorText =
    competitorDomains && competitorDomains.length > 0
      ? `Covered by competitor: ${competitorDomains.slice(0, 3).join(", ")}`
      : null;

  if (position >= 4 && position <= 20 && impressions >= 20) {
    const score =
      45 * scale +
      35 * (1 - (position - 4) / 16) +
      (target ? 12 : 0) +
      (isGap ? 8 : 0);
    results.push({
      type: "striking_distance",
      score: clampScore(score),
      reasons: [
        position <= 10
          ? "Ranks on page 1 but below the top 3"
          : "Ranks on page 2, close to page 1",
        `${impressions} impressions in the last 28 days`,
        targetText,
        gapText,
        competitorText
      ].filter(Boolean)
    });
  }

  if (
    position > 0 &&
    position <= 3 &&
    impressions >= 50 &&
    expectedCtrValue > 0 &&
    ctr < expectedCtrValue * 0.6
  ) {
    const score =
      (1 - ctr / expectedCtrValue) * 70 +
      20 * scale +
      (target ? 10 : 0);
    results.push({
      type: "low_ctr",
      score: clampScore(score),
      reasons: [
        `CTR ${(ctr * 100).toFixed(2)}% is below the ~${(
          expectedCtrValue * 100
        ).toFixed(0)}% expected at position ${Math.round(position)}`,
        `${impressions} impressions in the last 28 days`,
        targetText
      ].filter(Boolean)
    });
  }

  if (isGap && impressions >= 10) {
    const score =
      50 * scale +
      (position >= 4 ? 25 : 12) +
      (position > 10 ? 5 : 0) +
      (target ? 10 : 0) +
      (competitorDomains && competitorDomains.length > 0 ? 8 : 0);
    results.push({
      type: "content_gap",
      score: clampScore(score),
      reasons: [
        "Search impressions exist but no existing post matches this topic",
        `${impressions} impressions in the last 28 days`,
        targetText,
        competitorText
      ].filter(Boolean)
    });
  }

  if (target && impressions >= 10 && position > 10) {
    const score =
      40 * scale +
      30 * Math.min(1, (position - 10) / 30) +
      20 +
      (isGap ? 10 : 0);
    results.push({
      type: "market_gap",
      score: clampScore(score),
      reasons: [
        `Target market (${country}) visibility is below page 1`,
        `${impressions} impressions in the last 28 days`,
        gapText
      ].filter(Boolean)
    });
  }

  return results;
}

module.exports = {
  STOPWORDS,
  tokenize,
  uniqueTokens,
  classifyIntent,
  expectedCtr,
  logScale,
  clampScore,
  fingerprint,
  hashText,
  titleCoversKeyword,
  scoreKeyword
};
