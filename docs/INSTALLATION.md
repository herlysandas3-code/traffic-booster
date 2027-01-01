# Installation on cPanel (Phase 1 to Phase 6)

This guide targets Node.js 22, MySQL and cPanel Cron Jobs. Commands use these
placeholders:

| Placeholder | Meaning |
| --- | --- |
| `CPANEL_USER` | Your cPanel account username. |
| `YOUR-APP-DOMAIN` | Final HTTPS domain of the Traffic Booster app, for example `traffic.yourdomain.com`. |
| `DB_NAME` | Full MySQL database name shown by cPanel. |
| `DB_USER` | Full MySQL user name shown by cPanel. |

Do not put the application inside `public_html`. Use
`/home/CPANEL_USER/traffic-booster`.

## 1. Check the hosting environment

In cPanel, confirm these tools exist: **Setup Node.js App** (or **Application
Manager**), **MySQL Database Wizard**, **Cron Jobs**, **Terminal**, and
**SSL/TLS**.

In cPanel Terminal:

```bash
node -v
npm -v
mysql --version
pwd
```

Use Node.js 22 for the application. If the system `node` is older, select 22 in
Setup Node.js App and activate the virtual environment it shows.

## 2. Create the MySQL database

In **cPanel -> MySQL Database Wizard**:

1. Database name: `trafficbooster` (cPanel may prefix it, for example
   `cpuser_trafficbooster`).
2. Database user: `trafficadmin` (cPanel may prefix it).
3. Generate a strong password and save it in a password manager.
4. Grant **ALL PRIVILEGES** on the new database to the new user.

Use the complete names shown on the final cPanel confirmation screen.

## 3. Put the code on the server

### Option A: cPanel Git Version Control (recommended)

1. Push the code to the `traffic-booster` GitHub repository. See
   [DEPLOYMENT.md](DEPLOYMENT.md) for the local Git commands.
2. Open **cPanel -> Git Version Control -> Create**.
3. Clone URL: `https://github.com/herlysandas3-code/traffic-booster.git`
4. Repository path: `traffic-booster` (this becomes
   `/home/CPANEL_USER/traffic-booster`).
5. Complete the clone. If cPanel asks for credentials, use a GitHub fine-grained
   personal access token with read access to this private repository. Never put
   the token in a file in the project.

### Option B: SSH or Terminal

```bash
cd ~
git clone https://github.com/herlysandas3-code/traffic-booster.git traffic-booster
cd traffic-booster
```

For a private repository, Git asks for a GitHub username and token/password.
Use a token, not your account password. If Git is not available, upload the
project archive through cPanel File Manager, then extract it into
`/home/CPANEL_USER/traffic-booster`.

## 4. Create the cPanel Node.js application

Open **cPanel -> Setup Node.js App -> Create Application**:

| Field | Value |
| --- | --- |
| Node.js version | `22` |
| Application mode | `Production` |
| Application root | `traffic-booster` |
| Application URL | Choose the final HTTPS subdomain, for example `traffic.yourdomain.com` |
| Application startup file | `app.js` |

Click **Create**. If cPanel shows an "Enter to the virtual environment" command,
copy it. It usually looks like:

```bash
source /home/CPANEL_USER/nodevenv/traffic-booster/22/bin/activate
```

The dashboard domain is still a required decision. You may first use a
temporary subdomain to test, but Google OAuth must use the final HTTPS URL.

## 5. Install dependencies and build the dashboard

In cPanel Terminal:

```bash
source /home/CPANEL_USER/nodevenv/traffic-booster/22/bin/activate
cd /home/CPANEL_USER/traffic-booster
node -v
npm install
npm --prefix apps/dashboard install
npm run build:dashboard
```

`node -v` should report `v22.x`. The build must create
`apps/dashboard/out/index.html`. If the build fails, fix the reported error
before continuing.

If the hosting disk is tight, remove `apps/dashboard/node_modules` after a
successful build only if you will not rebuild on the server. Keep the root
`node_modules` because the API needs it.

