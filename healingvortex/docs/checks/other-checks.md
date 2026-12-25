# Other checks on the first full build (2026-12-25)

Target: https://preview--healingvortex-box.netlify.app (draft deploy, kept out of search on purpose).

## Lighthouse (Chrome DevTools MCP, mobile, navigation)
- Accessibility 96, Best Practices 100, SEO 60, Agentic Browsing 100. 50 audits passed, 2 failed.
- Failed: color-contrast on the scrolling band's hidden copies (the tool cannot see the ink ground behind them; visible text is yellow on ink). Fixed in the fix pass by putting the ground on the text elements.
- Failed: is-crawlable, because of the `noindex` this preview carries on purpose. That alone takes SEO to 60.
- This Lighthouse tool does not score performance. Speed numbers come from the jury run: mobile LCP 804 ms on a throttled phone, CLS 0.

## HAND client SEO audit (`seo.mjs audit <url>`, 86 checks)
- 88/100 (B). 68 passed, 2 fail, 7 warn, 4 info, 5 skipped. Launch gate: blocked (1).
- The blocker is the `X-Robots-Tag: noindex, nofollow` header. Expected on a preview; lift it at launch.
- Fail: `og:image` was a relative address, so link previews could not load it. Fixed.
- Warn, fixed now: missing `og:url`; `/index.html` answers as a copy of the home page (now a 301); no JSON-LD (a `Store` block with name, site and street address was added, facts only).
- Warn, left for launch: no robots.txt, no sitemap, no canonical link, the page still calls itself a preview.

## The real form
- One reservation sent through the live form in a headless browser: the page showed the right "reserved" message and Netlify stored the entry with the right size and billing, but filed it as spam (automated browser). A plain post was accepted normally.
- So: sign-ups are stored, and the Netlify spam folder must be checked. Both test entries were deleted.

## Scripted checks by the build agents
- No console errors. No sideways scroll at nine widths from 360 to 1920.
- Text contrast measured from pixels at 390, 768 and 1440: lowest 4.67:1. Exception kept on purpose: the coloured letters of "Healing" in the wordmark (1.5 to 4.1 on cream) are the shop's logo; the full name is also in the page title and the visible text.
- Every control at least 44px tall at 390. Tab reaches every control.
- Reduced motion: nothing animates. JavaScript off: all content and all form groups show, and the form still posts.

---

# The same checks on the final build (2026-12-25, evening)

After the fix pass, the look change, the 3D hero box, the removal of the scrolling band and the generated pictures.

## Lighthouse (mobile)
- Accessibility 100, Best Practices 100, Agentic Browsing 100. SEO 63: the one failed audit is the search block this preview carries on purpose.

## HAND client SEO audit
- 89/100 (B), 68 passed. The launch gate is blocked only by the search block.
- New warning: the "What's inside" picture is lazy-loaded and the tool guesses it is the largest thing on the first screen. It sits below the first screen at 1440x900 and on phones, so lazy loading is right. Left as is.
- Still waiting for the real domain: robots.txt, sitemap, canonical link, the word "preview".

## Jury measurements (throttled phone, software graphics)
- Home: 0 errors, no sideways scroll, no small touch targets, 0 serious accessibility flags, mobile largest paint 1.05 s, layout shift 0.
- Jury audit: 0 FAIL, 3 WARN (canonical, robots.txt, sitemap).
- Page weight as the audit counts it: about 681 KB with every picture, of which pictures are 607 KB. Pictures load only as the visitor reaches them. The 3D library adds about 200 KB compressed and is fetched after the page has painted.
- The tool still reports the Monthly switch's focus ring as invisible. Checked by hand earlier: a white ring and a dark ring, clearly visible. The tool compares the ring with the button's own colour.

## The 3D box, on real hardware
- This laptop's built-in graphics (Intel UHD 620): a steady 60 frames a second at full quality, worst frame 17 ms, measured in a real Chrome over two three-second windows.
- The check tools run on software graphics, where 3D is slow by nature. On the first run that showed 14 frames a second on the simulated phone. A safety was added because of it: the scene watches its own frame rate, first draws fewer pixels, and on a device that is still slow plays the opening once and then holds a still. Very slow devices go straight to the still. With the safety in, the same tool measured 39 on the simulated phone and 53 on desktop.
- Not tested: a real phone. The founder should open the preview on one.
- Reduced motion, Save-Data, no WebGL and no JavaScript never fetch the 3D library; the drawn box stays.

## The real form, again
- One reservation posted to the live form after all the changes: stored by Netlify with the right fields (box, Vortex Box, monthly), then deleted.

## By hand
- Full-page screenshots at 390 and 1440 looked at section by section after each change.
- Phone layout of the questions, the form and the footer photographed from the live page (an agent's stitched full-page shot was wrong at the bottom; the page was fine).

