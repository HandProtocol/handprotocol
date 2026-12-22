"use client";

import { CalendarDays } from "lucide-react";
import Image from "next/image";
import { StageNewsletter } from "./book-stage";
import type { Door } from "./contact-modal";
import { WHATS_ON } from "./copy";
import { SUPPORT_EMAIL } from "./feedback-copy";
import "./site-footer.css";

// The calm end of the page (2026-12-21): how to come, where it is, how to write, the newsletter
// and the privacy page. Every line is one the site already says. The opening date and the coming
// soon words are said higher up, so they are not said again here.

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

export function SiteFooter({ onDoor }: { onDoor: (door: Door) => void }) {
  return (
    <footer className="foot" aria-label="Mystic Hearts Healing Collective">
      <div className="foot-in">
        <div className="foot-come">
          <button className="btn btn-gold" type="button" onClick={() => onDoor("visit")}>
            <CalendarDays size={18} aria-hidden="true" />
            Visit the land
          </button>
        </div>
        <div className="foot-news">
          <StageNewsletter />
        </div>
        <div className="foot-base">
          <Image src={`${basePath}/assets/images/logo-gold.png`} alt="Mystic Hearts Healing Collective" width={1161} height={312} className="foot-logo" />
          <p className="foot-where">
            East Austin, Texas. <span>The address comes with your visit.</span>
          </p>
          <ul className="foot-links">
            <li>
              <button type="button" onClick={() => onDoor("hello")}>
                Say hello
              </button>
            </li>
            <li>
              <a href={`mailto:${SUPPORT_EMAIL}`}>{WHATS_ON.routes.mail}</a>
            </li>
            <li>
              <a href={`${basePath}/privacy/`}>Privacy</a>
            </li>
          </ul>
        </div>
      </div>
    </footer>
  );
}
