import {
  getCurrentProfile,
  getCurrentUser,
  type CommandRole,
} from "@/lib/supabase/profile";
import { cookies } from "next/headers";
import { Search } from "lucide-react";
import { SidebarFrame } from "@/components/sidebar-frame";
import { SIDEBAR_COOKIE } from "@/lib/sidebar";
import { TopBarLocation } from "@/components/top-bar-location";
import { PaletteButton } from "@/components/search/palette-button";
import { MobileMenu } from "@/components/mobile-menu";
import { NotificationBell } from "@/components/notification-bell";
import { Toaster } from "@/components/ui/sonner";
import { CommandPalette } from "@/components/search/command-palette";
import { OnboardingFlow } from "@/components/onboarding/onboarding-flow";

/*
  Gated dashboard route group.
  v1.0 note: when Supabase env vars are unset (today), this layout renders
  in a "preview" role so the scaffold is visible end-to-end without a live
  project. Real auth gating runs as soon as NEXT_PUBLIC_SUPABASE_URL is set
  and the proxy starts redirecting unauth'd traffic to /auth/login.

  The CommandPalette mounts here so cmd+K opens it from any dashboard
  route. The palette renders nothing until the operator triggers it.
*/

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabaseConfigured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );

  let userEmail = "";
  let role: CommandRole = "admin";
  let displayName: string | null = null;
  let reciprocateGroup: string | null = null;
  // Onboarding shows for real active operators; also enabled in preview (admin
  // role) so the scaffold is demoable. localStorage gates it to run once.
  let onboardingEnabled = false;

  if (supabaseConfigured) {
    const user = await getCurrentUser();
    if (user) {
      userEmail = user.email ?? "";
      const profile = await getCurrentProfile();
      if (profile) {
        role = profile.role;
        displayName = profile.display_name;
        reciprocateGroup = profile.reciprocate_group;
        onboardingEnabled = profile.status === "active";
      }
    }
  } else {
    userEmail = "preview@handprotocol.org";
    onboardingEnabled = true;
  }

  const sidebarCompact =
    (await cookies()).get(SIDEBAR_COOKIE)?.value === "compact";

  return (
    <div className="hud-surface relative flex min-h-screen">
      <div className="hud-bracket hud-bracket-tl" />
      <div className="hud-bracket hud-bracket-tr" />
      <div className="hud-bracket hud-bracket-bl" />
      <div className="hud-bracket hud-bracket-br" />

      <Toaster />
      <CommandPalette />
      <OnboardingFlow
        enabled={onboardingEnabled}
        role={role}
        displayName={displayName}
        group={reciprocateGroup}
      />

      {/* First tab stop: jump past the sidebar to the page. */}
      <a
        href="#content"
        className="sr-only z-50 rounded-md border border-[var(--amber-line)] bg-[var(--bg-3)] px-3 py-2 text-sm text-[var(--ink)] focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to content
      </a>

      {/* Sidebar (desktop only), foldable to an icon rail */}
      <SidebarFrame
        role={role}
        email={userEmail}
        initialCompact={sidebarCompact}
      />

      <main className="min-w-0 flex-1">
        {/* Mobile header */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-[var(--hairline)] bg-[var(--scrim)] px-4 backdrop-blur-md lg:hidden">
          <div className="flex min-w-0 items-center gap-1">
            <MobileMenu role={role} email={userEmail} />
            <span className="truncate text-sm font-medium tracking-tight">
              HAND Command
            </span>
          </div>
          <div className="flex items-center gap-1">
            <PaletteButton className="grid h-11 w-11 place-items-center rounded-md text-[var(--ink-dim)] transition-colors hover:bg-[var(--hover)] hover:text-[var(--ink)]">
              <Search className="h-4 w-4" aria-hidden />
            </PaletteButton>
            <NotificationBell />
          </div>
        </header>

        {/* Desktop top bar: location, then the bell */}
        <div className="sticky top-0 z-30 hidden h-14 items-center justify-between gap-4 border-b border-[var(--hairline)] bg-[color-mix(in_oklab,var(--bg)_80%,transparent)] px-8 backdrop-blur-md lg:flex">
          <TopBarLocation />
          <NotificationBell />
        </div>

        <div id="content" tabIndex={-1} className="mx-auto w-full max-w-[1440px] p-4 outline-none sm:p-6 lg:px-8 lg:py-7">
          {children}
        </div>

        <p className="px-4 pb-6 pt-2 text-xs italic text-[var(--ink-dim)] sm:px-6 lg:px-8">
          Markdown is canonical, Supabase mirrors, git is the audit log.
        </p>
      </main>
    </div>
  );
}
