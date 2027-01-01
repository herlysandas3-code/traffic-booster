const crypto = require("crypto");
const pool = require("../../config/database");
const env = require("../../config/env");
const logger = require("../../utils/logger");
const { AppError } = require("../../utils/response");

/**
 * Phase 6: manual social distribution.
 *
 * A human picks one live Blogger post and one connected channel, then clicks
 * Share. The cron worker sends one short message with the post title and link.
 * There is no automatic sharing, no scheduled posting and no retry after an
 * unclear network error. One post is shared at most once per channel.
 */

const SHARE_JOB_TYPE = "social.share";
const MAX_NOTE_LENGTH = 200;
const MAX_SHARE_MESSAGE_X = 280;
const MAX_SHARE_MESSAGE_DEFAULT = 900;
const CHANNEL_KEYS = ["telegram", "x", "facebook"];
const HTTP_TIMEOUT_MS = 15000;

function getSocialSettings() {
  return {
    enabled: env.SOCIAL_SHARE_ENABLED,
    mode: "manual",
    autoShare: false,
    dailyLimit: env.SOCIAL_DAILY_LIMIT
  };
}

function getChannelDefinitions() {
  return {
    telegram: {
      key: "telegram",
      label: "Telegram channel",
      configured: Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID),
      account: env.TELEGRAM_CHAT_ID || null,
      requiredKeys: ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"]
    },
    x: {
      key: "x",
      label: "X (Twitter)",
      configured: Boolean(
        env.X_API_KEY &&
          env.X_API_SECRET &&
          env.X_ACCESS_TOKEN &&
          env.X_ACCESS_SECRET
      ),
      account: null,
      requiredKeys: [
        "X_API_KEY",
        "X_API_SECRET",
        "X_ACCESS_TOKEN",
        "X_ACCESS_SECRET"
      ]
    },
    facebook: {
      key: "facebook",
      label: "Facebook Page",
      configured: Boolean(
        env.FACEBOOK_PAGE_ID && env.FACEBOOK_PAGE_ACCESS_TOKEN
      ),
      account: env.FACEBOOK_PAGE_ID || null,
      requiredKeys: ["FACEBOOK_PAGE_ID", "FACEBOOK_PAGE_ACCESS_TOKEN"]
    }
  };
}

function getChannelDefinition(channel) {
  if (typeof channel !== "string") {
    return null;
  }
  const key = channel.trim().toLowerCase();
  return getChannelDefinitions()[key] || null;
}

function startOfUtcDay(now = new Date()) {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  );
}

function buildShareMessage(channel, post, note = "") {
  const title = String(post.title || "").trim().slice(0, 200);
  const url = String(post.url || "").trim();
  const cleanNote = String(note || "").trim().slice(0, MAX_NOTE_LENGTH);
  const limit =
    channel === "x" ? MAX_SHARE_MESSAGE_X : MAX_SHARE_MESSAGE_DEFAULT;

  const parts = [];
  if (cleanNote) {
    parts.push(cleanNote);
  }
  const tail = `\n${url}`;
  const titleRoom = Math.max(20, limit - tail.length - cleanNote.length - 4);
  parts.push(title.length > titleRoom ? `${title.slice(0, titleRoom - 1)}…` : title);
  return (parts.join("\n") + tail).slice(0, limit);
}

function percentEncode(value) {
  return encodeURIComponent(String(value)).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

/**
 * Builds an OAuth 1.0a Authorization header for the X API (user context).
 * JSON bodies are not included in the signature base string.
 */
function xOAuthHeader(method, url, extraParams = {}) {
  const oauth = {
    oauth_consumer_key: env.X_API_KEY,
    oauth_nonce: crypto.randomBytes(16).toString("hex"),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_token: env.X_ACCESS_TOKEN,
    oauth_version: "1.0"
  };

  const params = { ...extraParams, ...oauth };
  const paramString = Object.keys(params)
    .sort()
    .map((key) => `${percentEncode(key)}=${percentEncode(params[key])}`)
    .join("&");
  const base = `${method.toUpperCase()}&${percentEncode(url)}&${percentEncode(
    paramString
  )}`;
  const signingKey = `${percentEncode(env.X_API_SECRET)}&${percentEncode(
    env.X_ACCESS_SECRET
  )}`;
  oauth.oauth_signature = crypto
    .createHmac("sha1", signingKey)
    .update(base)
    .digest("base64");

  return (
    "OAuth " +
    Object.keys(oauth)
      .sort()
      .map((key) => `${percentEncode(key)}="${percentEncode(oauth[key])}"`)
      .join(", ")
  );
}

async function readJson(response) {
  const text = await response.text();
  if (!text) {
    return {};
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    return { raw: text.slice(0, 300) };
  }
}

async function apiRequest(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      ...options,
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS)
    });
  } catch (error) {
    const timeout = error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new Error(
      timeout
        ? "The social platform did not answer in time."
        : "The social platform could not be reached."
    );
  }
  const body = await readJson(response);
  if (!response.ok) {
    const message =
      (body && body.detail) ||
      (body && body.title) ||
      (body && body.description) ||
      (body && body.error && body.error.message) ||
      (body && body.message) ||
      `The social platform returned HTTP ${response.status}.`;
    throw new Error(String(message).slice(0, 300));
  }
  return body;
}

