"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Mark } from "./almanac/ornaments";
import { VISIT } from "./copy";
import { FeedbackForm } from "./feedback/feedback-form";
import { FEEDBACK, SUPPORT, SUPPORT_EMAIL } from "./feedback-copy";
import { KohsiBooking } from "./kohsi-booking";
import { NewsletterBox } from "./newsletter-box";
import { FlameHeart } from "./paper/paper-page";
import { FocusTitle, Leaf, Sheet } from "./sheet";
import "./paper/paper.css";

// The two panels that open over whatever page the visitor is on, in the almanac's own paper:
// the visit (Kohsi's request for the "visit" service) and the feedback form. Mounted once in
// the root layout. Each has a real address that renders the home page with the panel open
// (/visit/, /feedback/), so it can be shared and read by search engines; on any page a link to
// that address, or to #visit, opens the panel in place instead of leaving. Opening from a link
// adds one history entry, so Back closes the panel and Close steps back off it; opened by
// loading the address itself, Close leaves the home page underneath at "/".

export type Panel = "visit" | "feedback";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
const PATHS: Record<Panel, string> = { visit: VISIT.path, feedback: "/feedback/" };
const OPEN_EVENT = "mh:panel";
const CONTACT_EMAIL = SUPPORT_EMAIL;

const o = (order: number): CSSProperties => ({ order });
const NUMERALS = ["I", "II", "III"];

// "/visit", "/visit/", "/visit/index.html" (with or without the base path) all read as /visit/.
function routeOf(pathname: string): string {
  let path = pathname;
  if (basePath && path.startsWith(basePath)) path = path.slice(basePath.length) || "/";
  path = path.replace(/index\.html$/, "");
  return path.endsWith("/") ? path : `${path}/`;
}

function panelForRoute(pathname: string): Panel | null {
  const route = routeOf(pathname);
  if (route === PATHS.visit) return "visit";
  if (route === PATHS.feedback) return "feedback";
  return null;
}

function panelFromLocation(): Panel | null {
  return panelForRoute(window.location.pathname) ?? (window.location.hash === "#visit" ? "visit" : null);
}

/** Open a panel from code (the book's own "Visit the land" doors). */
export function openPanel(panel: Panel) {
  window.dispatchEvent(new CustomEvent<Panel>(OPEN_EVENT, { detail: panel }));
}

// Kohsi's element keeps its state on `el.kohsi.state` (the same reading 3handshealing.com's
// booking sheet uses): a day picked, a time held or anything typed means a request under way.
type WidgetState = { step?: string; dayPicked?: unknown; timeId?: unknown; values?: Record<string, unknown> };
function requestUnderWay(root: ParentNode | null): boolean {
  const st = (root?.querySelector("kohsi-booking") as (Element & { kohsi?: { state?: WidgetState } }) | null)?.kohsi?.state;
  if (!st || ["requested", "loading", "error", "offline", "remembered"].includes(st.step ?? "")) return false;
  if (st.step === "sending" || st.dayPicked || st.timeId) return true;
  return Object.values(st.values || {}).some((v) => v === true || (typeof v === "string" && v.trim() !== ""));
}

export function SitePanels() {
  // The address this page was built for decides what is open on first paint, so /visit/ and
  // /feedback/ carry their panel's words in the exported HTML.
  const pathname = usePathname() || "/";
  const [panel, setPanel] = useState<Panel | null>(() => panelForRoute(pathname));
  const [asking, setAskingState] = useState(false);
  const askingRef = useRef(false);
  const setAsking = useCallback((value: boolean) => {
    askingRef.current = value;
    setAskingState(value);
  }, []);
  const pushed = useRef(false);
  const panelRef = useRef(panel);
  const leafRef = useRef<HTMLDivElement>(null);
  // The panel on the leaf, kept through the closing fade so the leaf does not swap mid-exit.
  const [leaf, setLeaf] = useState<Panel>(panel ?? "visit");
  if (panel && panel !== leaf) setLeaf(panel);
  useEffect(() => {
    panelRef.current = panel;
  }, [panel]);

  const show = useCallback((next: Panel, href?: string) => {
    setAsking(false);
    const target = href ?? `${basePath}${PATHS[next]}`;
    const here = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (panelRef.current === null) {
      if (here !== target) {
        window.history.pushState({ ...(window.history.state ?? {}), mhPanel: next }, "", target);
        pushed.current = true;
      }
    } else if (here !== target) {
      window.history.replaceState({ ...(window.history.state ?? {}), mhPanel: next }, "", target);
    }
    panelRef.current = next;
    setPanel(next);
  }, [setAsking]);

  const finish = useCallback(() => {
    setAsking(false);
    panelRef.current = null;
    setPanel(null);
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
      return;
    }
    // Loaded at the panel's own address (or with #visit): stay on the page underneath.
    const route = panelForRoute(window.location.pathname) ? `${basePath}/` : `${window.location.pathname}${window.location.search}`;
    window.history.replaceState(window.history.state, "", route);
  }, [setAsking]);

  // Close, Escape, the night around it and Back all come here: a visit request under way asks first.
  // With the question already open, Escape (or the night) means stay.
  const requestClose = useCallback(() => {
    if (askingRef.current) {
      setAsking(false);
      return;
    }
    if (panelRef.current === "visit" && requestUnderWay(leafRef.current)) {
      setAsking(true);
      return;
    }
    finish();
  }, [finish, setAsking]);

  // #visit on arrival opens the visit (the address keeps the hash until it closes).
  useEffect(() => {
    if (panelRef.current === null && window.location.hash === "#visit") {
      panelRef.current = "visit";
      setPanel("visit");
    }
  }, []);

  // Back and Forward: the address says what is open.
  useEffect(() => {
    const onPop = () => {
      const next = panelFromLocation();
      if (next === null && panelRef.current === "visit" && requestUnderWay(leafRef.current)) {
        // Back while a request is under way: put the entry back and ask.
        window.history.pushState({ ...(window.history.state ?? {}), mhPanel: "visit" }, "", `${basePath}${PATHS.visit}`);
        pushed.current = true;
        setAsking(true);
        return;
      }
      pushed.current = next !== null && !!(window.history.state as { mhPanel?: Panel } | null)?.mhPanel;
      setAsking(false);
      panelRef.current = next;
      setPanel(next);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [setAsking]);

  // A link to /visit/, #visit or /feedback/ anywhere on the site opens the panel in place. A new
  // tab, a modified click or a link to another site is left alone.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      let next = panelForRoute(url.pathname);
      if (!next && url.hash === "#visit" && url.pathname === window.location.pathname) next = "visit";
      if (!next) return;
      e.preventDefault();
      show(next, next === "visit" ? `${basePath}${PATHS.visit}` : `${url.pathname}${url.search}`);
    };
    const onOpen = (e: Event) => show((e as CustomEvent<Panel>).detail);
    window.addEventListener("click", onClick);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("click", onClick);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, [show]);

  return (
    <Sheet
      open={panel !== null}
      variant="panel"
      label={leaf === "feedback" ? FEEDBACK.eyebrow : VISIT.head}
      page={{ key: leaf, index: 0 }}
      onClose={requestClose}
      aside={asking ? <LeaveQuestion onStay={() => setAsking(false)} onLeave={finish} /> : null}
    >
      <div ref={leafRef} className="al-panel-leaf">
        {leaf === "feedback" ? <FeedbackLeaf /> : <VisitLeaf />}
      </div>
    </Sheet>
  );
}

