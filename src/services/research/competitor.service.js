const pool = require("../../config/database");
const env = require("../../config/env");
const logger = require("../../utils/logger");
const { AppError } = require("../../utils/response");
const { hashText } = require("./keyword-rules");

/**
 * Competitor research uses only public post lists that a blog publishes for
 * readers and crawlers: a Blogger JSON feed, the WordPress REST API, an RSS
 * feed or a sitemap. Nothing is changed on the competitor site, and no
 * private or paid data is used.
 */

const MAX_POSTS = 150;
const MAX_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 12000;
const MAX_SITEMAP_CHILDREN = 3;

function normalizeCompetitorDomain(value) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new AppError(400, "Competitor domain is required.", "INVALID_DOMAIN");
  }

  let candidate = value.trim().toLowerCase();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  let url;
  try {
    url = new URL(candidate);
  } catch (error) {
    throw new AppError(400, "Competitor domain is not valid.", "INVALID_DOMAIN");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new AppError(400, "Competitor domain is not valid.", "INVALID_DOMAIN");
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const hostPattern =
    /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
  if (!host || host.length > 253 || !hostPattern.test(host)) {
    throw new AppError(
      400,
      "Enter a domain only, for example example.com.",
      "INVALID_DOMAIN"
    );
  }
  return host;
}

function decodeEntities(text) {
  return String(text || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(\d+);/g, (match, code) =>
      Number(code) > 0 && Number(code) < 65536
        ? String.fromCharCode(Number(code))
        : match
    )
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanTitle(value) {
  return decodeEntities(value).slice(0, 500);
}

function parseDate(value) {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function titleFromUrl(value) {
  try {
    const url = new URL(value);
    const segments = url.pathname.split("/").filter(Boolean);
    if (segments.length === 0) {
      return "";
    }
    let last = segments[segments.length - 1];
    last = last.replace(/\.(html?|php|aspx?)$/i, "");
    try {
      last = decodeURIComponent(last);
    } catch (error) {
      // Keep the raw segment.
    }
    const title = last.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
    if (!title) {
      return "";
    }
    return title.charAt(0).toUpperCase() + title.slice(1);
  } catch (error) {
    return "";
  }
}

async function fetchText(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": `TrafficBoosterBot/1.0 (+${env.APP_URL})`,
        Accept:
          "application/json, application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.8"
      }
    });
    if (!response.ok) {
      return null;
    }
    const length = Number(response.headers.get("content-length") || 0);
    if (length > MAX_BYTES) {
      return null;
    }
    const text = await response.text();
    if (text.length === 0 || text.length > MAX_BYTES) {
      return null;
    }
    return text;
  } catch (error) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFromBloggerFeed(base) {
  const text = await fetchText(
    `${base}/feeds/posts/default?alt=json&max-results=${MAX_POSTS}`
  );
  if (!text) {
    return [];
  }
  try {
    const data = JSON.parse(text);
    const entries = (data.feed && data.feed.entry) || [];
    return entries
      .map((entry) => {
        const title = entry.title && entry.title.$t;
        const links = entry.link || [];
        const alternate = links.find((link) => link.rel === "alternate");
        const url = alternate && alternate.href;
        if (!title || !url) {
          return null;
        }
        return {
          title: cleanTitle(title),
          url,
          publishedAt: parseDate(entry.published && entry.published.$t)
        };
      })
      .filter((post) => post && post.title);
  } catch (error) {
    return [];
  }
}

async function fetchFromWordPress(base) {
  const text = await fetchText(
    `${base}/wp-json/wp/v2/posts?per_page=100&page=1&orderby=date&order=desc&_fields=link,title,date`
  );
  if (!text) {
    return [];
  }
  try {
    const data = JSON.parse(text);
    if (!Array.isArray(data)) {
      return [];
    }
    return data
      .map((item) => {
        const rawTitle =
          item.title && typeof item.title === "object"
            ? item.title.rendered
            : item.title;
        if (!rawTitle || !item.link) {
          return null;
        }
        return {
          title: cleanTitle(rawTitle),
          url: item.link,
          publishedAt: parseDate(item.date)
        };
      })
      .filter((post) => post && post.title);
  } catch (error) {
    return [];
  }
}

function parseRssItems(xml) {
  const items = [];
  const itemPattern = /<item[\s>][\s\S]*?<\/item>/gi;
  const blocks = String(xml || "").match(itemPattern) || [];
  for (const block of blocks) {
    const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const dateMatch = block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i);
    const title = titleMatch ? cleanTitle(titleMatch[1]) : "";
    const url = linkMatch ? decodeEntities(linkMatch[1]).trim() : "";
    if (title && /^https?:\/\//i.test(url)) {
      items.push({
        title,
        url,
        publishedAt: parseDate(dateMatch ? decodeEntities(dateMatch[1]) : null)
      });
    }
  }
  return items;
}

async function fetchFromRss(base) {
  for (const path of ["/feed/", "/rss.xml", "/feed"]) {
    const text = await fetchText(`${base}${path}`);
    if (!text) {
      continue;
    }
    const items = parseRssItems(text);
    if (items.length > 0) {
      return items;
    }
  }
  return [];
}

function extractSitemapEntries(xml) {
  const entries = [];
  const blocks = String(xml || "").match(/<url[\s>][\s\S]*?<\/url>/gi) || [];
  for (const block of blocks) {
    const locMatch = block.match(/<loc[^>]*>([\s\S]*?)<\/loc>/i);
    const modMatch = block.match(/<lastmod[^>]*>([\s\S]*?)<\/lastmod>/i);
    if (!locMatch) {
      continue;
    }
    const loc = decodeEntities(locMatch[1]).trim();
    if (/^https?:\/\//i.test(loc)) {
      entries.push({
        url: loc,
        lastmod: modMatch ? decodeEntities(modMatch[1]).trim() : null
      });
    }
  }
  return entries;
}

