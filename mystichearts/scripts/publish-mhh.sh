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
# PRACTICE=1, only together with DRAFT=name: the test deploy's private page keeps everything it is given in that one
# deploy's own store and never touches the real records (netlify/functions/lib/land3d-practice.mjs).
set -euo pipefail
if [ -n "${PRACTICE:-}" ] && { [ "$PRACTICE" != 1 ] || [ -z "${DRAFT:-}" ]; }; then echo "PRACTICE=1 goes with DRAFT=name, never with the live site; stop" >&2; exit 1; fi
if [ -n "${DRAFT:-}" ] && ! [[ "$DRAFT" =~ ^[a-z0-9][a-z0-9-]*$ ]]; then echo "DRAFT is a name of small letters, numbers and dashes; stop" >&2; exit 1; fi
PRACTICE="${PRACTICE:-}" DRAFT="${DRAFT:-}"; readonly PRACTICE DRAFT   # settled: a settings file read below that names either one stops the script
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
# The private page at /3dland/ (netlify/functions/land3d.mjs). Its files live outside git and are
# never copied into the public site folder: they ride along with that one function, which hands
# them only to a signed-in person. Every publish replaces the whole site, so a publish without
# them takes the page down: that needs LAND3D_SKIP=1 said out loud.
LAND3D_DIR="${LAND3D_DIR:-$HOME/Documents/handprotocol/mystichearts/barndo/viewer}"
if [ -f "$LAND3D_DIR/home.html" ]; then
  mkdir "$STAGE/land3d-files"
  (cd "$LAND3D_DIR" && find . -type f \( -name '*.html' -o -name '*.css' -o -name '*.js' -o -name '*.json' -o -name '*.glb' -o -name '*.gltf' -o -name '*.bin' -o -name '*.jpg' -o -name '*.png' -o -name '*.webp' -o -name '*.ttf' -o -name '*.woff2' -o -name '*.txt' -o -name '*.md' \) -print0 | cpio -0pdm --quiet "$STAGE/land3d-files")
  printf '[functions."land3d"]\n  included_files = ["land3d-files/**"]\n' > "$STAGE/netlify.toml"
  echo "3dland: $(find "$STAGE/land3d-files" -type f | wc -l) files, $(du -sh "$STAGE/land3d-files" | cut -f1), from $LAND3D_DIR"
elif [ "${LAND3D_SKIP:-}" = 1 ]; then
  echo "3dland: LAND3D_SKIP=1, publishing WITHOUT the private page (it will answer 'not published yet')" >&2
else
  echo "3dland: no files at $LAND3D_DIR. Set LAND3D_DIR to the viewer folder, or LAND3D_SKIP=1 to publish without the private page; stop" >&2; exit 1
