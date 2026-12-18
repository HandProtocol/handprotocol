# Ed's Barber Shop: notes for whoever edits this next

This folder is dot-named so a deploy never publishes it.

- **Edit `index.html` only.** Then run `node .tools/build-es.mjs`, which writes `es/index.html` from the
  Spanish held in `data-es`, `data-es-alt`, `data-es-aria-label` and `data-es-split`. `--check` fails if it is stale.
- **Reviews are word for word from Google** (`biz/eds-hair-austin/lead.md`). Trim to whole sentences, never reword.
- **`/img/*` is cached for a year.** A changed picture needs a new file name.
- **Hours, address or phone changed?** Update the page, the structured data in the head, and `llms.txt`.
- **On a content change**, set `<lastmod>` in `sitemap.xml`.
- **After a deploy, tell Bing** (it feeds several AI assistants) with the key file next to `index.html`:
  `curl "https://api.indexnow.org/indexnow?url=https://eds-barbershop.com/&key=<name of the .txt key file>"`, and again for `/es/`.
- Before a deploy, diff `index.html` on `main` against the live page. Site id and account: `biz/eds-hair-austin/lead.md`.
