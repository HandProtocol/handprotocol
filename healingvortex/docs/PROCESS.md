# From a ramble to a launch page

How the Healing Vortex Mystery Box page was made in one sitting on 2026-12-25. Written for the HAND design workshop as a worked example: what was said, what was asked, which skill did what, what went wrong, and what to copy next time.

The page: a pre-launch site for a monthly crystal mystery box from a real shop in South Austin. First box out January 11, 2027.

## The process on one page

1. **Ramble.** Say what you want out loud, unsorted. Don't tidy it first.
2. **Orient.** Before designing, look at what already exists: the folder, earlier notes, the tools on hand.
3. **Look at references.** Search a gallery of real sites (Lapa Ninja) for the parts you need. Note what each one teaches.
4. **Ask.** A few questions only the owner can answer. Offer choices, not blanks.
5. **Research the real brand.** Find what the client already has: site, logo, words, colours.
6. **Shape.** Write the brief: who, one main action, direction, sections, states, what it must never be.
7. **Show, don't describe.** Build the top of the page in several looks and put them on a link.
8. **Build.** Finish the chosen look from written copy, not from imagination.
9. **Test for real.** Send a real sign-up. Look where the data lands.
10. **Check blind.** Have something that never saw the brief score what is on screen.
11. **Fix, check again, send, write it down.**

Steps 4, 7 and 10 are where a person or a fresh pair of eyes corrects the machine. Skipping them is how you get a confident wrong page.

## 1. The ramble

Spoken, about a minute. Trimmed only for length:

> Let's make one of the most beautiful web pages and mystery box product launch for the Healing Vortex mystery box or crystal box or monthly crystal mystery box. Come up with different product ideas, but let's use Impeccable to come up with our landing page and sell, saying we're launching on January 11th. [...] sign up now to get monthly or yearly [...] or you can donate if you don't want a box, or you can put your email on the list and think of other ideas [...] Use our Lapa Ninja for all of our elements for a professional shopping website. And then when you're finished, send [me] a link to the Netlify preview. And then after you use Impeccable, then use our other skills to check whether it's a good website [...] document how you do all this so that we can make a document and put in our design workshop.

What was in it, pulled apart:

- A product: a monthly crystal mystery box, launching January 11.
- Three ways to say yes: a box (monthly or yearly), a gift without a box, or just an email.
- Two idea lists wanted: product ideas and launch ideas.
- Tools named: Impeccable to design, Lapa Ninja for references, Netlify for the link, "our other skills" to check.
- Two closing jobs: email the link, document the process.

What was not in it: who the client is, what the brand looks like, prices, what "launching" means, where a gift goes. A ramble gives direction, not facts. The missing facts are what the questions are for.

## 2. Orient

- The project folder was empty. No earlier notes on this client existed.
- Read the standing notes that apply: deploy by command line (costs no build minutes), which model does what, how to drive a browser on this machine.
- The email address was heard wrong by voice input. It was matched to an address already on record in the repo rather than guessed.

**Lesson:** five minutes of looking saves an afternoon of building the wrong thing in the wrong place.

## 3. Impeccable's gates

Impeccable is the design skill. Its `craft` command will not let you write page code until three things exist:

- **PRODUCT.md**: who it is for, voice, what it must not look like. It may not be written from the first prompt alone; the owner has to answer questions first.
- **A shape brief** the owner has confirmed.
- **A visual direction** the owner has seen.

This feels slow. It is the reason the page is not generic. Every gate below caught a wrong guess.

## 4. References: Lapa Ninja (11 lookups)

Searches run: sites about crystals; subscription shops; pricing with a monthly/yearly switch; pre-launch heroes with an email field; how-it-works sections; "what's inside" sections; question lists.

What each reference taught:

