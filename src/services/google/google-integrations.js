const pool = require("../../config/database");
const logger = require("../../utils/logger");
const { encrypt, decrypt } = require("../encryption.service");
const { AppError } = require("../../utils/response");
const googleOAuth = require("./google.oauth");
const searchConsole = require("./search-console.client");
const ga4 = require("./ga4.client");

/**
 * Phase 2 Google providers. Every provider is read-only: it lists properties,
 * verifies access and reads reports. No provider can change website content.
 */
const PROVIDERS = {
  search_console: {
    key: "search_console",
    slug: "search-console",
    label: "Search Console",
    jobType: "search_console.sync",
    async connect(client, site) {
      const sites = await searchConsole.listSites(client);
      const match = searchConsole.findMatchingSite(sites, site.website_url);
      if (!match || !match.siteUrl) {
        throw new AppError(
          404,
          "No Search Console property under this Google account matched the registered website. Add the site to Search Console, then connect again.",
          "NO_MATCHING_PROPERTY"
        );
      }
      return {
        externalId: match.siteUrl,
        metadata: {
          property: match.siteUrl,
          permissionLevel: match.permissionLevel || null
        }
      };
    },
    async test(client, integration) {
      const site = await searchConsole.getSite(client, integration.external_id);
      if (!site || !site.siteUrl) {
        throw new Error("Search Console returned an empty property response.");
      }
      return {
        message:
          "Search Console connection is valid. Read-only access to the property works.",
        property: {
          siteUrl: site.siteUrl,
          permissionLevel: site.permissionLevel || null
        }
      };
    }
  },
  ga4: {
    key: "ga4",
    slug: "ga4",
    label: "Google Analytics 4",
    jobType: "ga4.sync",
    async connect(client, site) {
      const match = await ga4.findMatchingProperty(client, site.website_url);
      if (!match || !match.property) {
        throw new AppError(
          404,
          "No Google Analytics 4 property under this Google account matched the registered website. Check that the GA4 tag is installed on the site, then connect again.",
          "NO_MATCHING_PROPERTY"
        );
      }
      return {
        externalId: match.property,
        metadata: {
          property: match.property,
          displayName: match.displayName || match.property,
          account: match.account || ""
        }
      };
    },
    async test(client, integration) {
      const property = await ga4.getProperty(
        client,
        integration.external_id
      );
      if (!property || !property.name) {
        throw new Error("Google Analytics returned an empty property response.");
      }
      return {
        message:
          "Google Analytics 4 connection is valid. Read-only access to the property works.",
        property: {
          name: property.name,
          displayName: property.displayName || property.name
        }
      };
    }
  }
};

function parseMetadata(value) {
  if (!value) {
    return {};
  }
  if (typeof value === "object") {
    return value;
  }
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    return {};
  }
}

function loadTokens(row) {
  try {
    const tokens = JSON.parse(decrypt(row.encrypted_tokens));
    if (!tokens || typeof tokens !== "object") {
      throw new Error("Empty token set.");
    }
    return tokens;
  } catch (error) {
    throw new AppError(
      500,
      "Stored Google credentials could not be read. Reconnect the account.",
      "TOKEN_READ_FAILED"
    );
  }
}

async function saveTokens(integrationId, tokens) {
  await pool.query(
    "UPDATE integrations SET encrypted_tokens = ? WHERE id = ?",
    [encrypt(JSON.stringify(tokens)), integrationId]
  );
}

/**
 * Builds an authorized client for a stored integration and saves refreshed
 * access tokens back to the database (encrypted).
 */
function authorizedClientForRow(providerKey, row) {
  const tokens = loadTokens(row);
  return googleOAuth.createAuthorizedClient(providerKey, tokens, (fresh) => {
    const merged = { ...tokens, ...fresh };
    saveTokens(row.id, merged).catch((error) => {
      logger.warn(
        { integrationId: row.id, message: error.message },
        "Refreshed Google tokens could not be saved"
      );
    });
  });
}

async function getIntegrationRow(provider, siteId) {
  const params = [provider];
  let siteFilter = "";
  if (siteId) {
    siteFilter = "AND i.site_id = ?";
    params.push(siteId);
  }

  const [rows] = await pool.query(
    `SELECT i.id, i.site_id, i.provider, i.account_email, i.external_id,
            i.encrypted_tokens, i.status, i.last_error, i.last_connected_at,
            i.last_synced_at, i.metadata, s.name AS site_name,
            s.website_url
     FROM integrations i
     INNER JOIN sites s ON s.id = i.site_id
     WHERE i.provider = ?
       AND i.status = 'connected'
       ${siteFilter}
     ORDER BY i.last_connected_at DESC, i.id DESC
     LIMIT 1`,
    params
  );
  return rows[0] || null;
}

/**
 * Merges sync metadata into integrations.metadata and updates last_synced_at.
 */
async function markSynced(integrationId, syncInfo) {
  const [rows] = await pool.query(
    "SELECT metadata FROM integrations WHERE id = ? LIMIT 1",
    [integrationId]
  );
  const metadata = parseMetadata(rows[0] && rows[0].metadata);
  const now = new Date();
  const lastSync = {
    at: now.toISOString(),
    rows: Number(syncInfo.rows || 0),
    from: syncInfo.from || null,
    to: syncInfo.to || null
  };
  if (syncInfo.queries !== undefined) {
    // Phase 3: Search Console query rows stored for keyword research.
    lastSync.queries = Number(syncInfo.queries || 0);
  }
  const next = {
    ...metadata,
    lastSync
  };

  await pool.query(
    `UPDATE integrations
     SET metadata = ?, last_synced_at = ?, last_error = NULL
     WHERE id = ?`,
    [JSON.stringify(next), now, integrationId]
  );
  return now;
}

module.exports = {
  PROVIDERS,
  parseMetadata,
  loadTokens,
  saveTokens,
  authorizedClientForRow,
  getIntegrationRow,
  markSynced
};