/** Read-only channel tests. They never create a post. */
const channelClients = {
  telegram: {
    async test() {
      const base = `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}`;
      const me = await apiRequest(`${base}/getMe`);
      if (!me || !me.ok) {
        throw new Error("The Telegram bot token was not accepted.");
      }
      const chat = await apiRequest(
        `${base}/getChat?chat_id=${encodeURIComponent(env.TELEGRAM_CHAT_ID)}`
      );
      if (!chat || !chat.ok) {
        throw new Error("The Telegram chat was not found.");
      }
      const result = chat.result || {};
      return {
        account:
          result.username
            ? `@${result.username}`
            : result.title || env.TELEGRAM_CHAT_ID
      };
    },
    async send(message) {
      const base = `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}`;
      const body = await apiRequest(`${base}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: env.TELEGRAM_CHAT_ID,
          text: message,
          disable_web_page_preview: false
        })
      });
      if (!body || !body.ok || !body.result) {
        throw new Error("Telegram did not accept the message.");
      }
      const chat = body.result.chat || {};
      return {
        externalPostId: String(body.result.message_id),
        externalUrl:
          chat.username && body.result.message_id
            ? `https://t.me/${chat.username}/${body.result.message_id}`
            : null
      };
    }
  },
  x: {
    async test() {
      const url = "https://api.twitter.com/2/users/me";
      const body = await apiRequest(url, {
        headers: { Authorization: xOAuthHeader("GET", url) }
      });
      if (!body || !body.data || !body.data.username) {
        throw new Error("X did not return the connected account.");
      }
      return { account: `@${body.data.username}` };
    },
    async send(message) {
      const url = "https://api.twitter.com/2/tweets";
      const body = await apiRequest(url, {
        method: "POST",
        headers: {
          Authorization: xOAuthHeader("POST", url),
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ text: message })
      });
      const id = body && body.data && body.data.id;
      if (!id) {
        throw new Error("X did not accept the post.");
      }
      return {
        externalPostId: String(id),
        externalUrl: `https://x.com/i/web/status/${id}`
      };
    }
  },
  facebook: {
    async test() {
      const pageId = encodeURIComponent(env.FACEBOOK_PAGE_ID);
      const url = `https://graph.facebook.com/v20.0/${pageId}?fields=id,name&access_token=${encodeURIComponent(
        env.FACEBOOK_PAGE_ACCESS_TOKEN
      )}`;
      const body = await apiRequest(url);
      if (!body || !body.id) {
        throw new Error("Facebook did not return the Page.");
      }
      return { account: body.name || body.id };
    },
    async send(message, post) {
      const pageId = encodeURIComponent(env.FACEBOOK_PAGE_ID);
      const url = `https://graph.facebook.com/v20.0/${pageId}/feed`;
      const body = await apiRequest(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message,
          link: post.url,
          access_token: env.FACEBOOK_PAGE_ACCESS_TOKEN
        })
      });
      if (!body || !body.id) {
        throw new Error("Facebook did not accept the post.");
      }
      return {
        externalPostId: String(body.id),
        externalUrl: `https://www.facebook.com/${body.id}`
      };
    }
  }
};

async function getPrimarySite() {
  const [rows] = await pool.query(
    "SELECT id, name, website_url FROM sites ORDER BY id ASC LIMIT 1"
  );
  return rows[0] || null;
}

