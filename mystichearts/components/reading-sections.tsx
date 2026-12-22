"use client";

import { BookOpen } from "lucide-react";
import type { ReactNode } from "react";
import { AlmanacDefs, Mark } from "./almanac/ornaments";
import { Tome } from "./book-stage";
import type { Door } from "./contact-modal";
import { chapterInfo, COMING_SOON, GATHERINGS, LAND, PRINCIPLES, THE_BOOK, VISION, type ChapterKey } from "./copy";
import { LandGallery } from "./land-gallery";
import { sectionId } from "./site-bar";
import { SPACE_GLYPHS } from "./story-sheet";
import "./reading-sections.css";

// The four chapters as ordinary sections of the page (2026-12-21), the same words the almanac
// carries (copy.ts), then the almanac itself as an extra. Nothing here waits on the scroll, fades,
// or has to be closed. `lead` is the chapter whose own address this page is (/the-land/ and so
// on): its title is then the page's h1, and the page starts at it.

function Section({ chapter, tone, children }: { chapter: ChapterKey; tone: "night" | "plum" | "paper"; children: ReactNode }) {
  const id = sectionId(chapterInfo(chapter).path);
  return (
    <section id={id} className={`rs rs-${chapter}`} data-tone={tone} aria-labelledby={`${id}-title`}>
      <div className="rs-in">{children}</div>
    </section>
  );
}

function Title({ chapter, lead, children }: { chapter: ChapterKey; lead: ChapterKey | null; children: ReactNode }) {
  const H = lead === chapter ? "h1" : "h2";
  return (
    <H className="rs-title" id={`${sectionId(chapterInfo(chapter).path)}-title`} tabIndex={-1} data-section-title="">
      {children}
    </H>
  );
}

export function ReadingSections({
  lead,
  bookOpen,
  onDoor,
  onBook,
}: {
  lead: ChapterKey | null;
  bookOpen: boolean;
  onDoor: (door: Door) => void;
  onBook: () => void;
}) {
  return (
    <>
      {/* the drawn marks the sections use; the almanac brings its own copy when it opens */}
      <AlmanacDefs />

      <Section chapter="vision" tone="night">
        <p className="rs-label">{VISION.kicker}</p>
        <Title chapter="vision" lead={lead}>
          {VISION.title[0]} <em>{VISION.title[1]}</em>
        </Title>
        <div className="rs-prose">
          {VISION.body.map((p) => (
            <p key={p}>{p}</p>
          ))}
          <p className="rs-small">{VISION.footnote}</p>
        </div>
        <blockquote className="rs-quote">{VISION.quote}</blockquote>
        <ul className="rs-tagline">
          {VISION.tagline.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </Section>

      <Section chapter="principles" tone="plum">
        <Title chapter="principles" lead={lead}>
          {PRINCIPLES.title}
        </Title>
        <p className="rs-lede">{PRINCIPLES.lede}</p>
        <p className="rs-label" id="principles-list">
          {PRINCIPLES.kicker}
        </p>
        <ul className="rs-nine" aria-labelledby="principles-list">
          {PRINCIPLES.items.map(([name, meaning]) => (
            <li key={name}>
              <h3>{name}</h3>
              <p>{meaning}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section chapter="land" tone="paper">
        <div className="rs-land-top">
        <div className="rs-land-head">
          <Title chapter="land" lead={lead}>
            {LAND.title}
          </Title>
          <p className="rs-lede">{LAND.lede}</p>
          <button className="rs-btn" type="button" onClick={() => onDoor("visit")}>
            Walk the land with us
          </button>
          <p className="rs-small">East Austin, Texas. The address comes with your visit.</p>
        </div>
        <div>
        <p className="rs-label" id="land-list">
          {LAND.kicker}
        </p>
        <ul className="rs-spaces" aria-labelledby="land-list">
          {LAND.spaces.map(([name, use], i) => (
            <li key={name}>
              <Mark id={SPACE_GLYPHS[i] ?? "star4"} />
              <h3>{name}</h3>
              <p>{use}</p>
            </li>
          ))}
        </ul>
        </div>
        </div>
        <LandGallery />
      </Section>

      <Section chapter="gatherings" tone="night">
        <Title chapter="gatherings" lead={lead}>
          {GATHERINGS.title}
        </Title>
        <p className="rs-lede">{GATHERINGS.lede}</p>
        <p className="rs-label" id="gatherings-list">
          {GATHERINGS.kicker}
        </p>
        <ul className="rs-kinds" aria-labelledby="gatherings-list">
          {GATHERINGS.kinds.map((kind) => (
            <li key={kind}>{kind}</li>
          ))}
        </ul>
        <div className="rs-ways">
          <div>
            <h3>The calendar</h3>
            <p>{GATHERINGS.fills}</p>
            <button className="btn btn-gold" type="button" onClick={() => onDoor("whatson")}>
              Open the calendar
            </button>
          </div>
          <div>
            <h3>{GATHERINGS.hosts.title}</h3>
            <p>{GATHERINGS.hosts.body}</p>
            <div className="rs-actions">
              <button className="btn btn-glass" type="button" onClick={() => onDoor("visit")}>
                Request the land
              </button>
              <button className="btn btn-glass" type="button" onClick={() => onDoor("hello")}>
                Ask a question
              </button>
            </div>
          </div>
        </div>
      </Section>

      <section className="rs rs-book" data-tone="plum" aria-labelledby="almanac-title">
        <div className="rs-in">
          <Tome open={bookOpen} onOpen={onBook} />
          <div>
            {/* said first, so the heading's "Until then" has something to follow */}
            <p className="rs-lede">
              {COMING_SOON.title[0]} {COMING_SOON.title[1]}
            </p>
            <h2 className="rs-title" id="almanac-title">
              {THE_BOOK.title[0]} <em>{THE_BOOK.title[1]}</em>
            </h2>
            <button type="button" className="btn btn-gold" onClick={onBook}>
              <BookOpen size={18} aria-hidden="true" />
              {THE_BOOK.open}
            </button>
          </div>
        </div>
      </section>

      {/* a chapter's own address starts at that chapter: moved while the page is still being read
          in, so the hero never shows first */}
      {lead && (
        <script
          dangerouslySetInnerHTML={{ __html: `document.getElementById(${JSON.stringify(sectionId(chapterInfo(lead).path))}).scrollIntoView({behavior:"instant"})` }}
        />
      )}
    </>
  );
}
