"use client";

import { useEffect, useState } from "react";
import { SKY } from "../copy";
import { landDate, landDay, moonAt, moonsBetween, turnsBetween, wheelAt, type Moon, type Wheel } from "./sky";

const DAY_MS = 86_400_000;

// The moon as it stands: the lit limb, and the terminator as half an ellipse. Waxing lights the
// right side, waning the left, as it is seen from Texas.
export function MoonDisc({ phase, className }: { phase: number; className?: string }) {
  const r = 40;
  const rx = r * Math.abs(Math.cos(2 * Math.PI * phase));
  const waxing = phase < 0.5;
  const crescent = phase < 0.25 || phase > 0.75;
  const limb = waxing ? 1 : 0;
  const term = waxing === crescent ? 0 : 1;
  const lit = `M0 ${-r}A${r} ${r} 0 0 ${limb} 0 ${r}A${rx.toFixed(2)} ${r} 0 0 ${term} 0 ${-r}Z`;
  return (
    <svg className={className} viewBox="-50 -50 100 100" aria-hidden="true" focusable="false">
      <circle r={r + 7} className="sky-halo" />
      <circle r={r} className="sky-dark" />
      <path d={lit} className="sky-lit" />
      <circle r={r} className="sky-rim" />
    </svg>
  );
}

const SPOKES = 8;

// The wheel of the year: eight spokes from the winter solstice round, the next turn lit, and a
// hand where today stands.
function YearWheel({ wheel }: { wheel: Wheel }) {
  const at = (turn: number, radius: number) => {
    const a = turn * 2 * Math.PI - Math.PI / 2;
    return [radius * Math.cos(a), radius * Math.sin(a)].map((n) => n.toFixed(2));
  };
  const [hx, hy] = at(wheel.hand, 30);
  return (
    <svg className="sky-wheel" viewBox="-50 -50 100 100" aria-hidden="true" focusable="false">
      <circle r="44" className="sky-wheel-ring" />
      <circle r="37" className="sky-wheel-ring sky-wheel-ring--in" />
      {Array.from({ length: SPOKES }, (_, spoke) => {
        const [x1, y1] = at(spoke / SPOKES, 37);
        const [x2, y2] = at(spoke / SPOKES, 44);
        const [cx, cy] = at(spoke / SPOKES, 40.5);
        const next = spoke === wheel.next.spoke;
        return (
          <g key={spoke}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} className="sky-wheel-spoke" />
            <circle cx={cx} cy={cy} r={next ? 3.4 : spoke % 2 ? 1.5 : 2.2} className={next ? "sky-wheel-next" : "sky-wheel-dot"} />
          </g>
        );
      })}
      <line x1="0" y1="0" x2={hx} y2={hy} className="sky-wheel-hand" />
      <circle r="3.2" className="sky-wheel-hub" />
    </svg>
  );
}

const inDays = (from: Date, to: Date) => {
  const days = Math.round((Date.parse(landDay(to)) - Date.parse(landDay(from))) / DAY_MS);
  return days === 0 ? SKY.today : days === 1 ? SKY.tomorrow : SKY.inDays(days);
};

// "The sky over the land": tonight's moon, its next full and new, and the next turn of the
// year. Worked out in the browser from the date alone, so it is drawn after the page is up.
export function SkyPlate({ className = "" }: { className?: string }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const t = window.setInterval(tick, 30 * 60_000);
    return () => window.clearInterval(t);
  }, []);

  const moon: Moon | null = now && moonAt(now);
  const wheel: Wheel | null = now && wheelAt(now);
  const fullFirst = moon ? moon.nextFull.getTime() < moon.nextNew.getTime() : true;
  const coming = moon ? (fullFirst ? [[SKY.full, moon.nextFull], [SKY.new, moon.nextNew]] : [[SKY.new, moon.nextNew], [SKY.full, moon.nextFull]]) : [];

  return (
    <section className={`sky ${className}`} aria-label={SKY.label} data-ready={now ? "" : undefined}>
      <p className="sky-kicker">{SKY.kicker}</p>
      <div className="sky-cols">
        <div className="sky-col">
          {moon ? <MoonDisc phase={moon.phase} className="sky-moon" /> : <span className="sky-moon" />}
          <p className="sky-name">{moon ? moon.name : " "}</p>
          <dl className="sky-dates">
            {coming.map(([label, at]) => (
              <div key={label as string}>
                <dt>{label as string}</dt>
                <dd>{landDate(at as Date)}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="sky-col">
          {wheel ? <YearWheel wheel={wheel} /> : <span className="sky-wheel" />}
          <p className="sky-name">{wheel ? wheel.next.name : " "}</p>
          {wheel && now && (
            <dl className="sky-dates">
              <div>
                <dt>{SKY.turn}</dt>
                <dd>
                  {landDate(wheel.next.at)}, {inDays(now, wheel.next.at)}
                </dd>
              </div>
            </dl>
          )}
        </div>
      </div>
    </section>
  );
}

// The same sky, as marks on a calendar's days: a filled moon on a full moon, a ring on a new
// moon, a four-point star on a turn of the year. CSS for a widget's shadow root; `day` is the
// selector of a day carrying `[attr="YYYY-MM-DD"]`. Decorative: the key sits under the calendar.
const MARK = {
  full: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'><circle cx='6' cy='6' r='4.6' fill='%23a87526'/></svg>`,
  new: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'><circle cx='6' cy='6' r='4.2' fill='none' stroke='%23a87526' stroke-width='1.3'/></svg>`,
  turn: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='-10 -10 20 20'><path d='M0-10 2.2-2.2 10 0 2.2 2.2 0 10-2.2 2.2-10 0-2.2-2.2Z' fill='%239c1f4b'/></svg>`,
};

export function skyMarksCss(day: (date: string) => string, pseudo: "::before" | "::after", from = new Date()): string {
  const start = new Date(from.getTime() - 40 * DAY_MS);
  const end = new Date(from.getTime() + 400 * DAY_MS);
  const marks = new Map<string, keyof typeof MARK>();
  for (const m of moonsBetween(start, end)) marks.set(landDay(m.at), m.kind);
  for (const t of turnsBetween(start, end)) marks.set(landDay(t.at), "turn");
  const rules = [...marks].map(([date, kind]) => `${day(date)}${pseudo} { background-image: url("data:image/svg+xml;utf8,${MARK[kind]}"); }`);
  const all = [...marks.keys()].map((date) => `${day(date)}${pseudo}`).join(",\n");
  if (!all) return "";
  return `${all} { content: ""; position: absolute; top: 3px; right: 3px; width: 9px; height: 9px; margin: 0; border-radius: 0; background: none center / contain no-repeat; opacity: 0.95; pointer-events: none; z-index: 1; }\n${rules.join("\n")}`;
}

// The key to the marks, in the page's own words, under a calendar that carries them.
export function SkyKey() {
  return (
    <ul className="sky-key" aria-label={SKY.keyLabel}>
      <li>
        <svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.6" fill="#a87526" /></svg>
        {SKY.full}
      </li>
      <li>
        <svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.2" fill="none" stroke="#a87526" strokeWidth="1.3" /></svg>
        {SKY.new}
      </li>
      <li>
        <svg viewBox="-10 -10 20 20" aria-hidden="true"><path d="M0-10 2.2-2.2 10 0 2.2 2.2 0 10-2.2 2.2-10 0-2.2-2.2Z" fill="#9c1f4b" /></svg>
        {SKY.turnKey}
      </li>
    </ul>
  );
}