async function dailyShareCount(siteId, channel, now = new Date()) {
  const [[row]] = await pool.query(
    `SELECT COUNT(*) AS total
     FROM social_shares
     WHERE site_id = ?
       AND channel = ?
       AND status = 'sent'
       AND shared_at >= ?`,
    [siteId, channel, startOfUtcDay(now)]
  );
  return Number(row.total) || 0;
}

async function getShareRow(siteId, shareId) {
  const [rows] = await pool.query(
    `SELECT id, site_id, blogger_post_id, post_title, post_url, channel,
            message, note, status, external_post_id, external_url,
            error_message, attempts, requested_by, requested_at, shared_at,
            created_at, updated_at
     FROM social_shares
     WHERE id = ? AND site_id = ?
     LIMIT 1`,
    [shareId, siteId]
  );
  return rows[0] || null;
}

async function validateShareRequest({ siteId, postId, channel, note = "" }) {
  if (!env.SOCIAL_SHARE_ENABLED) {
    throw new AppError(
      403,
      "Social sharing is disabled. Set SOCIAL_SHARE_ENABLED=true in the server .env file, then restart the app.",
      "SOCIAL_DISABLED"
    );
  }

  const definition = getChannelDefinition(channel);
  if (!definition) {
    throw new AppError(
      400,
      `Channel must be one of: ${CHANNEL_KEYS.join(", ")}.`,
      "INVALID_CHANNEL"
    );
  }
  if (!definition.configured) {
    throw new AppError(
      400,
      `${definition.label} is not configured on the server. Add ${definition.requiredKeys.join(
        ", "
      )} to the server .env file, then restart the app.`,
      "CHANNEL_NOT_CONFIGURED"
    );
  }

  const cleanNote = String(note || "").trim();
  if (cleanNote.length > MAX_NOTE_LENGTH) {
    throw new AppError(
      400,
      `The note must be at most ${MAX_NOTE_LENGTH} characters.`,
      "NOTE_TOO_LONG"
    );
  }

  const [postRows] = await pool.query(
    `SELECT id, blogger_post_id, title, url, status
     FROM blogger_posts
     WHERE id = ? AND site_id = ?
     LIMIT 1`,
    [postId, siteId]
  );
  const post = postRows[0];
  if (!post) {
    throw new AppError(404, "Post not found.", "POST_NOT_FOUND");
  }
  if (post.status !== "live" || !post.url) {
    throw new AppError(
      400,
      "Only a live Blogger post with a public URL can be shared.",
      "POST_NOT_LIVE"
    );
  }

  if (env.SOCIAL_DAILY_LIMIT <= 0) {
    throw new AppError(
      400,
      "Social sharing is limited to 0 shares per day. Raise SOCIAL_DAILY_LIMIT in the server .env file.",
      "SOCIAL_DAILY_LIMIT"
    );
  }
  const usedToday = await dailyShareCount(siteId, definition.key);
  if (usedToday >= env.SOCIAL_DAILY_LIMIT) {
    throw new AppError(
      429,
      `Daily limit reached for ${definition.label} (${usedToday} of ${env.SOCIAL_DAILY_LIMIT} shares today). Try again tomorrow or raise SOCIAL_DAILY_LIMIT.`,
      "SOCIAL_DAILY_LIMIT_REACHED"
    );
  }

  return {
    definition,
    post,
    note: cleanNote,
    message: buildShareMessage(definition.key, post, cleanNote)
  };
}

/** Route calls this before queueing. Returns { created, shareId }. */
async function queueShare({ siteId, postId, channel, note = "", requestedBy = null }) {
  const context = await validateShareRequest({
    siteId,
    postId,
    channel,
    note
  });
  const key = context.definition.key;

  const [existingRows] = await pool.query(
    `SELECT id, status
     FROM social_shares
     WHERE site_id = ? AND blogger_post_id = ? AND channel = ?
     LIMIT 1`,
    [siteId, context.post.blogger_post_id, key]
  );
  const existing = existingRows[0];

  if (existing && existing.status === "sent") {
    throw new AppError(
      409,
      `This post was already shared on ${context.definition.label}.`,
      "ALREADY_SHARED"
    );
  }
  if (existing && existing.status === "queued") {
    return { created: false, shareId: existing.id, context };
  }

  const now = new Date();
  if (existing) {
    await pool.query(
      `UPDATE social_shares
       SET post_title = ?,
           post_url = ?,
           message = ?,
           note = ?,
           status = 'queued',
           external_post_id = NULL,
           external_url = NULL,
           error_message = NULL,
           requested_by = ?,
           requested_at = ?
       WHERE id = ?`,
      [
        context.post.title,
        context.post.url,
        context.message,
        context.note || null,
        requestedBy,
        now,
        existing.id
      ]
    );
    return { created: false, retry: true, shareId: existing.id, context };
  }

  const [result] = await pool.query(
    `INSERT INTO social_shares
       (site_id, blogger_post_id, post_title, post_url, channel, message,
        note, status, requested_by, requested_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`,
    [
      siteId,
      context.post.blogger_post_id,
      String(context.post.title).slice(0, 500),
      context.post.url,
      key,
      context.message,
      context.note || null,
      requestedBy,
      now
    ]
  );
  return { created: true, shareId: result.insertId, context };
}

