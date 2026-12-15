"use client";

import { createElement, useEffect, useRef, useState } from "react";
import { skyMarksCss } from "./almanac/sky-plate";

// Kohsi's <kohsi-booking> element (see ../kohsi/docs/connect.md). The script is loaded
// once, from the Kohsi address in NEXT_PUBLIC_KOHSI_URL, and the business's publishable
// key comes from NEXT_PUBLIC_KOHSI_KEY. Colours are passed down through the --kohsi-*
// custom properties the widget reads inside its shadow root.
export const KOHSI_URL = (process.env.NEXT_PUBLIC_KOHSI_URL || "https://book.mysticheartshealing.com").replace(/\/+$/, "");
export const KOHSI_KEY = process.env.NEXT_PUBLIC_KOHSI_KEY || "";

let scriptPromise: Promise<void> | null = null;

export function loadWidget(): Promise<void> {
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    if (customElements.get("kohsi-booking")) return resolve();
    const script = document.createElement("script");
    script.src = `${KOHSI_URL}/widget.js`;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Kohsi widget did not load"));
    document.head.appendChild(script);
  });
  return scriptPromise;
}

// This door books one thing: a visit to the land. data-service pins the element to it, so the
// widget never offers another service the Kohsi account holds (the local demo account is a
// mechanic and also has "Oil change").
const VISIT_SERVICE = "visit";

// date: a day to open on (from the calendar's visit day), passed as data-date; the element
// opens on it when it is offered and on the first open day otherwise.
// onHello: someone who already sent a request pressed "Get in touch" on it; the element's
// `kohsi-hello` event carries the service and the time in words, so Say hello opens with a first
// line about that visit (data-hello tells the element the page answers it).
export type KohsiHello = { service: string; when: string };
export function KohsiBooking({ fallbackEmail, date = null, onHello }: { fallbackEmail: string; date?: string | null; onHello?: (about: KohsiHello) => void }) {
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const shell = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = shell.current;
    if (!el || !onHello) return;
    const answer = (event: Event) => {
      event.preventDefault();
      const detail = (event as CustomEvent<Partial<KohsiHello>>).detail ?? {};
      onHello({ service: detail.service ?? "", when: detail.when ?? "" });
    };
    el.addEventListener("kohsi-hello", answer);
    return () => el.removeEventListener("kohsi-hello", answer);
  }, [onHello, status]);

  // The moon and the turns of the year on the day picker's days, as on the calendar.
  useEffect(() => {
    if (status !== "ready" || typeof CSSStyleSheet === "undefined") return;
    let undo: (() => void) | undefined;
    const t = window.setTimeout(() => {
      const root = shell.current?.querySelector("kohsi-booking")?.shadowRoot;
      if (!root) return;
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(`.ui-day { position: relative; }\n${skyMarksCss((day) => `.ui-day[data-date="${day}"]`, "::before")}`);
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
      undo = () => {
        root.adoptedStyleSheets = root.adoptedStyleSheets.filter((each) => each !== sheet);
      };
    }, 0);
    return () => {
      window.clearTimeout(t);
      undo?.();
    };
  }, [status, date]);

  useEffect(() => {
    let alive = true;
    loadWidget().then(
      () => alive && setStatus("ready"),
      () => alive && setStatus("failed"),
    );
    return () => {
      alive = false;
    };
  }, []);

  if (!KOHSI_KEY || status === "failed") {
    return (
      <p className="door-fallback">
        Visits are arranged by hand for now. Send us a note, or write to{" "}
        <a href={`mailto:${fallbackEmail}`}>{fallbackEmail}</a>, and we will find a day together.
      </p>
    );
  }

  return (
    <div className="kohsi-shell" data-status={status} ref={shell}>
      {status === "loading" && <p className="door-fallback">Opening the calendar…</p>}
      {createElement("kohsi-booking", { key: date ?? "any", "data-key": KOHSI_KEY, "data-api": KOHSI_URL, "data-lang": "en", "data-heading": "3", "data-email": fallbackEmail, "data-service": VISIT_SERVICE, ...(onHello ? { "data-hello": "" } : {}), ...(date ? { "data-date": date } : {}) })}
    </div>
  );
}
