const express = require("express");
const pool = require("../config/database");
const { requireAuth } = require("../middleware/auth");
const { asyncHandler, sendSuccess } = require("../utils/response");
const { TARGET_COUNTRIES } = require("../utils/countries");
const { parseMetadata } = require("../services/google/google-integrations");

const router = express.Router();
router.use(requireAuth);

let regionNames = null;
try {
  regionNames = new Intl.DisplayNames(["en"], { type: "region" });
} catch (error) {
  regionNames = null;
}

function countryName(code) {
  if (code === "ZZ") {
    return "Unknown";
  }
  try {
    const name = regionNames ? regionNames.of(code) : null;
    if (name && name !== code) {
      return name;
    }
  } catch (error) {
    // Fall back to the raw code below.
  }
  return code;
}

function parseDays(value) {
  const days = Number(value);
  if (!Number.isFinite(days)) {
    return 28;
  }
  return Math.min(90, Math.max(7, Math.round(days)));
}

function round(value, places = 2) {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

function emptySearchConsole() {
  return {
    connected: false,
    property: null,
    lastSyncedAt: null,
    lastSync: null,
    hasData: false,
    summary: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
    daily: [],
    countries: []
  };
}

function emptyGa4() {
  return {
    connected: false,
    property: null,
    propertyName: null,
    lastSyncedAt: null,
    lastSync: null,
    hasData: false,
    summary: { sessions: 0, users: 0, pageviews: 0, engagedSessions: 0 },
    daily: [],
    countries: []
  };
}

function sortCountries(list, primaryKey) {
  return list.sort((a, b) => {
    if (a.target !== b.target) {
      return a.target ? -1 : 1;
    }
    return b[primaryKey] - a[primaryKey];
  });
}

router.get(
  "/report",
  asyncHandler(async (req, res) => {
    const days = parseDays(req.query.days);

    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const from = new Date(today.getTime() - (days - 1) * 86400000);
    const fromStr = from.toISOString().slice(0, 10);
    const toStr = today.toISOString().slice(0, 10);

    const range = { days, from: fromStr, to: toStr };

    const [siteRows] = await pool.query(
      `SELECT id, name, website_url FROM sites ORDER BY id ASC LIMIT 1`
    );
    const site = siteRows[0]
      ? {
          id: siteRows[0].id,
          name: siteRows[0].name,
          websiteUrl: siteRows[0].website_url
        }
      : null;

    const searchConsole = emptySearchConsole();
    const ga4 = emptyGa4();

    if (!site) {
      return sendSuccess(res, {
        site: null,
        range,
        targetCountries: TARGET_COUNTRIES,
        searchConsole,
        ga4
      });
    }

    const [integrationRows] = await pool.query(
      `SELECT provider, external_id, status, last_synced_at, metadata
       FROM integrations
       WHERE site_id = ?
         AND provider IN ('search_console', 'ga4')`,
      [site.id]
    );

    const byProvider = new Map();
    for (const row of integrationRows) {
      byProvider.set(row.provider, row);
    }

    // ---- Search Console ----
    const scIntegration = byProvider.get("search_console");
    if (scIntegration && scIntegration.status === "connected") {
      const metadata = parseMetadata(scIntegration.metadata);
      searchConsole.connected = true;
      searchConsole.property = scIntegration.external_id;
      searchConsole.lastSyncedAt = scIntegration.last_synced_at;
      searchConsole.lastSync = metadata.lastSync || null;

      const [rows] = await pool.query(
        `SELECT DATE_FORMAT(metric_date, '%Y-%m-%d') AS day, country,
                clicks, impressions, position
         FROM search_console_daily
         WHERE site_id = ?
           AND metric_date BETWEEN ? AND ?`,
        [site.id, fromStr, toStr]
      );

      let clicks = 0;
      let impressions = 0;
      let positionWeighted = 0;
      const countryMap = new Map();
      const dailyMap = new Map();

      for (const row of rows) {
        const rowClicks = Number(row.clicks) || 0;
        const rowImpressions = Number(row.impressions) || 0;
        const rowPosition = Number(row.position) || 0;

        clicks += rowClicks;
        impressions += rowImpressions;
        positionWeighted += rowPosition * rowImpressions;

        const country = countryMap.get(row.country) || {
          code: row.country,
          clicks: 0,
          impressions: 0,
          positionWeighted: 0
        };
        country.clicks += rowClicks;
        country.impressions += rowImpressions;
        country.positionWeighted += rowPosition * rowImpressions;
        countryMap.set(row.country, country);

        const day = dailyMap.get(row.day) || {
          date: row.day,
          clicks: 0,
          impressions: 0
        };
        day.clicks += rowClicks;
        day.impressions += rowImpressions;
        dailyMap.set(row.day, day);
      }

      searchConsole.hasData = rows.length > 0;
      searchConsole.summary = {
        clicks,
        impressions,
        ctr: impressions > 0 ? round(clicks / impressions, 4) : 0,
        position:
          impressions > 0 ? round(positionWeighted / impressions, 2) : 0
      };
      searchConsole.daily = [...dailyMap.values()].sort((a, b) =>
        a.date.localeCompare(b.date)
      );
      searchConsole.countries = sortCountries(
        [...countryMap.values()].map((country) => ({
          code: country.code,
          name: countryName(country.code),
          clicks: country.clicks,
          impressions: country.impressions,
          ctr:
            country.impressions > 0
              ? round(country.clicks / country.impressions, 4)
              : 0,
          position:
            country.impressions > 0
              ? round(country.positionWeighted / country.impressions, 2)
              : 0,
          target: TARGET_COUNTRIES.includes(country.code)
        })),
        "clicks"
      ).slice(0, 25);
    }

    // ---- Google Analytics 4 ----
    const gaIntegration = byProvider.get("ga4");
    if (gaIntegration && gaIntegration.status === "connected") {
      const metadata = parseMetadata(gaIntegration.metadata);
      ga4.connected = true;
      ga4.property = gaIntegration.external_id;
      ga4.propertyName = metadata.displayName || gaIntegration.external_id;
      ga4.lastSyncedAt = gaIntegration.last_synced_at;
      ga4.lastSync = metadata.lastSync || null;

      const [rows] = await pool.query(
        `SELECT DATE_FORMAT(metric_date, '%Y-%m-%d') AS day, country,
                sessions, users, pageviews, engaged_sessions
         FROM analytics_daily
         WHERE site_id = ?
           AND metric_date BETWEEN ? AND ?`,
        [site.id, fromStr, toStr]
      );

      let sessions = 0;
      let users = 0;
      let pageviews = 0;
      let engagedSessions = 0;
      const countryMap = new Map();
      const dailyMap = new Map();

      for (const row of rows) {
        const rowSessions = Number(row.sessions) || 0;
        const rowUsers = Number(row.users) || 0;
        const rowPageviews = Number(row.pageviews) || 0;
        const rowEngaged = Number(row.engaged_sessions) || 0;

        sessions += rowSessions;
        users += rowUsers;
        pageviews += rowPageviews;
        engagedSessions += rowEngaged;

        const country = countryMap.get(row.country) || {
          code: row.country,
          sessions: 0,
          users: 0,
          pageviews: 0
        };
        country.sessions += rowSessions;
        country.users += rowUsers;
        country.pageviews += rowPageviews;
        countryMap.set(row.country, country);

        const day = dailyMap.get(row.day) || {
          date: row.day,
          sessions: 0,
          users: 0
        };
        day.sessions += rowSessions;
        day.users += rowUsers;
        dailyMap.set(row.day, day);
      }

      ga4.hasData = rows.length > 0;
      ga4.summary = { sessions, users, pageviews, engagedSessions };
      ga4.daily = [...dailyMap.values()].sort((a, b) =>
        a.date.localeCompare(b.date)
      );
      ga4.countries = sortCountries(
        [...countryMap.values()].map((country) => ({
          code: country.code,
          name: countryName(country.code),
          sessions: country.sessions,
          users: country.users,
          pageviews: country.pageviews,
          target: TARGET_COUNTRIES.includes(country.code)
        })),
        "sessions"
      ).slice(0, 25);
    }

    return sendSuccess(res, {
      site,
      range,
      targetCountries: TARGET_COUNTRIES,
      searchConsole,
      ga4
    });
  })
);

module.exports = router;