/**
 * Job handler for social.share. Sends one message to one channel. One attempt
 * only: a retry after an unclear failure could create a duplicate post.
 */
async function sharePostToChannel({ siteId, shareId, jobId = null }) {
  const share = await getShareRow(siteId, shareId);
  if (!share) {
    throw new Error("Social share row not found.");
  }
  if (share.status !== "queued") {
    throw new Error("Social share job started for a row that is not queued.");
  }

  // The job receives the share row only. Load the post by Blogger post id.
  const [postRows] = await pool.query(
    `SELECT id, blogger_post_id, title, url, status
     FROM blogger_posts
     WHERE site_id = ? AND blogger_post_id = ?
     LIMIT 1`,
    [siteId, share.blogger_post_id]
  );
  const post = postRows[0];
  if (!post) {
    throw new Error("The Blogger post for this share was not found.");
  }

  if (!env.SOCIAL_SHARE_ENABLED) {
    throw new Error(
      "Social sharing is disabled. Set SOCIAL_SHARE_ENABLED=true in the server .env file."
    );
  }
  const definition = getChannelDefinition(share.channel);
  if (!definition || !definition.configured) {
    throw new Error(
      `Channel ${share.channel} is not configured on the server.`
    );
  }
  if (post.status !== "live" || !post.url) {
    throw new Error("Only a live Blogger post with a public URL can be shared.");
  }
  if (env.SOCIAL_DAILY_LIMIT <= 0) {
    throw new Error("Social sharing is limited to 0 shares per day.");
  }
  const usedToday = await dailyShareCount(siteId, definition.key);
  if (usedToday >= env.SOCIAL_DAILY_LIMIT) {
    throw new Error(
      `Daily limit reached for ${definition.label} (${usedToday} of ${env.SOCIAL_DAILY_LIMIT}).`
    );
  }

  const client = channelClients[definition.key];
  let remote;
  try {
    remote = await client.send(share.message, post);
  } catch (error) {
    const message = String(
      (error && error.message) || "The social platform did not accept the post."
    ).slice(0, 500);
    await pool.query(
      `UPDATE social_shares
       SET status = 'failed',
           error_message = ?,
           attempts = attempts + 1
       WHERE id = ? AND site_id = ? AND status = 'queued'`,
      [message, share.id, siteId]
    );
    throw new Error(`${definition.label} share failed: ${message}`);
  }

  const sharedAt = new Date();
  await pool.query(
    `UPDATE social_shares
     SET status = 'sent',
         error_message = NULL,
         external_post_id = ?,
         external_url = ?,
         shared_at = ?,
         attempts = attempts + 1
     WHERE id = ? AND site_id = ? AND status = 'queued'`,
    [
      remote.externalPostId || null,
      remote.externalUrl || null,
      sharedAt,
      share.id,
      siteId
    ]
  );

  logger.info(
    {
      siteId,
      shareId: share.id,
      channel: definition.key,
      externalPostId: remote.externalPostId || null,
      jobId
    },
    "Post shared to social channel"
  );

  return {
    shareId: share.id,
    channel: definition.key,
    channelLabel: definition.label,
    postTitle: share.post_title,
    externalPostId: remote.externalPostId || null,
    externalUrl: remote.externalUrl || null,
    sharedAt: sharedAt.toISOString()
  };
}