- [Crystals](https://www.lapa.ninja/post/crystals/): the look every crystal shop has (pale ground, scattered stones, thin serif). Useful as the thing to avoid, and for one idea: a card that comes with each stone.
- [Jackie](https://www.lapa.ninja/post/shop-jackie/): the skeleton of a subscription box page: box in the hero, three steps, questions.
- [Bloom & Wolf](https://www.lapa.ninja/post/bloomandwolf/): one strong colour behind one object.
- [Caphe Roasters](https://www.lapa.ninja/post/caphe-roasters/): a round seal sticker and confident colour bands.
- [Ruby](https://www.lapa.ninja/post/ruby/): outlined boxes, a scrolling band, a plan picker inside the product.
- [Lasso](https://www.lapa.ninja/post/lasso/): a monthly/yearly pill with a small saving note.
- [Overlay](https://www.lapa.ninja/post/overlay/): a one-field form in the hero.
- [Bedouin's Daughter](https://www.lapa.ninja/post/bedouins-daughter/): "what's inside" as numbered rows.

**Lesson:** use references for parts and for what to avoid. Write down what each one taught in one line; if you can't, you didn't need it.

## 5. First questions

Four questions in one box, each with choices. The answers, in the founder's words:

- Who is behind it, and where does a gift go? "[the owner's name], this is HAND helping." (A client's shop, not one of our own projects.)
- Who is it for? "this is not in relation to mystic hearts, research [the shop's site]."
- Which feel? "try several."
- What price? "lets do from 17 to 55."

Two of my guesses died here. I had assumed the brand might belong to another HAND community, and I had recommended a red-rock look. Both were wrong.

**Lesson:** offer your guesses as choices. A wrong choice costs the owner one click to correct. A wrong page costs a day.

## 6. Research the real brand

- The address given was a parked domain with no site.
- Trying nearby names found the real shop on a different ending of the same name: a crystal and metaphysical boutique on a hosted shop platform.
- The platform draws its pages with script, so a plain download saw nothing. Opening it in a headless browser gave the text, the menu, the address and the logo.
- The logo is an eight-blade rainbow pinwheel, and each blade already looks like a crystal shard. The eight colours were measured from the logo file, not eyeballed.
- A group photo of people on the shop's site was not used: no permission.

**Lesson:** the client's own mark beat every idea I had before seeing it. All three looks grew from the pinwheel.

## 7. Shape, and the second questions

The brief (in `design-brief.md`) fixed: the one main action (reserve a box, nothing charged today), three looks, the section order, every state the form and countdown can be in, and the rules for words (no health claims, nothing invented).

Second box of questions:

- Build from this brief? "show me the designs."
- What happens January 11? "Boxes go out that day."
- What does a gift do? "Supports the space."

**Lesson:** "show me the designs" is the most honest answer an owner can give to a written brief. People approve pictures, not paragraphs.

## 8. Show: three looks as real pages

One build agent made the top of the page (header, hero, countdown, "what's inside", a one-field sign-up) in three looks with a switcher:

- **A, Daylight:** warm white, the pinwheel blown up behind a sealed box.
- **B, Light in the box:** dark, a crack of rainbow light, beams behind the headline.
- **C, Turning wheel:** each section in one blade colour, poster type, a "1.11" seal.

It was put on a draft link and the founder was asked to pick.

The answer was "i dont see any."

The page was fine. The links were written above a question box, and the box hid them. The fix: check the page from outside first (it loaded, scripts on and off), open it in the browser on the founder's screen, and ask again with the link inside the question.

The next answer: "okay this is really good direction, can you give me a really good prompt for an image design tool."

**Lessons:**
- Put the thing to look at inside the question, not above it.
- When someone says they can't see it, check your side first, then put it in front of them.
- Build probes as real code when you can. Nothing was thrown away: look A's top became the final page.

## 9. The image prompt

Asked for mid-way, so it got its own file: `image-prompts.md`. One master prompt and four variants. The order is the lesson: subject, each object and its material, exact colours in order, background and light, where the empty space goes for a headline, mood in plain words, camera, then what to leave out. The "leave out" list names the clichés from PRODUCT.md so the tool does not drift into them.

One caution went with it: a generated photo is not the real box. Label it as an illustration, or photograph the first packed box the same way.

## 10. Build the full page

- All copy was written first, in `copy.md`, with every unconfirmed line marked. The builder typed nothing from imagination.
- The decision: look A as the base, with C's seal and scrolling band and B's glowing box for the mystery item and the final sign-up section.
- A fresh build agent did it, not the first one. A fresh agent reads 900 lines of code cheaply; the old one would drag its whole history into every step.
- The brief to the agent named the files, the section order, the form's field names and states, a ban list (gradient text, side-stripe borders, identical card grids, em dashes, pre-ticked boxes), and the browser checks it had to run before reporting.

The agent found a real bug by itself: a click on the submit button right after typing the email could be ignored. Before the fix 2 of 10 fast clicks sent; after, 10 of 10.

## 11. Test for real

One reservation was sent through the live form. The page said "Your Deep Vortex is reserved." The form service's count said zero.

Asking the service directly showed the entry was stored, with the right size and billing, in the spam folder: it had come from an automated browser. A plain post was accepted normally.

**Lesson:** "the page says done" is not proof. Look where the data lands. And tell the owner there is a spam folder.

## 12. Check with other skills

| Check | Skill or tool | Result on the first full build |
|---|---|---|
| Design score, blind | `/jury`: screenshots and measurements go to a fresh critic that never saw the code or the brief | Critic 7.0 of 10 on its strict scale; jury estimate about 8.1 (a rough offset from two sites) |
| Accessibility, best practices | Lighthouse through Chrome DevTools | Accessibility 96, Best Practices 100 |
| Search readiness | HAND's client SEO audit, 86 checks | 88 of 100; blocked for launch only by the "keep out of search" setting the preview carries on purpose |
| Speed | measured in the jury run on a throttled phone | Largest paint 0.8 s, no layout shift |
| States and edges | scripted browser checks by the build agents | no errors, no sideways scroll from 360 to 1920px, lowest text contrast 4.67:1, works with motion off and with script off |

The blind critic's one-line reading of the page was: "a South Austin crystal shop's sealed monthly mystery box, dated 1.11, bursting out of a colour vortex that you reserve before it ships." That matches the brief. If it had not, the page would be the thing to fix, not the critic.

Its top complaints: the default "not found" page, no real photographs, a loose "how it works", a hover that did nothing, a focus ring you couldn't see, fonts heavier than they needed to be. Full card in `checks/jury-scorecard.md`.

**Lesson:** the builder scores what it meant. A critic that only sees the screen scores what is there.

## 13. Fix, check again, send

The findings from all the checks went to one more build agent as a single numbered list: twelve fixes, in order, each with what "done" looks like.

What changed:

- A "not found" page in the site's own language ("Nothing in this box.").
- Fonts served from the site, as small files. No request leaves the site now. Page weight went from about 225 KB to 67 KB.
- A visible focus ring on the Monthly switch; the same lift on every gift tag; a clearer hover on the text link.
- A "Pause motion" button on the scrolling band. Anything that moves for more than five seconds needs one.
- Animation stops when its section is off screen.
- "How it works" tightened; the second quote made smaller; the phone hero shortened so the countdown shows on the first screen.
- Link-preview tags given full addresses; a plain structured-data block with only the shop's name, site and street address; `/index.html` now redirects to `/`.

Then the same checks ran again:

| Check | Before | After the fix pass |
|---|---|---|
| Lighthouse accessibility | 96 | 100 |
| Serious accessibility flags (axe) | 1 | 0 |
| HAND SEO audit | 88 (B) | 90 (A) |
| Page weight | about 225 KB | about 67 KB |
| Jury audit warnings | 9 | 4 (all four wait for the real domain) |

Two flags survived in the jury tool's own numbers: an "invisible" focus ring on Monthly and "no hover change" on the $11 tag. Both were checked by hand in a browser and both were the tool, not the page. The page scrolls smoothly, so the tool's pointer arrived before the tag did; and the tool compares a ring's colour with the button's own colour, missing the white ring between them.

**Lesson:** a second run is not optional, and neither is looking with your own eyes when a tool and a fix disagree. Sometimes the fix is wrong. Here the tool was.

## 14. Two more asks, mid-flight

While the checks were running, two more messages arrived from the founder:

> lets remove any of claude normal colors and styling

> lets make our box 3d, and have an animation of it opening and crystals and such comoing out

Neither was a problem with the process. This is what the process is for: a real page on a real link is the first moment a person can see what they actually want.

**The Claude look.** The first build had the habits a model reaches for when nobody stops it: a cream paper ground, warm brown ink, a soft serif headline, an asterisk "sparkle" between phrases, rows numbered 01 to 05. None of those came from the shop. They came from the model. The fix was not a new design; it was a list of what to remove and what replaces each one:

- cream ground and brown ink: a cool white and the logo's own neutral black
- soft serif headlines: a heavy, friendly sans; the wordmark set in a face close to the shop's real logo
- asterisks: a small drawn crystal
- 01 to 05: each row leads with a drawing of the thing itself; the mystery row leads with "?"
- the orange-leaning band and sticker: yellow and pink, both from the logo

The shop's eight rainbow colours stayed. They are the client's, measured from the logo file.

**The 3D box.** The drawn box in the hero became a real 3D scene: the shop's teal box, the lid swings open, light spills out, and the stones rise into a slow spiral that echoes the pinwheel. The rules written into the brief mattered more than the effect:

- it loads after the page has painted, so the page is not slower to appear
- with motion turned off on the device, it never loads: the drawn box stays
- the Pause motion button freezes it
- no script, or no 3D support: the drawn box stays
- the library is served from the site, with no outside request

Two more one-line asks followed while that was being built:

> open the preview when the 3d box is ready also remove the scrolling marque

> lets use codex to make images to make this page really come to life

**The scrolling band** came out whole. Its sentence was already said in the hero, so nothing was lost. One thing had lived on it: the Pause motion button. The pinwheel and the 3D box still move, so the button moved to the hero's corner instead of going away with the band. Removing a thing means checking what else was standing on it.

**The pictures.** A second tool, the Codex command line, made the illustrations: the open box, the three sizes, the mystery box, the logo rebuilt from eight crystal shards, a heart stone, loose gems, a card, a candle and a tin of tea. How it was done is in `image-prompts.md`. The parts worth copying:

- One test picture first. Look at it. Only then ask for the rest.
- Every prompt is two parts: what is in this picture, then one style block that is word for word the same in every prompt. The shared block is why nine separate pictures look like one set.
- Ask for a transparent background, so a picture can sit on any coloured band.
- "Clearly not a photograph" is in the style block on purpose. The pictures are illustrations, and the footer says so: "Pictures are illustrations. The stones in your box are picked by hand and will differ." A generated picture must never pass as a photo of the real product or the real shop.
- The requests ran from an empty folder with no shop name, address or person in any prompt.
- Each picture took one to two minutes, so they ran four at a time. The first try hung for seven minutes waiting for typed input that was never coming: read the log before waiting longer.

The pictures were trimmed, resized and compressed (about 0.9 MB for all of them, loaded only as the visitor scrolls to each), then placed by a build agent from a list that said which picture replaces which drawing.

**Lessons:**
- Name your own defaults. A model has a house style. If the owner did not ask for it and the brand does not have it, it is noise. Keep a list and check the first draft against it.
- Add the showpiece last, on top of a page that already works without it. Then it can fail, be paused or be skipped, and nothing breaks.
- Use each tool for what it is best at: one model to direct and judge, another to write code, an image tool for pictures. The brief between them is the work.

## 15. The last round

Everything ran once more on the final build: screenshots and measurements, Lighthouse, the SEO audit, a real sign-up through the live form, and a new blind critic who never saw the first score.

| Check | First build | Final build |
|---|---|---|
| Blind critic, overall | 7.0 | 7.0 |
| Lighthouse accessibility | 96 | 100 |
| Serious accessibility flags | 1 | 0 |
| Largest paint, throttled phone | 0.8 s | 1.05 s |
| HAND SEO audit | 88 | 89 |
| Real form test | stored (filed as spam) | stored, accepted |

The blind score did not move, and that is the most useful line in the table. The first round's faults were gone and the technical areas went up. But the two big additions arrived with a fault of their own: the real-time 3D box and the generated pictures show the same box and stones in two different renderings, and the second critic's first fix was "one visual world". Two good things added an hour apart, by two tools, from two briefs, did not match. Nobody had been asked to make them match.

Three more things came out of the last round:

- The check tool reported the 3D scene at 14 frames a second on its simulated phone. The tool draws with software, which is slow at 3D by nature, so the number was not a real phone. But it was a fair warning, so the scene got a safety: it watches its own speed, draws fewer pixels on a slow device, and on a very slow one plays the opening once and holds a still. On this laptop's real graphics it held 60. A real phone is still untested, and the document says so.
- The critic found a button on the dark 404 page whose hover turned it dark on dark. Real, checked by hand, fixed in three lines.
- A build agent reported a bug it had not caused: a missing space in one style rule that had quietly switched off the headline type on the questions list. One character.

**Lessons:**
- When you add two showpieces, write one line in each brief about the other. Consistency is nobody's job unless a brief makes it someone's.
- A score that does not move is still information. Read what changed underneath it.
- Say what was not tested. "Runs at 60 on a laptop, never tried on a phone" is a result. "Runs great" is not.

## Who did what

- **The orchestrating model** read, asked, wrote the brief and copy, judged screenshots, and decided. It wrote no page code.
- **Build agents (a cheaper, strong model)** wrote all code from written briefs, each with a hard token limit and a required browser check.
- **The blind critic (a mid model)** scored from screenshots only.

What it cost, so the next run can be budgeted:

- Three looks (first build): one build agent, about 168k tokens, 11 minutes.
- Full page: one build agent, about 195k tokens, 16 minutes.
- Blind critic, first score: about 88k tokens, under a minute.
- Fix pass: one build agent, about 145k tokens, 5 minutes.
- Look change, 3D box and band removal: one build agent, about 256k tokens, 27 minutes. It went past its 230k limit; a real-time 3D scene is the one big item here.
- Placing the pictures: one build agent, about 167k tokens, 11 minutes. Its limit was 110k; it went well past it.
- Blind critic, second score: about 100k tokens, under a minute.
- Pictures: nine requests to the image tool (and one that hung), one to two minutes each, about 13k tokens each on its own account.

Every brief stated a token limit and a required browser check. Two of the six agents ran past their limit. State the limit anyway: the others stayed inside it, and the brief's order ("finish and verify job 1 before job 2") is what keeps a cut-off run from leaving a broken page.

## What went wrong, plainly

1. I guessed whose brand it was, and guessed a look, before knowing either. Caught by asking.
2. The address given for the shop was a parked domain. Caught by loading it instead of trusting it.
3. The first browser tool had no browser installed for its version. Worked around by pointing it at the one on disk.
4. The designs were "shown" where they could not be seen. Caught by the founder; fixed by opening them directly.
5. The form test looked like a success and was sitting in spam. Caught by checking the service, not the screen.
6. The first build shipped a default "not found" page, an invisible focus ring and a dead hover. Caught by the blind check.
7. The first build looked like the model that made it: cream, brown, soft serif, sparkles. Caught by the founder in one line.
8. The check tool reported two faults that were not there. Caught by looking in a browser by hand.
9. The 3D box and the generated pictures were briefed apart and do not share one rendering style. Caught by the second blind critic. Not fixed yet: it is a design choice for the founder.
10. A picture request hung for seven minutes because of how it was called. Caught by reading the log.

None of these were caught by being careful in my own head. Each was caught by a question, a real test, or a second pair of eyes.

## The recipe

For the next page:

1. Let the person ramble. Pull out asks, tools named and missing facts.
2. Look at the folder and notes first.
3. Search references for parts; one line each on what it taught.
4. Ask up to four questions with choices. Put your guesses in as options.
5. Find the client's real site, logo and words. Measure colours from the file.
6. Write PRODUCT.md and a brief. Include what it must never be.
7. Build the top in two or three looks. Put the link inside the question.
8. Write all copy before building. Mark what is unconfirmed.
9. One build agent, one written brief, a token limit, a required browser check.
10. Send a real sign-up. Check where it lands. Delete the test.
11. Check the draft against the list of the model's own habits (cream, soft serif, sparkles, numbered rows) before the owner has to.
12. Run a blind score, Lighthouse and the SEO audit. Fix what they find. Run them again. When a tool and a fix disagree, look by hand.
13. Expect new asks once the page is on a link. Take each as one more small brief, and keep the page working between them.
14. Pictures: one test, one shared style block, transparent backgrounds, labelled as illustrations.
15. Keep it out of search until the owner approves. Write the launch checklist.
16. Send the link. Write this document.

## Files

- `../PRODUCT.md`: who, voice, what to avoid.
- `design-brief.md`: the brief and the three looks.
- `copy.md`: every word on the page.
- `image-prompts.md`: prompts for an image tool, and the set that was generated.
- `checks/`: the jury score card and the other check results.
- `launch-checklist.md`: what changes before it goes public.
- `../probes/three-looks/`: the three looks as first shown.
- `../site/`: the page.
