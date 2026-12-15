#!/usr/bin/env bash
# Sets up the nightly art.handprotocol.org job on a server. A human runs it, as root, from a
# checkout of this folder (art/server). It is safe to run again: it rebuilds the image and
# rewrites the wrapper, the cron entry and the log rotation, and never touches the keys, the
# sources config, the .env and deploy.env files or anything the job keeps. See README.md.
#   HAND_ART     /opt/hand-art      the job's folder on the host
#   KOHSI_APP    /opt/kohsi/app     Kohsi's deployed checkout, mounted read-only, never fetched
#   ART_IMAGE    hand-art           the image name
#   ART_UID      10001              the user the paint and deploy steps run as (not root)
#   MONOREPO_URL https://github.com/HandProtocol/handprotocol.git  (public, cloned over https)
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
base="${HAND_ART:-/opt/hand-art}"
kohsi="${KOHSI_APP:-/opt/kohsi/app}"
image="${ART_IMAGE:-hand-art}"
uid="${ART_UID:-10001}"
mono_url="${MONOREPO_URL:-https://github.com/HandProtocol/handprotocol.git}"

[ "$(id -u)" = 0 ] || { echo 'install: run as root (sudo)' >&2; exit 1; }
command -v docker >/dev/null || { echo 'install: docker is not installed' >&2; exit 1; }
command -v flock >/dev/null || { echo 'install: flock is missing (util-linux)' >&2; exit 1; }

echo "install: folders under $base"
mkdir -p "$base"/{repos,keys,static,cache,frames,work,logs/paint,bin}
chmod 700 "$base/keys"
chmod 755 "$base" "$base/repos" "$base/static" "$base/logs"
for f in .env deploy.env; do [ -f "$base/$f" ] || install -m 600 /dev/null "$base/$f"; chmod 600 "$base/$f"; done
grep -q '^# ART_REF' "$base/.env" || printf '%s\n' '# ART_REF=<the full SHA of the reviewed app commit>   (required; ART_JOBS=2 optional). No secrets here.' >> "$base/.env"
grep -q '^# NETLIFY_AUTH_TOKEN' "$base/deploy.env" || printf '%s\n' '# NETLIFY_AUTH_TOKEN=   (set it to deploy; only the deploy step sees this file)' >> "$base/deploy.env"

if [ ! -d "$base/repos/handprotocol/.git" ]; then
  echo "install: cloning the public monorepo (this takes a while)"
  git clone --quiet "$mono_url" "$base/repos/handprotocol"
fi
# What the paint step writes is owned by its own user, never root: it cannot reach anything else.
chown -R "$uid:$uid" "$base/repos/handprotocol" "$base/cache" "$base/frames" "$base/work" "$base/logs/paint"

echo "install: building the image $image"
docker build -t "$image" "$here"

echo "install: $base/bin/hand-art-nightly"
cat > "$base/bin/hand-art-nightly" <<EOF
#!/usr/bin/env bash
# Written by art/server/install.sh. Runs the nightly job once, in three containers that each get
# only what they need (see run-nightly.sh): fetch (the deploy keys, no app code), paint (the app,
# no keys, no token, private clones read-only, as user $uid) and deploy (the token, no app code).
# Arguments: --backfill and --first-run go to the paint step; --no-deploy skips the deploy.
set -uo pipefail
base='$base' kohsi='$kohsi' image='$image' uid='$uid'
now(){ date -u +%Y-%m-%dT%H:%M:%SZ; }
say(){ printf '%s hand-art nightly: %s\n' "\$(now)" "\$*"; }

exec 9>"\$base/run.lock"
flock -n 9 || { say 'another run is still going; skipped'; exit 0; }

# Every bind mount must exist as what it should be: docker would make a missing one an empty
# folder (--mount refuses instead, and these checks say why).
[ -f "\$base/sources.json" ] && [ ! -L "\$base/sources.json" ] || { say "FAILED: \$base/sources.json is not a file"; exit 1; }
[ -d "\$kohsi/.git" ] || { say "FAILED: no Kohsi checkout at \$kohsi"; exit 1; }
if grep -q '^NETLIFY_AUTH_TOKEN=' "\$base/.env"; then say "FAILED: move NETLIFY_AUTH_TOKEN from \$base/.env to \$base/deploy.env"; exit 1; fi

deploy=1 args=()
for a in "\$@"; do case "\$a" in --no-deploy) deploy=0 ;; *) args+=("\$a") ;; esac; done
bind(){ printf -- '--mount=type=bind,src=%s,dst=%s%s' "\$1" "\$2" "\${3:+,readonly}"; }
limits=(--rm --cpus 2 --memory 3g --memory-swap 3g --pids-limit 512 --security-opt no-new-privileges --cap-drop ALL)

