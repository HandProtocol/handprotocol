#!/usr/bin/env bash
# Publish Three Hands Healing (https://3handshealing.com) to its own Netlify project
# ("3handshealing", account cryptokoh). The site is NOT git-linked: this script is the only
# way it goes live, so it refuses unless this folder is clean and HEAD is origin/main
# (scripts/publish-guard.sh at the repo root; PUBLISH_ANYWAY=1 for emergencies only).
#
#   ./scripts/publish-thh.sh "what changed"
#
# Deploys from inside this folder so the CLI reads this folder's netlify.toml (publish
# public/, functions netlify/functions), never the hand repo's root one. Functions cache is
# always skipped so an engine change can never ship stale.
set -euo pipefail
cd "$(dirname "$0")/.."
REPO="$(git rev-parse --show-toplevel)"
"$REPO/scripts/publish-guard.sh" .
SITE_ID="$(node -e "import('./site.config.mjs').then(m=>console.log(m.default.netlifySiteId))")"
case "$SITE_ID" in
  5d0bc794-27d0-4af8-b1b1-1116b34e6350) ;;
  *) echo "site.config.mjs netlifySiteId is '$SITE_ID', not the 3handshealing project; stop" >&2; exit 1 ;;
esac
# The functions bundle needs node_modules (netlify deploy --build does not install).
[ -d node_modules ] || npm ci --no-audit --no-fund
npm test
TOKEN="${NETLIFY_AUTH_TOKEN:-$(python3 -c "import json;print(json.load(open('$HOME/.config/netlify/config.json'))['users']['65ff678f80077666077c6c55']['auth']['token'])")}"
NETLIFY_AUTH_TOKEN="$TOKEN" timeout 600 netlify deploy --prod --build --skip-functions-cache --site "$SITE_ID" --message "${1:-publish} (main@$(git rev-parse --short HEAD))"
