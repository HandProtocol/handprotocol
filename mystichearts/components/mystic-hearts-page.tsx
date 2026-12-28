"use client";

import { useReducedMotion } from "framer-motion";
import { ArrowUpRight, CalendarDays, Sparkles } from "lucide-react";
import Image from "next/image";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { AlmanacSheet } from "./almanac-sheet";
import { ComingSoon, StopRail, TheBook, useBeats } from "./book-stage";
import type { Door } from "./contact-modal";
import { HappeningSoon } from "./happening-soon";
import { KOHSI_URL } from "./kohsi-booking";
import { CHAPTERS, chapterInfo, type ChapterKey } from "./copy";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
const asset = (path: string) => `${basePath}${path}`;

const CONTACT_EMAIL = "maria@mysticheartshealing.com";

// The entrance is CSS (.rise in globals.css), so it starts with the first paint and never waits
// for this script; --rise is when each piece comes in.
const rise = (delay: number) => ({ "--rise": `${delay}s` }) as CSSProperties;

// The pergola loop. Phones in Low Power Mode (and some data savers) refuse muted autoplay and
// draw their own play button over the video, a button that does nothing here because the stage
// sits on top of it. So the video stays invisible until it is really playing; until then the
// poster shows as a plain picture underneath, and the first touch anywhere tries once more.
// The film (1.6 MB) is asked for only once the page has loaded, so on a phone it never competes
// with the words, the poster and the fonts.
function HeroVideo() {
  const ref = useRef<HTMLVideoElement>(null);
  const still = useReducedMotion();
  const [playing, setPlaying] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (still) return;
    const ready = () => setLoaded(true);
    if (document.readyState === "complete") {
      const soon = window.setTimeout(ready, 0);
      return () => window.clearTimeout(soon);
    }
    window.addEventListener("load", ready, { once: true });
    return () => window.removeEventListener("load", ready);
  }, [still]);

  useEffect(() => {
    const video = ref.current;
    if (!video || !loaded) return;
    video.muted = true;
    if (still) {
      // reduced motion: data-playing reads false below, so no state to reset here
      video.pause();
      return;
    }
    const tryPlay = () => {
      video.play().catch(() => {
        /* refused: the poster stays */
      });
    };
    const onPlaying = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("timeupdate", onPlaying);
    video.addEventListener("pause", onPause);
    // autoplay may have started before this ran, so its "playing" event is already gone
    if (!video.paused && video.currentTime > 0) setPlaying(true);
    tryPlay();
    const retry = () => {
      if (video.paused) tryPlay();
    };
    window.addEventListener("pointerdown", retry, { once: true, passive: true });
    window.addEventListener("touchstart", retry, { once: true, passive: true });
    return () => {
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("timeupdate", onPlaying);
      video.removeEventListener("pause", onPause);
      window.removeEventListener("pointerdown", retry);
      window.removeEventListener("touchstart", retry);
    };
  }, [still, loaded]);

  // Two cuts of the same still: the whole frame, and its middle for a tall screen, which never
  // shows more than that (globals.css picks; app/page.tsx preloads the same one).
  const posters = {
    "--poster": `url(${asset("/assets/images/hero-pergola-poster.jpg")})`,
    "--poster-tall": `url(${asset("/assets/images/hero-pergola-poster-tall.webp")})`,
  } as CSSProperties;
  return (
    <>
      <div className="hero-poster" style={posters} aria-hidden="true" />
      <video
        ref={ref}
        className="hero-video"
        data-playing={playing && !still ? "true" : "false"}
        autoPlay={loaded && !still}
        muted
        loop
        playsInline
        disablePictureInPicture
        controls={false}
        preload={loaded ? "auto" : "none"}
        tabIndex={-1}
        aria-hidden="true"
      >
        {loaded && (
          <>
            <source src={asset("/assets/video/hero-pergola.webm")} type="video/webm" />
            <source src={asset("/assets/video/hero-pergola.mp4")} type="video/mp4" />
          </>
        )}
      </video>
    </>
  );
}

// Star points around the headline: position in the headline's box, size, and when each wakes.
const TWINKLES = [
  { x: "-4%", y: "8%", s: "14px", d: "0.4s" },
  { x: "97%", y: "22%", s: "11px", d: "2.1s" },
  { x: "88%", y: "96%", s: "15px", d: "3.6s" },
  { x: "6%", y: "78%", s: "9px", d: "5.2s" },
  { x: "52%", y: "-6%", s: "8px", d: "6.4s" },
] as const;

