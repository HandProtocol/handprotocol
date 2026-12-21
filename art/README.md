# HAND, in watercolour

A generative watercolour painting of the HAND Protocol code, made into a small
installable web app for art.handprotocol.org.

Each HAND project is one pool of pigment, sized by its lines of code, across every repo HAND
works in (the monorepo, design-kit and the private repos the sources config names). Real lines of
a public project's own code (with anything personal taken out) are written faintly into the
wash; private projects are painted by name and size only, and the smaller private ones fall
together into one unnamed pool, "private work". Channels join projects whose code names each
other's folders or domains, and a test strip along the bottom shows commits by month. A slider
repaints the code as it was in any month, "Watch it grow" plays the months through, and the
archive keeps one snapshot per day (the frames of a timelapse).

A snapshot that carries its day paints with focus: the projects whose code changed that day are
fresh (fuller glazes, a darker tide line at the rim, a soft bloom ring and new drops, stronger the
more lines changed, on a log scale up to 3,000), the rest are dry (fewer, paler layers, fewer
drops). A pencil note at the top left says the day's top three ("Today: HAND Academy +1,877
−4,601 · ...", "On 3 March 2026: ...", or "A quiet day."), lifted out of the wash so it reads over
a pool. The colour map lists named projects by size, then the demo sites, private work and
earlier work, each row with that day's change; a private project's card shows its kind, never its
languages.

## Layout

- `public/`: the app, static files only, no build step.
  - `index.html`, `css/app.css`, `js/app.js`: the page.
  - `daily/index.html`, `js/daily.js`: the Daily pieces page: the film (when
    `video/timelapse.mp4` is there), the progress strip (`js/focus.js`), the timelapse player
    (`js/timelapse.js`) and every day's piece. `js/progress.js` holds their pure helpers.
  - `js/paint.js`: the painting engine (`createPainter(canvas, data)`).
  - `js/state.js`: small pure helpers (URL hash, month names, labels).
  - `js/layout.js`: the splitter maths for the desk layout.
  - `js/days.js`: daily-piece dates (in Austin), seeds and the archive index.
  - `data/archive/`: the daily pieces. Made by `scripts/daily.mjs`, never committed.
  - `data/repo.json`: the data the painting is made from.
  - `fonts/`: Caveat, Inter Tight and JetBrains Mono, self-hosted (OFL, see `fonts/OFL.txt`).
  - `icons/`, `favicon.svg`, `manifest.webmanifest`, `sw.js`: the installable app.
- `scripts/engine.mjs`: reads the sources, maps paths to projects, makes a snapshot of any day.
- `scripts/build-data.mjs`, `scripts/scrub.mjs`: build `data/repo.json` (today) through the engine.
- `scripts/backfill.mjs`: a snapshot for every past day into `data/archive/`.
- `scripts/export-stats.mjs`: turns a repo into a static source (numbers only).
- `sources.example.json`: the public sources and the monorepo's folder-to-project map.
- `scripts/icons.mjs`: paints a picture in a headless browser and crops the app icons.
- `scripts/daily.mjs`, `scripts/daily.sh`, `scripts/headless.mjs`: the daily piece (below).
- `scripts/deploy.sh`: a manual deploy that keeps the daily pieces (see Deploy).
- `tests/`: `node --test`.
- `reference/`: the original single-file painting the engine came from. Not
  published, and unlike the app it loads its fonts from outside.

## Sources and projects

The data is built from a sources config: `--sources <file>`, else `$ART_SOURCES`, else
`~/.config/hand-art/sources.json`; with none of those, `sources.example.json` (public sources
only). The real config is private (it names private repos and paths), lives outside the repo
(chmod 600) and starts with `"extends": "@art/sources.example.json"`, adding projects and sources.
A source with the same `id` overrides fields of the example's (the server points `monorepo` at its
own clone); `prepend` adds map rules in front of the example's.

- `projects`: `{ slug: { name, kind, visibility, pigment?, domains?, written?, countDirs? } }`, or
  `{ group: "private" }` (painted only inside the unnamed "private work" pool, never named, no
  numbers of its own) or `{ group: "legacy" }` (the faint "earlier work" pool). `kind` is core,
  platform, anchor, reciprocate, client or founder. Code is written only for `visibility: public`
  projects in `public: true` sources. `countDirs` counts the folders under a path (`{n} demo sites`).
- `sources`, each `{ id, kind, ... }`:
  - `git`: `path` (a repo or bare repo; `@self` is the clone this app runs from), `ref`, `public`,
    `primary` (its commit signs the painting), `default` (the project for paths no rule matches),
    `map` (ordered rules `["glob or folder/", slug]` or `{ slug, include: [...], exclude: [...] }`),
    `fetch` (`{}` or `{ "sshKey": "/path/to/deploy-key" }`: `daily.mjs` fetches every branch of it
    first), `optional` (left out when the path is missing).
  - `static`: `path` to a stats file made by `scripts/export-stats.mjs`, `project` its slug. For a
    repo that is gone (Nored Farms): `node scripts/export-stats.mjs <repo> <slug> --out file.json`.
    The file holds per-day numbers only, no paths or names.

The monorepo map (`sources.example.json`), in short: `web/demos/` is the demo-sites pool (a count
of sites, never written, no business names); `biz/` is Develop (unwritten); named folders go to
their projects (Mystic Hearts, Three Hands Healing in `3handshealing/`, `clients/3handshealing/` and
`web/3handshealing/`, HAND Academy in `learn/`, `web/academy/` and, before December 2026, `web/learn/`, the clients under `clients/`, and so on);
`sweetspot/`, `web/landingpage/`, `web/legacy/` and `projects/spin/` are earlier work; the site's
own pages under `web/` (listed by name) and the plumbing (`netlify/`, `scripts/`, `services/`,
`docs/`, `plans/`, `.github/`, `.claude/`, root files) are HAND Protocol. Everything else, including
any new top folder, any new folder under `web/` or `clients/`, the private pages, and pages that are
internal or behind the preview gate (left unmapped on purpose), goes to private work until it is
mapped. `tests/leak.test.mjs` lists every monorepo folder that lands in private work and checks
that no shipped data file names one.

