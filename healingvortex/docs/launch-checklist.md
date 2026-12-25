# Launch checklist: from preview to public

The preview at `preview--healingvortex-box.netlify.app` is kept out of search and says it is a preview. Before the page is shared with customers:

## Decisions (the owner)
- [ ] Confirm every line marked (confirm) in `copy.md`: sizes, contents, yearly price, shipping, pickup, skip and cancel rule, gift wording.
- [ ] Choose who takes payment on January 11 and how reserved people get their link.
- [ ] Choose which address is notified of each sign-up, and who owns the list.
- [ ] Check the ZIP code (the shop's site prints 78754; Westgate Blvd is usually 78745). The page leaves it out.
- [ ] One honest photo if possible: the shelves, the packing, or the first packed box. It is the review's top content fix.

## The page
- [ ] Put it on its real address (a subdomain of the shop's domain, or a path on it).
- [ ] Remove `X-Robots-Tag: noindex, nofollow` from `netlify.toml` and `<meta name="robots" content="noindex">` from `index.html`.
- [ ] Replace the preview address in `og:image`, `twitter:image` and `og:url`; add `<link rel="canonical">`.
- [ ] Add `robots.txt` (allow all, name the sitemap) and `sitemap.xml`.
- [ ] Remove the footer line "This is a preview. Prices and details may change before January 11."
- [ ] Add prices to structured data only once they are final.
- [ ] Turn on a Netlify form notification (email or webhook) for `hv-reserve`.
- [ ] Look in the Netlify Forms spam folder during the first days: an automated test was filed there.

## After January 11
- [ ] The countdown switches by itself to "Box No. 1 is out. Reserve Box No. 2." Update the dates in the copy for the second box.
