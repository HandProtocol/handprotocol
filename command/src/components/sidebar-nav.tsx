"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { LogOut, PanelLeftClose, PanelLeftOpen, Search } from "lucide-react";

import { cn } from "@/lib/utils";
import { navItems, isActivePath, NAV_GROUPS } from "@/components/nav-items";
import { openCommandPalette } from "@/components/search/palette-events";

/*
  Sidebar for the HAND Command Center.
  Nav entries are shared with the mobile drawer. Five plain groups (Desk,
  Funding, Work, Signals, Tools) replace the per-row meta tags, so the
  operator scans 5 headings instead of 14 tags. `compact` is the 64px icon
  rail the operator can fold the sidebar into (SidebarFrame); labels move to
  tooltips and aria-labels there.
*/

type Role = "admin" | "funding_lead" | "develop_rep" | "contributor" | "viewer";

const ROLE_LABEL: Record<Role, string> = {
  admin: "Admin",
  funding_lead: "Funding lead",
  develop_rep: "Develop rep",
  contributor: "Contributor",
  viewer: "Viewer",
};

export function SidebarNav({
  role,
  email,
  onNavigate,
  compact = false,
  onToggleCompact,
}: {
  role: Role;
  email: string;
  onNavigate?: () => void;
  compact?: boolean;
  onToggleCompact?: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
      toast.success("Signed out");
      router.push("/auth/login");
    } catch {
      toast.error("Could not sign out");
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="flex h-full flex-col">
      {/* Brand mark */}
      <div
        className={cn(
          "flex h-14 shrink-0 items-center gap-3 border-b border-[var(--hairline)]",
          compact ? "justify-center px-0" : "px-4",
        )}
      >
        <div className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-[var(--amber-line)] bg-[rgba(217,119,6,0.18)]">
          <span className="text-xs font-semibold text-[var(--amber-soft)]">
            H
          </span>
        </div>
        {!compact && (
          <div className="flex min-w-0 flex-col leading-tight">
            <span className="text-sm font-medium tracking-tight">
              HAND Command
            </span>
            <span className="text-xs italic text-[var(--ink-dim)]">
              {ROLE_LABEL[role]} desk
            </span>
          </div>
        )}
        {onToggleCompact && !compact && (
          <button
            type="button"
            onClick={onToggleCompact}
            aria-expanded={!compact}
            aria-controls="sidebar-primary-nav"
            aria-label="Fold sidebar to icons"
            title="Fold sidebar to icons"
            className="ml-auto grid h-8 w-8 place-items-center rounded-md text-[var(--ink-dim)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)]"
          >
            <PanelLeftClose className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>
      {onToggleCompact && compact && (
        <button
          type="button"
          onClick={onToggleCompact}
          aria-expanded={!compact}
          aria-controls="sidebar-primary-nav"
          aria-label="Expand sidebar"
          title="Expand sidebar"
          className="mx-auto mt-2 grid h-8 w-8 shrink-0 place-items-center rounded-md text-[var(--ink-dim)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)]"
        >
          <PanelLeftOpen className="h-4 w-4" aria-hidden />
        </button>
      )}

      <nav
        id={onToggleCompact ? "sidebar-primary-nav" : undefined}
        aria-label="Primary"
        className={cn("flex-1 overflow-y-auto py-2", compact ? "px-2" : "px-3")}
      >
        {NAV_GROUPS.map((group, groupIndex) => {
          const items = navItems.filter((item) => item.group === group);
          return (
            <div key={group}>
              {compact ? (
                groupIndex > 0 && (
                  <div
                    aria-hidden
                    className="mx-auto my-2 h-px w-6 bg-[var(--hairline-strong)]"
                  />
                )
              ) : (
                <p className="nav-group-label" id={`nav-${group}`}>
                  {group}
                </p>
              )}
              <ul
                className="space-y-px"
                aria-labelledby={compact ? undefined : `nav-${group}`}
                aria-label={compact ? group : undefined}
              >
                {items.map((item) => {
                  const Icon = item.icon;
                  const active = isActivePath(pathname, item.href);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        onClick={onNavigate}
                        aria-current={active ? "page" : undefined}
                        aria-label={compact ? item.label : undefined}
                        title={compact ? item.label : undefined}
                        className={cn(
                          "group relative flex h-8 items-center gap-3 rounded-md text-sm transition-[background-color,color] duration-[var(--dur-fast)] max-lg:h-11",
                          compact ? "justify-center px-0" : "px-3",
                          active
                            ? "bg-[var(--amber-wash)] text-[var(--ink)]"
                            : "text-[var(--ink-dim)] hover:bg-[var(--hover)] hover:text-[var(--ink)]",
                        )}
                      >
                        <Icon
                          className={cn(
                            "h-4 w-4 shrink-0 transition-colors",
                            active
                              ? "text-[var(--amber-soft)]"
                              : "text-[var(--ink-dim)] group-hover:text-[var(--ink-2)]",
                          )}
                          aria-hidden
                        />
                        {!compact && (
                          <span className="flex-1 truncate">{item.label}</span>
                        )}
                        {active && !compact && (
                          <span
                            aria-hidden
                            className="h-1.5 w-1.5 rounded-full bg-[var(--amber-soft)] shadow-[0_0_8px_var(--amber-glow)]"
                          />
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      {/* Search: a real button that opens the palette, cmd+K still works. */}
      <div className={cn("shrink-0 pb-2", compact ? "px-2" : "px-3")}>
        <button
          type="button"
          onClick={() => {
            onNavigate?.();
            openCommandPalette();
          }}
          aria-label="Search (Ctrl or Cmd + K)"
          title={compact ? "Search (Ctrl or Cmd + K)" : undefined}
          className={cn(
            "flex h-8 w-full items-center rounded-md border border-[var(--hairline-strong)] text-xs text-[var(--ink-dim)] transition-colors hover:border-[var(--amber-line)] hover:text-[var(--ink)] max-lg:h-11",
            compact ? "justify-center px-0" : "justify-between px-3",
          )}
        >
          <span className="inline-flex items-center gap-2">
            <Search className="h-3.5 w-3.5" aria-hidden />
            {!compact && "Search"}
          </span>
          {!compact && (
            <kbd className="rounded border border-[var(--hairline-strong)] px-1.5 py-0.5 text-[11px] tracking-[0.08em] text-[var(--ink-dim)]">
              CMD K
            </kbd>
          )}
        </button>
      </div>

      {/* Footer: account, sign out, fold */}
      <div
        className={cn(
          "shrink-0 border-t border-[var(--hairline)]",
          compact ? "space-y-2 px-2 py-3" : "p-3",
        )}
      >
        <div
          className={cn(
            "flex items-center gap-3",
            compact && "flex-col gap-2",
          )}
        >
          <div
            className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-[var(--hairline)] text-xs uppercase"
            title={compact ? email || "no session" : undefined}
          >
            {email?.charAt(0) || "?"}
          </div>
          {!compact && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs">{email || "no session"}</p>
              <p className="text-xs italic text-[var(--ink-dim)]">
                {ROLE_LABEL[role]}
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={handleSignOut}
            disabled={signingOut || !email}
            aria-label="Sign out"
            title="Sign out"
            className="grid h-8 w-8 place-items-center rounded-md text-[var(--ink-dim)] transition-colors hover:bg-[color-mix(in_oklab,var(--danger)_8%,transparent)] hover:text-[var(--danger-ink)] disabled:opacity-40 max-lg:h-11 max-lg:w-11"
          >
            <LogOut className="h-4 w-4" aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
}