fi
if [ -n "${PRACTICE:-}" ]; then
  [ -d "$STAGE/land3d-files" ] || { echo "PRACTICE=1 needs the private page's files; stop" >&2; exit 1; }
  # The render machine's key for this preview only: made now, ridden along with the function, and kept on this computer.
  KEY_FILE="${XDG_STATE_HOME:-$HOME/.local/state}/land3d/practice-$(printf %s "$DRAFT" | tr -c 'A-Za-z0-9-' _).key"
  (umask 077; mkdir -p "$(dirname "$KEY_FILE")"; rm -f "$KEY_FILE"; node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("base64url"))' > "$KEY_FILE")
  # Two lists of emails, one a line, kept on this computer and never in the repo. owners.txt: who may invite people on the
  # preview, as LAND3D_OWNERS does on the live site; without it nothing is sent. guests.txt: on the guest list from the start.
  OWNER_FILE="$(dirname "$KEY_FILE")/owners.txt" GUEST_FILE="$(dirname "$KEY_FILE")/guests.txt"
  node -e 'const fs = require("fs"), [key, owners, guests, out] = process.argv.slice(1);
    const list = (file, what) => { const all = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").map((l) => l.trim()).filter(Boolean) : [], bad = all.filter((l) => !/^[^\s@,]+@[^\s@,]+\.[^\s@,]{2,}$/.test(l)).length; if (bad) { console.error(`3dland: ${bad} line(s) of the ${what} file are no email; stop`); process.exit(1); } return all; };
    const own = list(owners, "owner"), first = list(guests, "guest"); if (!own.length) { console.error(`3dland: ${owners} names nobody, so nobody could invite; stop`); process.exit(1); }
    fs.writeFileSync(out, JSON.stringify({ studio: true, renderKey: fs.readFileSync(key, "utf8"), owners: own, guests: first })); console.log(`3dland: ${own.length} can invite, ${first.length} on the guest list from the start`);' "$KEY_FILE" "$OWNER_FILE" "$GUEST_FILE" "$STAGE/land3d-practice.json"
  # feedback-to.txt, in the same folder, when it is there: one address the preview's Feedback button mails to. Not there: kept, not mailed.
  node -e 'const fs = require("fs"), [file, out] = process.argv.slice(1); if (fs.existsSync(file)) fs.writeFileSync(out, JSON.stringify({ ...JSON.parse(fs.readFileSync(out, "utf8")), feedbackTo: fs.readFileSync(file, "utf8").trim() }));' "$(dirname "$KEY_FILE")/feedback-to.txt" "$STAGE/land3d-practice.json"
  # simple-codes.txt, in the same folder: the two short numbers of the preview's vault door, "admin NUMBER" and "guest NUMBER". Only their hashes are sent.
  node scripts/simple-codes.mjs "$(dirname "$KEY_FILE")/simple-codes.txt" "$STAGE/land3d-practice.json"
  sed -i 's/^export const PRACTICE = false;$/export const PRACTICE = true;/' "$STAGE/functions/lib/practice/on.mjs"
  grep -qx 'export const PRACTICE = true;' "$STAGE/functions/lib/practice/on.mjs" || { echo "the practice switch could not be set; stop" >&2; exit 1; }
  printf '{ "private": true }\n' > "$STAGE/package.json"
  (cd "$STAGE" && npm install --no-audit --no-fund --ignore-scripts --silent @netlify/blobs@10.7.0)
  printf '[functions."land3d"]\n  included_files = ["land3d-files/**", "land3d-practice.json"]\n' > "$STAGE/netlify.toml"
  echo "3dland: PRACTICE, nothing here touches the real records. The render machine's key for it: $KEY_FILE"
elif [ -n "$(find "$STAGE" -name 'land3d-practice*.json' -print -quit)" ] || ! grep -qx 'export const PRACTICE = false;' "$STAGE/functions/lib/practice/on.mjs"; then
  echo "something of a practice preview is in this publish; stop" >&2; exit 1
fi
if [ -n "$(find "$STAGE" -name node_modules -prune -o \( -name 'simple-codes*.txt' -o -name 'live-codes*.txt' -o -name 'practice-codes*.txt' \) -print -quit)" ]; then echo "the list of practice codes is in this publish; stop" >&2; exit 1; fi
if [ -n "$(find "$STAGE/site" -ipath '*3dland*' -print -quit)" ]; then echo "something named 3dland is in the public site folder; stop" >&2; exit 1; fi
# DRAFT=name makes a test deploy at its own address (name--mysticheartshealing.netlify.app) and leaves the live site alone.
MODE=(--prod); [ -n "${DRAFT:-}" ] && MODE=(--alias "$DRAFT")
(cd "$STAGE" && NETLIFY_AUTH_TOKEN="$TOKEN" timeout 600 netlify deploy "${MODE[@]}" --no-build --dir site --functions functions --site "$SITE_ID" --message "${1:-publish} (main@$SHA)")
# Tell Bing about the pages (IndexNow). A failure here never undoes the deploy.
# SKIP_INDEXNOW=1 publishes without telling Bing.
[ -n "${DRAFT:-}" ] && exit 0
[ "${SKIP_INDEXNOW:-}" = 1 ] && { echo "IndexNow skipped (SKIP_INDEXNOW=1)"; exit 0; }
node scripts/indexnow.mjs || echo "IndexNow ping failed; the deploy itself is fine" >&2
