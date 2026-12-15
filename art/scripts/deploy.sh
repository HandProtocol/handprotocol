#!/usr/bin/env bash
# Deploy art.handprotocol.org by hand, without losing the daily pieces.
# A Netlify deploy replaces the whole site, and the daily archive (public/data/archive/) is kept
# only on the live site, never in git. So this first downloads the live archive into this checkout
# (scripts/daily.mjs --pull-only), stops if it cannot, then runs the stamp check and the tests,
# then deploys public/. Needs NETLIFY_AUTH_TOKEN.
#   ART_SITE_ID   the Netlify site (default: hand-watercolour, see art/README.md)
# Any arguments go to daily.mjs (--first-run before the first daily piece exists).
set -euo pipefail

art="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
site="${ART_SITE_ID:-3ab439d4-9c38-4499-9c20-8dfb59b4f2fe}"
netlify='netlify-cli@26.0.0'
cd "$art"

if [ -z "${NETLIFY_AUTH_TOKEN:-}" ]; then echo 'deploy: NETLIFY_AUTH_TOKEN is not set; nothing deployed' >&2; exit 1; fi

node scripts/daily.mjs --pull-only "$@"
npm test
npx --yes "$netlify" deploy --prod --dir public --site "$site" --message "app $(git rev-parse --short HEAD)"
