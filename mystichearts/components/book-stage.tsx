"use client";

import { ArrowRight, ArrowUp, BookOpen } from "lucide-react";
import Image from "next/image";
import { Fragment, useEffect, useId, useRef, useState, type CSSProperties, type FormEvent, type RefObject } from "react";
import type { Door } from "./contact-modal";
import { CHAPTERS, COMING_SOON, THE_BOOK, type ChapterKey } from "./copy";
import { NEWSLETTER, NEWSLETTER_WORDING, SUPPORT_EMAIL } from "./feedback-copy";
import { joinList } from "./kohsi-list";
import "./book-stage.css";

// The landing page as three stops on one stage (2026-12-12). The page is three screens tall and
// the stage stays pinned; each scroll settles on the next stop:
//   0  the arrival (the hero as it was)
//   1  coming soon (the opening date and the newsletter line)
//   2  the almanac, closed, with its contents; arriving here opens it
// The scroll writes --p (0 to 2) on the run and CSS moves everything from that one number, so
// nothing re-renders while the page scrolls. Only the stop the visitor is on can be used; the
// other two are inert.

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

export const STOPS = ["Welcome", "Coming soon", "The almanac"] as const;

export type Beat = 0 | 1 | 2;

/**
 * Follows the scroll through the run. Returns the stop the visitor is on and a way to go to one.
 * `onBook` fires each time the visitor arrives at the last stop from above it (not on a page that
 * loads already there, and not again until they have gone back up).
 */
export function useBeats(run: RefObject<HTMLElement | null>, onBook: () => void, paused: boolean) {
  const [beat, setBeat] = useState<Beat>(0);
  const arrive = useRef(onBook);
  const held = useRef(paused);
  useEffect(() => {
    arrive.current = onBook;
    held.current = paused;
  }, [onBook, paused]);

  useEffect(() => {
    const el = run.current;
    if (!el) return;
    // the stops exist only once this runs, so a page without scripts stays one plain screen
    el.setAttribute("data-live", "true");
    let frame = 0;
    let armed: boolean | null = null;
    const read = () => {
      frame = 0;
      const range = el.offsetHeight - window.innerHeight;
      const p = range > 8 ? Math.min(2, Math.max(0, ((window.scrollY - el.offsetTop) / range) * 2)) : 0;
      el.style.setProperty("--p", p.toFixed(4));
      setBeat(p < 0.5 ? 0 : p < 1.5 ? 1 : 2);
      if (armed === null) armed = p < 1.4;
      else if (p < 1.4) armed = true;
      if (armed && p > 1.985) {
        armed = false;
        arrive.current();
      }
    };
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    read();
    window.addEventListener("scroll", soon, { passive: true });
    window.addEventListener("resize", soon);

    // A wheel or a trackpad moves one stop for each gesture, however hard it is pushed: the
    // browser's own snapping springs back on a single notch. One gesture is one unbroken run of
    // wheel events (a trackpad keeps sending them while it coasts), so the next step waits for
    // that run to end. Fingers on a phone and the keyboard use the browser's snapping as it is.
    let lockedAt = 0;
    let lastWheel = 0;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || held.current) return;
      const range = el.offsetHeight - window.innerHeight;
      if (range <= 8) return;
      e.preventDefault();
      const now = performance.now();
      const coasting = now - lastWheel < 200;
      lastWheel = now;
      // a mouse wheel can report lines or pages instead of pixels
      const dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * window.innerHeight : e.deltaY;
      if (Math.abs(dy) < 4 || (lockedAt && (coasting || now - lockedAt < 650))) return;
      const at = Math.round(((window.scrollY - el.offsetTop) / range) * 2);
      const to = Math.min(2, Math.max(0, at + (dy > 0 ? 1 : -1)));
      if (to === at) return;
      lockedAt = now;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: el.offsetTop + (range * to) / 2, behavior: reduce ? "auto" : "smooth" });
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", soon);
      window.removeEventListener("resize", soon);
      window.removeEventListener("wheel", onWheel);
      el.removeAttribute("data-live");
    };
  }, [run]);

  const go = (to: Beat) => {
    const el = run.current;
    if (!el) return;
    const range = el.offsetHeight - window.innerHeight;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: el.offsetTop + (range * to) / 2, behavior: reduce ? "auto" : "smooth" });
  };

  return { beat, go };
}