## 6. Create the server environment file

Generate two independent secrets. The encryption key must be exactly 32 bytes:

```bash
cd /home/CPANEL_USER/traffic-booster
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Run the command once for `TOKEN_ENCRYPTION_KEY`. If a second secret is ever
needed for another service, generate it separately.

Create the file:

```bash
cp .env.example .env
chmod 600 .env
nano .env
```

Set at least:

```dotenv
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
LOG_LEVEL=info

APP_URL=https://traffic.yourdomain.com
DASHBOARD_URL=https://traffic.yourdomain.com

DB_HOST=localhost
DB_PORT=3306
DB_NAME=cpuser_trafficbooster
DB_USER=cpuser_trafficadmin
DB_PASSWORD=your-database-password
DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true

GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-client-secret
GOOGLE_REDIRECT_URI=https://traffic.yourdomain.com/api/integrations/blogger/callback

TOKEN_ENCRYPTION_KEY=your-32-byte-base64-key
AUTO_PUBLISH=false
DAILY_AI_BUDGET_USD=1
```

`APP_URL`, `DASHBOARD_URL`, and `GOOGLE_REDIRECT_URI` must use the same HTTPS
domain. Do not put a trailing slash on `APP_URL` or `DASHBOARD_URL`.

Back up `TOKEN_ENCRYPTION_KEY` in a password manager. If it changes, existing
Blogger tokens cannot be decrypted and you must reconnect Blogger.

## 7. Run migrations and create the admin

```bash
cd /home/CPANEL_USER/traffic-booster
npm run db:migrate
ADMIN_EMAIL="you@example.com" ADMIN_PASSWORD="use-a-long-unique-password" npm run admin:create
```

The password must be at least 12 characters. After the command succeeds, clear
the shell variable:

```bash
unset ADMIN_PASSWORD
```

The admin script does not print the password. Run it again with a new password
to reset an existing admin.

## 8. Restart and check the application

In **cPanel -> Setup Node.js App**, click **Restart** for the application, then
open `https://traffic.yourdomain.com`. In Terminal:

```bash
curl -sS https://traffic.yourdomain.com/api/health
```

Expected: JSON with `"success":true`, `"status":"operational"` and
`"database":"connected"`. If it returns `503`, the database details in `.env`
are wrong or MySQL is not reachable. Do not continue until health passes.

Sign in at `https://traffic.yourdomain.com` with the admin account. Register
`https://movieshubbdworld.blogspot.com/` when the dashboard asks for your
website.

## 9. Configure the cron worker

In cPanel Terminal, confirm the Node binary path:

```bash
ls -l /home/CPANEL_USER/nodevenv/traffic-booster/22/bin/node
```

Open **cPanel -> Cron Jobs -> Add New Cron Job**:

| Field | Value |
| --- | --- |
| Common settings | Every 5 minutes (`*/5 * * * *`) |
| Command | See below |

Replace `CPANEL_USER` with your real cPanel username:

```bash
cd /home/CPANEL_USER/traffic-booster && /home/CPANEL_USER/nodevenv/traffic-booster/22/bin/node src/workers/cron-worker.js >> /home/CPANEL_USER/traffic-booster/storage/logs/cron.log 2>&1
```

Do not copy the example path blindly. It must point to the Node.js 22 binary
for this application.

Test the worker manually before waiting for cron:

```bash
cd /home/CPANEL_USER/traffic-booster
npm run job:test
node src/workers/cron-worker.js
tail -n 20 storage/logs/cron.log
```

Or queue a job from the dashboard with **Queue test job**, wait up to five
minutes, then click **Refresh list**. Status should change from `Pending` to
`Completed`.

The cron worker uses a database row lock to claim each job. Two overlapping cron
runs cannot process the same job twice. Failed jobs retry after 5 minutes and
then 10 minutes, up to three attempts.

## 10. Connect Google OAuth

Follow [OAUTH_SETUP.md](OAUTH_SETUP.md). Blogger OAuth is optional for starting
the dashboard, but required for the first integration test. The same guide
covers the Phase 2 Search Console and GA4 connections.

