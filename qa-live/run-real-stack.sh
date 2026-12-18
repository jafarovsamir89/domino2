#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$1" && pwd)"; shift
here="$(dirname "$(readlink -f "$0")")"
pgbin="${DOMINO_PG_BIN:-$(dirname "$(command -v initdb || true)")}"
test -x "$pgbin/initdb" && test -x "$pgbin/pg_ctl" || { echo "Set DOMINO_PG_BIN to compatible PostgreSQL bin directory"; exit 1; }
umask 077
run="$(mktemp -d "${DOMINO_QA_ARTIFACTS:-${TMPDIR:-/tmp}}/domino-loopback.XXXXXXXX")"
printf 'Local QA logs: %s\n' "$run"
mkdir "$run/socket"
export PGDATA="$run/pg"
export NODE_ENV=test API_PORT=4560 PORT=4561
export DATABASE_URL='postgresql://domino@127.0.0.1:45432/postgres?schema=public'
export BETTER_AUTH_URL='http://127.0.0.1:4560' GAME_WEB_URL='http://127.0.0.1:4562'
export PUBLIC_APP_ORIGIN="$GAME_WEB_URL" BETTER_AUTH_TRUSTED_ORIGINS="$GAME_WEB_URL,$BETTER_AUTH_URL"
export BETTER_AUTH_SECRET="$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')"
export DOMINO_SERVER_SECRET="$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')"
export PLATFORM_API_URL="$BETTER_AUTH_URL" ALLOWED_ORIGINS="$GAME_WEB_URL"
export ALLOW_IN_MEMORY_PRESENCE=true
export BETTER_AUTH_TELEMETRY=0 SENTRY_DSN='' REDIS_URI=''
export DOMINO_LOOPBACK_WEB="$GAME_WEB_URL" DOMINO_LOOPBACK_API="$BETTER_AUTH_URL/api" DOMINO_LOOPBACK_GAME='http://127.0.0.1:4561'
export DOMINO_LOOPBACK_ONLINE=1
unset GOOGLE_WEB_CLIENT_ID GOOGLE_ANDROID_CLIENT_ID GOOGLE_IOS_CLIENT_ID GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET APPLE_CLIENT_ID APPLE_CLIENT_SECRET VOICE_TURN_URLS TURN_URLS
pids=()
cleanup() { for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done; "$pgbin/pg_ctl" -D "$PGDATA" -m fast -w stop >/dev/null 2>&1 || true; }
trap cleanup EXIT
"$pgbin/initdb" -U domino -D "$PGDATA" -A trust --no-locale --encoding=UTF8 >"$run/initdb.log" 2>&1 || { tail -30 "$run/initdb.log"; exit 1; }
"$pgbin/pg_ctl" -D "$PGDATA" -l "$run/pg.log" -o "-p 45432 -h 127.0.0.1 -c unix_socket_directories=''" -w start >"$run/pg-start.log" 2>&1 || { cat "$run/pg-start.log" "$run/pg.log"; exit 1; }
cd "$root"
npm run migrate:deploy -w @domino2/db >"$run/migrate.log" 2>&1 || { tail -45 "$run/migrate.log"; exit 1; }
if [ ! -f apps/api/dist/src/main.js ]; then npm run build -w @domino2/api >"$run/build.log" 2>&1 || { tail -45 "$run/build.log"; exit 1; }; fi
node apps/api/dist/src/main.js >"$run/api.log" 2>&1 & pids+=("$!")
node server/index.js >"$run/game.log" 2>&1 & pids+=("$!")
PORT=4562 node e2e/static-server.cjs >"$run/web.log" 2>&1 & pids+=("$!")
ready=0
for i in {1..100}; do
 if curl --noproxy '*' -fsS "$BETTER_AUTH_URL/" >/dev/null 2>&1 &&
    curl --noproxy '*' -fsS http://127.0.0.1:4561/health >/dev/null 2>&1 &&
    curl --noproxy '*' -fsS "$GAME_WEB_URL/" >/dev/null 2>&1; then ready=1; break; fi
 sleep .2
done
if [ "$ready" -ne 1 ]; then tail -20 "$run/api.log" "$run/game.log" "$run/web.log"; exit 1; fi
node "$here/signup.mjs" >"$run/session.env"
source "$run/session.env"
node packages/db/scripts/bootstrap-economy-and-rating.mjs --email=qa-catalog@example.test >"$run/catalog.log" 2>&1 || { tail -30 "$run/catalog.log"; exit 1; }
printf 'Loopback stack: PostgreSQL + migrated schema, Nest API, real Colyseus, static browser app; two synthetic sessions validated.\n'
"$@"
