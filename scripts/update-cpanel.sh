#!/usr/bin/env bash
#
# One-shot update of an existing Traffic Booster deployment on cPanel
# (CloudLinux Node.js Selector). Run in cPanel Terminal as the cPanel user:
#
#   bash <(curl -fsSL https://raw.githubusercontent.com/herlysandas3-code/traffic-booster/main/scripts/update-cpanel.sh)
#
# It pulls the latest code from GitHub, installs dependencies, builds the
# dashboard, runs database migrations, adds missing .env keys and restarts the
# Node.js application. Safe to run again.
#
# A GitHub push alone does not change the server. The server must pull and
# rebuild, and the app must restart.
set -euo pipefail

CPUSER="$(id -un)"
HOME_DIR="/home/${CPUSER}"
APP_ROOT="${APP_ROOT:-traffic-booster}"
APP_DIR="${APP_DIR:-${HOME_DIR}/${APP_ROOT}}"
DOMAIN="${DOMAIN:-traffic.softobit.com}"
WANT_NODE_MAJOR="${WANT_NODE_MAJOR:-22}"
SELECTOR="$(command -v cloudlinux-selector || true)"
if [ -z "$SELECTOR" ] && [ -x /usr/sbin/cloudlinux-selector ]; then
  SELECTOR="/usr/sbin/cloudlinux-selector"
fi

say() { printf '\n== %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -ne 0 ] || die "Run this as the cPanel user, not root."
[ -d "$APP_DIR/.git" ] || die "${APP_DIR} is not a Git clone. Run scripts/deploy-cpanel.sh for the first deployment."
cd "$APP_DIR"

say "Step 1/7: Pull the latest code from GitHub"
git fetch origin
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
[ "$BRANCH" != "HEAD" ] || die "The repository is in detached HEAD state. Check out main and run again."
if ! git diff --quiet || ! git diff --cached --quiet; then
  git status --short
  die "Tracked files have local changes. Save or remove them, then run again. .env and build output are not tracked and are safe."
fi
git pull --ff-only
git log --oneline -1

say "Step 2/7: Activate Node.js ${WANT_NODE_MAJOR}"
VENV_BIN="$(ls -d "${HOME_DIR}/nodevenv/${APP_ROOT}"/*/bin 2>/dev/null | head -n1 || true)"
[ -n "$VENV_BIN" ] || die "nodevenv not found. Check the app in cPanel -> Setup Node.js App."
export PATH="${VENV_BIN}:$PATH"
echo "Using node: $(command -v node) ($(node -v))"

say "Step 3/7: Install server dependencies"
npm ci --include=dev --no-audit --no-fund || npm install --include=dev --no-audit --no-fund

say "Step 4/7: Install dashboard dependencies"
npm --prefix apps/dashboard ci --include=dev --no-audit --no-fund || npm --prefix apps/dashboard install --include=dev --no-audit --no-fund

say "Step 5/7: Build the dashboard"
rm -rf apps/dashboard/out
npm run build:dashboard
[ -f "$APP_DIR/apps/dashboard/out/index.html" ] || die "Dashboard build did not create apps/dashboard/out/index.html"

say "Step 6/7: Run database migrations"
npm run db:migrate

say "Step 7/7: Add missing .env keys and restart the app"
if [ -f "$APP_DIR/.env" ]; then
  add_env() {
    grep -qE "^$1=" "$APP_DIR/.env" || printf '%s=%s\n' "$1" "$2" >> "$APP_DIR/.env"
  }
  add_env AUTO_PUBLISH false
  add_env PUBLISHING_ENABLED false
  add_env DAILY_AI_BUDGET_USD 1
  add_env AI_API_KEY ""
  add_env AI_API_BASE_URL "https://ark.ap-southeast.bytepluses.com/api/v3"
  add_env AI_MODEL ""
  add_env AI_INPUT_PRICE_PER_MTOK 0.5
  add_env AI_OUTPUT_PRICE_PER_MTOK 2.5
  add_env SOCIAL_SHARE_ENABLED false
  add_env SOCIAL_DAILY_LIMIT 3
  add_env TELEGRAM_BOT_TOKEN ""
  add_env TELEGRAM_CHAT_ID ""
  add_env X_API_KEY ""
  add_env X_API_SECRET ""
  add_env X_ACCESS_TOKEN ""
  add_env X_ACCESS_SECRET ""
  add_env FACEBOOK_PAGE_ID ""
  add_env FACEBOOK_PAGE_ACCESS_TOKEN ""
  chmod 600 "$APP_DIR/.env"
else
  echo "Warning: ${APP_DIR}/.env was not found. The app will not start correctly."
fi

if [ -n "$SELECTOR" ]; then
  "$SELECTOR" restart --json --interpreter nodejs --app-root "$APP_ROOT" || \
    "$SELECTOR" start --json --interpreter nodejs --app-root "$APP_ROOT" || true
else
  echo "cloudlinux-selector not found. Click Restart in cPanel -> Setup Node.js App."
fi

say "Health check"
sleep 3
curl -sS -m 25 "https://${DOMAIN}/api/health" || true
echo

cat <<EOF

Update finished.

  Dashboard: https://${DOMAIN}
  Health:    https://${DOMAIN}/api/health

Expected health values: "version":"1.5.0" and "phase":6.

AI drafts need AI_API_KEY and AI_MODEL in ${APP_DIR}/.env.
Manual Blogger publishing needs PUBLISHING_ENABLED=true in ${APP_DIR}/.env.
Manual social sharing needs SOCIAL_SHARE_ENABLED=true and channel keys in
${APP_DIR}/.env (Telegram, X or Facebook Page).
Add them there, then run this update script again (or restart the app).
The cron worker needs no change.
EOF
