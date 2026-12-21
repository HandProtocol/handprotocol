#!/usr/bin/env bash
# HAND Academy: a throwaway local backend for end-to-end tests, on 127.0.0.1 only.
#
#   learn/dev/stack.sh up      Postgres (every migration through 061, then 064,
#                              065, 066, 067, 068, 069) + PostgREST in one podman pod, then the
#                              node server (web/ + the two learn functions).
#   learn/dev/stack.sh down    stops the server, removes the pod and containers.
#   learn/dev/stack.sh rest-stop | rest-start   take PostgREST away and back
#                              (the save-failure journey uses these).
#   learn/dev/stack.sh server  restart only the node server (after a code change).
#   learn/dev/stack.sh psql [args]   psql on the local database. With a file
#                              piped in (stack.sh psql -v ON_ERROR_STOP=1 < f.sql)
#                              it runs the file and exits; a TTY is used only
#                              when stdin is a terminal.
#
# Ports are picked free at run time. The JWT secret and the service_role JWT
# are made at run time and kept only in $LEARN_E2E_DIR/stack.env (outside the
# repo by default). Nothing here can reach production: there is no production
# URL or key anywhere in it. Telegram, Resend and email env vars are unset for
# the server, so no alert or email can leave the machine.
#
# Env: LEARN_E2E_DIR (default /tmp/learn-e2e-$UID), LEARN_E2E_WEB_ROOT (default
# this checkout; point it at another worktree to serve that copy),
# LEARN_E2E_NAME (default: derived from LEARN_E2E_DIR). The pod and container
# names carry that name, so two stacks with different LEARN_E2E_DIR never touch
# each other. They are written to stack.env (PG_CONTAINER, REST_CONTAINER) for
# the journeys.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
MIGRATIONS="$ROOT/command/supabase/migrations"
STATE="${LEARN_E2E_DIR:-/tmp/learn-e2e-$(id -u)}"
NAME="${LEARN_E2E_NAME:-$(printf '%s' "$(realpath -m "$STATE")" | sha1sum | cut -c1-10)}"
[[ "$NAME" =~ ^[a-zA-Z0-9_-]+$ ]] || { echo "LEARN_E2E_NAME must be letters, digits, - or _"; exit 2; }
POD="learn-e2e-$NAME-pod"
PG="learn-e2e-$NAME-pg"
REST="learn-e2e-$NAME-rest"
PG_IMAGE=public.ecr.aws/supabase/postgres:17.6.1.121
REST_IMAGE=docker.io/postgrest/postgrest:v12.2.12

free_port() {
  node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'
}

psql_as() { podman exec -i "$PG" psql -U "$1" -h localhost -d postgres -v ON_ERROR_STOP=1 -q; }

