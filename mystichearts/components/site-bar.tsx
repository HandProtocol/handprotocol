"use client";

import { useEffect, useState } from "react";
import { CHAPTERS, type ChapterKey } from "./copy";
import "./site-bar.css";

// The one navigation of the readable page (2026-12-21): the four chapters and Say hello. On a wide
// screen it is the chapter row at the foot of the hero, which then stays at the top of the window
// while the visitor reads; on a phone it is the thumb bar along the bottom. The same list, in the
// same order, in the same place in the document for both.

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

/** The id of a chapter's section on the page: its address without the slashes. */
export const sectionId = (path: string) => path.replace(/\//g, "");

function goToSection(path: string) {
  const section = document.getElementById(sectionId(path));
  if (!section) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  section.scrollIntoView({ behavior: still ? "instant" : "smooth", block: "start" });
  // the keyboard goes on from the section, not from the bar
  section.querySelector<HTMLElement>("[data-section-title]")?.focus({ preventScroll: true });
  // the address follows, so a chapter can be shared; replaced, so Back still leaves the site
  window.history.replaceState(window.history.state, "", `${basePath}${path}`);
}

function useSectionInView(): ChapterKey | null {
  const [here, setHere] = useState<ChapterKey | null>(null);
  useEffect(() => {
    const inView = new Set<ChapterKey>();
    // a thin line two fifths down the window: whichever section crosses it is the one being read
    const watch = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const key = CHAPTERS.find((c) => sectionId(c.path) === entry.target.id)?.key;
          if (!key) continue;
          if (entry.isIntersecting) inView.add(key);
          else inView.delete(key);
        }
        setHere(CHAPTERS.find((c) => inView.has(c.key))?.key ?? null);
      },
      { rootMargin: "-40% 0px -59% 0px" },
    );
    for (const c of CHAPTERS) {
      const section = document.getElementById(sectionId(c.path));
      if (section) watch.observe(section);
    }
    return () => watch.disconnect();
  }, []);
  return here;
}

export function SiteBar({ onHello }: { onHello: () => void }) {
  const here = useSectionInView();
  return (
    <nav className="bar" aria-label="About the collective">
      <ul>
        {CHAPTERS.map((item) => (
          <li key={item.key}>
            {/* a real link to the chapter's own address; a plain click scrolls to it here */}
            <a
              href={`${basePath}${item.path}`}
              aria-current={here === item.key ? "true" : undefined}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                event.preventDefault();
                goToSection(item.path);
              }}
            >
              {item.label}
            </a>
          </li>
        ))}
        <li>
          <button type="button" onClick={onHello}>
            Say hello
          </button>
        </li>
      </ul>
    </nav>
  );
}
