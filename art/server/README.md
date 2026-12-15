# The nightly job on the server

Every night, shortly after midnight in Austin, the wrapper `/opt/hand-art/bin/hand-art-nightly` runs the `hand-art` image three times. Each container gets only what its step needs:

1. **fetch** brings the private bare clones up to date, each with its own read-only deploy key. This is the only step that sees `/keys`. It runs `fetch-sources.mjs`, which is baked into the image, so no code from the public repo runs next to the keys. It fetches only bare clones directly under `/repos` and never touches the public monorepo clone. It runs git with hooks, fsmonitor and credential helpers switched off. A fetch that fails does not stop the run: that source is painted as it last was, and the summary counts it.
2. **paint** runs the app, as user 10001 rather than root, with no keys and no token:
   - It fetches the public monorepo over https and checks the art app out at `ART_REF` in its own worktree. `ART_REF` is a reviewed commit SHA set in `/opt/hand-art/.env`. A branch name is refused, so nothing pushed to the public repo runs here until someone pins it.
   - It keeps the Austin day that just ended, rebuilt as it stood at its end, through `scripts/daily.mjs --site`. That makes the day the main page's piece, so the main page always shows a whole day's focus. `daily.mjs` also runs the stamp check and the tests.
   - It paints the new timelapse frames and stitches the videos with `scripts/timelapse.mjs`.
   - Every repo is read-only except the public monorepo clone, and Kohsi's checkout is read-only too.
3. **deploy** uploads `public/` with the netlify-cli baked into the image. That copy is installed at build time from `deploy-cli/package-lock.json`, so nothing is downloaded while the token is set. This is the only step that sees the token, from `/opt/hand-art/deploy.env`, and it runs no app code. It refuses a site folder that holds anything but plain files, because a link could point at `/proc/self/environ`, where the token is.

The wrapper takes a host-level lock, so an overlapping run is skipped cleanly. It checks that `sources.json` is a file and that Kohsi's checkout exists before anything starts. It mounts with `--mount`, which refuses a missing source instead of creating an empty folder. It prints one line and exits non-zero when a step fails.

The image (`Dockerfile`) is the official Playwright image pinned by digest, plus node 22 (checked by SHA-256), ffmpeg, git, ssh, the word list the scrub uses, netlify-cli from the lockfile, `run-nightly.sh` and `fetch-sources.mjs`. The art code comes from the monorepo clone at the pinned commit. To update the app, review the commit, put its SHA in `.env`, and the next run uses it; no rebuild is needed. A change to anything in `server/` does need `install.sh` again.

A Netlify personal access token covers every site on the account; Netlify has no token scoped to one site. That is why only the deploy step sees it.

## What lives where on the host

| Host | In the container | What |
| --- | --- | --- |
| `/opt/hand-art/repos/handprotocol` | `/repos/handprotocol` (paint only, writable) | the public monorepo, a normal clone over https, owned by user 10001 |
| `/opt/hand-art/repos/<name>.git` | `/repos/<name>.git` (fetch: writable; paint: read-only) | a bare clone of each other repo the config names, owned by root |
| `/opt/hand-art/keys/<name>` | `/keys/<name>` (fetch only, read-only) | one read-only deploy key per private repo, root-owned, chmod 600 |
| `/opt/hand-art/static/` | `/static/` (paint, read-only) | precomputed stats files (`scripts/export-stats.mjs`) for projects whose repo is gone |
| `/opt/kohsi/app` | `/sources/kohsi` (paint, read-only) | Kohsi's deployed checkout, read at `HEAD`, never fetched or changed; its `.git` must be readable by user 10001 |
| `/opt/hand-art/sources.json` | `/config/sources.json` (fetch and paint, read-only) | the private sources config, chmod 600 |
| `/opt/hand-art/.env` | environment of paint | `ART_REF=<full SHA>` (required), optional `ART_JOBS`; no secrets; chmod 600 |
| `/opt/hand-art/deploy.env` | environment of deploy | `NETLIFY_AUTH_TOKEN`, optional `ART_SITE_ID`; chmod 600, never printed |
| `/opt/hand-art/cache` | `/cache` (paint) | the blob cache and npm's cache |
| `/opt/hand-art/frames` | `/frames` (paint) | the timelapse frames (about 150 KB a day for both cuts) |
| `/opt/hand-art/work` | `/work` (paint); `work/app/art/public` is `/site` in deploy, read-only | the app worktree (with the kept archive and videos) and the paint lock |
| `/opt/hand-art/logs` | not mounted | `cron.log` (the one-line results), written by cron on the host |
| `/opt/hand-art/logs/paint` | `/logs` (paint) | `hand-art.log` (every paint step), owned by user 10001 |