## 11. Phase 1 acceptance checks

Mark each item only after checking it on the real server.

- [ ] Node.js 22 starts the app with no startup error.
- [ ] Dashboard loads over HTTPS.
- [ ] `GET /api/health` returns `success: true` and `database: connected`.
- [ ] `npm run db:migrate` applied `001_initial_schema.sql`.
- [ ] Admin login works and the session survives an app restart.
- [ ] `.env` is not readable through the web and is absent from Git.
- [ ] Website is registered in the dashboard.
- [ ] Blogger OAuth callback URL matches Google Cloud exactly.
- [ ] Blogger shows `Connected` with the correct blog ID.
- [ ] **Test connection** succeeds.
- [ ] Existing Blogger posts and theme are unchanged.
- [ ] Test job completes through the cron worker.
- [ ] Automatic publishing shows `Off`.

## 12. Phase 2 upgrade (existing Phase 1 install)

In cPanel Terminal, activate the app's Node.js environment and update:

```bash
source /home/CPANEL_USER/nodevenv/traffic-booster/22/bin/activate
cd /home/CPANEL_USER/traffic-booster
git pull --ff-only
npm --prefix apps/dashboard install
npm run build:dashboard
npm run db:migrate
cloudlinux-selector restart --json --interpreter nodejs --app-root traffic-booster
```

No new npm packages or `.env` values are needed for Phase 2. The migration
`002_google_integrations.sql` adds the new tables and columns. Rebuilding the
dashboard and restarting the app are required, because the server checks for
the dashboard files at startup.

Then follow [OAUTH_SETUP.md](OAUTH_SETUP.md) section 10 to enable the three
Google APIs, add the two new redirect URIs and the two read-only scopes, and
connect Search Console and Google Analytics 4 in the dashboard.

## 13. Phase 2 acceptance checks

Mark each item only after checking it on the real server.

- [ ] `npm run db:migrate` applied `002_google_integrations.sql`.
- [ ] `/api/health` reports `version: 1.1.0` and `phase: 2`.
- [ ] The dashboard shows **Phase 2** and the **Search & analytics**,
  **Google integrations** and **Content inventory** sections.
- [ ] Google Cloud has the Search Console API, Analytics Data API and Analytics
  Admin API enabled, plus both new redirect URIs and both read-only scopes.
- [ ] Search Console shows **Connected** with the matching property URL, and
  **Test connection** succeeds.
- [ ] Google Analytics 4 shows **Connected** with the matching property name,
  and **Test connection** succeeds.
- [ ] **Sync now** queues a sync job; after the cron worker runs, the job is
  `Completed` and the country table shows data.
- [ ] **Import existing posts** queues an import job; the imported post count
  matches the Blogger post list (read-only, no blog change).
- [ ] Changing the period (7, 28, 90 days) updates the report.
- [ ] Existing Blogger posts and theme are unchanged.
- [ ] Automatic publishing still shows `Off`.

## 14. Phase 3 upgrade (existing Phase 2 install)

In cPanel Terminal, activate the app's Node.js environment and update:

```bash
source /home/CPANEL_USER/nodevenv/traffic-booster/22/bin/activate
cd /home/CPANEL_USER/traffic-booster
git pull --ff-only
npm --prefix apps/dashboard install
npm run build:dashboard
npm run db:migrate
cloudlinux-selector restart --json --interpreter nodejs --app-root traffic-booster
```

No new npm packages, `.env` values, Google APIs, scopes or redirect URIs are
needed for Phase 3. The migration `003_research_engine.sql` adds:

- `search_console_queries` for daily query, page and country rows.
- `keyword_opportunities` for scored keyword opportunities.
- `competitors` and `competitor_posts` for public competitor post lists.

The existing cron command and the existing Search Console connection stay the
same. The cron worker now also queues one keyword analysis per day for each
site with Search Console connected.

Back up the database before the migration if the database is large.

## 15. Phase 3 acceptance checks

