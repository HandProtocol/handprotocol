# The nightly job for art.handprotocol.org (see README.md here): the daily piece, the timelapse
# and the deploy, in one container that the OVH server runs from cron.
#
# The image holds the tools and the two steps that see secrets: fetch-sources.mjs (the deploy
# keys) and the deploy (the Netlify token, through the netlify-cli installed here from a lockfile).
# The art code itself is checked out at run time from the public monorepo clone, at the commit
# pinned in ART_REF, and runs only in the paint step, which sees neither. A change to this file,
# run-nightly.sh, fetch-sources.mjs or deploy-cli/ needs install.sh again (it rebuilds).
#
# The base is the official Playwright image for the Playwright version the laptop paints with
# (1.58.2, chromium headless shell 1208), pinned by digest (the v1.58.2-noble tag as of
# 2026-12-12). It ships node 24; the app is developed on node 22, so node 22 is laid over it,
# checked against nodejs.org's SHA-256.
FROM mcr.microsoft.com/playwright:v1.58.2-noble@sha256:6446946a1d9fd62d9ae501312a2d76a43ee688542b21622056a372959b65d63d

ARG NODE_VERSION=22.16.0
ARG NODE_SHA256=f4cb75bb036f0d0eddf6b79d9596df1aaab9ddccd6a20bf489be5abe9467e84e
ARG PLAYWRIGHT_VERSION=1.58.2

# ffmpeg stitches the timelapse, git and ssh read the sources, wamerican is the word list the
# scrub needs (the same package the laptop uses), util-linux has flock.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg git openssh-client wamerican util-linux ca-certificates curl xz-utils \
 && rm -rf /var/lib/apt/lists/*

RUN curl -fsSLo /tmp/node.tar.xz "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz" \
 && echo "${NODE_SHA256}  /tmp/node.tar.xz" | sha256sum -c - \
 && mkdir -p /usr/local/node && tar -xJf /tmp/node.tar.xz -C /usr/local/node --strip-components=1 \
 && rm /tmp/node.tar.xz
ENV PATH=/usr/local/node/bin:$PATH

# The Playwright package for scripts/headless.mjs; its browsers are the image's (/ms-playwright).
RUN npm install -g "playwright@${PLAYWRIGHT_VERSION}" && node -e "process.exit(+process.versions.node.split('.')[0] === 22 ? 0 : 1)"
ENV PLAYWRIGHT_MODULE=/usr/local/node/lib/node_modules/playwright/index.mjs
# The same browser the laptop paints with (scripts/headless.mjs), so frames match.
ENV CHROME_PATH=/ms-playwright/chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell
RUN test -x "$CHROME_PATH"

# GitHub's published host keys (api.github.com/meta), so the first fetch is verified, not trusted.
RUN printf '%s\n' \
  'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' \
  'github.com ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBEmKSENjQEezOmxkZMy7opKgwFB9nkt5YRrYMjNuG5N87uRgg6CLrbo5wAdT/y6v0mKV0U2w0WZ2YB/++Tpockg=' \
  >> /etc/ssh/ssh_known_hosts

# The mounted repos belong to another user on the host, and Kohsi's checkout is read-only.
RUN git config --system --add safe.directory '*'

# netlify-cli for the deploy step, every dependency pinned by deploy-cli/package-lock.json, so
# nothing is resolved at deploy time while the token is set.
COPY deploy-cli/package.json deploy-cli/package-lock.json /usr/local/lib/hand-art/deploy-cli/
RUN cd /usr/local/lib/hand-art/deploy-cli && npm ci --omit=dev --no-audit --no-fund \
 && ln -s /usr/local/lib/hand-art/deploy-cli/node_modules/.bin/netlify /usr/local/bin/netlify \
 && netlify --version

ENV ART_CACHE=/cache ART_FRAMES=/frames ART_SOURCES=/config/sources.json TZ=UTC
COPY run-nightly.sh /usr/local/bin/run-nightly.sh
COPY fetch-sources.mjs /usr/local/lib/hand-art/fetch-sources.mjs
RUN chmod 755 /usr/local/bin/run-nightly.sh && chmod 644 /usr/local/lib/hand-art/fetch-sources.mjs
ENTRYPOINT ["/usr/local/bin/run-nightly.sh"]
