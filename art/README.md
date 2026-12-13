# HAND, in watercolour

A generative watercolour painting of the HAND Protocol code, made into a small
installable web app for art.handprotocol.org.

Each top-level folder of the repo is one pool of pigment, sized by its lines of
code. Real lines of that folder's code (with anything personal taken out) are
written faintly into the wash. Channels join folders whose code names each
other's paths, and a test strip along the bottom shows commits by month. A
slider repaints the code as it was in any month, and "Watch it grow" plays the
months through.

## Layout

- `public/`: the app, static files only, no build step.
  - `index.html`, `css/app.css`, `js/app.js`: the page.
  - `daily/index.html`, `js/daily.js`: the Daily pieces page.
  - `js/paint.js`: the painting engine (`createPainter(canvas, data)`).
  - `js/state.js`: small pure helpers (URL hash, month names, labels).
  - `js/layout.js`: the splitter maths for the desk layout.
  - `js/days.js`: daily-piece dates (in Austin), seeds and the archive index.
  - `data/archive/`: the daily pieces. Made by `scripts/daily.mjs`, never committed.
  - `data/repo.json`: the data the painting is made from.
  - `fonts/`: Caveat, Inter Tight and JetBrains Mono, self-hosted (OFL, see `fonts/OFL.txt`).
  - `icons/`, `favicon.svg`, `manifest.webmanifest`, `sw.js`: the installable app.
- `scripts/build-data.mjs`, `scripts/scrub.mjs`: build `data/repo.json` from git.
- `scripts/icons.mjs`: paints a picture in a headless browser and crops the app icons.
- `scripts/daily.mjs`, `scripts/daily.sh`, `scripts/headless.mjs`: the daily piece (below).
- `scripts/deploy.sh`: a manual deploy that keeps the daily pieces (see Deploy).
- `tests/`: `node --test`.
- `reference/`: the original single-file painting the engine came from. Not
  published, and unlike the app it loads its fonts from outside.

## Refresh the data

```sh
cd art
npm run data        # rebuilds public/data/repo.json from origin/main
```

The builder needs `/usr/share/dict/words` (or `ART_DICT` pointing at a word
list); the word list's hash is recorded in `repo.json` as `dict`, and the tests
check a rebuild on this machine used the same one. Read the new `repo.json`
before you ship it: it is public. Grouped pools (the small folders, and the
private folders) ship only a count, never the folder names.

## Test

```sh
npm test            # node --test 'tests/*.test.mjs'
```

## Make the icons

```sh
node scripts/icons.mjs [seed]
```

Needs Playwright and its headless Chromium. It looks for Playwright in the
global node_modules of the running Node; set `PLAYWRIGHT_MODULE` and
`CHROME_PATH` if yours are elsewhere.

## Preview

```sh
python3 -m http.server -d public 8080
```

Then open http://localhost:8080/. The service worker is not registered on
localhost (so you always see fresh files); add `?sw` to the URL to try it.

When any app-shell file changes, run `npm run stamp`: it writes a hash of the
shell files into `VERSION` in `public/sw.js`, so installed copies update.
`npm test` fails while the stamp is out of date.

## The page on a wide screen

On a window at least 900 by 560 pixels the app fits the screen without scrolling: the painting
takes the largest 2400x1560 box the room allows, the colour map scrolls in its own panel, and a
splitter between them sets the map's width (drag it, or focus it and use the arrow keys,
Page Up/Down, Home and End; double-click or Enter resets). The fold button turns the map into a
slim rail. Both are remembered in `localStorage` (`hand-art-layout`). Smaller windows and phones
keep the stacked page.

## The daily piece

Each day the app keeps that day's painting: a copy of `repo.json` as it stood that day
(`data/archive/YYYY-MM-DD.json`, the date in Austin), painted with a seed read off the date
(2026-12-12 paints with seed 20261212), plus a 640px WebP thumbnail when Playwright is there to
paint it. `data/archive/index.json` lists the days. The Daily pieces page (`/daily/`) shows them
newest first; a tile opens the app at `/#day=YYYY-MM-DD`, which paints that day's snapshot.

The live site is the store, so no snapshot is ever committed (`art/.gitignore`) and any machine
can do the run:

```sh
node scripts/daily.mjs     # fetch the live archive, rebuild repo.json, keep today, thumbnail, stamp, test
scripts/daily.sh           # check out origin/main, daily.mjs, then deploy if NETLIFY_AUTH_TOKEN is set; one line out
```