The sources config is read inside the container, so its paths are the container paths in the middle column. A git source looks like this; the real list stays in the private config and never goes in this repo:

```json
{ "id": "<name>", "kind": "git", "path": "/repos/<name>.git", "ref": "main", "default": "<project-slug>",
  "fetch": { "sshKey": "/keys/<name>" } }
```

The fetch step fetches it with `GIT_SSH_COMMAND="ssh -i /keys/<name> -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes"`. GitHub's published host keys are baked into the image, so every connection is checked against them. A public repo uses `"fetch": {}`, which fetches over https. Kohsi's source has no `fetch` and its path is `/sources/kohsi` with `"ref": "HEAD"`.

## Install, step by step

All of this runs as root on the server.

1. **Docker, cron and logrotate.** Check with `docker version`, `systemctl status cron` and `which logrotate`.

2. **Get this folder.** Before `art/` reaches `main`, take it from the branch with a small sparse checkout:

   ```bash
   git clone --depth 1 --filter=blob:none --sparse -b feat/art-app \
     https://github.com/HandProtocol/handprotocol.git /opt/hand-art/src
   git -C /opt/hand-art/src sparse-checkout set art/server
   ```

   Later, update it with `git -C /opt/hand-art/src pull`.

3. **Run the installer.**

   ```bash
   bash /opt/hand-art/src/art/server/install.sh
   ```

   It makes the folders, writes empty `/opt/hand-art/.env` and `deploy.env` files if there are none, clones the public monorepo if it is missing, and gives what the paint step writes to user 10001. It builds the image `hand-art` and writes the wrapper `/opt/hand-art/bin/hand-art-nightly`, `/etc/cron.d/hand-art` and `/etc/logrotate.d/hand-art`. Then it lists anything still missing. It never touches the keys, the sources config, the two env files or what the job keeps, so you can run it again at any time. These variables change its defaults: `HAND_ART` (`/opt/hand-art`), `KOHSI_APP` (`/opt/kohsi/app`), `ART_IMAGE` (`hand-art`), `ART_UID` (`10001`) and `MONOREPO_URL`.

   If an earlier version of the job is installed, move `NETLIFY_AUTH_TOKEN` from `.env` to `deploy.env` and add `ART_REF` (step 7).

4. **The repos.** For each private repo in the config, with its deploy key already in `/opt/hand-art/keys/<name>`:

   ```bash
   GIT_SSH_COMMAND="ssh -i /opt/hand-art/keys/<name> -o IdentitiesOnly=yes" \
     git clone --bare git@github.com:<owner>/<name>.git /opt/hand-art/repos/<name>.git
   ```

   For a public repo, use `git clone --bare https://github.com/<owner>/<name>.git /opt/hand-art/repos/<name>.git`. Check each bare clone's branch with `git -C /opt/hand-art/repos/<name>.git branch`. The config names `main`, so if a repo uses another branch, change that source's `ref`.

5. **Static stats.** For a project whose repo is gone, export its stats on a machine that has a copy: `node art/scripts/export-stats.mjs <repo> <slug> --out <file>.json`. Copy the file into `/opt/hand-art/static/` under the name the config uses. Export it again whenever that local copy changes.

6. **The sources config.** Copy the private server config to `/opt/hand-art/sources.json`, then run `chmod 600` on it. Check that every path in it is a container path (see the table above).