// The three stops as a thin rail on the right edge, with a cue under it: "Scroll" on the way
// down, "Top" at the last stop (the way home). The rail is how a keyboard or a screen reader
// moves between the stops.
export function StopRail({ beat, go }: { beat: Beat; go: (to: Beat) => void }) {
  return (
    <nav className="rail" aria-label="This page">
      <ol>
        {STOPS.map((label, index) => (
          <li key={label}>
            <button type="button" className="rail-stop" aria-current={beat === index ? "step" : undefined} onClick={() => go(index as Beat)}>
              <span className="rail-label">{label}</span>
              <i aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>
      <button
        type="button"
        className="rail-cue"
        data-way={beat === 2 ? "up" : "down"}
        onClick={() => go(beat === 2 ? 0 : ((beat + 1) as Beat))}
        tabIndex={-1}
        aria-hidden="true"
      >
        <span>{beat === 2 ? THE_BOOK.backShort : "Scroll"}</span>
        <i />
      </button>
    </nav>
  );
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
type Sent = "idle" | "sending" | "done" | "failed" | "invalid";

// The newsletter as one line on the night stage. The same list and the same words as Maria's
// newsletter box (NEWSLETTER_WORDING is shown in full under the field, because those are the
// words Kohsi keeps with the sign-up); only the shape is new.
function StageNewsletter() {
  const id = useId();
  const [state, setState] = useState<Sent>("idle");
  const [email, setEmail] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state === "sending") return;
    const website = String(new FormData(event.currentTarget).get("website") || "").trim();
    const address = email.trim();
    if (!EMAIL.test(address)) {
      setState("invalid");
      return;
    }
    setState("sending");
    const ok = await joinList({ email: address, wording: { text: NEWSLETTER_WORDING, version: NEWSLETTER.version }, source: "site", website });
    setState(ok ? "done" : "failed");
  }

  if (state === "done") {
    return (
      <div className="snl snl-done" role="status">
        <p>{NEWSLETTER.done}</p>
        <p>{NEWSLETTER.confirm}</p>
      </div>
    );
  }

  const mailto = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Newsletter")}&body=${encodeURIComponent(`Please add me to the Mystic Hearts newsletter: ${email.trim()}`)}`;
  return (
    <form className="snl" onSubmit={submit} noValidate>
      <label className="snl-label" htmlFor={`${id}-email`}>
        {NEWSLETTER.headline}
      </label>
      <div className="snl-row">
        <input
          id={`${id}-email`}
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder={NEWSLETTER.field}
          maxLength={320}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (state === "invalid") setState("idle");
          }}
          aria-invalid={state === "invalid" || undefined}
          aria-describedby={`${id}-fine${state === "invalid" ? ` ${id}-err` : ""}`}
        />
        <button className="btn btn-gold btn-small" type="submit" disabled={state === "sending"}>
          {state === "sending" ? NEWSLETTER.sending : NEWSLETTER.button}
        </button>
      </div>
      <input className="hp" name="website" type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" />
      {state === "invalid" && (
        <p className="snl-error" id={`${id}-err`} role="alert">
          Add your email address so we know where to write.
        </p>
      )}
      {state === "failed" && (
        <p className="snl-error" role="alert">
          That did not go through. Write to us at <a href={mailto}>{SUPPORT_EMAIL}</a> and we will add you there.
        </p>
      )}
      <p className="snl-fine" id={`${id}-fine`}>
        {NEWSLETTER_WORDING} <a href={`${basePath}/privacy/`}>Privacy</a>
      </p>
    </form>
  );
}

// Words that arrive one after another as the scroll brings their stop in: each carries its
// place (--i) and CSS turns the scroll into its rise. They stay plain words in a plain sentence
// for a screen reader.
function Words({ text, from = 0 }: { text: string; from?: number }) {
  return text.split(" ").map((word, i) => (
    <Fragment key={i}>
      {i > 0 && " "}
      <span className="w" style={{ "--i": from + i } as CSSProperties}>
        {word}
      </span>
    </Fragment>
  ));
}

