#!/usr/bin/env bash
# The nightly job for art.handprotocol.org, inside the hand-art image (Dockerfile here). The host
# wrapper (install.sh writes it) runs this image three times a night, each with only what it needs:
#
#   fetch   brings the private bare clones up to date. The only step that sees the deploy keys.
#           Runs fetch-sources.mjs, baked into the image; no code from the public repo runs here.
#   paint   fetches the public monorepo over https, checks the art app out at $ART_REF (a reviewed
#           commit, pinned in /opt/hand-art/.env), keeps the Austin day that just ended through
#           scripts/daily.mjs (which also makes it the main page's piece and runs the tests), and
#           paints the timelapse. No keys, no token; the private clones and Kohsi are read-only.
#   deploy  uploads public/ with the netlify-cli baked into the image. The only step that sees the
#           token, and it runs no app code: it checks that the folder holds plain files only (no
#           links that could point at the container's own secrets) and deploys it.
#
# Each mode prints one line; paint also writes every step to $ART_LOGS/hand-art.log. Exits non-zero
# when a step fails.
#
# Paths (container defaults; every one can be set, which is how it is tried on a laptop):
#   ART_REPOS   /repos                 the public monorepo clone is $ART_REPOS/handprotocol
#   ART_MONOREPO                       overrides that clone's path
#   ART_WORK    /work                  the app worktree, HOME (npm), the lock
#   ART_LOGS    /logs                  hand-art.log
#   ART_SOURCES /config/sources.json   the private sources config (server paths)
#   ART_CACHE   /cache                 the blob cache;  ART_FRAMES /frames  the timelapse frames
#   ART_REF     (required)             the commit of the app to run: a full 40-character SHA that
#                                      someone has reviewed. A branch name is refused, so a push
#                                      to the public repo never runs here by itself
#                                      (ART_ALLOW_MOVING_REF=1 allows one, for a laptop trial).
#   ART_JOBS    2                      pages painting frames at once
#   ART_SITE    /site                  deploy: the folder to upload; ART_SITE_ID the Netlify site;
#   ART_TOML    /config/netlify.toml   deploy: the site's headers
# paint arguments: --backfill (first run on a new machine: build every past day first),
# --first-run (the live site has no archive yet).
set -euo pipefail

mode="${1:-}"; shift || true
fail(){ printf '%s hand-art %s: FAILED: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$mode" "$*"; exit 1; }

case "$mode" in
fetch)
  exec node /usr/local/lib/hand-art/fetch-sources.mjs "${ART_SOURCES:-/config/sources.json}"
  ;;

deploy)
  site="${ART_SITE:-/site}"
  site_id="${ART_SITE_ID:-3ab439d4-9c38-4499-9c20-8dfb59b4f2fe}"
  [ -n "${NETLIFY_AUTH_TOKEN:-}" ] || fail "no NETLIFY_AUTH_TOKEN"
  [ -d "$site" ] && [ ! -L "$site" ] || fail "no site folder at $site"
  [ -f "$site/index.html" ] && [ -f "$site/data/repo.json" ] || fail "$site is not a built site"
  # Plain files and folders only: a link could point at /proc/self/environ, where the token is.
  odd="$(find "$site" ! -type f ! -type d -print -quit)"
  [ -z "$odd" ] || fail "the site holds something that is not a plain file (${odd#"$site"/}); not deployed"
  toml="${ART_TOML:-/config/netlify.toml}"
  [ -f "$toml" ] && [ ! -L "$toml" ] || fail "no plain netlify.toml at $toml"
  # netlify-cli reads netlify.toml (the headers) from where it runs and writes its state there.
  cd "$(mktemp -d)" && cp "$toml" netlify.toml
  app="${ART_APP_COMMIT:-}"; [[ "$app" =~ ^[0-9a-f]{7,40}$ ]] || app=unknown
  netlify deploy --prod --no-build --dir "$site" --site "$site_id" --message "nightly, app $app" >/dev/null 2>/tmp/deploy.err \
    || { awk 'index($0, ENVIRON["NETLIFY_AUTH_TOKEN"]) == 0' /tmp/deploy.err | tail -n 5 >&2; fail "netlify deploy"; }
  printf '%s hand-art deploy: deployed app %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$app"
  ;;