`daily.mjs` first downloads the live `index.json` and every day missing here; any failure stops
the run, so a deploy never drops kept days. A 404 on the live index stops it too, unless you pass
`--first-run` (no daily piece has ever been kept) or this machine still holds days, which the run
then puts back. If the live index lists a day whose snapshot is gone, the run stops and names it;
`--drop-missing` drops that day from the index. Then it keeps today. A day already kept stays as
it was (`--force` replaces it, but copies already installed on a phone or desktop keep the day
they cached). `--date YYYY-MM-DD` keeps a past day (never a future one), painted from origin/main
as it stood at the end of that day in Austin; that is how to fill a day the timer missed. A
thumbnail that fails is logged and the day is kept without one (the page paints a draft). Other
flags: `--no-fetch`, `--no-build`, `--no-thumb`, `--no-test`, `--pull-only` (only download the
archive); `ART_BASE` points it at another copy of the site. It never deploys.

`daily.sh` is for a clone kept only for this job. Each run fetches, refuses to go on if anything
in `art/` other than `public/data/repo.json` has local changes, checks out origin/main detached
(`ART_REF` overrides), runs `daily.mjs` (its arguments are passed on), and deploys only when
`NETLIFY_AUTH_TOKEN` is set (`ART_SITE_ID` overrides the site), with a pinned `netlify-cli`. A
lock (`flock`, `ART_LOCK`) stops two runs overlapping. It prints one line: what was kept, the app
commit, and whether it went out. Each run rebuilds the tracked `public/data/repo.json`; that
change is expected, is not committed, and is reset by the next run.

The very first run, once this app is on main: `scripts/daily.sh --first-run`.

It needs node 22, git and flock, a clone of this repo with an `origin` it can fetch, and the word
list the data builder uses (see Refresh the data). Playwright is optional (only the thumbnail
needs it; `PLAYWRIGHT_MODULE` and `CHROME_PATH` say where it is).

Keep the token in an environment file only you can read, never in a crontab:

```sh
# ~/.config/hand-art/env  (chmod 600)
NETLIFY_AUTH_TOKEN=...
```

A sample crontab line, once a day at 23:30 Austin time (cron runs in the machine's zone; `CRON_TZ`
where supported). On a laptop with nvm, give cron the full path to node:

```cron
CRON_TZ=America/Chicago
30 23 * * * PATH=/path/to/node/bin:/usr/bin:/bin; set -a; . $HOME/.config/hand-art/env; set +a; /path/to/hand-art-clone/art/scripts/daily.sh >> $HOME/hand-art-daily.log 2>&1
```

On a Linux server, a sample systemd service and timer (`systemctl --user enable --now hand-art-daily.timer`):

```ini
# ~/.config/systemd/user/hand-art-daily.service
[Unit]
Description=Keep today's HAND watercolour and deploy it

[Service]
Type=oneshot
WorkingDirectory=/path/to/hand-art-clone/art
EnvironmentFile=%h/.config/hand-art/env
ExecStart=/path/to/hand-art-clone/art/scripts/daily.sh

# ~/.config/systemd/user/hand-art-daily.timer
[Unit]
Description=Daily HAND watercolour

[Timer]
OnCalendar=*-*-* 23:30:00 America/Chicago

[Install]
WantedBy=timers.target
```

There is no `Persistent=true`: a run caught up the next morning would keep the wrong day. If a
run is missed, keep that day by hand with `scripts/daily.sh --date YYYY-MM-DD`.

Nothing installs a timer or cron job for you.

## Deploy

art.handprotocol.org is its own Netlify site, deployed by CLI from this folder
(`art/netlify.toml` publishes `public/` and sets the security headers, so the
repo root `netlify.toml` does not apply).

- Netlify site `hand-watercolour`, id `3ab439d4-9c38-4499-9c20-8dfb59b4f2fe`,
  custom domain art.handprotocol.org (a NETLIFY record in the handprotocol.org
  zone). It is not linked to the repo, so pushing to main does not deploy it.
- To deploy, from `art/` with the Netlify token in `NETLIFY_AUTH_TOKEN`: `scripts/deploy.sh`.
  It downloads the live daily archive into `public/data/archive/` first (and stops if it cannot),
  runs the tests, then deploys `public/`. Add `--first-run` only before any daily piece exists.
- Do not run `netlify deploy --dir public` yourself: a deploy replaces the whole site, the archive
  is not in git, so a plain deploy from a checkout without it deletes every daily piece.
- After refreshing the data or changing the app, run `npm run stamp` first.