// The builder's drawing along the foot of the coming-soon stop: the land's spaces as a
// draughtsman's elevation in gold line, drafted from left to right as the scroll arrives. It is
// a picture of the idea, not a plan: nothing in it says where anything stands.
export function BuilderPlate() {
  const rule = Array.from({ length: 24 }, (_, i) => `M${10 + i * 51.3} 200v${i % 4 === 0 ? 10 : 5}`).join("");
  const rafters = Array.from({ length: 10 }, (_, i) => `M${699 + i * 29} 96v-9`).join("");
  const lattice = Array.from({ length: 5 }, (_, i) => `M${370 + i * 36} 146l36 54M${406 + i * 36} 146l-36 54`).join("");
  const [house, yurt, pergola, stay] = COMING_SOON.plate;
  return (
    <div className="plate" aria-hidden="true">
      <div className="plate-draw">
        <svg viewBox="0 0 1200 230" focusable="false">
          <g fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
            {/* the ground, ruled like a measuring staff */}
            <path d="M10 200H1190" />
            <path d={rule} opacity="0.7" />
            {/* a tree, the house */}
            <path d="M38 200v-48" />
            <circle cx="38" cy="128" r="25" />
            <path d="M80 200V128H240V200M66 132 160 74l94 58M148 200v-42h24v42M100 150h28v24h-28zM192 150h28v24h-28z" />
            {/* the gathering yurt: lattice wall, roof poles, crown */}
            <path d="M370 200V146H550V200M358 146l82-62h40l82 62M440 84q20-15 40 0M450 84l-30 62M470 84l30 62M460 76v8" />
            <path d={lattice} opacity="0.55" />
            <path d="M446 200v-40q14-11 28 0v40" fill="var(--night)" />
            {/* the pergola and its string of lights */}
            <path d="M700 200V104M830 200V104M960 200V104M690 200h20M820 200h20M950 200h20M676 104H984M676 96H984M676 96v8M984 96v8" />
            <path d={rafters} />
            <path d="M700 110q65 34 130 0q65 34 130 0" opacity="0.8" />
            {/* a stay yurt, a tree, a surveyor's stake */}
            <path d="M1045 200v-34h80v34M1038 166l38-32h18l38 32M1076 134q9-8 18 0" />
            <path d="M1176 200v-56" />
            <circle cx="1176" cy="120" r="27" />
            <path d="M610 200v-46l22 8-22 8" />
            {/* the draughtsman's measures */}
            <g opacity="0.75">
              <path d="M80 60H240M80 54v12M240 54v12M370 60H550M370 54v12M550 54v12M676 60H984M676 54v12M984 54v12M1045 116h80M1045 110v12M1125 110v12" />
              <path d="M22 26h16M30 18v16M1162 26h16M1170 18v16" />
            </g>
          </g>
          <g className="plate-bulbs" fill="#fff3cf">
            <circle cx="732" cy="124" r="3.2" />
            <circle cx="765" cy="127" r="3.2" />
            <circle cx="798" cy="124" r="3.2" />
            <circle cx="862" cy="124" r="3.2" />
            <circle cx="895" cy="127" r="3.2" />
            <circle cx="928" cy="124" r="3.2" />
          </g>
          <g className="plate-names" fill="currentColor" textAnchor="middle">
            <text x="160" y="44">{house}</text>
            <text x="460" y="44">{yurt}</text>
            <text x="830" y="44">{pergola}</text>
            <text x="1080" y="100">{stay}</text>
          </g>
        </svg>
      </div>
      <i className="plate-pen" />
    </div>
  );
}

// Stop 1: the land is being made ready. The collective's mark is stamped on, the words rise in
// with the scroll, and under them is the way to hear when the first gatherings open.
export function ComingSoon({ active, onNext }: { active: boolean; onNext: () => void }) {
  const first = COMING_SOON.title[0].split(" ").length;
  return (
    <section className="beat beat-soon" aria-labelledby="cs-title" inert={!active}>
      <span className="cs-seal" aria-hidden="true">
        <Image src={`${basePath}/assets/images/logo-gold.png`} alt="" width={1161} height={312} className="cs-logo" />
      </span>
      <p className="kicker">{COMING_SOON.kicker}</p>
      <h2 className="cs-title" id="cs-title">
        <Words text={COMING_SOON.title[0]} />{" "}
        <em>
          <Words text={COMING_SOON.title[1]} from={first} />
        </em>
      </h2>
      <p className="lede">{COMING_SOON.body}</p>
      <StageNewsletter />
      <button type="button" className="cs-next" onClick={onNext}>
        {COMING_SOON.next}
        <ArrowRight size={15} aria-hidden="true" />
      </button>
    </section>
  );
}

const NUMERALS = ["I", "II", "III", "IV"];
const FOLIOS = ["i", "iii", "v", "vii"];