7. **The app commit.** Review the art app at the commit you want to run (on `feat/art-app` until `art/` is merged, then on `main`). Then put its full SHA in `/opt/hand-art/.env` as `ART_REF=<40 hex characters>`. The job refuses to run without one. To update the app later, review the new commit and change this line.

8. **The deploy token.** Edit `/opt/hand-art/deploy.env` with an editor, not with `echo`, so the token stays out of the shell history. Add `NETLIFY_AUTH_TOKEN=...` there and never in `.env`; the wrapper refuses to run if `.env` holds it. Without the token the job builds everything and deploys nothing.

9. **The first run, without deploying.** On a new machine, build every past day first:

   ```bash
   /opt/hand-art/bin/hand-art-nightly --backfill --no-deploy
   tail -n 50 /opt/hand-art/logs/paint/hand-art.log
   ```

   On a laptop with a warm cache the backfill takes about half a minute. Here the cache starts cold, so it takes longer. The first timelapse paints every frame, both cuts, at about 2 to 4 seconds a frame on 2 CPUs. Quiet runs fold to 3 frames, which leaves about 330 frames, so give it 15 to 25 minutes. After that, each night paints one frame. The exception is a layout change (a new project, a pool that has outgrown its place, or a new month), which repaints every frame once.

10. **The first deploy.** If the live site has no archive yet, run `/opt/hand-art/bin/hand-art-nightly --first-run` once. Otherwise, wait for cron. Once the server deploys, turn off any laptop timer that runs `scripts/daily.sh`, so that only one machine deploys.

## The schedule

Cron runs in the server's clock, UTC. `hand-art.cron` runs the job at **06:20 UTC**, which is 00:20 in Austin in winter (CST, UTC-6) and 01:20 in summer (CDT, UTC-5). Either way it runs just after an Austin day ends, and that finished day is the one it keeps. `node server/schedule.mjs cron` prints the line, `node server/schedule.mjs yesterday` prints the day a run would keep now, and `tests/server.test.mjs` checks both. If the server is not on UTC, change the hour in `/etc/cron.d/hand-art`.

## Limits

Each container gets 2 CPUs, 3 GB of memory with no extra swap, 512 processes, `no-new-privileges` and no Linux capabilities. Paint also gets 512 MB of `/dev/shm` for Chromium. A backfill peaks at about 430 MB. The timelapse holds two Chromium pages (`ART_JOBS`, default 2). A lock on the host (`/opt/hand-art/run.lock`) skips a run if the last one is still going.

## Logs

- `/opt/hand-art/logs/cron.log` gets one line a night, for example: `2026-12-13T06:24:51Z hand-art nightly: <daily result>; timelapse 330 frames for 497 days ..., 1 frames painted ...; app 1a2b3c4; 9 sources fetched, 0 failed; deployed`. A failure line has `FAILED:` in it.
- `/opt/hand-art/logs/paint/hand-art.log` has every paint step's output.
- Both are rotated weekly and kept for 8 weeks (`/etc/logrotate.d/hand-art`; the paint log is rotated as user 10001).

## Running it by hand

```bash
/opt/hand-art/bin/hand-art-nightly --no-deploy   # fetch and paint, no deploy
/opt/hand-art/bin/hand-art-nightly               # what cron runs
docker run --rm --entrypoint bash -it hand-art   # a shell in the image (no mounts)
```

To try the paint step on a laptop without Docker, run `run-nightly.sh paint`. It reads every path from the environment: `ART_REPOS`, `ART_MONOREPO`, `ART_WORK`, `ART_LOGS`, `ART_SOURCES`, `ART_CACHE`, `ART_FRAMES`, `ART_REF` and `ART_JOBS`. Set `ART_ALLOW_MOVING_REF=1` to allow a branch name in `ART_REF`.

## Privacy

This folder is public. It names no private repo, and the job never prints the token. Only the private `sources.json` on the server says which repos are read. What the job ships is limited by the engine, just as it is on the laptop: private projects ship a name and sizes only, and the private pool ships one total.
