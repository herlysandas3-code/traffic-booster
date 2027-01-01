# Traffic Booster

Organic growth system for a Blogger website. Phase 1 built the foundation:
an admin dashboard, a MySQL schema, encrypted Google OAuth and a cPanel cron
worker. Phase 2 added read-only Google Search Console and Google Analytics 4
reports, an existing Blogger post inventory and country-level reporting.
Phase 3 adds a keyword research engine: scored keyword opportunities, topic
clusters, market gaps and competitor topic research. Phase 4 adds AI content
production: original article drafts from keyword opportunities, with editorial
checks, duplicate checks, a human rights review and a daily AI budget limit.
Phase 5 adds manual publishing to Blogger: one approved draft, a human rights
confirmation, a check override with a written reason when needed, and a click
on Publish. Phase 6 adds manual social distribution: connect a Telegram
channel, an X account or a Facebook Page in `.env`, then click Share on one
live post.

**Automatic publishing is off.** Publishing to Blogger is manual only. Google
reports stay read-only. AI drafts stay in the local database until a human
publishes them. Traffic Booster never edits or deletes an existing Blogger
post.

- Express 5 API with security headers, request logging and API rate limits.
- MySQL schema and repeatable migration runner.
- Admin login with scrypt password hashes and MySQL-backed sessions.
- Website registration for `movieshubbdworld.blogspot.com`.
- Blogger OAuth 2.0 connection, one-time state check and encrypted tokens
  (AES-256-GCM).
- Read-only Blogger connection test.
- Database-backed job queue with `system.noop` test jobs, retries and stale-job
  recovery.
- cPanel cron worker entry point.
- Next.js static dashboard served by Express: sign-in, overview, Blogger
  connection, job queue and safety limits.
- Google Search Console OAuth (read-only) with property matching, connection
  test and daily country-level clicks, impressions, CTR and position sync.
- Google Analytics 4 OAuth (read-only) with property matching by web stream
  URL, connection test and daily country-level sessions, users and pageviews.
- Existing Blogger content import: post titles, URLs, status, labels and dates
  (read-only, post bodies are not fetched).
- Country-level reporting in the dashboard for the US, UK, CA and AU target
  markets plus other countries, over 7, 28 or 90 days.
- Daily automatic refresh of connected Google data through the cron worker.
- Keyword research from real Search Console queries (last 28 days): daily
  rows per query, page and country, stored read-only.
- Opportunity scoring with visible rules: striking distance (rank 4-20),
  low CTR (top 3 with weak CTR), content gap (impressions with no matching
  post) and market gap (weak visibility in US, UK, CA or AU).
- Topic clusters from post labels or the most shared query word.
- Competitor research from public post lists only (Blogger feed, WordPress
  REST list, RSS feed or sitemap) with shared keywords and competitor-only
  topics that match your content gaps.
- Opportunity workflow status: new, planned, ignored or done. Status survives
  later analysis runs.
- AI article drafts from one keyword opportunity, written through an
  OpenAI-compatible chat completions API (BytePlus ModelArk by default).
- Daily AI budget limit (`DAILY_AI_BUDGET_USD`) checked before every call.
  Cost per draft is estimated from token usage and your configured prices.
- Automated draft checks: word count, heading structure, title and keyword,
  meta description, keyword coverage, duplicate title or repeated passages,
  and placeholder or AI wording. Quality score is 0-100.
- Local draft workflow: draft, approved or rejected, plus a human rights
  confirmation. Deleting or approving a draft never touches Blogger.
- Manual Blogger publishing: an approved draft goes live only after you click
  **Publish** and confirm. One job attempt per draft, and a draft can be
  published once.
- Publishing guards: published only when `PUBLISHING_ENABLED=true`, Blogger is
  connected to the registered blog, the draft is approved with rights
  confirmed, and every editorial check passed or a written override reason was
  given.
- Publish history in `publish_log`, remote post ID and URL stored locally, and
  new posts added to the local post inventory.
- Manual social distribution: one live Blogger post is shared to one connected
  channel (Telegram channel, X or Facebook Page) only after you click Share
  and confirm. The message is the post title plus link. One post is shared at
  most once per channel, within `SOCIAL_DAILY_LIMIT` per channel per UTC day.
- Share history in `social_shares`, remote post ID and URL stored locally, and
  read-only channel connection tests. No automatic or scheduled sharing.

Later phases add Adsterra reporting and autonomous optimization.

## Requirements