async function testChannel(channel) {
  const definition = getChannelDefinition(channel);
  if (!definition) {
    throw new AppError(
      400,
      `Channel must be one of: ${CHANNEL_KEYS.join(", ")}.`,
      "INVALID_CHANNEL"
    );
  }
  if (!definition.configured) {
    throw new AppError(
      400,
      `${definition.label} is not configured on the server. Add ${definition.requiredKeys.join(
        ", "
      )} to the server .env file, then restart the app.`,
      "CHANNEL_NOT_CONFIGURED"
    );
  }
  const result = await channelClients[definition.key].test();
  return {
    channel: definition.key,
    label: definition.label,
    account: result.account || definition.account || null,
    message: `${definition.label} connection is valid. No post was created.`
  };
}

function mapShare(row) {
  return {
    id: row.id,
    postId: null,
    bloggerPostId: row.blogger_post_id,
    postTitle: row.post_title,
    postUrl: row.post_url,
    channel: row.channel,
    message: row.message,
    note: row.note || "",
    status: row.status,
    externalPostId: row.external_post_id || null,
    externalUrl: row.external_url || null,
    errorMessage: row.error_message || null,
    attempts: Number(row.attempts) || 0,
    requestedAt: row.requested_at,
    sharedAt: row.shared_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

async function getSocialReport(siteId) {
  const settings = getSocialSettings();
  const definitions = getChannelDefinitions();
  const now = new Date();

  const channels = [];
  for (const key of CHANNEL_KEYS) {
    const definition = definitions[key];
    channels.push({
      key,
      label: definition.label,
      configured: definition.configured,
      account: definition.account,
      requiredKeys: definition.requiredKeys,
      dailyCount: siteId ? await dailyShareCount(siteId, key, now) : 0,
      dailyLimit: settings.dailyLimit
    });
  }

  let posts = [];
  let shares = [];
  let usage = { totalShares: 0, sentShares: 0, failedShares: 0, todayShares: 0 };

  if (siteId) {
    const [postRows] = await pool.query(
      `SELECT id, blogger_post_id, title, url, status, published_at
       FROM blogger_posts
       WHERE site_id = ? AND status = 'live' AND url IS NOT NULL AND url <> ''
       ORDER BY published_at DESC, id DESC
       LIMIT 30`,
      [siteId]
    );
    posts = postRows.map((row) => ({
      id: row.id,
      bloggerPostId: row.blogger_post_id,
      title: row.title,
      url: row.url,
      publishedAt: row.published_at,
      shares: {}
    }));

    const [shareRows] = await pool.query(
      `SELECT id, site_id, blogger_post_id, post_title, post_url, channel,
              message, note, status, external_post_id, external_url,
              error_message, attempts, requested_by, requested_at, shared_at,
              created_at, updated_at
       FROM social_shares
       WHERE site_id = ?
       ORDER BY id DESC
       LIMIT 50`,
      [siteId]
    );
    shares = shareRows.map(mapShare);

    const [allShareRows] = await pool.query(
      `SELECT blogger_post_id, channel, status
       FROM social_shares
       WHERE site_id = ?`,
      [siteId]
    );
    const postIndex = new Map(posts.map((post) => [post.bloggerPostId, post]));
    for (const row of allShareRows) {
      const post = postIndex.get(row.blogger_post_id);
      if (post) {
        post.shares[row.channel] = row.status;
      }
    }

    const [[counts]] = await pool.query(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(status = 'sent'), 0) AS sent,
              COALESCE(SUM(status = 'failed'), 0) AS failed,
              COALESCE(SUM(status = 'sent' AND shared_at >= ?), 0) AS today
       FROM social_shares
       WHERE site_id = ?`,
      [startOfUtcDay(now), siteId]
    );
    usage = {
      totalShares: Number(counts.total) || 0,
      sentShares: Number(counts.sent) || 0,
      failedShares: Number(counts.failed) || 0,
      todayShares: Number(counts.today) || 0
    };
  }

  return { settings, channels, posts, shares, usage };
}

module.exports = {
  SHARE_JOB_TYPE,
  CHANNEL_KEYS,
  MAX_NOTE_LENGTH,
  getSocialSettings,
  getChannelDefinitions,
  getChannelDefinition,
  getPrimarySite,
  buildShareMessage,
  xOAuthHeader,
  validateShareRequest,
  queueShare,
  sharePostToChannel,
  testChannel,
  getSocialReport,
  dailyShareCount
};