paint)
  [ -z "${NETLIFY_AUTH_TOKEN:-}" ] || fail "NETLIFY_AUTH_TOKEN is set in the paint step; it belongs in deploy.env only"
  REPOS="${ART_REPOS:-/repos}"
  MONO="${ART_MONOREPO:-$REPOS/handprotocol}"
  WORK="${ART_WORK:-/work}"
  LOGS="${ART_LOGS:-/logs}"
  export ART_SOURCES="${ART_SOURCES:-/config/sources.json}"
  export ART_CACHE="${ART_CACHE:-/cache}"
  export ART_FRAMES="${ART_FRAMES:-/frames}"
  REF="${ART_REF:-}"
  APP="$WORK/app"
  LOG="$LOGS/hand-art.log"
  export HOME="$WORK/home" npm_config_cache="$ART_CACHE/npm" npm_config_update_notifier=false
  # The repos belong to another user on the host: let git read them (no global config is written).
  export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0='*'
  export GIT_TERMINAL_PROMPT=0

  if [[ ! "$REF" =~ ^[0-9a-f]{40}$ ]] && [ "${ART_ALLOW_MOVING_REF:-0}" != 1 ]; then
    fail "ART_REF must be the full SHA of a reviewed commit (got '${REF:-nothing}'); set it in /opt/hand-art/.env"
  fi

  backfill=0 first=()
  for a in "$@"; do
    case "$a" in
      --backfill) backfill=1 ;;
      --first-run) first=(--first-run) ;;
      *) fail "unknown argument $a" ;;
    esac
  done

  mkdir -p "$LOGS" "$HOME" "$ART_CACHE" "$ART_FRAMES"
  say(){ local line; line="$(date -u +%Y-%m-%dT%H:%M:%SZ) hand-art nightly: $*"; printf '%s\n' "$line"; printf '%s\n' "$line" >> "$LOG"; }
  step(){ printf '\n== %s %s\n' "$(date -u +%H:%M:%S)" "$*" >> "$LOG"; }
  fail(){ say "FAILED: $*"; exit 1; }
  run(){ "$@" >> "$LOG" 2>&1; }

  exec 9>"$WORK/.lock"
  flock -n 9 || { say "another run is still going; skipped"; exit 0; }
  step "start, ref $REF"

  # 1. The public monorepo, on origin/main, over https (no key).
  [ -d "$MONO/.git" ] || fail "no monorepo clone at $MONO"
  run git -C "$MONO" -c core.hooksPath=/dev/null fetch --prune --quiet origin '+refs/heads/*:refs/remotes/origin/*' || fail "git fetch of the monorepo"
  run git -C "$MONO" checkout --quiet --force --detach origin/main || fail "checkout of origin/main in the monorepo clone"

  # 2. The app at $REF, in its own worktree. If the worktree was lost (a prune on the host), it is
  # made again and what is kept in it (the archive and the videos; the live site has them too) is
  # carried over. Something set aside by an earlier attempt that failed is never thrown away.
  git -C "$MONO" cat-file -e "$REF:art/scripts/daily.mjs" 2>/dev/null || fail "$REF has no art/scripts/daily.mjs"
  if ! git -C "$APP" rev-parse --git-dir >/dev/null 2>&1; then
    step "making the app worktree"
    keep="$WORK/kept"; mkdir -p "$keep"
    for part in data/archive video; do
      name="${part##*/}"
      [ -d "$APP/art/public/$part" ] || continue
      if [ -e "$keep/$name" ]; then fail "$keep/$name is still there from an earlier attempt; move it back by hand"; fi
      mv "$APP/art/public/$part" "$keep/$name" || fail "could not set aside $part"
    done
    rm -rf "$APP"
    run git -C "$MONO" worktree prune || fail "git worktree prune"
    run git -C "$MONO" worktree add --force --detach "$APP" "$REF" || fail "git worktree add $REF (what was kept is in $keep)"
    mkdir -p "$APP/art/public/data"
    if [ -d "$keep/archive" ]; then mv "$keep/archive" "$APP/art/public/data/archive" || fail "could not put the archive back from $keep"; fi
    if [ -d "$keep/video" ]; then mv "$keep/video" "$APP/art/public/video" || fail "could not put the videos back from $keep"; fi
    rmdir "$keep" 2>/dev/null || true
  fi
  run git -C "$APP" checkout --quiet --force --detach "$REF" || fail "checkout of $REF"
  ART="$APP/art"; cd "$ART" || fail "no art/ at $REF"
  commit="$(git rev-parse --short HEAD)"
  [ -f "$ART_SOURCES" ] || fail "no sources config at $ART_SOURCES"

  # 3. The day that just ended in Austin, rebuilt as it stood at its end, kept in the archive and
  # made the main page's piece (--site), so the main page shows a whole day's focus. daily.mjs also
  # runs the stamp check and the tests. The sources were fetched by the fetch step.
  yesterday="$(node server/schedule.mjs yesterday)" || fail "schedule.mjs"
  if [ "$backfill" = 1 ]; then
    step "backfill"
    run node scripts/backfill.mjs || fail "backfill (app $commit)"
  fi
  step "daily $yesterday"
  out="$(node scripts/daily.mjs --date "$yesterday" --force --site --no-fetch-sources "${first[@]}" 2>&1)" || { printf '%s\n' "$out" >> "$LOG"; fail "daily.mjs --date $yesterday (app $commit)"; }
  printf '%s\n' "$out" >> "$LOG"
  result="$(printf '%s\n' "$out" | grep '^daily: ' | tail -n 1)"; result="${result#daily: }"

  # 4. The timelapse, up to the day that just ended.
  step "timelapse"
  tl="$(node scripts/timelapse.mjs --to "$yesterday" --jobs "${ART_JOBS:-2}" 2>&1)" || { printf '%s\n' "$tl" >> "$LOG"; fail "timelapse.mjs (app $commit)"; }
  printf '%s\n' "$tl" >> "$LOG"
  tl="$(printf '%s\n' "$tl" | grep '^timelapse: ' | tail -n 1)"; tl="${tl#timelapse: }"

  say "$result; timelapse $tl; app $commit"
  ;;

*)
  echo "run-nightly: the first argument is fetch, paint or deploy" >&2; exit 2 ;;
esac
