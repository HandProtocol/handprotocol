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
  - `js/paint.js`: the painting engine (`createPainter(canvas, data)`).
  - `js/state.js`: small pure helpers (URL hash, month names, labels).
  - `data/repo.json`: the data the painting is made from.
  - `fonts/`: Caveat, Inter Tight and JetBrains Mono, self-hosted (OFL, see `fonts/OFL.txt`).
  - `icons/`, `favicon.svg`, `manifest.webmanifest`, `sw.js`: the installable app.
- `scripts/build-data.mjs`, `scripts/scrub.mjs`: build `data/repo.json` from git.
- `scripts/icons.mjs`: paints a picture in a headless browser and crops the app icons.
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

## Deploy

art.handprotocol.org is its own Netlify site, deployed by CLI from this folder
(`art/netlify.toml` publishes `public/` and sets the security headers, so the
repo root `netlify.toml` does not apply).

- Netlify site `hand-watercolour`, id `3ab439d4-9c38-4499-9c20-8dfb59b4f2fe`,
  custom domain art.handprotocol.org (a NETLIFY record in the handprotocol.org
  zone). It is not linked to the repo, so pushing to main does not deploy it.
- To deploy, from `art/` with the Netlify token in `NETLIFY_AUTH_TOKEN`:
  `npx netlify-cli deploy --prod --dir public --site 3ab439d4-9c38-4499-9c20-8dfb59b4f2fe`
- After refreshing the data or changing the app, run `npm run stamp` and `npm test` first.
