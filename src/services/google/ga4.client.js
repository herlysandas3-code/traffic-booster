const { google } = require("googleapis");
const { blogIdentity } = require("../blogger/blogger.client");

const MAX_PAGES = 10;
const ROWS_PER_PAGE = 100000;

function normalizePropertyName(value) {
  const raw = String(value || "").trim();
  if (/^properties\/\d+$/.test(raw)) {
    return raw;
  }
  if (/^\d+$/.test(raw)) {
    return `properties/${raw}`;
  }
  return "";
}

function createAdminApi(client) {
  return google.analyticsadmin({ version: "v1beta", auth: client });
}

function createDataApi(client) {
  return google.analyticsdata({ version: "v1beta", auth: client });
}

async function listProperties(client) {
  const admin = createAdminApi(client);
  const properties = [];
  let pageToken;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await admin.accountSummaries.list({
      pageSize: 200,
      ...(pageToken ? { pageToken } : {})
    });

    const summaries =
      (response.data && response.data.accountSummaries) || [];
    for (const summary of summaries) {
      for (const item of summary.propertySummaries || []) {
        properties.push({
          account: summary.displayName || summary.account || "",
          property: item.property,
          displayName: item.displayName || item.property
        });
      }
    }

    pageToken = response.data && response.data.nextPageToken;
    if (!pageToken) {
      break;
    }
  }

  return properties;
}

async function getProperty(client, propertyName) {
  const response = await createAdminApi(client).properties.get({
    name: normalizePropertyName(propertyName)
  });
  return response.data || {};
}

async function listDataStreamUris(client, propertyName) {
  const admin = createAdminApi(client);
  const uris = [];
  let pageToken;

  for (let page = 0; page < 5; page += 1) {
    const response = await admin.properties.dataStreams.list({
      parent: normalizePropertyName(propertyName),
      pageSize: 200,
      ...(pageToken ? { pageToken } : {})
    });

    for (const stream of (response.data && response.data.dataStreams) || []) {
      const uri = stream.webStreamData && stream.webStreamData.defaultUri;
      if (uri) {
        uris.push(uri);
      }
    }

    pageToken = response.data && response.data.nextPageToken;
    if (!pageToken) {
      break;
    }
  }

  return uris;
}

/**
 * Finds the GA4 property whose web data stream points at the registered website.
 * If only one property exists for the account, that property is used.
 */
async function findMatchingProperty(client, websiteUrl) {
  const target = blogIdentity(websiteUrl);
  const targetHost = target ? target.split("/")[0] : "";
  const properties = await listProperties(client);

  if (targetHost) {
    for (const candidate of properties) {
      let uris = [];
      try {
        uris = await listDataStreamUris(client, candidate.property);
      } catch (error) {
        uris = [];
      }
      const matched = uris.some(
        (uri) => blogIdentity(uri).split("/")[0] === targetHost
      );
      if (matched) {
        return candidate;
      }
    }
  }

  if (properties.length === 1) {
    return properties[0];
  }
  return null;
}

/**
 * Read-only GA4 report: daily rows per country for [startDate, endDate].
 * Dates are YYYY-MM-DD. Returns rows with dimensions [date, countryId] and
 * metrics [sessions, totalUsers, screenPageViews, engagedSessions].
 */
async function runDailyCountryReport(client, propertyName, startDate, endDate) {
  const data = createDataApi(client);
  const property = normalizePropertyName(propertyName);
  if (!property) {
    throw new Error("GA4 property ID is not valid.");
  }

  const rows = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await data.properties.runReport({
      property,
      requestBody: {
        dateRanges: [{ startDate, endDate }],
        dimensions: [{ name: "date" }, { name: "countryId" }],
        metrics: [
          { name: "sessions" },
          { name: "totalUsers" },
          { name: "screenPageViews" },
          { name: "engagedSessions" }
        ],
        limit: ROWS_PER_PAGE,
        offset: page * ROWS_PER_PAGE
      }
    });

    const batch = (response.data && response.data.rows) || [];
    rows.push(...batch);
    const total = Number((response.data && response.data.rowCount) || 0);
    if (batch.length === 0 || rows.length >= total) {
      break;
    }
  }

  return rows;
}

module.exports = {
  normalizePropertyName,
  listProperties,
  getProperty,
  listDataStreamUris,
  findMatchingProperty,
  runDailyCountryReport
};