// Fireflies drifting over the stage itself, not just the chapter row. They sit under the words
// and the buttons (z-index 1, before the content in paint order) and in the band between the
// header and the doors, so they never cover a control. Each one wanders on its own clock.
const FLIES = [
  { x: "12%", y: "30%", dx: "9vw", dy: "-6vh", tx: "7.5s", ty: "9.2s", b: "4.1s", d: "-1s" },
  { x: "82%", y: "22%", dx: "-11vw", dy: "7vh", tx: "8.8s", ty: "7.1s", b: "5.3s", d: "-3s" },
  { x: "70%", y: "54%", dx: "-8vw", dy: "-9vh", tx: "10.2s", ty: "8.4s", b: "3.7s", d: "-6s" },
  { x: "24%", y: "62%", dx: "12vw", dy: "-5vh", tx: "9.4s", ty: "11s", b: "4.6s", d: "-2s" },
  { x: "48%", y: "16%", dx: "-7vw", dy: "8vh", tx: "11.6s", ty: "9.8s", b: "5.9s", d: "-4.5s" },
  { x: "90%", y: "44%", dx: "-10vw", dy: "-6vh", tx: "8.1s", ty: "10.6s", b: "4.4s", d: "-7s" },
  { x: "6%", y: "48%", dx: "8vw", dy: "9vh", tx: "12.4s", ty: "8.9s", b: "6.2s", d: "-5s" },
] as const;

function HeroFireflies() {
  return (
    <div className="hero-flies" aria-hidden="true">
      {FLIES.map((f, index) => (
        <span
          key={index}
          className="hero-fly"
          style={{ "--x": f.x, "--y": f.y, "--dx": f.dx, "--dy": f.dy, "--tx": f.tx, "--ty": f.ty, "--b": f.b, "--d": f.d } as CSSProperties}
        >
          <span>
            <i />
          </span>
        </span>
      ))}
    </div>
  );
}

