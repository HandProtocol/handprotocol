"use client";

import type { ReactNode } from "react";

import { openCommandPalette } from "@/components/search/palette-events";

/* A button that opens the command palette (for server-rendered chrome). */
export function PaletteButton({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={openCommandPalette}
      aria-label="Search"
      className={className}
    >
      {children}
    </button>
  );
}
