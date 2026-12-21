# HAND Learn lesson markup grammar

How a module fragment (`learn/content/<course>/<module>.html`) marks up its
checkpoint, so the page, the server and the agent endpoint all read it the
same way. `node learn/build.mjs` checks every rule here and fails with the
file and the question number when one is broken. Everything below is
optional: a module with none of it still builds and works.

## Choice question (as before)

```html
<div class="quiz-q" data-correct="b">
  <p class="quiz-q__text">1 · What does plan mode do?</p>
  <label><input type="radio" name="q1" value="a"> Builds at once</label>
  <label><input type="radio" name="q1" value="b"> Proposes a plan and changes nothing until you approve</label>
  <p class="quiz-q__why">Plan mode reads and proposes; it edits nothing until you say yes.</p>
</div>
```

The build turns each `.quiz-q` into a `<fieldset>` whose `<legend>` is the
question, and adds one more native radio, **I'm not sure** (value
`unsure`). Never use the value `unsure` yourself. Choosing it counts as a
miss and nothing more: the explanations show, and the learner tries again
as often as they like (the options are shuffled on each try).

## `data-why` on each option

One explanation per option, shown for every option after the learner checks
(not only the one they chose). Give every option one, or none.

```html
<label data-why="Right: it proposes and waits."><input type="radio" name="q1" value="b"> Proposes a plan</label>
```

No double quotes inside the text (it is an attribute); use `&quot;` if you
must. `.quiz-q__why` stays as the question's general explanation.

## Typed answer: `data-type="text"` and `data-accept`

One or two per module. Exactly one labelled text box, no options.

```html
<div class="quiz-q" data-type="text" data-accept="/clear; clear; /\/?clear( command)?/">
  <p class="quiz-q__text">5 · Which command wipes the chat and keeps your files?</p>
  <label>Type the command <input type="text" name="q5" autocomplete="off" spellcheck="false"></label>
  <p class="quiz-q__why"><code>/clear</code> empties the conversation.</p>
</div>
```

`data-accept` is a list split on `;`. Each entry is an accepted answer
compared with case, extra spaces, surrounding quotes or backticks and a
final full stop ignored. An entry in slashes, `/like this/`, is a pattern
that must match the whole answer, any case (it must compile). Typed answers
are graded by `core.gradeAnswer` on the page and on the server alike; keep
the accepted list generous (spellings, with and without the slash).

## `data-section`: the section an item tests

The id of a `section[data-pin]` on the same page. It powers **Check me** on
that section, **Quiz me on my pins** on the review page, and the "What you
missed" links after a checkpoint try.

```html
<div class="quiz-q" data-correct="a" data-section="fresh-sessions"> ... </div>
```

Aim for two items per section. A section with no tagged item shows a plain
**Skip this section** instead of Check me (recorded as skipped, not known),
and skipped sections feed review rounds.

## `data-step`: where Check me opens on a miss

The id of an element inside the `data-section` section (a step heading or
paragraph). On a miss, Check me opens the section there. Needs
`data-section`.

```html
<h3 id="claude-md-test">The catch: every line costs attention</h3>
...
<div class="quiz-q" data-correct="c" data-section="claude-md" data-step="claude-md-test"> ... </div>
```

## `data-review`: a review item for later modules

Mark two or three items per module. They come back in later checkpoints
("From earlier modules", two or three, not graded for the pass) and on the
course home's **Review** card about a day, a week and a month after the
module is finished. No streaks, no reminders, no emails.

```html
<div class="quiz-q" data-correct="b" data-section="compact-and-resume" data-review> ... </div>
```

Write review items so they make sense away from their page (no "as above").

## `data-verify` on a checklist label

The key of an achievement in the course's `achievements.json`. When the
learner's agent has checked that achievement off, the box is ticked for them
and labelled "checked by your agent".

```html
<label data-verify="cleared-a-session"><input type="checkbox"> I cleared a session and started a task fresh</label>
```

## Baseline (`baseline.json`) additions

- `"intent": true` asks "How do you plan to use this course?" (I plan to
  finish, I'm looking around, I need one part). Stored on the enrollment;
  the coach view counts completion among "plan to finish".
- `"readiness": [{ "id", "text", "options": [{ "value", "label", "door"? }] }]`
  asks about the learner's computer. Never graded, no `module` or `knows`.
  An option's `door` suggests that door on the result.

## Registry (`courses.json`) addition

- `canNow` on a module: the "You can now ..." line the course map shows once
  the module is finished. Plain words, what the learner can do now.