- Node.js 22 (Node.js Selector / Application Manager on cPanel).
- MySQL 8 or MariaDB 10.4+.
- cPanel Cron Jobs.
- A Google Cloud project with Blogger API v3 enabled.
- HTTPS for the final dashboard domain.
- The website added to Google Search Console (for search data).
- Google Analytics 4 installed on the website (for traffic data).

## Quick start (server or local machine)

```bash
cp .env.example .env
# Edit .env: APP_URL, database settings, Google OAuth, TOKEN_ENCRYPTION_KEY

npm install
npm --prefix apps/dashboard install
npm run build:dashboard
npm run db:migrate
ADMIN_EMAIL="you@example.com" ADMIN_PASSWORD="a-long-unique-password" npm run admin:create
npm start
```

Open `http://localhost:3000` in local development, or `APP_URL` in production.
Generate the token key with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

`.env.example` is safe to commit. A real `.env` must never be committed.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm start` | Start the Express API and dashboard server. |
| `npm run dev` | Start with Node file watching. |
| `npm run build:dashboard` | Build the static Next.js dashboard into `apps/dashboard/out`. |
| `npm run db:migrate` | Apply pending SQL migrations. |
| `npm run admin:create` | Create an admin or reset an admin password. |
| `npm run job:test` | Queue one safe `system.noop` job. |

Run the cron worker manually with:

```bash
node src/workers/cron-worker.js
```

## Project structure

```text
traffic-booster/
├── app.js                         Express app and server entry point
├── package.json
├── .env.example
├── apps/dashboard/                Next.js static dashboard (TypeScript)
│   ├── public/logo.svg
│   └── src/
│       ├── app/                   layout, login, dashboard, global CSS
│       ├── components/            BrandMark, LoginView
│       └── lib/                   API client and shared types
├── src/
│   ├── config/                    validated env and MySQL pool
│   ├── database/migrations/       SQL schema
│   ├── middleware/                auth, rate limits, error handling
│   ├── routes/                    health, auth, sites, integrations, google, analytics, research, content, jobs, overview
│   ├── services/
│   │   ├── ai/                    OpenAI-compatible client and draft service
│   │   ├── blogger/               OAuth client, URL matching, manual publish service
│   │   ├── google/                OAuth, Search Console and GA4 clients, sync service
│   │   ├── research/              keyword rules, analysis service, competitor fetch
│   │   ├── encryption.service.js  AES-256-GCM token encryption
│   │   ├── password.service.js    scrypt hashing and verification
│   │   └── session.service.js     MySQL sessions and cookies
│   ├── jobs/                      queue and processors
│   ├── workers/cron-worker.js     cPanel cron entry point
│   └── utils/                     logger, response helpers, country codes
├── scripts/                       migrate, create admin, queue test job
├── docs/                          installation, OAuth, deployment guides
└── storage/                       logs and temporary files (ignored)
```

## API summary

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | No | App and database health. |
| `POST` | `/api/auth/login` | No | Sign in and set the session cookie. |
| `POST` | `/api/auth/logout` | Cookie | End the session. |
| `GET` | `/api/auth/me` | Yes | Current admin. |
| `GET` | `/api/sites` | Yes | Registered websites. |
| `POST` | `/api/sites` | Yes | Register a website. |
| `GET` | `/api/overview` | Yes | Dashboard data. |
| `GET` | `/api/integrations` | Yes | Safe integration status (no tokens). |
| `GET` | `/api/integrations/blogger/connect` | Yes | Start Blogger OAuth. |
| `GET` | `/api/integrations/blogger/callback` | Session + state | Finish Blogger OAuth. |
| `POST` | `/api/integrations/blogger/test` | Yes | Read-only Blogger access check. |
| `POST` | `/api/integrations/blogger/import` | Yes | Queue read-only import of existing Blogger posts. |
| `GET` | `/api/integrations/search-console/connect` | Yes | Start Search Console OAuth. |
| `GET` | `/api/integrations/search-console/callback` | Session + state | Finish Search Console OAuth. |
| `POST` | `/api/integrations/search-console/test` | Yes | Read-only Search Console access check. |
| `POST` | `/api/integrations/search-console/sync` | Yes | Queue a Search Console sync job. |
| `GET` | `/api/integrations/ga4/connect` | Yes | Start Google Analytics 4 OAuth. |
| `GET` | `/api/integrations/ga4/callback` | Session + state | Finish Google Analytics 4 OAuth. |
| `POST` | `/api/integrations/ga4/test` | Yes | Read-only GA4 access check. |
| `POST` | `/api/integrations/ga4/sync` | Yes | Queue a GA4 sync job. |
| `GET` | `/api/analytics/report` | Yes | Country-level Search Console and GA4 report. |
| `GET` | `/api/research/report` | Yes | Keyword opportunities, clusters, markets and competitors. |
| `POST` | `/api/research/analyze` | Yes | Queue a keyword research analysis job. |
| `PATCH` | `/api/research/opportunities/:id` | Yes | Set status: new, planned, ignored or done. |
| `POST` | `/api/research/competitors` | Yes | Add a competitor domain and queue a public post fetch. |
| `POST` | `/api/research/competitors/:id/fetch` | Yes | Queue a fresh public post fetch. |
| `DELETE` | `/api/research/competitors/:id` | Yes | Remove a competitor and its stored public posts. |
| `GET` | `/api/content/drafts` | Yes | AI draft list with daily budget and usage. |
| `GET` | `/api/content/drafts/:id` | Yes | One draft with full text and checks. |
| `POST` | `/api/content/generate` | Yes | Queue an AI draft for one opportunity. |
| `PATCH` | `/api/content/drafts/:id` | Yes | Set draft status: draft, approved or rejected. |
| `DELETE` | `/api/content/drafts/:id` | Yes | Delete a local draft. |
| `POST` | `/api/content/drafts/:id/publish` | Yes | Queue manual publishing of one approved draft to Blogger. |
| `GET` | `/api/jobs` | Yes | Recent automation jobs. |
| `GET` | `/api/social/report` | Yes | Connected social channels, live posts, share history and limits. |
| `POST` | `/api/social/channels/:channel/test` | Yes | Read-only connection test for telegram, x or facebook. |
| `POST` | `/api/social/shares` | Yes | Queue one manual share of one live post to one channel. |
| `POST` | `/api/jobs/test` | Yes | Queue a safe test job. |

## Safety rules built into Phase 6

- Automatic publishing is off. The only code path that creates a Blogger post
  is the manual `blogger.publish` job, after a human approves a draft and
  clicks Publish. No code path edits or deletes a Blogger post.
- `PUBLISHING_ENABLED=false` turns publishing off completely.
- A draft is published at most once. One attempt only, no automatic retry, and
  the post ID is stored before the job completes.
- A draft needs approval with a rights confirmation before publishing. Failed
  editorial checks need an explicit override with a written reason.
- Publishing requires a connected Blogger account that matches the registered
  website.
- Google scopes are read-only for data: `blogger` (used for the read-only
  import, connection test and the single manual publish call),
  `webmasters.readonly` and `analytics.readonly`. Sync jobs only read reports
  and write local tables.
- No paid traffic, traffic exchanges, click incentives or artificial ad activity.
- OAuth tokens are encrypted with AES-256-GCM before storage.
- OAuth state is random, stored hashed, expires in 10 minutes and works once.
- Session cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` in production.
- Login attempts are rate limited.
- The dashboard never receives OAuth tokens.
- `AUTO_PUBLISH` stays false and is not used to publish. The app always
  reports automatic publishing as off.