function extractSitemapIndex(xml) {
  const children = [];
  const blocks =
    String(xml || "").match(/<sitemap[\s>][\s\S]*?<\/sitemap>/gi) || [];
  for (const block of blocks) {
    const locMatch = block.match(/<loc[^>]*>([\s\S]*?)<\/loc>/i);
    if (locMatch) {
      const loc = decodeEntities(locMatch[1]).trim();
      if (/^https?:\/\//i.test(loc)) {
        children.push(loc);
      }
    }
  }
  return children;
}

async function fetchFromSitemap(base) {
  let xml = null;
  for (const path of ["/sitemap.xml", "/sitemap_index.xml"]) {
    xml = await fetchText(`${base}${path}`);
    if (xml) {
      break;
    }
  }
  if (!xml) {
    return [];
  }

  const children = extractSitemapIndex(xml);
  const entries = [];

  if (children.length > 0) {
    const preferred = children
      .slice()
      .sort((a, b) => {
        const aPost = /post|article|blog/i.test(a) ? 0 : 1;
        const bPost = /post|article|blog/i.test(b) ? 0 : 1;
        return aPost - bPost;
      })
      .slice(0, MAX_SITEMAP_CHILDREN);

    for (const child of preferred) {
      const childXml = await fetchText(child);
      if (childXml) {
        entries.push(...extractSitemapEntries(childXml));
      }
      if (entries.length >= MAX_POSTS * 2) {
        break;
      }
    }
  } else {
    entries.push(...extractSitemapEntries(xml));
  }

  return entries
    .sort((a, b) => String(b.lastmod || "").localeCompare(String(a.lastmod || "")))
    .map((entry) => {
      const title = titleFromUrl(entry.url);
      if (!title) {
        return null;
      }
      return {
        title: cleanTitle(title),
        url: entry.url,
        publishedAt: parseDate(entry.lastmod)
      };
    })
    .filter(Boolean);
}

function dedupePosts(posts) {
  const seen = new Set();
  const result = [];
  for (const post of posts) {
    const url = String(post.url || "").slice(0, 1000);
    if (!url || seen.has(url)) {
      continue;
    }
    seen.add(url);
    result.push({
      title: cleanTitle(post.title || titleFromUrl(url) || "Untitled"),
      url,
      publishedAt: post.publishedAt || null
    });
    if (result.length >= MAX_POSTS) {
      break;
    }
  }
  return result;
}

/**
 * Fetch public posts for one competitor and replace the stored list.
 * Throws when the site exposes no usable public post list.
 */
async function fetchCompetitorPosts(competitorId) {
  const id = Number(competitorId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error("competitorId is required.");
  }

  const [rows] = await pool.query(
    "SELECT id, site_id, domain, label FROM competitors WHERE id = ? LIMIT 1",
    [id]
  );
  const competitor = rows[0];
  if (!competitor) {
    throw new Error("Competitor not found.");
  }

  const base = `https://${competitor.domain}`;
  let posts = [];

  posts = await fetchFromBloggerFeed(base);
  if (posts.length === 0) {
    posts = await fetchFromWordPress(base);
  }
  if (posts.length === 0) {
    posts = await fetchFromRss(base);
  }
  if (posts.length === 0) {
    posts = await fetchFromSitemap(base);
  }

  posts = dedupePosts(posts);

  if (posts.length === 0) {
    const message =
      "No public posts found. The site did not return a Blogger feed, WordPress REST list, RSS feed or sitemap.";
    await pool.query(
      "UPDATE competitors SET last_error = ? WHERE id = ?",
      [message.slice(0, 500), competitor.id]
    );
    throw new Error(message);
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.query(
      "DELETE FROM competitor_posts WHERE competitor_id = ?",
      [competitor.id]
    );

    const batchSize = 100;
    for (let index = 0; index < posts.length; index += batchSize) {
      const chunk = posts.slice(index, index + batchSize);
      const placeholders = chunk
        .map(() => "(?, ?, ?, ?, ?, ?, ?)")
        .join(", ");
      const params = [];
      for (const post of chunk) {
        params.push(
          competitor.site_id,
          competitor.id,
          hashText(post.url),
          post.url,
          post.title,
          post.publishedAt,
          new Date()
        );
      }
      await connection.query(
        `INSERT INTO competitor_posts
           (site_id, competitor_id, url_hash, url, title, published_at, fetched_at)
         VALUES ${placeholders}
         ON DUPLICATE KEY UPDATE
           url = VALUES(url),
           title = VALUES(title),
           published_at = VALUES(published_at),
           fetched_at = VALUES(fetched_at)`,
        params
      );
    }

    await connection.query(
      `UPDATE competitors
       SET last_fetched_at = ?, last_error = NULL
       WHERE id = ?`,
      [new Date(), competitor.id]
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  logger.info(
    { competitorId: competitor.id, domain: competitor.domain, posts: posts.length },
    "Competitor public posts fetched (read-only)"
  );

  return { domain: competitor.domain, posts: posts.length };
}

module.exports = {
  MAX_POSTS,
  normalizeCompetitorDomain,
  fetchCompetitorPosts,
  // Exported for checks.
  parseRssItems,
  extractSitemapEntries,
  extractSitemapIndex,
  titleFromUrl
};
