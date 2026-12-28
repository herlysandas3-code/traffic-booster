#!/usr/bin/env bash
#
# One-shot deployment of Traffic Booster on cPanel (CloudLinux Node.js Selector).
# Run in cPanel Terminal as the cPanel account user:
#
#   bash <(curl -fsSL https://raw.githubusercontent.com/herlysandas3-code/traffic-booster/main/scripts/deploy-cpanel.sh)
#
# Safe to run again: it reuses the existing database, .env and Node.js app.
set -euo pipefail

CPUSER="$(id -un)"
HOME_DIR="/home/${CPUSER}"
APP_ROOT="traffic-booster"
APP_DIR="${HOME_DIR}/${APP_ROOT}"
DOMAIN="traffic.softobit.com"
WANT_NODE_MAJOR="22"
REPO="https://github.com/herlysandas3-code/traffic-booster.git"
UAPI="/usr/local/cpanel/bin/uapi"
SELECTOR="$(command -v cloudlinux-selector || true)"
if [ -z "$SELECTOR" ] && [ -x /usr/sbin/cloudlinux-selector ]; then
  SELECTOR="/usr/sbin/cloudlinux-selector"
fi

say() { printf '\n== %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -ne 0 ] || die "Run this as the cPanel user, not root."
[ -x "$SELECTOR" ] || die "cloudlinux-selector not found. This host may use cPanel Application Manager instead. Send me the output of: ls /usr/sbin/cloudlinux-selector /usr/local/cpanel/bin/uapi"
[ -x "$UAPI" ] || die "uapi not found at $UAPI"

random_password() {
  openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c 28
}

# uapi only accepts --user when it runs as root. As the cPanel user, it acts on
# the current account. Keep stderr so failures are visible in the output.
UAPI_ARGS=(--output=json)
if [ "$(id -u)" -eq 0 ]; then
  UAPI_ARGS+=(--user="$CPUSER")
fi
uapi_json() {
  "$UAPI" "${UAPI_ARGS[@]}" "$@" 2>&1 || true
}
# Print the first value of "key":"...suffix..." in uapi JSON output.
uapi_value() {
  printf '%s' "$1" | grep -oE "\"$2\":\"[A-Za-z0-9_]*$3\"" | head -n1 | cut -d'"' -f4 || true
}

say "Step 1/9: Clone or update the project in ${APP_DIR}"
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" pull --ff-only
elif [ -d "$APP_DIR" ] && [ -n "$(ls -A "$APP_DIR" 2>/dev/null || true)" ]; then
  die "${APP_DIR} exists but is not a Git clone. Move it away and run again."
else
  git clone "$REPO" "$APP_DIR"
fi
cd "$APP_DIR"

say "Step 2/9: Read or create secrets"
if [ -f "$APP_DIR/.env" ]; then
  echo "Found existing .env. Reusing it."
  DB_PASSWORD="$(grep -E '^DB_PASSWORD=' "$APP_DIR/.env" | head -n1 | cut -d= -f2- || true)"
  TOKEN_ENCRYPTION_KEY="$(grep -E '^TOKEN_ENCRYPTION_KEY=' "$APP_DIR/.env" | head -n1 | cut -d= -f2- || true)"
else
  DB_PASSWORD="$(random_password)"
  TOKEN_ENCRYPTION_KEY="$(openssl rand -base64 32)"
fi
[ -n "$DB_PASSWORD" ] || die "DB_PASSWORD is empty in .env"
[ -n "$TOKEN_ENCRYPTION_KEY" ] || die "TOKEN_ENCRYPTION_KEY is empty in .env"

say "Step 3/9: Create MySQL database and user"
# cPanel may or may not add the account prefix automatically. Try both, then
# look up the real names with list_databases / list_users.
MYSQL_ERR=""
DBS_JSON="$(uapi_json Mysql list_databases)"
DB_NAME="$(uapi_value "$DBS_JSON" database trafficbooster)"
if [ -z "$DB_NAME" ]; then
  MYSQL_ERR="$(uapi_json Mysql create_database name="${CPUSER}_trafficbooster")"
  MYSQL_ERR="${MYSQL_ERR} $(uapi_json Mysql create_database name=trafficbooster)"
  DBS_JSON="$(uapi_json Mysql list_databases)"
  DB_NAME="$(uapi_value "$DBS_JSON" database trafficbooster)"
fi
[ -n "$DB_NAME" ] || die "Could not create or find the MySQL database. Create: ${MYSQL_ERR} List: ${DBS_JSON}"

USERS_JSON="$(uapi_json Mysql list_users)"
DB_USER="$(uapi_value "$USERS_JSON" user tbadmin)"
if [ -z "$DB_USER" ]; then
  MYSQL_ERR="$(uapi_json Mysql create_user name="${CPUSER}_tbadmin" password="${DB_PASSWORD}")"
  MYSQL_ERR="${MYSQL_ERR} $(uapi_json Mysql create_user name=tbadmin password="${DB_PASSWORD}")"
  USERS_JSON="$(uapi_json Mysql list_users)"
  DB_USER="$(uapi_value "$USERS_JSON" user tbadmin)"
fi
[ -n "$DB_USER" ] || die "Could not create or find the MySQL user. Create: ${MYSQL_ERR} List: ${USERS_JSON}"

# If the user already existed, make sure its password matches .env.
uapi_json Mysql set_password user="$DB_USER" password="${DB_PASSWORD}" >/dev/null || true
uapi_json Mysql set_privileges_on_database database="$DB_NAME" user="$DB_USER" privileges="ALL PRIVILEGES" >/dev/null
echo "Database: ${DB_NAME}"
echo "User:     ${DB_USER}"

if [ ! -f "$APP_DIR/.env" ]; then
  say "Step 4/9: Write .env"
  cat > "$APP_DIR/.env" <<EOF
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
LOG_LEVEL=info
APP_URL=https://${DOMAIN}
DASHBOARD_URL=https://${DOMAIN}
DB_HOST=localhost
DB_PORT=3306
DB_NAME=${DB_NAME}
DB_USER=${DB_USER}
DB_PASSWORD=${DB_PASSWORD}
DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=https://${DOMAIN}/api/integrations/blogger/callback
TOKEN_ENCRYPTION_KEY=${TOKEN_ENCRYPTION_KEY}
AUTO_PUBLISH=false
DAILY_AI_BUDGET_USD=1
EOF
  chmod 600 "$APP_DIR/.env"
else
  say "Step 4/9: Keep existing .env"
fi

say "Step 5/9: Register the Node.js ${WANT_NODE_MAJOR} application"
mkdir -p "$APP_DIR/storage/logs"
APP_LIST="$("$SELECTOR" get --json --interpreter nodejs 2>/dev/null || true)"
if printf '%s' "$APP_LIST" | grep -q "\"${APP_ROOT}\""; then
  echo "Node.js application already exists."
else
  if ! "$SELECTOR" create --json --interpreter nodejs --version "$WANT_NODE_MAJOR" \
      --app-root "$APP_ROOT" --domain "$DOMAIN" --app-uri / \
      --app-mode production --startup-file app.js; then
    printf '%s\n' "$APP_LIST" | head -c 3000
    echo
    die "Could not create the Node.js application. Send me the output above."
  fi
fi

VENV_BIN="$(ls -d "${HOME_DIR}/nodevenv/${APP_ROOT}"/*/bin 2>/dev/null | head -n1 || true)"
[ -n "$VENV_BIN" ] || die "nodevenv not found. The Node.js application may not have been created correctly."
export PATH="${VENV_BIN}:$PATH"
echo "Using node: $(command -v node) ($(node -v))"

say "Step 6/9: Install dependencies and build the dashboard"
cd "$APP_DIR"
npm ci --no-audit --no-fund || npm install --no-audit --no-fund
npm --prefix apps/dashboard ci --no-audit --no-fund || npm --prefix apps/dashboard install --no-audit --no-fund
npm run build:dashboard
[ -f "$APP_DIR/apps/dashboard/out/index.html" ] || die "Dashboard build did not create apps/dashboard/out/index.html"

say "Step 7/9: Run database migrations"
npm run db:migrate

say "Step 8/9: Create the admin account"
if [ -z "${ADMIN_EMAIL:-}" ]; then
  read -r -p "Admin email: " ADMIN_EMAIL
fi
if [ -z "${ADMIN_PASSWORD:-}" ]; then
  read -r -s -p "Admin password (12+ characters): " ADMIN_PASSWORD
  echo
fi
ADMIN_EMAIL="$ADMIN_EMAIL" ADMIN_PASSWORD="$ADMIN_PASSWORD" npm run admin:create
unset ADMIN_PASSWORD

say "Step 9/9: Start the app, add the cron job and request SSL"
"$SELECTOR" restart --json --interpreter nodejs --app-root "$APP_ROOT" || \
  "$SELECTOR" start --json --interpreter nodejs --app-root "$APP_ROOT"

NODE_BIN="${VENV_BIN}/node"
CRON_CMD="cd ${APP_DIR} && ${NODE_BIN} src/workers/cron-worker.js >> ${APP_DIR}/storage/logs/cron.log 2>&1"
if crontab -l 2>/dev/null | grep -Fq "cron-worker.js"; then
  echo "Cron job already exists."
else
  uapi_json Cron add_line minute='*/5' hour='*' day='*' month='*' weekday='*' command="$CRON_CMD" >/dev/null
  echo "Cron job added (every 5 minutes)."
fi

uapi_json SSL start_autossl_check >/dev/null || true
echo "AutoSSL check requested."

say "Health check"
sleep 3
CODE="$(curl -sS -m 25 -o /tmp/tb_health.json -w '%{http_code}' "https://${DOMAIN}/api/health" 2>/dev/null || true)"
if [ "$CODE" != "200" ]; then
  CODE="$(curl -sS -m 25 -o /tmp/tb_health.json -w '%{http_code}' "http://${DOMAIN}/api/health" 2>/dev/null || true)"
fi
echo "HTTP status: ${CODE}"
head -c 600 /tmp/tb_health.json 2>/dev/null || true
echo

cat <<EOF

Deployment finished.

  Dashboard: https://${DOMAIN}
  Health:    https://${DOMAIN}/api/health
  App dir:   ${APP_DIR}

Next steps:
1. If HTTPS does not work yet, wait a few minutes for the SSL certificate,
   then reload https://${DOMAIN}.
2. Sign in with the admin email and password you entered.
3. Register your website: https://movieshubbdworld.blogspot.com/
4. Google OAuth is not configured yet. Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
   and GOOGLE_REDIRECT_URI=https://${DOMAIN}/api/integrations/blogger/callback
   to ${APP_DIR}/.env, then restart the app in cPanel -> Setup Node.js App
   (or run: ${SELECTOR} restart --json --interpreter nodejs --app-root ${APP_ROOT}).
EOF