Mark each item only after checking it on the real server.

- [ ] `npm run db:migrate` applied `003_research_engine.sql`.
- [ ] `/api/health` reports `version: 1.2.0` and `phase: 3`.
- [ ] The dashboard shows **Phase 3** and the sections **Keyword
  opportunities**, **Topic clusters & markets** and **Competitors**.
- [ ] Click **Sync now** on Search Console, wait for the cron worker, and
  confirm the Search Console card and Keyword opportunities summary show a
  non-zero **Keywords indexed** value.
- [ ] Click **Run analysis**, wait for the cron worker, and confirm the job
  `research.analyze` is `Completed` and the opportunity table shows rows.
- [ ] Filters for type, country and status change the opportunity table.
- [ ] **Plan** and **Ignore** change the row status; run the analysis again
  and confirm the planned and ignored rows keep their status.
- [ ] Topic clusters and the market table show data for at least one query.
- [ ] Add a competitor domain; after the cron worker runs, the job
  `competitors.fetch` is `Completed` and the competitor row shows public posts
  and shared keywords or gap topics.
- [ ] **Remove** deletes the competitor and its stored posts.
- [ ] Existing Blogger posts and theme are unchanged.
- [ ] Automatic publishing still shows `Off`.

## 16. Phase 4 upgrade (existing Phase 3 install)

In cPanel Terminal, activate the app's Node.js environment and update:

```bash
source /home/CPANEL_USER/nodevenv/traffic-booster/22/bin/activate
cd /home/CPANEL_USER/traffic-booster
git pull --ff-only
npm --prefix apps/dashboard install
npm run build:dashboard
npm run db:migrate
cloudlinux-selector restart --json --interpreter nodejs --app-root traffic-booster
```

Phase 4 adds AI article drafts. No new npm package, Google API, scope or
redirect URI is needed. The migration `004_ai_content.sql` adds:

- New columns on `articles` for the source opportunity, keyword, model,
  word count, editorial checks and cost.
- `ai_usage` for one row per AI call. It powers the daily USD budget limit.

Add these values to `.env` in the app folder (never commit `.env`):

```bash
AI_API_KEY=YOUR_AI_PROVIDER_API_KEY
AI_API_BASE_URL=https://ark.ap-southeast.bytepluses.com/api/v3
AI_MODEL=YOUR_MODEL_ID
AI_INPUT_PRICE_PER_MTOK=0.5
AI_OUTPUT_PRICE_PER_MTOK=2.5
DAILY_AI_BUDGET_USD=1
```

- `AI_API_BASE_URL` is an OpenAI-compatible chat completions base URL. The
  default works with BytePlus ModelArk (region `ap-southeast-1`).
- `AI_MODEL` is the model ID from the provider console. Copy it exactly.
- The two price values are USD per million tokens from the provider pricing
  page. The app uses them only to estimate each draft cost and to enforce
  `DAILY_AI_BUDGET_USD`. They are not billing.
- `DAILY_AI_BUDGET_USD=0` disables AI drafts. If `AI_API_KEY` or `AI_MODEL`
  is empty, the app still starts and the dashboard says AI is not configured.

Restart the app after you change `.env`. Then click **Draft** on a keyword
opportunity in **Keyword opportunities**. The cron worker runs the job within
five minutes and saves the draft in **AI drafts**. Nothing is sent to Blogger.

Back up the database before the migration.

## 17. Phase 4 acceptance checks

Mark each item only after checking it on the real server.

- [ ] `npm run db:migrate` applied `004_ai_content.sql`.
- [ ] `/api/health` reports `version: 1.3.0` and `phase: 4`.
- [ ] The dashboard shows **Phase 4**, the **AI drafts** section and the
  **Draft** button on opportunity rows.
- [ ] With `AI_API_KEY` and `AI_MODEL` set, the AI drafts panel shows the
  provider, model and daily budget (not the "not configured" notice).
- [ ] With a missing key or model, the app still starts and the panel shows
  **AI content is not configured yet**.
