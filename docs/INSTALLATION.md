# Phase 1 installation on cPanel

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

1. Push the Phase 1 code to the `traffic-booster` GitHub repository. See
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

Follow [OAUTH_SETUP.md](OAUTH_SETUP.md). Phase 1 OAuth is optional for starting
the dashboard, but required for the first integration test.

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
| OAuth redirect URI error | The URI in `.env` and Google Cloud must match character for character, including `https://` and no trailing slash. |