- Keyword research only reads stored Search Console query rows. No new Google
  scopes, APIs or redirect URIs are needed.
- Competitor research fetches only public post lists (Blogger JSON feed,
  WordPress REST list, RSS feed or sitemap) with a short timeout and a size
  limit. It never logs in, scrapes search results or changes another site.
- Keyword scores come from visible rules in
  `src/services/research/keyword-rules.js`, not from AI.
- Opportunity status changes are local to the Traffic Booster database.
- AI is called only when you click **Draft** on one opportunity. One job
  writes one draft. No automatic mass generation, no retry on an AI call.
- Before each AI call the app checks `DAILY_AI_BUDGET_USD` against today's
  recorded spend in `ai_usage`. When the limit is reached, the call stops.
- The AI API key stays on the server in `.env`. It is never sent to the
  dashboard, logged or stored in the database.
- AI drafts are saved in the local `articles` table as drafts only. Draft
  HTML is cleaned of scripts, frames, forms and event handlers before storage.
  Nothing is sent to Blogger until a human publishes it.
- Each publish attempt writes a row to `publish_log` with the result, post ID
  and override reason.
- A draft needs a human rights and accuracy confirmation before approval.
  Approval is a local state only.
- Social sharing is manual only. The only code path that posts to a social
  channel is the `social.share` job, after a human clicks Share on one live
  post. No automatic, scheduled or bulk sharing exists.
- `SOCIAL_SHARE_ENABLED=false` turns social sharing off completely.
- One post is shared at most once per channel. One job attempt only, no
  automatic retry, and `SOCIAL_DAILY_LIMIT` caps sent shares per channel per
  UTC day.