// Asked before a half-made visit request is closed away (koH on 3handshealing.com, 2026-11-23).
function LeaveQuestion({ onStay, onLeave }: { onStay: () => void; onLeave: () => void }) {
  const stay = useRef<HTMLButtonElement>(null);
  useEffect(() => stay.current?.focus({ preventScroll: true }), []);
  return (
    <div className="al-leave" role="alertdialog" aria-labelledby="al-leave-q" aria-describedby="al-leave-d">
      <p id="al-leave-q" className="al-leave-q">
        {VISIT.leave.question}
      </p>
      <p id="al-leave-d" className="al-leave-d">
        {VISIT.leave.detail}
      </p>
      <div className="al-actions">
        <button ref={stay} type="button" className="al-btn al-btn--rubric" onClick={onStay}>
          {VISIT.leave.stay}
        </button>
        <button type="button" className="al-btn al-btn--ruled" onClick={onLeave}>
          {VISIT.leave.go}
        </button>
      </div>
    </div>
  );
}

function VisitLeaf() {
  return (
    <Leaf
      id="visit"
      heads={["Mystic Hearts Healing Collective", VISIT.head]}
      folio={["", ""]}
      verso={
        <>
          <div style={o(1)}>
            <p className="al-kicker">{VISIT.kicker}</p>
            <FocusTitle as="h1">
              Visit <em>the land.</em>
            </FocusTitle>
          </div>
          <p className="al-lede" style={o(2)}>
            {VISIT.lede}
          </p>
          <ol className="al-covenant al-steps" style={o(4)} aria-label="How a visit comes together">
            {VISIT.steps.map(([name, meaning], i) => (
              <li key={name}>
                <span className="al-num" aria-hidden="true">
                  {NUMERALS[i]}
                </span>
                <span className="al-name">{name}</span>
                <span className="al-meaning">{meaning}</span>
              </li>
            ))}
          </ol>
          <p className="al-colophon al-colophon--ink" style={o(6)}>
            <Mark id="flameheart" />
            {VISIT.colophon}
          </p>
        </>
      }
      recto={
        <div className="al-visit al-panel-recto" style={o(3)}>
          <KohsiBooking fallbackEmail={CONTACT_EMAIL} service="visit" />
          <noscript>
            <p className="door-fallback">
              {VISIT.noScript} <a href={VISIT.noScriptHref}>{VISIT.noScriptLink}</a>
            </p>
          </noscript>
          <p className="al-hint al-visit-write">
            {VISIT.write} <a href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("A visit to the land")}`}>{CONTACT_EMAIL}</a>
          </p>
        </div>
      }
    />
  );
}

function FeedbackLeaf() {
  return (
    <Leaf
      id="feedback"
      heads={["Mystic Hearts Healing Collective", FEEDBACK.eyebrow]}
      folio={["", ""]}
      verso={
        <>
          <div style={o(1)}>
            <p className="al-kicker">{FEEDBACK.eyebrow}</p>
            <FocusTitle as="h1">
              How was your time <em>on the land?</em>
            </FocusTitle>
          </div>
          <p className="al-lede" style={o(2)}>
            {FEEDBACK.intro}
          </p>
          <div className="fb-panel fb-panel-boxes" style={o(4)}>
            <NewsletterBox heading={2} anchor="newsletter" />
            <section className="fb-support" aria-labelledby="fb-support-h">
              <h2 id="fb-support-h">{SUPPORT.headline}</h2>
              <p>
                {SUPPORT.before}
                <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
                {SUPPORT.after}
              </p>
            </section>
          </div>
          <p className="al-colophon al-colophon--ink" style={o(6)}>
            <FlameHeart />
            {FEEDBACK.footer}
          </p>
        </>
      }
      recto={
        <div className="fb-panel al-panel-recto" style={o(3)}>
          <FeedbackForm />
        </div>
      }
    />
  );
}