// The closed almanac: a drawn book (front board on a hinge, the page block, its fore-edge and
// foot, a ribbon). Pressing it opens the book; `open` lifts the board while the sheet arrives.
function Tome({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  return (
    <button type="button" className="tome" data-open={open ? "true" : "false"} onClick={onOpen} aria-label={THE_BOOK.open}>
      <span className="tome-body" aria-hidden="true">
        <span className="tome-back" />
        <span className="tome-page">
          <span className="tome-page-k">I</span>
          <span className="tome-page-t">{CHAPTERS[0].label}</span>
          <i />
          <i />
          <i />
          <i />
          <i />
        </span>
        <span className="tome-fore" />
        <span className="tome-foot" />
        <span className="tome-ribbon" />
        <span className="tome-front">
          <span className="tome-board">
            <svg className="tome-frame" viewBox="0 0 300 416" preserveAspectRatio="none" focusable="false">
              <rect x="13" y="13" width="274" height="390" fill="none" stroke="currentColor" strokeWidth="1.3" vectorEffect="non-scaling-stroke" />
              <rect x="20" y="20" width="260" height="376" fill="none" stroke="currentColor" strokeWidth="0.7" opacity="0.6" vectorEffect="non-scaling-stroke" />
            </svg>
            {(["tl", "tr", "bl", "br"] as const).map((corner) => (
              <svg key={corner} className={`tome-corner tome-corner--${corner}`} viewBox="0 0 40 40" focusable="false">
                <path d="M3 37V10Q3 3 10 3H37" fill="none" stroke="currentColor" strokeWidth="1.2" />
                <path d="M15 11.5 16.2 14.8 19.5 16 16.2 17.2 15 20.5 13.8 17.2 10.5 16 13.8 14.8Z" fill="currentColor" />
              </svg>
            ))}
            <span className="tome-over">{THE_BOOK.cover.over}</span>
            <svg className="tome-mark" viewBox="0 0 100 110" focusable="false">
              <path
                fill="currentColor"
                fillRule="evenodd"
                d="M53 2C61 18 74 23 80 40C88 62 79 84 64 95L50 108L36 95C21 84 12 62 20 42C24 32 30 28 34 19C36 29 40 34 45 36C40 24 45 12 53 2ZM50 87C40 79 32 72 32 63C32 56 37 52 42 52C46 52 49 55 50 58C51 55 54 52 58 52C63 52 68 56 68 63C68 72 60 79 50 87Z"
              />
            </svg>
            <span className="tome-title">{THE_BOOK.cover.title}</span>
            <span className="tome-rule" />
            <span className="tome-under">{THE_BOOK.cover.under}</span>
            <span className="tome-sheen" />
          </span>
          <span className="tome-inside" />
        </span>
      </span>
      <span className="tome-shadow" aria-hidden="true" />
    </button>
  );
}

// Stop 2: the almanac and its contents. The chapters are real links to their own addresses
// (as in the foot row); a plain click opens the book at that leaf instead.
export function TheBook({
  active,
  open,
  onOpen,
  onChapter,
  onDoor,
  onBack,
}: {
  active: boolean;
  open: boolean;
  onOpen: () => void;
  onChapter: (key: ChapterKey) => void;
  onDoor: (door: Door) => void;
  /** the way home: back up to the first stop */
  onBack: () => void;
}) {
  return (
    <section className="beat beat-book" aria-labelledby="book-title" inert={!active}>
      <Tome open={open} onOpen={onOpen} />
      <div className="book-words">
        <p className="kicker">{THE_BOOK.kicker}</p>
        <h2 className="book-title" id="book-title">
          <Words text={THE_BOOK.title[0]} />{" "}
          <em>
            <Words text={THE_BOOK.title[1]} from={THE_BOOK.title[0].split(" ").length} />
          </em>
        </h2>
        <ol className="contents">
          {CHAPTERS.map((item, index) => (
            <li key={item.key} style={{ "--i": index } as CSSProperties}>
              <a
                href={`${basePath}${item.path}`}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                  event.preventDefault();
                  onChapter(item.key);
                }}
              >
                <span className="contents-n">{NUMERALS[index]}</span>
                <span className="contents-t">{item.label}</span>
                <span className="contents-dots" aria-hidden="true" />
                <span className="contents-f" aria-hidden="true">
                  {FOLIOS[index]}
                </span>
              </a>
            </li>
          ))}
          <li style={{ "--i": 4 } as CSSProperties}>
            <button type="button" onClick={() => onDoor("whatson")}>
              <span className="contents-n" aria-hidden="true" />
              <span className="contents-t">{THE_BOOK.calendar}</span>
              <span className="contents-dots" aria-hidden="true" />
              <span className="contents-f" aria-hidden="true">
                ix
              </span>
            </button>
          </li>
          <li style={{ "--i": 5 } as CSSProperties}>
            <button type="button" onClick={() => onDoor("hello")}>
              <span className="contents-n" aria-hidden="true" />
              <span className="contents-t">{THE_BOOK.hello}</span>
              <span className="contents-dots" aria-hidden="true" />
              <span className="contents-f" aria-hidden="true">
                xi
              </span>
            </button>
          </li>
        </ol>
        {/* the book, and the way home: this stop is where a closed book leaves the visitor, so it
            must never be a dead end */}
        <div className="book-actions">
          <button type="button" className="btn btn-gold book-open" onClick={onOpen}>
            <BookOpen size={18} aria-hidden="true" />
            {THE_BOOK.open}
          </button>
          <button type="button" className="btn btn-glass book-back" onClick={onBack} aria-label={THE_BOOK.back}>
            <ArrowUp size={17} aria-hidden="true" />
            <span className="long-only">{THE_BOOK.back}</span>
            <span className="short-only">{THE_BOOK.backShort}</span>
          </button>
        </div>
      </div>
    </section>
  );
}
