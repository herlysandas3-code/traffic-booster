const crypto = require("crypto");
const env = require("../config/env");

const ALGORITHM = "aes-256-gcm";
const VERSION = "v1";
const AUTH_CONTEXT = Buffer.from("traffic-booster:oauth-tokens:v1", "utf8");
const IV_BYTES = 12;

/**
 * Encrypts UTF-8 text with AES-256-GCM.
 * Output format: v1:<iv base64url>:<auth tag base64url>:<ciphertext base64url>
 */
function encrypt(plaintext) {
  if (typeof plaintext !== "string") {
    throw new TypeError("encrypt() expects a string.");
  }

  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(
    ALGORITHM,
    env.TOKEN_ENCRYPTION_KEY,
    iv
  );
  cipher.setAAD(AUTH_CONTEXT);

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final()
  ]);
  const authTag = cipher.getAuthTag();

  return [
    VERSION,
    iv.toString("base64url"),
    authTag.toString("base64url"),
    ciphertext.toString("base64url")
  ].join(":");
}

function decrypt(payload) {
  if (typeof payload !== "string") {
    throw new TypeError("decrypt() expects a string.");
  }

  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error("Unsupported encrypted payload format.");
  }

  const iv = Buffer.from(parts[1], "base64url");
  const authTag = Buffer.from(parts[2], "base64url");
  const ciphertext = Buffer.from(parts[3], "base64url");

  if (iv.length !== IV_BYTES || authTag.length !== 16) {
    throw new Error("Encrypted payload is invalid.");
  }

  const decipher = crypto.createDecipheriv(
    ALGORITHM,
    env.TOKEN_ENCRYPTION_KEY,
    iv
  );
  decipher.setAAD(AUTH_CONTEXT);
  decipher.setAuthTag(authTag);

  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final()
  ]).toString("utf8");
}

module.exports = {
  encrypt,
  decrypt
};
