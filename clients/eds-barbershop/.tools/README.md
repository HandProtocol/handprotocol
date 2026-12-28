# Ed's Barber Shop: notes for whoever edits this next

This folder is dot-named so a deploy never publishes it.

- **Edit `index.html` only.** Then run `node .tools/build-es.mjs`, which writes `es/index.html` from the Spanish held
  in `data-es`, `data-es-split`, `data-es-alt`, `data-es-aria-label` and `data-es-data-label`.
- **Before a commit or a deploy: `node .tools/check.mjs`.** It fails when the Spanish page is stale, a quote is not
  word for word in `biz/eds-hair-austin/lead.md`, or the structured data says something the page does not.
- **Quotes:** trim to whole sentences, never reword.
- **No star average or review count on the page.** Both go out of date; the page links to Google instead.
- **Hours, address or phone changed?** Update the page and the structured data in the head.
- **On a content change**, set `<lastmod>` in `sitemap.xml`.
- **`/img/*` is cached for a year.** A changed picture needs a new file name.
- Before a deploy, compare `index.html` on `main` with the live page.
