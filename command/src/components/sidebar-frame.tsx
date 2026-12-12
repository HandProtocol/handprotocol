"use client";

import { useState } from "react";

import { cn } from "@/lib/utils";
import { SidebarNav } from "@/components/sidebar-nav";

/*
  Desktop sidebar (lg+). The operator can fold it to a 64px icon rail and
  back; the choice rides a cookie so the server renders the right width on
  the next load (no flash). Under lg the MobileMenu drawer takes over.
*/
export const SIDEBAR_COOKIE = "hand_cc_sidebar";

type Role = "admin" | "funding_lead" | "develop_rep" | "contributor" | "viewer";

export function SidebarFrame({
  role,
  email,
  initialCompact,
}: {
  role: Role;
  email: string;
  initialCompact: boolean;
}) {
  const [compact, setCompact] = useState(initialCompact);

  function toggle() {
    const next = !compact;
    setCompact(next);
    document.cookie = `${SIDEBAR_COOKIE}=${next ? "compact" : "full"}; path=/; max-age=31536000; samesite=lax`;
  }

  return (
    <aside
      className={cn(
        "sticky top-0 hidden h-screen flex-shrink-0 border-r border-[var(--hairline)] bg-[var(--scrim)] backdrop-blur-md transition-[width] duration-[var(--dur-base)] ease-[var(--ease-out)] lg:block",
        compact ? "w-16" : "w-60",
      )}
    >
      <SidebarNav
        role={role}
        email={email}
        compact={compact}
        onToggleCompact={toggle}
      />
    </aside>
  );
}
