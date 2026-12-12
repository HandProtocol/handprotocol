"use client";

import { usePathname } from "next/navigation";

import { activeNavItem } from "@/components/nav-items";

/*
  Desktop top bar: where the operator is (group, area) instead of a fixed
  tagline. The current area is the only ink-coloured word.
*/
export function TopBarLocation() {
  const pathname = usePathname();
  const item = activeNavItem(pathname);
  return (
    <nav aria-label="Location" className="flex min-w-0 items-center gap-2 text-sm">
      <span className="eyebrow">Command</span>
      {item && (
        <>
          <span aria-hidden className="text-[var(--ink-faint)]">
            /
          </span>
          <span className="eyebrow">{item.group}</span>
          <span aria-hidden className="text-[var(--ink-faint)]">
            /
          </span>
          <span className="truncate text-[var(--ink)]" aria-current="page">
            {item.label}
          </span>
        </>
      )}
    </nav>
  );
}
