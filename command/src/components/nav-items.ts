import type { ElementType } from "react";
import {
  LayoutGrid,
  FileText,
  Inbox,
  Users,
  BookOpen,
  Building2,
  CalendarClock,
  Crosshair,
  Mail,
  MapPin,
  Radio,
  PhoneCall,
  Settings,
  UsersRound,
} from "lucide-react";

/*
  Single source of truth for the Command Center primary nav. Consumed by
  both the desktop SidebarNav and the mobile rail/drawer so the two never
  drift. The visible label is intentionally plain; hrefs can keep legacy route
  names while the interface reads like an operating desk.
*/

export type NavGroup = "Desk" | "Funding" | "Work" | "Signals" | "Tools";

export type NavItem = {
  label: string;
  href: string;
  icon: ElementType;
  group: NavGroup;
};

export const navItems: NavItem[] = [
  { label: "Dashboard", href: "/dashboard", icon: LayoutGrid, group: "Desk" },
  { label: "Inbox", href: "/inbox", icon: Inbox, group: "Desk" },
  { label: "Grants", href: "/grants", icon: FileText, group: "Funding" },
  { label: "Deadlines", href: "/deadlines", icon: CalendarClock, group: "Funding" },
  { label: "Funders", href: "/funders", icon: Users, group: "Funding" },
  { label: "Projects", href: "/projects", icon: Building2, group: "Work" },
  { label: "Call desk", href: "/calls", icon: PhoneCall, group: "Work" },
  { label: "Reciprocates", href: "/reciprocates", icon: UsersRound, group: "Work" },
  { label: "Feedback", href: "/feedback", icon: MapPin, group: "Signals" },
  { label: "Site activity", href: "/public", icon: Radio, group: "Signals" },
  { label: "Page review", href: "/review", icon: Crosshair, group: "Signals" },
  { label: "Templates", href: "/templates", icon: BookOpen, group: "Tools" },
  { label: "Resend", href: "/resend", icon: Mail, group: "Tools" },
  { label: "Settings", href: "/settings", icon: Settings, group: "Tools" },
];

export const NAV_GROUPS: NavGroup[] = ["Desk", "Funding", "Work", "Signals", "Tools"];

/** The nav entry that owns a path (for the top-bar location line). */
export function activeNavItem(pathname: string): NavItem | undefined {
  return navItems.find((item) => isActivePath(pathname, item.href));
}

// Dashboard matches exactly; everything else matches on prefix so detail
// routes (e.g. /grants/<slug>) keep their parent tab active.
// Legacy route names that render the same area also keep its tab active.
const ALIASES: Record<string, string[]> = {
  "/projects": ["/develop"],
  "/feedback": ["/pins"],
  "/review": ["/inspector"],
  "/templates": ["/boilerplate"],
};

export function isActivePath(pathname: string, href: string): boolean {
  if (href === "/dashboard") return pathname === "/dashboard";
  return [href, ...(ALIASES[href] ?? [])].some(
    (base) => pathname === base || pathname.startsWith(`${base}/`),
  );
}
