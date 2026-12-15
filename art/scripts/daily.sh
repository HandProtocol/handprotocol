#!/usr/bin/env bash
# The daily piece for art.handprotocol.org: bring this clone to origin/main, keep today's painting,
# and deploy the site when NETLIFY_AUTH_TOKEN is set (without it, nothing is deployed). Prints one
# line. Works from a cron job or a systemd timer on any machine with node 22, git, flock and a
# clone of the repo kept only for this job: each run checks out origin/main (detached), so the app
# that goes out is always main's, never whatever this clone last had.
#   ART_SITE_ID   the Netlify site (default: hand-watercolour, see art/README.md)
#   ART_REF       what to deploy (default origin/main)
#   ART_LOCK      the lock file that stops two runs overlapping (default /tmp/hand-art-daily.lock)
# Any arguments go to daily.mjs (for example --first-run, --date YYYY-MM-DD, --drop-missing).
set -uo pipefail

# All of it runs from main(), which bash reads whole before it starts: the checkout below may
# rewrite this very file.
main(){
  local art site ref netlify out result dirty commit dep
  art="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  site="${ART_SITE_ID:-3ab439d4-9c38-4499-9c20-8dfb59b4f2fe}"
  ref="${ART_REF:-origin/main}"
  netlify='netlify-cli@26.0.0' # pinned: the token is in the environment when it runs
  cd "$art" || exit 1

  exec 9>"${ART_LOCK:-/tmp/hand-art-daily.lock}"
  if ! flock -n 9; then say "another run is still going; skipped"; exit 0; fi

  if ! out="$(git fetch --quiet origin main 2>&1)"; then
    printf '%s\n' "$out" >&2; say "FAILED: git fetch origin main; nothing kept or deployed"; exit 1
  fi
  if ! git cat-file -e "$ref:art/scripts/daily.mjs" 2>/dev/null; then
    say "FAILED: $ref has no art/scripts/daily.mjs; nothing kept or deployed"; exit 1
  fi

  # The last run's repo.json is the only change this job makes to tracked files; anything else
  # means someone edited this clone, and that is not what should go live.
  dirty="$(git status --porcelain -- . | grep -v ' art/public/data/repo\.json$')"
  if [ -n "$dirty" ]; then
    printf '%s\n' "$dirty" >&2; say "FAILED: this clone has local changes in art/; nothing kept or deployed"; exit 1
  fi
  git checkout --quiet -- public/data/repo.json 2>/dev/null
  if ! out="$(git checkout --quiet --detach "$ref" 2>&1)"; then
    printf '%s\n' "$out" >&2; say "FAILED: git checkout $ref; nothing kept or deployed"; exit 1
  fi
  commit="$(git rev-parse --short HEAD)"

  if ! out="$(node scripts/daily.mjs "$@" 2>&1)"; then
    printf '%s\n' "$out" | tail -n 40 >&2; say "FAILED: daily.mjs at $commit; nothing deployed"; exit 1
  fi
  result="$(printf '%s\n' "$out" | grep '^daily: ' | tail -n 1)"
  result="${result#daily: }"

  if [ -z "${NETLIFY_AUTH_TOKEN:-}" ]; then
    say "$result; app $commit; not deployed (no NETLIFY_AUTH_TOKEN)"; exit 0
  fi

  if ! dep="$(npx --yes "$netlify" deploy --prod --dir public --site "$site" --message "daily piece $(date +%F), app $commit" 2>&1)"; then
    printf '%s\n' "$dep" | tail -n 20 >&2; say "$result; app $commit; DEPLOY FAILED"; exit 1
  fi
  say "$result; app $commit; deployed"
}

say(){ printf '%s hand-art daily: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

main "$@"
exit
