const { google } = require("googleapis");
const { blogIdentity } = require("../blogger/blogger.client");

const MAX_PAGES = 10;
const ROWS_PER_PAGE = 25000;

function createApi(client) {
  return google.webmasters({ version: "v3", auth: client });
}

async function listSites(client) {
  const response = await createApi(client).sites.list();
  return (response.data && response.data.siteEntry) || [];
}

async function getSite(client, siteUrl) {
  const response = await createApi(client).sites.get({ siteUrl });
  return response.data || {};
}

/**
 * Finds the Search Console property that belongs to the registered website.
 * Accepts URL-prefix properties and domain properties (sc-domain:example.com).
 */
function findMatchingSite(sites, websiteUrl) {
  const target = blogIdentity(websiteUrl);
  if (!target) {
    return null;
  }
  const targetHost = target.split("/")[0];

  return (
    sites.find((entry) => {
      const siteUrl = typeof entry.siteUrl === "string" ? entry.siteUrl : "";
      if (siteUrl.startsWith("sc-domain:")) {
        const domain = siteUrl
          .slice("sc-domain:".length)
          .trim()
          .toLowerCase()
          .replace(/^www\./, "");
        return (
          domain.length > 0 &&
          (targetHost === domain || targetHost.endsWith(`.${domain}`))
        );
      }
      return blogIdentity(siteUrl) === target;
    }) || null
  );
}

/**
 * Read-only search analytics query: daily rows per country for [startDate, endDate].
 * Returns rows shaped as { keys: [date, country], clicks, impressions, ctr, position }.
 */
async function queryDailyByCountry(client, property, startDate, endDate) {
  const api = createApi(client);
  const rows = [];

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await api.searchanalytics.query({
      siteUrl: property,
      requestBody: {
        startDate,
        endDate,
        dimensions: ["date", "country"],
        rowLimit: ROWS_PER_PAGE,
        startRow: page * ROWS_PER_PAGE
      }
    });

    const batch = (response.data && response.data.rows) || [];
    rows.push(...batch);
    if (batch.length < ROWS_PER_PAGE) {
      break;
    }
  }

  return rows;
}

/**
 * Read-only query report for keyword research: daily rows per query, page and
 * country for [startDate, endDate]. Returns rows shaped as
 * { keys: [date, query, page, country], clicks, impressions, ctr, position }.
 */
async function queryDailyByQuery(
  client,
  property,
  startDate,
  endDate,
  { maxRows = 50000 } = {}
) {
  const api = createApi(client);
  const rows = [];
  const pageSize = 25000;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await api.searchanalytics.query({
      siteUrl: property,
      requestBody: {
        startDate,
        endDate,
        dimensions: ["date", "query", "page", "country"],
        rowLimit: pageSize,
        startRow: page * pageSize
      }
    });

    const batch = (response.data && response.data.rows) || [];
    rows.push(...batch);
    if (batch.length < pageSize || rows.length >= maxRows) {
      break;
    }
  }

  return rows.slice(0, maxRows);
}

module.exports = {
  listSites,
  getSite,
  findMatchingSite,
  queryDailyByCountry,
  queryDailyByQuery
};