- Only live Blogger posts with a public URL can be shared. The message comes
  from the post title and link, not from AI.
- Social credentials stay on the server in `.env`. They are never sent to the
  dashboard, logged or stored in the database.
- Channel connection tests are read-only and create no post.

## Setup guides

1. [docs/INSTALLATION.md](docs/INSTALLATION.md) - cPanel, MySQL, cron and first checks.
2. [docs/OAUTH_SETUP.md](docs/OAUTH_SETUP.md) - Google Cloud and Blogger connection.
3. [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) - deploy, update, rollback and go-live checks.

## How opportunity scores work

Scores are 0-100 and use only stored Search Console metrics for the last 28
days. They are estimates to sort work, not Google data.

| Type | Rule | Main score parts |
| --- | --- | --- |
| `striking_distance` | Rank 4-20 and at least 20 impressions | Impressions (log scale) 45, closeness to top 3 up to 35, target country 12, content gap 8. |
| `low_ctr` | Rank 1-3, at least 50 impressions, CTR below 60% of the expected CTR for that position | CTR shortfall 70, impressions 20, target country 10. |
| `content_gap` | At least 10 impressions and no imported post matches the query words | Impressions 50, rank 12-30, target country 10, competitor coverage 8. |
| `market_gap` | Target country (US, GB, CA, AU), at least 10 impressions, rank worse than 10 | Impressions 40, rank distance 30, target market 20, content gap 10. |

Expected CTR by position: 28%, 15%, 10%, 7%, 5%, 4%, 3.5%, 3%, 2.8%, 2.5%
for positions 1-10. Intent is a simple keyword rule (informational,
commercial, transactional, navigational or unknown). A query matches an
existing post when the ranking page is an imported post URL, or all query
words appear in a post title, labels or URL words.

## How AI drafts work

1. Click **Draft** on a keyword opportunity in the dashboard.
2. The job `content.generate` is queued with one attempt only.
3. The cron worker checks the daily AI budget, builds a prompt from the
   keyword, intent, cluster, related keywords and your existing post titles,
   then calls the OpenAI-compatible endpoint.
4. The response is cleaned, checked and saved as one row in `articles`
   (`status: draft`, `rights_verified: 0`). The token cost goes to `ai_usage`.
5. Open the draft, read the checks and the text. Approve only after you
   confirm accuracy and rights, or reject or delete it.
6. Approved drafts show **Publish** in **AI drafts**. Click it to send one
   live Blogger post. If a check failed, you must type a short override
   reason first. Nothing is published without this click.

The checks are simple rules: 600-3500 words, at least 2 H2 headings, a title
of 20-120 characters with keyword words, a meta description of 50-160
characters, at least 80% keyword word coverage, no repeated title or repeated
8-word passage from earlier drafts, and no placeholder or AI wording. Quality
score = passed checks / all checks × 100. A failed check is a warning for the
human reviewer, not a publishing gate.

Cost is an estimate: `(input tokens × AI_INPUT_PRICE_PER_MTOK + output tokens
× AI_OUTPUT_PRICE_PER_MTOK) / 1,000,000`. Set both price values from your
provider pricing page. The budget guard adds a safety estimate for the next
draft before each call.

## How social sharing works

1. Add the channel keys to `.env` and set `SOCIAL_SHARE_ENABLED=true`, then
   restart the app. A channel with empty keys stays unconfigured.
2. Open **Social distribution**, test the channel, pick one live post and click
   **Share**. Confirm the prompt.
3. The job `social.share` is queued with one attempt only. The cron worker
   sends one message with the post title and link.
4. The share row in `social_shares` becomes `sent` with the remote post ID and
   URL, or `failed` with the error text. A failed share can be retried once
   you fix the cause; a sent share cannot be sent again.

The supported channels are a Telegram channel (bot token and chat ID), X
(OAuth 1.0a user keys) and a Facebook Page (Page ID and Page access token).

## Important limits

Phase 6 does not promise rankings, traffic, CPM or revenue. It shows real
read-only data from Google Search Console and GA4 when those accounts are
connected. Competitor data is limited to public post lists, so it shows topic
overlap, not competitor traffic or rankings. Google requires an exact redirect
URI match, so `APP_URL` in `.env` must equal the dashboard HTTPS domain. AI
drafts are unverified text: facts, dates and claims need a human check before
any use. Cost totals are local estimates from token usage and your configured
prices, not provider invoices. Draft text stays in this database until a human
publishes it to Blogger. Published posts are live on your blog: review them in
Blogger after publishing.