up() {
  mkdir -p "$STATE"
  chmod 700 "$STATE"
  down >/dev/null 2>&1 || true
  local pg_port rest_port web_port secret pw service
  pg_port=$(free_port); rest_port=$(free_port); web_port=$(free_port)
  secret=$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')
  pw=$(node -e 'console.log(require("crypto").randomBytes(18).toString("hex"))')
  service=$(SECRET="$secret" node "$HERE/jwt.mjs" service_role)
  {
    echo "PG_PORT=$pg_port"; echo "REST_PORT=$rest_port"; echo "WEB_PORT=$web_port"
    echo "JWT_SECRET=$secret"; echo "AUTH_PW=$pw"; echo "SERVICE_KEY=$service"
    echo "PG_CONTAINER=$PG"; echo "REST_CONTAINER=$REST"
    echo "COACH_PASSWORD=local-coach-$(node -e 'console.log(require("crypto").randomBytes(6).toString("hex"))')"
  } > "$STATE/stack.env"
  chmod 600 "$STATE/stack.env"

  podman pod create --name "$POD" -p "127.0.0.1:$pg_port:5432" -p "127.0.0.1:$rest_port:3000" >/dev/null
  podman run -d --pod "$POD" --name "$PG" -e POSTGRES_PASSWORD=postgres "$PG_IMAGE" >/dev/null
  for _ in $(seq 1 60); do podman exec "$PG" pg_isready -U postgres -h localhost >/dev/null 2>&1 && break; sleep 1; done
  sleep 2
  # Same as command/supabase/tests/rebuild-local-db.sh: the image has no storage.buckets.
  psql_as supabase_admin <<SQL
create table if not exists storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[], owner uuid, created_at timestamptz default now(), updated_at timestamptz default now());
grant all on storage.buckets to postgres;
alter role authenticator with login password '$pw';
SQL
  local n=0
  for file in $(ls "$MIGRATIONS"/0*.sql | sort); do
    local num; num=$(basename "$file" | cut -c1-3)
    if [[ "10#$num" -gt 61 ]] && [[ "$num" != 064 && "$num" != 065 && "$num" != 066 && "$num" != 067 && "$num" != 068 && "$num" != 069 ]]; then continue; fi
    if ! out=$(psql_as postgres < "$file" 2>&1); then
      echo "FAIL $(basename "$file")"; echo "$out" | grep -v NOTICE | tail -8; exit 1
    fi
    n=$((n + 1))
  done
  echo "migrations applied: $n"

  # Inside the pod PostgREST listens on every address; the pod publishes it on
  # 127.0.0.1 only.
  # PostgREST the way Supabase runs it: anon fallback role, the command schema
  # exposed (Accept-Profile / Content-Profile pick it), JWT role switching, and
  # a 1000-row cap on every read (the Supabase API default "Max rows").
  podman run -d --pod "$POD" --name "$REST" \
    -e PGRST_DB_URI="postgres://authenticator:$pw@127.0.0.1:5432/postgres" \
    -e PGRST_DB_SCHEMAS="public,command" \
    -e PGRST_DB_ANON_ROLE=anon \
    -e PGRST_JWT_SECRET="$secret" \
    -e PGRST_DB_USE_LEGACY_GUCS=false \
    -e PGRST_DB_MAX_ROWS=1000 \
    -e PGRST_SERVER_HOST="*" -e PGRST_SERVER_PORT=3000 \
    "$REST_IMAGE" >/dev/null
  for _ in $(seq 1 30); do curl -sf "http://127.0.0.1:$rest_port/" >/dev/null 2>&1 && break; sleep 1; done

  start_server
  echo "postgres  127.0.0.1:$pg_port   ($PG)"
  echo "postgrest 127.0.0.1:$rest_port   ($REST)"
  echo "site      http://127.0.0.1:$web_port/academy/   (log: $STATE/server.log)"
  echo "state     $STATE/stack.env"
}

# The server: no Telegram, Resend or email variables reach it.
start_server() {
  . "$STATE/stack.env"
  if [[ -f "$STATE/server.pid" ]]; then kill "$(cat "$STATE/server.pid")" 2>/dev/null || true; sleep 0.3; fi
  (
    cd "$ROOT"
    env -u TELEGRAM_BOT_TOKEN -u FORUM_GROUP_ID -u ALERTS_TOPIC_ID -u ACTIVITY_TOPIC_ID \
        -u RESEND_API_KEY -u EMAIL_FROM -u EMAIL_TO_OPS -u EMAIL_DAILY_CAP \
        LEARN_E2E_DIR="$STATE" nohup node "$HERE/server.mjs" >> "$STATE/server.log" 2>&1 &
    echo $! > "$STATE/server.pid"
  )
  for _ in $(seq 1 30); do curl -sf "http://127.0.0.1:$WEB_PORT/academy/" >/dev/null 2>&1 && break; sleep 0.5; done
}

down() {
  if [[ -f "$STATE/server.pid" ]]; then kill "$(cat "$STATE/server.pid")" 2>/dev/null || true; rm -f "$STATE/server.pid"; fi
  podman pod rm -f "$POD" >/dev/null 2>&1 || true
  podman rm -f "$PG" "$REST" >/dev/null 2>&1 || true
  echo "learn-e2e stack removed"
}

case "${1:-}" in
  up) up ;;
  down) down ;;
  rest-stop) podman stop -t 1 "$REST" >/dev/null && echo "postgrest stopped" ;;
  rest-start) podman start "$REST" >/dev/null && . "$STATE/stack.env" && for _ in $(seq 1 30); do curl -sf "http://127.0.0.1:$REST_PORT/" >/dev/null 2>&1 && break; sleep 0.5; done && echo "postgrest started" ;;
  psql)
    shift
    # -t only for a terminal: with a TTY, a piped file never reaches EOF and
    # psql waits forever (that was the two-hour hang).
    if [[ -t 0 ]]; then podman exec -it "$PG" psql -U postgres -h localhost -d postgres "$@"
    else podman exec -i "$PG" psql -U postgres -h localhost -d postgres "$@"; fi ;;
  server) start_server && echo "server restarted on http://127.0.0.1:$WEB_PORT/academy/" ;;
  *) echo "usage: $0 up|down|rest-stop|rest-start|server|psql"; exit 2 ;;
esac
