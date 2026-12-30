const { google } = require("googleapis");
const env = require("../../config/env");

const PROVIDERS = {
  blogger: {
    scope: env.GOOGLE_BLOGGER_SCOPE,
    redirectUri: env.GOOGLE_REDIRECT_URI
  },
  search_console: {
    scope: "https://www.googleapis.com/auth/webmasters.readonly",
    redirectUri: `${env.APP_URL}/api/integrations/search-console/callback`
  },
  ga4: {
    scope: "https://www.googleapis.com/auth/analytics.readonly",
    redirectUri: `${env.APP_URL}/api/integrations/ga4/callback`
  }
};

function isConfigured() {
  return env.googleConfigured;
}

function providerConfig(provider) {
  const config = PROVIDERS[provider];
  if (!config) {
    throw new Error(`Unknown Google provider: ${provider}`);
  }
  return config;
}

function getRedirectUri(provider) {
  return providerConfig(provider).redirectUri;
}

function createOAuthClient(provider) {
  if (!isConfigured()) {
    throw new Error("Google OAuth is not configured.");
  }
  const config = providerConfig(provider);
  return new google.auth.OAuth2(
    env.GOOGLE_CLIENT_ID,
    env.GOOGLE_CLIENT_SECRET,
    config.redirectUri
  );
}

function buildAuthUrl(provider, state) {
  const client = createOAuthClient(provider);
  return client.generateAuthUrl({
    access_type: "offline",
    scope: [providerConfig(provider).scope],
    prompt: "consent",
    include_granted_scopes: true,
    state
  });
}

async function exchangeCode(provider, code) {
  const client = createOAuthClient(provider);
  const { tokens } = await client.getToken(code);
  return tokens || {};
}

/**
 * Creates an authorized client for read-only API calls.
 * When Google refreshes the access token, onTokens receives the full token set.
 */
function createAuthorizedClient(provider, tokens, onTokens) {
  const client = createOAuthClient(provider);
  client.setCredentials(tokens);
  if (typeof onTokens === "function") {
    client.on("tokens", (refreshed) => {
      onTokens({ ...tokens, ...refreshed });
    });
  }
  return client;
}

module.exports = {
  PROVIDERS,
  isConfigured,
  getRedirectUri,
  buildAuthUrl,
  exchangeCode,
  createAuthorizedClient
};