# 1. fetch: root (the keys are root's), the keys and the bare clones, nothing else.
fetched="\$(docker run "\${limits[@]}" --name hand-art-fetch \\
  "\$(bind "\$base/keys" /keys ro)" "\$(bind "\$base/repos" /repos)" "\$(bind "\$base/sources.json" /config/sources.json ro)" \\
  "\$image" fetch)" || fetched="fetch: FAILED (painting the sources as they last were)"

# 2. paint: user \$uid, every repo read-only but the public monorepo clone, no keys, no token.
painted="\$(docker run "\${limits[@]}" --name hand-art-paint --user "\$uid:\$uid" --shm-size 512m \\
  --env-file "\$base/.env" \\
  "\$(bind "\$base/repos" /repos ro)" "\$(bind "\$base/repos/handprotocol" /repos/handprotocol)" \\
  "\$(bind "\$base/static" /static ro)" "\$(bind "\$base/cache" /cache)" "\$(bind "\$base/frames" /frames)" \\
  "\$(bind "\$base/work" /work)" "\$(bind "\$base/logs/paint" /logs)" \\
  "\$(bind "\$base/sources.json" /config/sources.json ro)" "\$(bind "\$kohsi" /sources/kohsi ro)" \\
  "\$image" paint "\${args[@]}")"; rc=\$?
painted="\$(printf '%s\n' "\$painted" | tail -n 1)"
if [ \$rc != 0 ]; then say "\${painted:-paint FAILED}; \$fetched"; exit 1; fi
summary="\${painted#*hand-art nightly: }; \${fetched#fetch: }"

# 3. deploy: user \$uid, the token, the built site read-only, no app code.
if [ \$deploy = 0 ]; then say "\$summary; not deployed (--no-deploy)"; exit 0; fi
if ! grep -q '^NETLIFY_AUTH_TOKEN=.' "\$base/deploy.env"; then say "\$summary; not deployed (no token in deploy.env)"; exit 0; fi
pub="\$(realpath -e "\$base/work/app/art/public" 2>/dev/null)"; toml="\$(realpath -e "\$base/work/app/art/netlify.toml" 2>/dev/null)"
case "\$pub" in "\$base/work/app/art/public") ;; *) say "FAILED: \$summary; the built site is not where it should be"; exit 1 ;; esac
case "\$toml" in "\$base/work/app/art/netlify.toml") ;; *) say "FAILED: \$summary; netlify.toml is not where it should be"; exit 1 ;; esac
app="\$(printf '%s\n' "\$summary" | grep -o 'app [0-9a-f]\{7,40\}' | tail -n 1)"; app="\${app#app }"
out="\$(docker run "\${limits[@]}" --name hand-art-deploy --user "\$uid:\$uid" -e HOME=/tmp \\
  --env-file "\$base/deploy.env" -e ART_APP_COMMIT="\$app" \\
  "\$(bind "\$pub" /site ro)" "\$(bind "\$toml" /config/netlify.toml ro)" \\
  "\$image" deploy 2>&1)" || { say "FAILED: \$summary; deploy: \$(printf '%s\n' "\$out" | tail -n 1)"; exit 1; }
say "\$summary; deployed"
EOF
chmod 750 "$base/bin/hand-art-nightly"

echo "install: /etc/cron.d/hand-art"
sed "s#/opt/hand-art#$base#g" "$here/hand-art.cron" > /etc/cron.d/hand-art
chmod 644 /etc/cron.d/hand-art

echo "install: /etc/logrotate.d/hand-art"
cat > /etc/logrotate.d/hand-art <<EOF
$base/logs/*.log {
  weekly
  rotate 8
  compress
  delaycompress
  missingok
  notifempty
  copytruncate
}
$base/logs/paint/*.log {
  su $uid $uid
  weekly
  rotate 8
  compress
  delaycompress
  missingok
  notifempty
  copytruncate
}
EOF

missing=()
[ -f "$base/sources.json" ] || missing+=("$base/sources.json (the private sources config, chmod 600)")
[ -d "$kohsi/.git" ] || missing+=("$kohsi (Kohsi's checkout)")
grep -q '^ART_REF=[0-9a-f]\{40\}$' "$base/.env" || missing+=("ART_REF=<full SHA of the reviewed app commit> in $base/.env (the job refuses to run without it)")
grep -q '^NETLIFY_AUTH_TOKEN=' "$base/.env" && missing+=("NETLIFY_AUTH_TOKEN is in $base/.env: move it to $base/deploy.env")
grep -q '^NETLIFY_AUTH_TOKEN=.' "$base/deploy.env" || missing+=("NETLIFY_AUTH_TOKEN in $base/deploy.env (until then nothing is deployed)")
if [ ${#missing[@]} -gt 0 ]; then
  echo 'install: done, but still to do:'; printf '  - %s\n' "${missing[@]}"
else
  echo 'install: done'
fi
echo "install: run it once by hand: $base/bin/hand-art-nightly --no-deploy"
