"use client";

import { useEffect, useState } from "react";
import { Menu, X } from "lucide-react";

import { SidebarNav } from "@/components/sidebar-nav";

/*
  Mobile navigation (under lg). A Menu button sits at the start of the
  mobile header and opens the full labeled menu (the same SidebarNav the
  desktop uses) as a slide-over drawer, with pillar tags, the cmd+K hint
  and the account footer. There is no standing icon column: on a 390px
  phone it took 14% of the width from every screen (DESIGN.md "Phone").

  Desktop (lg+) hides this entirely and shows the full SidebarNav in the
  static sidebar.
*/
export function MobileMenu({
  role,
  email,
}: {
  role: "admin" | "funding_lead" | "develop_rep" | "contributor" | "viewer";
  email: string;
}) {
  const [open, setOpen] = useState(false);

  // Lock body scroll while the drawer is open.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  // Close the drawer on Escape.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open navigation"
        aria-expanded={open}
        className="-ml-2 grid h-11 w-11 place-items-center rounded-md text-[var(--ink-dim)] transition-colors hover:bg-[rgba(245,239,225,0.04)] hover:text-[var(--ink)] lg:hidden"
      >
        <Menu className="h-5 w-5" aria-hidden />
      </button>

      {/* Expanded drawer (full labeled menu) */}
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Navigation"
          className="fixed inset-0 z-50 lg:hidden"
        >
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setOpen(false)}
            className="fade-in absolute inset-0 bg-[rgba(7,9,15,0.7)] backdrop-blur-sm"
          />
          <div className="drawer-in absolute inset-y-0 left-0 w-72 max-w-[85vw] border-r border-[var(--hairline)] bg-[var(--bg-3)] shadow-xl">
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Collapse navigation"
              className="absolute right-2 top-2.5 z-10 inline-flex h-11 w-11 items-center justify-center rounded-md text-[var(--ink-dim)] hover:bg-[rgba(245,239,225,0.06)]"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
            <SidebarNav
              role={role}
              email={email}
              onNavigate={() => setOpen(false)}
            />
          </div>
        </div>
      )}
    </>
  );
}
