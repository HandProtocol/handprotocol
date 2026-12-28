import Image from "next/image";
import type { ReactNode } from "react";
import { FEEDBACK } from "../feedback-copy";
import "./paper.css";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

// The almanac's corner flourish (components/almanac/ornaments.tsx, "al-corner"), drawn inline so
// a standalone page needs no sheet around it.
function Corner({ at }: { at: "tl" | "tr" | "bl" | "br" }) {
  return (
    <svg className={`pp-corner pp-corner--${at}`} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      <path d="M3 37V10Q3 3 10 3H37" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M9 31V14Q9 9 14 9H31" fill="none" stroke="currentColor" strokeWidth=".8" opacity=".7" />
      <path d="M15 11.5 16.2 14.8 19.5 16 16.2 17.2 15 20.5 13.8 17.2 10.5 16 13.8 14.8Z" fill="currentColor" />
      <circle cx="37" cy="3" r="1.4" fill="currentColor" />
      <circle cx="3" cy="37" r="1.4" fill="currentColor" />
    </svg>
  );
}

// The flame heart from the logo (the almanac's "al-flameheart").
export function FlameHeart({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 100 110" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M53 2C61 18 74 23 80 40C88 62 79 84 64 95L50 108L36 95C21 84 12 62 20 42C24 32 30 28 34 19C36 29 40 34 45 36C40 24 45 12 53 2ZM50 87C40 79 32 72 32 63C32 56 37 52 42 52C46 52 49 55 50 58C51 55 54 52 58 52C63 52 68 56 68 63C68 72 60 79 50 87Z"
      />
    </svg>
  );
}

// A standalone leaf of the almanac, in Maria's ivory, plum and soft gold: the night of the site
// around it, the gold logo home at the top, the collective's line at the foot. Used by
// /feedback and /privacy.
export function PaperPage({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className="pp">
      <header className="pp-head">
        <a className="pp-home" href={`${basePath}/`}>
          <Image src={`${basePath}/assets/images/logo-gold.webp`} alt="Mystic Hearts Healing Collective, home" width={1161} height={312} className="pp-logo" />
        </a>
        <span className="pp-place">East Austin, Texas</span>
      </header>
      <main className={`pp-leaf ${className}`}>
        <Corner at="tl" />
        <Corner at="tr" />
        <Corner at="bl" />
        <Corner at="br" />
        {children}
      </main>
      <footer className="pp-foot">
        <FlameHeart className="pp-foot-mark" />
        <p>{FEEDBACK.footer}</p>
        <nav aria-label="More from Mystic Hearts">
          <a href={`${basePath}/`}>Home</a>
          <a href={`${basePath}/feedback/`}>Share your experience</a>
          <a href={`${basePath}/privacy/`}>Privacy</a>
        </nav>
      </footer>
    </div>
  );
}