- [ ] Click **Draft** on one opportunity. After the cron worker runs, the
  `content.generate` job is `Completed` and one draft row appears.
- [ ] **Open** shows the title, meta description, check list and article text.
- [ ] Drafts, spent today and remaining budget update after the draft.
- [ ] When spent today reaches `DAILY_AI_BUDGET_USD`, a new **Draft** click is
  refused with a budget message.
- [ ] **Approve**, **Reject** and **Delete** update the local draft only.
- [ ] Existing Blogger posts and theme are unchanged.
- [ ] Automatic publishing still shows `Off`.

## 18. Phase 5 upgrade (existing Phase 4 install)

In cPanel Terminal, activate the app's Node.js environment and update:

```bash
source /home/CPANEL_USER/nodevenv/traffic-booster/22/bin/activate
cd /home/CPANEL_USER/traffic-booster
git pull --ff-only
npm --prefix apps/dashboard install
npm run build:dashboard
npm run db:migrate
cloudlinux-selector restart --json --interpreter nodejs --app-root traffic-booster
```

Phase 5 adds manual publishing to Blogger. No new npm package, Google API,
scope, redirect URI or cron command is needed. The migration
`005_blogger_publishing.sql` adds:

- Publish state columns on `articles` (status, error, override flag, request
  details, attempts) and a `labels` column for Blogger labels.
- `publish_log` for one row per publish attempt.

Add this value to `.env` in the app folder (never commit `.env`):

```bash
AUTO_PUBLISH=false
PUBLISHING_ENABLED=true
```

- `PUBLISHING_ENABLED=false` keeps the Publish button off. The app still runs
  and drafts stay local.
- `PUBLISHING_ENABLED=true` turns on manual publishing only. Automatic
  publishing is never available, and `AUTO_PUBLISH` stays `false`.
- Publishing also needs a connected Blogger account that matches the
  registered website, and an approved draft with the rights confirmation.

Restart the app after you change `.env`. Then approve a draft in **AI drafts**
and click **Publish**. The cron worker runs the `blogger.publish` job within
five minutes and creates one live post on Blogger. A draft with failed checks
needs a short written override reason first.

Back up the database before the migration.

## 19. Phase 5 acceptance checks

Mark each item only after checking it on the real server.

- [ ] `npm run db:migrate` applied `005_blogger_publishing.sql`.
- [ ] `/api/health` reports `version: 1.4.0`, `phase: 5` and
  `publishing.mode: "manual"`.
- [ ] With `PUBLISHING_ENABLED=false`, the AI drafts panel shows **Publishing
  to Blogger is off** and no Publish button appears.
- [ ] With `PUBLISHING_ENABLED=true`, an approved draft shows **Publish**.
- [ ] A draft that is not approved has no Publish button. A direct API call
  returns `NOT_APPROVED`.
- [ ] A draft with failed checks needs a written override reason (10+
  characters) before publishing.
- [ ] Click **Publish** on one good draft and confirm. After the cron worker
  runs, the `blogger.publish` job is `Completed` and the post is live on
  Blogger at the stored URL.
- [ ] The draft shows **Published** with a **View live post** link. Its keyword
  opportunity is marked `done`.
- [ ] The new post appears in **Existing content** after refresh, and in
  `publish_log`.
- [ ] Clicking Publish again on the same draft is refused (`ALREADY_PUBLISHED`).
- [ ] Other Blogger posts and the theme are unchanged.
- [ ] Automatic publishing still shows `Off`.

## 20. Phase 6 upgrade (existing Phase 5 install)

In cPanel Terminal, activate the app's Node.js environment and update:

```bash
source /home/CPANEL_USER/nodevenv/traffic-booster/22/bin/activate
cd /home/CPANEL_USER/traffic-booster
git pull --ff-only
npm --prefix apps/dashboard install
npm run build:dashboard
npm run db:migrate
cloudlinux-selector restart --json --interpreter nodejs --app-root traffic-booster
```

Phase 6 adds manual social distribution. No new npm package, Google API,
scope, redirect URI or cron command is needed. The migration
`006_social_distribution.sql` adds the `social_shares` table.

