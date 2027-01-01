# Deployment and update guide

## Decision still required: dashboard domain

Google OAuth needs a final HTTPS URL. Choose a subdomain that is separate from
the Blogger site. Examples: `traffic.yourdomain.com` or
`app.yourdomain.com`. The hosting account must allow that subdomain and issue
an SSL certificate for it.

After choosing, use the same value in three places:

1. cPanel **Setup Node.js App -> Application URL**.
2. `.env`: `APP_URL`, `DASHBOARD_URL`, and `GOOGLE_REDIRECT_URI`.
3. Google Cloud **Authorized redirect URIs**:
   `https://YOUR-APP-DOMAIN/api/integrations/blogger/callback`.

## Publish the code to GitHub

The GitHub repository `herlysandas3-code/traffic-booster` is the source of
truth. Check `git status` before staging. Never add `.env`.

On your computer or in the workspace:

```bash
git status
git add .
git commit -m "Implement Traffic Booster Phase 1 foundation"
git push origin main
```

If the remote branch is not `main`, push the current branch and merge it into
`main` through a pull request.

## First deployment on cPanel

Follow [INSTALLATION.md](INSTALLATION.md) in order:

1. Create the MySQL database and user.
2. Clone the repository into `~/traffic-booster` (not `public_html`).
3. Create the Node.js 22 application with startup file `app.js`.
4. Activate the Node virtual environment.
5. Run `npm install`, `npm --prefix apps/dashboard install`, and
   `npm run build:dashboard`.
6. Create `.env` with production values and `chmod 600 .env`.
7. Run `npm run db:migrate`.
8. Create the admin.
9. Restart the app and check `/api/health`.
10. Add the cron job.
11. Configure Google OAuth using [OAUTH_SETUP.md](OAUTH_SETUP.md).

## Updating an existing deployment

A push to GitHub does not change the server by itself. The server must pull
the code, install dependencies, rebuild the dashboard, run database migrations
and restart the app.

One command in cPanel Terminal does all of these steps:

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/herlysandas3-code/traffic-booster/main/scripts/update-cpanel.sh)
```

It is safe to run again. It keeps `.env` and the database, adds missing `.env`
key names with empty or default values, and prints the health check.

The same steps by hand:

```bash
source /home/CPANEL_USER/nodevenv/traffic-booster/22/bin/activate
cd /home/CPANEL_USER/traffic-booster
git pull --ff-only
npm ci --include=dev
npm --prefix apps/dashboard ci --include=dev
rm -rf apps/dashboard/out
npm run build:dashboard
npm run db:migrate
cloudlinux-selector restart --json --interpreter nodejs --app-root traffic-booster
```

You can also click **Restart** in cPanel **Setup Node.js App**. Check
`https://YOUR-APP-DOMAIN/api/health` and sign in again.

If `git pull` reports local changes, do not discard them. Inspect the files
first. `.env` and generated dashboard output are ignored and should stay on the
server.

## Production environment checklist

- [ ] `NODE_ENV=production`.
- [ ] `APP_URL` and `DASHBOARD_URL` use HTTPS with no trailing slash.
- [ ] `.env` permissions are `600`; it is outside `public_html`.
- [ ] `TOKEN_ENCRYPTION_KEY` is 32 random bytes and backed up securely.
- [ ] `GOOGLE_CLIENT_SECRET` and database password are not in Git or chat.
- [ ] `GOOGLE_REDIRECT_URI` matches Google Cloud exactly.
- [ ] `AUTO_PUBLISH=false` and `PUBLISHING_ENABLED=false` until you are ready
  for manual publishing. Set `PUBLISHING_ENABLED=true` only when you want the
  Publish button to work.
- [ ] Dashboard is reachable only through HTTPS. If the host supports it,
  force HTTPS redirects at the subdomain level.
- [ ] Cron runs every five minutes with the absolute Node 22 path.
- [ ] MySQL database backups are enabled.
- [ ] App and cron logs can be read in cPanel.

## Logs and checks

```bash
cd /home/CPANEL_USER/traffic-booster
tail -n 100 storage/logs/cron.log
curl -sS https://YOUR-APP-DOMAIN/api/health
```

For Node application startup errors, use the error log link in cPanel
**Setup Node.js App** or the hosting account's application log.

Expected health response:

```json
{
  "success": true,
  "application": "Traffic Booster",
  "version": "1.5.0",
  "phase": 6,
  "autoPublish": false,
  "publishing": {
    "enabled": false,
    "mode": "manual"
  },
  "social": {
    "enabled": false,
    "mode": "manual",
    "autoShare": false,
    "dailyLimit": 3
  },
  "status": "operational",
  "database": "connected"
}
```

The exact fields may include extra values such as `timestamp` and
`environment`.

## Rollback

If an update breaks the site:

1. In cPanel Terminal, find the last working commit: `git log --oneline -5`.
2. Create a safety branch for current work: `git branch backup/broken-deploy`.
3. Check out the last working commit in detached mode:
   `git checkout COMMIT_ID`.
4. Run `npm install`, `npm --prefix apps/dashboard install`,
   `npm run build:dashboard`.
5. Restart the application and verify `/api/health`.

Database rollback is manual. Migrations 001, 002, 003, 004, 005 and 006 are
additive (new tables and columns), so a code rollback normally keeps working
with the same database. Back up the database before future schema changes.

## Phase 6 go-live boundary

Phase 6 adds social distribution with these limits:

- Sharing is manual only. The only way a post reaches a social channel is a
  human click on **Share** for one live post and one channel.
- Sharing is off until `SOCIAL_SHARE_ENABLED=true` is set in `.env`.
- One post is shared at most once per channel. Each share uses one job attempt.
- `SOCIAL_DAILY_LIMIT` caps sent shares per channel per UTC day.
- The message is the post title and link from the live Blogger post. AI does
  not write social posts.
- Social credentials stay in `.env` on the server. Channel tests are
  read-only.
- Automatic sharing does not exist. No fake visits, traffic exchanges or paid
  promotion are used.

## Phase 5 go-live boundary

It is safe to let people use the Phase 5 dashboard with these limits:

- No automatic publishing. The only way a post goes live is a human click on
  **Publish** for one approved draft.
- Publishing is off until `PUBLISHING_ENABLED=true` is set in `.env`.
- A draft needs approval with a rights confirmation. Failed editorial checks
  need an explicit override with a written reason (10+ characters).
- Each publish uses one job attempt and the post ID is stored before the job
  finishes. A draft can be published once.
- AI is used for draft writing only, on a manual click, with a daily USD
  budget limit (`DAILY_AI_BUDGET_USD`) and one attempt per draft.
- Every draft runs editorial, duplicate and placeholder checks. A human must
  confirm accuracy and rights before approval.
- No social accounts are connected.
- No paid traffic services are connected.
- Blogger, Search Console and Google Analytics 4 sync stays read-only. The
  only Blogger write is the manual publish call.
- Sync jobs only read Google reports and write local MySQL tables.
- The existing content import reads the Blogger post list only (no bodies, no
  images, no changes).
- Keyword research reads stored Search Console query rows and local posts
  only. It uses the same read-only scope and makes no Google call.
- Competitor research reads public post lists (Blogger feed, WordPress REST
  list, RSS feed or sitemap) of domains you add. It does not log in, scrape
  search results or change another site.

Keep automatic publishing off. Traffic Booster has no automatic publishing
switch. The `PUBLISHING_ENABLED` value only enables the manual Publish button.

## Phase 5 update quick reference

On cPanel after pulling new code:

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/herlysandas3-code/traffic-booster/main/scripts/update-cpanel.sh)
```

Or by hand:

```bash
source /home/CPANEL_USER/nodevenv/traffic-booster/22/bin/activate
cd /home/CPANEL_USER/traffic-booster
git pull --ff-only
npm --prefix apps/dashboard install
npm run build:dashboard
npm run db:migrate
cloudlinux-selector restart --json --interpreter nodejs --app-root traffic-booster
```

The update script adds `PUBLISHING_ENABLED=false` when the key is missing.
Set it to `true` in `.env` and restart the app when you want manual publishing.

Phase 5 adds migration `005_blogger_publishing.sql`. No new npm package, Google
API, scope, redirect URI or cron command is needed. The cron worker also queues
one Google sync per connected provider each day, and one keyword analysis per
day when Search Console is connected.

## Phase 6 update quick reference

Phase 6 adds migration `006_social_distribution.sql` and the `social_shares`
table. No new npm package, Google API, scope, redirect URI or cron command is
needed. The update script adds the social keys with safe empty defaults.
`SOCIAL_SHARE_ENABLED` and the channel keys stay off and empty until you set
them in `.env` and restart the app.
