const crypto = require("crypto");
const env = require("../config/env");
const pool = require("../config/database");

const SESSION_COOKIE = "tb_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function hashToken(token) {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

function mapUser(row) {
  return {
    id: row.id,
    email: row.email,
    role: row.role
  };
}

async function createSession(userId, metadata = {}) {
  const token = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  const ipAddress = metadata.ipAddress
    ? String(metadata.ipAddress).slice(0, 45)
    : null;
  const userAgent = metadata.userAgent
    ? String(metadata.userAgent).slice(0, 500)
    : null;

  await pool.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at, ip_address, user_agent)
     VALUES (?, ?, ?, ?, ?)`,
    [tokenHash, userId, expiresAt, ipAddress, userAgent]
  );

  // Opportunistic cleanup keeps the session table small.
  await pool.query("DELETE FROM sessions WHERE expires_at <= ?", [new Date()]);

  return { token, tokenHash, expiresAt };
}

async function resolveSession(token) {
  if (
    typeof token !== "string" ||
    token.length < 20 ||
    token.length > 200
  ) {
    return null;
  }

  const tokenHash = hashToken(token);
  const [rows] = await pool.query(
    `SELECT
       u.id AS user_id,
       u.email,
       u.role,
       u.is_active,
       s.expires_at
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?
       AND s.expires_at > ?
       AND u.is_active = 1
     LIMIT 1`,
    [tokenHash, new Date()]
  );

  if (rows.length === 0) {
    return null;
  }

  const row = rows[0];
  return {
    tokenHash,
    expiresAt: row.expires_at,
    user: {
      id: row.user_id,
      email: row.email,
      role: row.role
    }
  };
}

async function deleteSession(token) {
  if (typeof token !== "string" || token.length < 20 || token.length > 200) {
    return;
  }
  await pool.query("DELETE FROM sessions WHERE token_hash = ?", [
    hashToken(token)
  ]);
}

function cookieOptions() {
  return {
    httpOnly: true,
    secure: env.IS_PRODUCTION,
    sameSite: "lax",
    path: "/"
  };
}

function setSessionCookie(res, token, expiresAt) {
  res.cookie(SESSION_COOKIE, token, {
    ...cookieOptions(),
    maxAge: Math.max(0, expiresAt.getTime() - Date.now())
  });
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, cookieOptions());
}

module.exports = {
  SESSION_COOKIE,
  mapUser,
  createSession,
  resolveSession,
  deleteSession,
  setSessionCookie,
  clearSessionCookie
};