Add these values to `.env` in the app folder (never commit `.env`):

```bash
SOCIAL_SHARE_ENABLED=false
SOCIAL_DAILY_LIMIT=3
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
X_API_KEY=
X_API_SECRET=
X_ACCESS_TOKEN=
X_ACCESS_SECRET=
FACEBOOK_PAGE_ID=
FACEBOOK_PAGE_ACCESS_TOKEN=
```

- Leave a channel's keys empty to keep it unconfigured. Fill only the channel
  you control.
- `TELEGRAM_CHAT_ID` is the channel username (for example `@yourchannel`) or
  numeric chat ID. The bot must be an admin of the channel.
- X needs the API key, API secret, access token and access secret of the X
  account (user context, write permission).
- Facebook needs a Page ID and a Page access token with posting permission.
- `SOCIAL_SHARE_ENABLED=false` keeps sharing off. Set it to `true` to allow
  the manual Share buttons. Automatic sharing is never available.
- `SOCIAL_DAILY_LIMIT` caps sent shares per channel per UTC day. `0` disables
  sharing.

Restart the app after you change `.env`. Then open **Social distribution**,
use **Test connection** (read-only, creates no post), pick one live post and
click **Share**. The cron worker sends one message with the post title and link
within five minutes.

Back up the database before the migration.

## 21. Phase 6 acceptance checks

Mark each item only after checking it on the real server.

- [ ] `npm run db:migrate` applied `006_social_distribution.sql`.
- [ ] `/api/health` reports `version: 1.5.0`, `phase: 6` and
  `social.mode: "manual"`, `social.autoShare: false`.
- [ ] With `SOCIAL_SHARE_ENABLED=false`, the **Social distribution** panel says
  sharing is off and no Share button appears.
- [ ] Each channel row shows Configured or Not configured. A missing channel
  cannot be used.
- [ ] **Test connection** on a configured channel succeeds and creates no post.
- [ ] Click **Share** on one live post for one channel and confirm. After the
  cron worker runs, the `social.share` job is `Completed` and the post appears
  on the channel.
- [ ] The share row shows `Sent`, its time, and a **View post** link when the
  channel returns a URL.
- [ ] The same post shows **Shared** for that channel and cannot be shared
  again (`ALREADY_SHARED` by direct API call).
- [ ] When the channel reaches `SOCIAL_DAILY_LIMIT`, a new share is refused.
- [ ] A failed channel key marks the share `Failed` and shows the error. No
  other post or issue is affected.
- [ ] Nothing is shared automatically. New posts stay unshared until a human
  clicks Share.