Pool sizes: a pool's radius is k·√lines, with k = 0.9 while the whole codebase is at most 461,050
lines (the size the painting was designed at) and 0.9·√(461,050 / total) past that, so the pools
cover about as much paper however large the code grows. A painting, and every frame of a film,
uses one total. Each label is placed nearer its own pool's rim than any other pool's, and is
written smaller rather than under a neighbour when the paper is crowded.

Commit counts: a source with a `default` counts every commit; a source mapped only in part counts
only the commits that touch a mapped path, and a map rule that matches nothing in the source's
history is logged.

koh.lol came into the monorepo with its own history (August 2025 on). Until the merge that brought
it in, the engine paints its own history under `kohdotlol/`, so the early days are not empty.

## Refresh the data

```sh
cd art
npm run data        # rebuilds public/data/repo.json from every source as it is now
node scripts/backfill.mjs             # a snapshot per past day into public/data/archive/
node scripts/backfill.mjs --from 2026-11-01 --to 2026-11-30 --force   # rebuild a range
```

Each snapshot is the `repo.json` contract: `projects` (`slug, name, lines, files, langs, color,
pigment, code, kind, visibility, group?, memberCount?`), `links` and `history` keyed by slug,
`months`, `totals`, and `day` (`{ date, projects: { slug: { added, removed, commits } } }`, lines
added and removed in code and commits that Austin day; the private pool is one summed entry). The
day ends at midnight in Austin, and each source is read as it stood then (first-parent on the
monorepo's main). Backfilled days write at most 16 code lines per project, a day kept by
`daily.mjs` 44. Each kept snapshot carries `builtAt`, when it was built: when two machines hold
different builds of a day, the newer one wins (`daily.mjs` fetches a live day built later than its
own copy), and the pages ask for a day's files with a version made from the index entry
(`days.js` `snapshotPath`), so the service worker fetches a rebuilt day again. Day files are
written through a temp file, so a killed run never leaves half a file.
`index.json` entries carry `focus`, the day's top three projects by lines changed.

Line counts and scrubbed code candidates are cached by git blob SHA in `$ART_CACHE` (default
`~/.cache/hand-art/blobs`), so a run reads only new blobs. The cache file's name carries a hash of
the scrub, the engine and the reference set; a change to any of them starts a new file, and the
files of older versions are deleted.

The builder needs `/usr/share/dict/words` (or `ART_DICT` pointing at a word
list); the word list's hash is recorded in `repo.json` as `dict`, and the tests
check a rebuild on this machine used the same one. Read the new `repo.json`
before you ship it: it is public. The private-work pool ships one total, never the
projects in it. `tests/leak.test.mjs` scans every public file for the private repo names, paths,
authors, commit subjects and branches of the real sources config (skipped without one).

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
Index entries also carry `changes` (`{ slug: [added, removed] }`), so the page reads one file for:

- **Focus over time**: one column a day (about 120 across, older days a scroll to the left), a
  stack of washes per project sized by the lines it changed that day, in its pigment. Pointing
  at a day (or a first tap) says its top projects; pressing it opens that day's piece. "Most
  focus this week" sums the last seven days, and the legend filters the strip to one project.
- **The timelapse**: every kept day, oldest first, painted as a half-size draft with one seed and
  today's layout, so pools grow in place, with the date and the day's focus. About 8 days a
  second at 1x (2x and 4x too; days are dropped rather than falling behind), a slider to scrub,
  and with reduced motion no playing, only the slider. Snapshots load a few at a time ahead of
  the playhead. Labels are placed once for the whole layout and each pool keeps its hue from day
  to day (`steady`, `pinLabels`), so nothing jumps. When `public/video/timelapse.mp4` exists (made
  by `scripts/timelapse.mjs`, with `timelapse-poster.jpg`), the film shows above with its controls
  and a download link; a phone held upright gets `timelapse-vertical.mp4` instead.
- **The film** (`scripts/timelapse.mjs`): one frame per day, but a run of quiet days (no line
  changed anywhere) folds to at most three frames, so the film keeps moving. A pool worked on stays
  wet for a few frames and dries (60% of its wetness left each day) instead of flickering, the
  glaze barely changes with focus, and the bloom ring and wet edge show the work. The vertical cut
  is painted again on a portrait sheet (1560x2080, larger pencil) that fills the width, with the
  title, date and focus above it.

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
it was (`--force` replaces it; installed copies fetch the new build, see Refresh the data).
`--site` also makes the kept day the main page's piece (the server's nightly job keeps the day that
just ended with `--site`, so the main page always shows a whole day's focus, "On 11 December:
..."). `--date YYYY-MM-DD` keeps a past day (never a future one), painted from origin/main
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

It needs node 22, git and flock, a clone of this repo with an `origin` it can fetch, the word
list the data builder uses (see Refresh the data), and the sources config (`ART_SOURCES`, with
`ART_CACHE` for the blob cache, both in the environment file below). A source whose fetch fails is
painted as it last was, and the one-line result says how many were stale. Playwright is optional (only the thumbnail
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

Nothing installs a timer or cron job for you. Once the server's nightly job (`server/`) deploys,
let it be the only machine that deploys: turn off any laptop timer, and deploy by hand with
`scripts/deploy.sh` only when the server is not running. (A newer build of a day wins either way,
but two deployers can still race.)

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