export function MysticHeartsPage({ initialChapter = null }: { initialChapter?: ChapterKey | null } = {}) {
  const [door, setDoor] = useState<Door | null>(null);
  const [chapter, setChapter] = useState<ChapterKey | null>(initialChapter);

  // The address follows the open chapter (/the-land/ and so on), so a chapter can be shared and
  // the back of the sheet returns to the home address. Replace, not push: closing never needs
  // a back press.
  useEffect(() => {
    const want = `${basePath}${chapter ? chapterInfo(chapter).path : "/"}`;
    if (window.location.pathname !== want) window.history.replaceState(window.history.state, "", want);
  }, [chapter]);
  const openDoor = (next: Door) => {
    setChapter(null);
    setDoor(next);
  };
  const openChapter = (next: ChapterKey) => {
    setDoor(null);
    setChapter(next);
  };
  const sheetOpen = door !== null || chapter !== null;
  // One h1 per address: an open chapter's title is it (story-sheet.tsx), otherwise the headline.
  const Headline = chapter ? "p" : "h1";

  // The almanac at the last stop. Opening it from there lifts the cover first, then the sheet
  // arrives; `lifted` is the cover's half of that. Arriving at the last stop by scroll opens it
  // too, unless the visitor asked for reduced motion (then the book waits to be pressed).
  const run = useRef<HTMLElement>(null);
  const still = useReducedMotion();
  const [lifted, setLifted] = useState(false);
  const lift = useRef(0);
  useEffect(() => () => window.clearTimeout(lift.current), []);
  const openBook = useCallback(
    (to: () => void) => {
      window.clearTimeout(lift.current);
      if (still) return to();
      setLifted(true);
      lift.current = window.setTimeout(to, 620);
    },
    [still],
  );
  const openBookAt = (key: ChapterKey) => openBook(() => openChapter(key));
  const onArrive = useCallback(() => {
    if (still || sheetOpen) return;
    openBook(() => {
      setDoor(null);
      setChapter("vision");
    });
  }, [still, sheetOpen, openBook]);
  const { beat, go } = useBeats(run, onArrive, sheetOpen);

  return (
    <main className="run" ref={run}>
      <div className="stage" data-sheet={sheetOpen ? "open" : "closed"} data-beat={beat}>
        <HeroVideo />
        <div className="stage-shade" aria-hidden="true" />
        <div className="stage-dusk" aria-hidden="true" />
        <div className="stage-grain" aria-hidden="true" />
        <HeroFireflies />

        <header className="stage-head">
          {/* below the first stop the mark is the way home: it glides up instead of loading the page again */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a click glides up; only a new-tab click follows it */}
          <a
            href="/"
            className="brand rise"
            style={rise(0.1)}
            onClick={(event) => {
              if (beat === 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
              event.preventDefault();
              go(0);
            }}
          >
            <Image src={asset("/assets/images/logo-gold-336.webp")} alt="Mystic Hearts Healing Collective" width={132} height={132} priority className="brand-mark" />
          </a>
          <div className="head-right rise" style={rise(0.25)}>
            <span className="brand-place">East Austin, Texas</span>
            <button className="btn btn-glass btn-small" type="button" onClick={() => openDoor("hello")}>
              Get in touch
              <ArrowUpRight size={16} />
            </button>
          </div>
        </header>

        <div className="beats">
          <section className="stage-center beat-arrive" inert={beat !== 0}>
            <p className="kicker rise" style={rise(0.35)}>
              Ten acres of healing land
            </p>
            {/* the heading holds the words once; the glint copy and the stars sit beside it, outside the heading */}
            <div className="headline rise" style={rise(0.5)}>
              <Headline className="headline-text">
                A divine dream, <em>made real</em> in East Austin.
              </Headline>
              {/* the same words again, stacked exactly on top, carrying only the travelling glint */}
              <span className="headline-glint" aria-hidden="true">
                A divine dream, <em>made real</em> in East Austin.
              </span>
              <span className="headline-twinkles" aria-hidden="true">
                {TWINKLES.map((t, index) => (
                  <i key={index} style={{ "--x": t.x, "--y": t.y, "--s": t.s, "--d": t.d } as CSSProperties} />
                ))}
              </span>
            </div>
            <p className="lede rise" style={rise(0.7)}>
              A sober, interfaith home where people gather to heal, to practice, and to live more connected to the land and to each other.
            </p>
            <div className="doors rise" style={rise(0.9)}>
              <button className="btn btn-gold" type="button" onClick={() => openDoor("whatson")}>
                <Sparkles size={18} />
                <span>
                  What&apos;s on<span className="long-only"> at the land</span>
                </span>
              </button>
              {/* a real link to the booking page (crawlers and no-script visitors follow it); a click opens the sheet here */}
              <a
                className="btn btn-glass"
                href={`${KOHSI_URL}/`}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                  event.preventDefault();
                  openDoor("visit");
                }}
              >
                <CalendarDays size={18} />
                Visit the land
              </a>
            </div>
            <HappeningSoon onOpen={() => openDoor("whatson")} />
          </section>
          <ComingSoon active={beat === 1} onNext={() => go(2)} />
          <TheBook
            active={beat === 2}
            open={lifted || (sheetOpen && beat === 2)}
            onOpen={() => openBookAt("vision")}
            onChapter={openBookAt}
            onDoor={(next) => openBook(() => openDoor(next))}
          onBack={() => go(0)}
          />
        </div>

        <nav className="stage-foot rise" aria-label="About the collective" style={rise(1.15)}>
          {CHAPTERS.map((item, index) => (
            // A real link (crawlers follow it to the chapter's own address); a click opens the sheet here.
            <a
              key={item.key}
              href={asset(item.path)}
              className="chapter-link"
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                event.preventDefault();
                openChapter(item.key);
              }}
              style={{ "--i": index } as CSSProperties}
            >
              <span className="chapter-label">
                {item.label}
                <span className="firefly" aria-hidden="true">
                  <span className="firefly-y">
                    <i />
                  </span>
                </span>
              </span>
            </a>
          ))}
        </nav>
        <StopRail beat={beat} go={go} />
      </div>
      {/* the three stops the scroll settles on; the stage above stays pinned over them */}
      <div className="run-stops" aria-hidden="true">
        <i />
        <i />
        <i />
      </div>

      <AlmanacSheet
        chapter={chapter}
        door={door}
        onChapter={openChapter}
        onDoor={openDoor}
        onClose={() => {
          window.clearTimeout(lift.current);
          setLifted(false);
          setChapter(null);
          setDoor(null);
        }}
        fallbackEmail={CONTACT_EMAIL}
      />
    </main>
  );
}