- [ ] Automatic publishing still shows `Off`.
- [ ] Existing Blogger posts and theme are unchanged.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| App will not start | cPanel Node.js app error log; often missing `.env` value or invalid `TOKEN_ENCRYPTION_KEY`. |
| Health returns `503` | Database name/user/password, MySQL user privileges, and whether the Node app was restarted after `.env` changes. For MySQL 8, check `DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true` (localhost only) and read the app log for `caching_sha2_password`. |
| Dashboard shows 503 text | `npm run build:dashboard` did not create `apps/dashboard/out/index.html`. |
| Sign-in fails | Re-run the admin create command; check for typo in email. |
| Login says too many attempts | Wait 15 minutes or restart after fixing the issue; the limiter is per IP. |
| Connect button says OAuth is not configured | Add Google client ID and secret, then restart the app. |
| Cron job does nothing | Use the absolute Node 22 path in the cron command and check `storage/logs/cron.log`. |
| OAuth redirect URI error | The URI in `.env` and Google Cloud must match character for character, including `https://` and no trailing slash. For Search Console and GA4, `APP_URL` builds the callback URLs, so it must be the real HTTPS dashboard domain. |
| Search Console or GA4 says no matching property | No property under that Google account matches the registered website URL. | Add the site to Search Console, or install the GA4 tag with the website URL, then connect again. |
| Sync job completes but the report is empty | The property has no rows in the last 90 days, or the cron worker has not run yet. | Check the property in Google, run `node src/workers/cron-worker.js` manually once, then refresh the report. |
| Google connect fails with `oauth_failed` | One of the three Google APIs is disabled, a redirect URI is missing, or the scope is not allowed on the consent screen. | Complete section 10 of [OAUTH_SETUP.md](OAUTH_SETUP.md), then retry. |
| Keyword opportunities stay empty after analysis | No query rows stored, or the analysis job has not run yet. | Click **Sync now** on Search Console, run `node src/workers/cron-worker.js` manually once, then click **Run analysis** and refresh. Query rows need at least 5 impressions and 28 days of stored data. |
| `Run analysis` says Search Console is not connected | Keyword research reads stored Search Console query rows only. | Connect Search Console in **Google integrations** first. |
| Content gap type never appears | No posts imported yet, so the engine cannot compare queries with your content. | Click **Import existing posts** in **Content inventory**, wait for the cron worker, then run the analysis again. |
| Competitor fetch job fails | The domain returned no Blogger feed, WordPress REST list, RSS feed or sitemap, or it timed out. | Check the domain in a browser, confirm it publishes one of those public post lists, then click **Fetch now**. The error text is shown on the competitor row. |
| Draft click says AI is not configured | `AI_API_KEY` or `AI_MODEL` is empty in `.env`, or the app was not restarted. | Set both values in `/home/CPANEL_USER/traffic-booster/.env`, then restart the Node app. |
| `content.generate` job fails | The AI provider returned an error, the model ID is wrong, the key has no credit, or the daily budget is reached. | Open the job error text in **Job queue**. Check the key and model ID in the provider console, and check `DAILY_AI_BUDGET_USD` and spent today in **AI drafts**. |
| Draft click says the daily AI budget is reached | Spent today plus one draft estimate is above `DAILY_AI_BUDGET_USD`. | Wait for the next UTC day or raise `DAILY_AI_BUDGET_USD` in `.env` and restart. |
| A draft check fails | The automated rule found a weak point, for example under 600 words, a missing keyword in the title, or a repeated title. | Open the draft and read the check detail. Reject it and click Draft on the opportunity again, or edit the draft by hand. A human must always confirm accuracy and rights. |
| Draft preview shows raw tags | The AI response did not use the allowed HTML tags. | Reject the draft. The preview shows the stored HTML text; no content is published. |
| Publish button is missing or publishing is disabled | `PUBLISHING_ENABLED` is not `true` in `.env`, or the app was not restarted. | Set `PUBLISHING_ENABLED=true` in `/home/CPANEL_USER/traffic-booster/.env`, then restart the Node app. |
| Publish says the draft failed checks | Not all editorial checks passed. | Fix the draft and generate again, or click Publish and write a short override reason (10+ characters) in the prompt. |
| `blogger.publish` job fails | The Blogger token expired or was revoked, Blogger API is disabled, or the blog ID does not match. | Read the job error in **Job queue**. Reconnect Blogger in **Blogger connection**, check the post count in Blogger, then publish again only if no post was created. |
| Publish says the blog does not match | The connected Blogger blog ID differs from the registered website. | Reconnect Blogger with the Google account that owns the registered blog. |
| Share buttons are missing or sharing is disabled | `SOCIAL_SHARE_ENABLED` is not `true` in `.env`, or the app was not restarted. | Set `SOCIAL_SHARE_ENABLED=true` in `/home/CPANEL_USER/traffic-booster/.env`, then restart the Node app. |
| A channel says Not configured | Its keys are empty or wrong in `.env`, or the app was not restarted. | Fill the channel keys shown on the channel row, then restart the Node app. |
| `social.share` job fails | The channel key is wrong or revoked, the bot is not a channel admin, the Facebook Page token is missing permission, or the daily limit was reached. | Read the job error in **Job queue** and the error on the share row. Fix the key or limit, then click **Retry**. Check the channel before retrying to avoid a duplicate post. |
