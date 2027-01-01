const path = require("path");
const { z } = require("zod");

require("dotenv").config({
  path: path.resolve(__dirname, "../../.env")
});

function trimTrailingSlash(value) {
  return value.replace(/\/+$/, "");
}

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),

  APP_URL: z.string().url().default("http://localhost:3000"),
  DASHBOARD_URL: z.string().url().optional(),

  DB_HOST: z.string().min(1).default("localhost"),
  DB_PORT: z.coerce.number().int().min(1).max(65535).default(3306),
  DB_NAME: z.string().min(1, "DB_NAME is required"),
  DB_USER: z.string().min(1, "DB_USER is required"),
  DB_PASSWORD: z.string().min(1, "DB_PASSWORD is required"),
  DB_ALLOW_PUBLIC_KEY_RETRIEVAL: z.enum(["true", "false"]).default("false"),

  GOOGLE_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(""),
  GOOGLE_REDIRECT_URI: z.string().url().optional(),

  TOKEN_ENCRYPTION_KEY: z
    .string()
    .min(1, "TOKEN_ENCRYPTION_KEY is required"),

  AUTO_PUBLISH: z.enum(["true", "false"]).default("false"),
  // Phase 5 kill switch for manual publishing to Blogger. Automatic publishing
  // is never available.
  PUBLISHING_ENABLED: z.enum(["true", "false"]).default("false"),
  DAILY_AI_BUDGET_USD: z.coerce.number().min(0).default(1),

  // Phase 4: OpenAI-compatible AI provider (BytePlus ModelArk by default).
  AI_API_KEY: z.string().optional().default(""),
  AI_API_BASE_URL: z
    .string()
    .url()
    .default("https://ark.ap-southeast.bytepluses.com/api/v3"),
  AI_MODEL: z.string().optional().default(""),
  AI_INPUT_PRICE_PER_MTOK: z.coerce.number().min(0).default(0.5),
  AI_OUTPUT_PRICE_PER_MTOK: z.coerce.number().min(0).default(2.5),

  // Phase 6: manual social distribution. Sharing is manual only and limited
  // per channel per UTC day. Empty keys mean the channel is not configured.
  SOCIAL_SHARE_ENABLED: z.enum(["true", "false"]).default("false"),
  SOCIAL_DAILY_LIMIT: z.coerce.number().int().min(0).max(20).default(3),
  TELEGRAM_BOT_TOKEN: z.string().optional().default(""),
  TELEGRAM_CHAT_ID: z.string().optional().default(""),
  X_API_KEY: z.string().optional().default(""),
  X_API_SECRET: z.string().optional().default(""),
  X_ACCESS_TOKEN: z.string().optional().default(""),
  X_ACCESS_SECRET: z.string().optional().default(""),
  FACEBOOK_PAGE_ID: z.string().optional().default(""),
  FACEBOOK_PAGE_ACCESS_TOKEN: z.string().optional().default("")
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
    .join("; ");
  throw new Error(`Invalid environment configuration: ${details}`);
}

const raw = parsed.data;
const appUrl = trimTrailingSlash(raw.APP_URL);
const dashboardUrl = trimTrailingSlash(raw.DASHBOARD_URL || appUrl);

function decodeEncryptionKey(value) {
  const key = /^[0-9a-fA-F]{64}$/.test(value)
    ? Buffer.from(value, "hex")
    : Buffer.from(value, "base64");

  if (key.length !== 32) {
    throw new Error(
      "TOKEN_ENCRYPTION_KEY must be 32 bytes, encoded as base64 or 64 hex characters."
    );
  }
  return key;
}

const googleClientId = raw.GOOGLE_CLIENT_ID.trim();
const googleClientSecret = raw.GOOGLE_CLIENT_SECRET.trim();
const googleConfigured = Boolean(googleClientId && googleClientSecret);
const googleRedirectUri =
  raw.GOOGLE_REDIRECT_URI ||
  `${appUrl}/api/integrations/blogger/callback`;

module.exports = {
  NODE_ENV: raw.NODE_ENV,
  IS_PRODUCTION: raw.NODE_ENV === "production",
  HOST: raw.HOST,
  PORT: raw.PORT,
  LOG_LEVEL: raw.LOG_LEVEL,

  APP_URL: appUrl,
  DASHBOARD_URL: dashboardUrl,

  DB_HOST: raw.DB_HOST,
  DB_PORT: raw.DB_PORT,
  DB_NAME: raw.DB_NAME,
  DB_USER: raw.DB_USER,
  DB_PASSWORD: raw.DB_PASSWORD,
  DB_ALLOW_PUBLIC_KEY_RETRIEVAL: raw.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === "true",

  GOOGLE_CLIENT_ID: googleClientId,
  GOOGLE_CLIENT_SECRET: googleClientSecret,
  GOOGLE_REDIRECT_URI: googleRedirectUri,
  GOOGLE_BLOGGER_SCOPE: "https://www.googleapis.com/auth/blogger",
  googleConfigured,

  TOKEN_ENCRYPTION_KEY: decodeEncryptionKey(raw.TOKEN_ENCRYPTION_KEY),

  AUTO_PUBLISH: raw.AUTO_PUBLISH === "true",
  PUBLISHING_ENABLED: raw.PUBLISHING_ENABLED === "true",
  DAILY_AI_BUDGET_USD: raw.DAILY_AI_BUDGET_USD,

  AI_API_KEY: raw.AI_API_KEY.trim(),
  AI_API_BASE_URL: raw.AI_API_BASE_URL.replace(/\/+$/, ""),
  AI_MODEL: raw.AI_MODEL.trim(),
  AI_INPUT_PRICE_PER_MTOK: raw.AI_INPUT_PRICE_PER_MTOK,
  AI_OUTPUT_PRICE_PER_MTOK: raw.AI_OUTPUT_PRICE_PER_MTOK,

  SOCIAL_SHARE_ENABLED: raw.SOCIAL_SHARE_ENABLED === "true",
  SOCIAL_DAILY_LIMIT: raw.SOCIAL_DAILY_LIMIT,
  TELEGRAM_BOT_TOKEN: raw.TELEGRAM_BOT_TOKEN.trim(),
  TELEGRAM_CHAT_ID: raw.TELEGRAM_CHAT_ID.trim(),
  X_API_KEY: raw.X_API_KEY.trim(),
  X_API_SECRET: raw.X_API_SECRET.trim(),
  X_ACCESS_TOKEN: raw.X_ACCESS_TOKEN.trim(),
  X_ACCESS_SECRET: raw.X_ACCESS_SECRET.trim(),
  FACEBOOK_PAGE_ID: raw.FACEBOOK_PAGE_ID.trim(),
  FACEBOOK_PAGE_ACCESS_TOKEN: raw.FACEBOOK_PAGE_ACCESS_TOKEN.trim()
};
