#!/usr/bin/env bash
# Build the site at the root path and deploy it to its own Netlify project
# ("mysticheartshealing", serving https://mhh.handprotocol.org). The Kohsi address, the
# Mystic Hearts publishable key and the Say hello endpoint come from .env.production;
# passing them on the command line keeps .env.local (the local Kohsi) out of the export.
# Always --site scoped: the hand repo is linked to the handprotocol site, so a bare deploy
# would overwrite handprotocol.org.
# Refuses unless this folder is clean and HEAD is origin/main (scripts/publish-guard.sh at the
# repo root), so a feature branch or a parked worktree can never go live. PUBLISH_ANYWAY=1 is
# the emergency override; merge the published state to main right after.
set -euo pipefail
cd "$(dirname "$0")/.."
"$(git rev-parse --show-toplevel)/scripts/publish-guard.sh" .
# The live-vs-main health check reads the commit from the deploy message (main@<sha>).
SHA="$(git rev-parse --short HEAD)"
SITE_ID=42024948-6847-476f-9878-ef1dd6601261
set -a; . ./.env.production; set +a
export NEXT_PUBLIC_SITE_URL="${NEXT_PUBLIC_SITE_URL:-https://mysticheartshealing.com}"
NEXT_PUBLIC_BASE_PATH= npx next build
if grep -rqsE "localhost:[0-9]{2,5}|127\.0\.0\.1:[0-9]{2,5}" out; then echo "the export points at a local address (a local Kohsi?); stop" >&2; exit 1; fi
if grep -rqsE "koordi\.handprotocol\.org|akosi\.handprotocol\.org|kohsi\.net" out; then echo "the export names a Kohsi platform address; customers must only see book.mysticheartshealing.com (white label); stop" >&2; exit 1; fi
TOKEN="${NETLIFY_AUTH_TOKEN:-$(python3 -c "import json;print(json.load(open('$HOME/.config/netlify/config.json'))['users']['65ff678f80077666077c6c55']['auth']['token'])")}"
# Deploy from a copy outside the repo: inside it the CLI reads the hand repo's netlify.toml,
# runs that build and bundles HAND's functions and edge functions with this site.
STAGE="$(mktemp -d)"; trap 'rm -rf "$STAGE"' EXIT
cp -a out "$STAGE/site"
# The team list's API (/api/todo, netlify/functions/todo.mjs): zero dependencies, so a plain copy bundles.
cp -a netlify/functions "$STAGE/functions"
(cd "$STAGE" && NETLIFY_AUTH_TOKEN="$TOKEN" timeout 600 netlify deploy --prod --no-build --dir site --functions functions --site "$SITE_ID" --message "${1:-publish} (main@$SHA)")
# Tell Bing about the pages (IndexNow). A failure here never undoes the deploy.
node scripts/indexnow.mjs || echo "IndexNow ping failed; the deploy itself is fine" >&2
