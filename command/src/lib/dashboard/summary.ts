import { differenceInDays, parseISO } from "date-fns";

import type { GrantRecord, GrantStatus } from "@/lib/grants/types";
import { GRANT_STATUSES } from "@/lib/grants/types";
import type { BizLead, BizStatus } from "@/lib/develop/types";
import { BIZ_STATUSES } from "@/lib/develop/types";
import type { FeedbackPin } from "@/lib/inspector/types";
import type { PublicVisit } from "@/lib/public/queries";
import type { ReciprocateGroupSummary } from "@/lib/reciprocates/queries";

/*
  Pure read model for the dashboard home. Takes exactly what the page
  already fetches (grants, projects, pins, public visits, Reciprocate
  groups) and derives the at-a-glance numbers and the "needs you" list.
  No fetching here, so it is testable and the dev design preview can feed
  it fixtures.
*/

export type DashboardData = {
  grants: GrantRecord[];
  projects: BizLead[];
  pins: FeedbackPin[];
  publicVisits: PublicVisit[];
  reciprocateGroups: ReciprocateGroupSummary[];
};

export type NeedsYouItem = {
  key: string;
  href: string;
  title: string;
  detail: string;
  /** Short right-hand value: a count or a day label. */
  value: string;
  urgent: boolean;
};

export type UpcomingDeadline = GrantRecord & { daysOut: number };

/** Dollars with commas, no rounding (DESIGN.md: `$22,777`, not `$22K`). */
export function money(value: number): string {
  return `$${Math.round(value || 0).toLocaleString("en-US")}`;
}

export function dayLabel(daysOut: number): string {
  if (daysOut < 0) return `${Math.abs(daysOut)}d past`;
  if (daysOut === 0) return "Today";
  if (daysOut === 1) return "Tomorrow";
  return `${daysOut}d`;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

const YOUR_MOVE_BIZ: BizStatus[] = ["built", "interested"];

export function summarize(data: DashboardData, today: Date) {
  const { grants, projects, pins, publicVisits, reciprocateGroups } = data;

  const activeGrants = grants.filter((g) =>
    ["discovery", "drafting", "submitted"].includes(g.status),
  );
  const awarded = grants.filter((g) => g.status === "awarded");
  const expected = activeGrants.reduce(
    (sum, g) => sum + (g.amount_requested ?? 0) * ((g.fit_score ?? 3) / 5),
    0,
  );
  const totalAwarded = awarded.reduce(
    (sum, g) => sum + (g.amount_awarded ?? g.amount_requested ?? 0),
    0,
  );
  const funderCount = new Set(grants.map((g) => g.funder_id).filter(Boolean)).size;

  const openPins = pins.filter((p) => p.status !== "resolved");
  const urgentPins = openPins.filter(
    (p) => p.priority === "high" || p.priority === "critical",
  );
  const activeProjects = projects.filter(
    (p) => p.status !== "passed" && p.status !== "closed",
  );
  const liveSites = projects.filter((p) => p.live_domain);
  const activeReciprocates = reciprocateGroups.filter(
    (g) =>
      g.activeGrantCount > 0 ||
      g.activeProfileCount > 0 ||
      g.pendingApplicationCount > 0,
  );
  const pendingApplications = reciprocateGroups.reduce(
    (sum, g) => sum + g.pendingApplicationCount,
    0,
  );

  const upcoming: UpcomingDeadline[] = grants
    .filter(
      (g) =>
        g.deadline &&
        g.status !== "withdrawn" &&
        g.status !== "declined" &&
        g.status !== "closed",
    )
    .map((g) => ({ ...g, daysOut: differenceInDays(parseISO(g.deadline!), today) }))
    .filter((g) => g.daysOut >= -7)
    .sort((a, b) => a.daysOut - b.daysOut)
    .slice(0, 5);

  const recentProjects = projects
    .slice()
    .sort(
      (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime(),
    )
    .slice(0, 5);

  const grantPipeline = GRANT_STATUSES.filter((s) => s !== "closed").map(
    (status: GrantStatus) => ({
      status,
      count: grants.filter((g) => g.status === status).length,
    }),
  );
  const projectPipeline = BIZ_STATUSES.map((status: BizStatus) => ({
    status,
    count: projects.filter((p) => p.status === status).length,
  }));

  // The operator's moves, most pressing first.
  const needsYou: NeedsYouItem[] = [];
  for (const g of upcoming.filter((g) => g.daysOut <= 7 && g.status !== "submitted" && g.status !== "awarded")) {
    needsYou.push({
      key: `deadline-${g.id}`,
      href: `/grants/${g.slug}`,
      title: g.name,
      detail: `Deadline · ${g.funder_name ?? "no funder attached"}`,
      value: dayLabel(g.daysOut),
      urgent: true,
    });
  }
  if (openPins.length > 0) {
    needsYou.push({
      key: "feedback",
      href: "/feedback",
      title: `${plural(openPins.length, "feedback note")} to triage`,
      detail:
        urgentPins.length > 0
          ? `${urgentPins.length} marked high or critical`
          : "From the public site",
      value: String(openPins.length),
      urgent: urgentPins.length > 0,
    });
  }
  const yourProjects = projects.filter((p) => YOUR_MOVE_BIZ.includes(p.status));
  if (yourProjects.length > 0) {
    needsYou.push({
      key: "projects",
      href: "/projects",
      title: `${plural(yourProjects.length, "project")} waiting on your next step`,
      detail: "Demo built or owner interested",
      value: String(yourProjects.length),
      urgent: false,
    });
  }
  const drafting = grants.filter((g) => g.status === "drafting");
  if (drafting.length > 0) {
    needsYou.push({
      key: "drafting",
      href: "/grants",
      title: `${plural(drafting.length, "grant")} in drafting`,
      detail: drafting
        .slice(0, 2)
        .map((g) => g.name)
        .join(", "),
      value: String(drafting.length),
      urgent: false,
    });
  }
  if (pendingApplications > 0) {
    needsYou.push({
      key: "applications",
      href: "/settings",
      title: `${plural(pendingApplications, "access request")} to review`,
      detail: "From Reciprocate groups",
      value: String(pendingApplications),
      urgent: false,
    });
  }

  return {
    activeGrants,
    expected,
    totalAwarded,
    funderCount,
    openPins,
    activeProjects,
    liveSites,
    activeReciprocates,
    upcoming,
    recentProjects,
    grantPipeline,
    projectPipeline,
    needsYou,
    publicVisitCount: publicVisits.length,
  };
}

export type DashboardSummary = ReturnType<typeof summarize>;
