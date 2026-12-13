import type { GrantRecord, GrantStatus } from "@/lib/grants/types";
import type { BizLead, BizStatus } from "@/lib/develop/types";
import type { FeedbackPin, PinPriority, PinStatus } from "@/lib/inspector/types";
import type { PublicVisit } from "@/lib/public/queries";
import type { ReciprocateGroupSummary } from "@/lib/reciprocates/queries";
import type { DashboardData } from "./summary";

/*
  Made-up sample rows for the dev-only design preview (/dev/design) and the
  dashboard tests. Every name is invented and generic: no real funders,
  businesses, people, emails or phone numbers. Never imported by a
  production route.
*/

export const FIXTURE_TODAY = new Date("2026-12-12T12:00:00Z");

function iso(daysFromToday: number): string {
  const d = new Date(FIXTURE_TODAY);
  d.setUTCDate(d.getUTCDate() + daysFromToday);
  return d.toISOString();
}

function grant(
  n: number,
  name: string,
  status: GrantStatus,
  opts: Partial<GrantRecord> = {},
): GrantRecord {
  return {
    id: `g${n}`,
    slug: `sample-grant-${n}`,
    name,
    funder_id: `f${(n % 4) + 1}`,
    status,
    award_type: null,
    award_size: null,
    amount_requested: 25000,
    amount_awarded: null,
    match_required: null,
    reporting: null,
    deadline: null,
    discovered_on: iso(-40),
    submitted_on: null,
    decided_on: null,
    reciprocate_group: null,
    fit_score: 3,
    hand_lead: null,
    contact: null,
    funder_url: null,
    program_url: null,
    application_url: null,
    kanban_position: n,
    column_entered_at: iso(-n * 3),
    markdown_path: `funding/grants/sample-grant-${n}.md`,
    content_checksum: null,
    last_synced_at: iso(0),
    created_at: iso(-40),
    updated_at: iso(-n),
    funder_name: `Sample Foundation ${(n % 4) + 1}`,
    ...opts,
  };
}

export function fixtureGrants(): GrantRecord[] {
  return [
    grant(1, "Community land stewardship fund", "drafting", { deadline: iso(3).slice(0, 10), fit_score: 5, amount_requested: 22777 }),
    grant(2, "Neighbourhood skills exchange", "drafting", { deadline: iso(6).slice(0, 10), fit_score: 4, amount_requested: 50000 }),
    grant(3, "Submitted fixture grant", "submitted", { deadline: iso(2).slice(0, 10), amount_requested: 15000 }),
    grant(4, "Open tools for small groups", "discovery", { deadline: iso(24).slice(0, 10), fit_score: 4 }),
    grant(5, "Rural connectivity pilot", "discovery", { fit_score: 2 }),
    grant(6, "Civic tech seed round", "discovery", { deadline: iso(41).slice(0, 10) }),
    grant(7, "Arts and land residency", "awarded", { amount_awarded: 12000, fit_score: 5 }),
    grant(8, "Regional resilience fund", "declined"),
    grant(9, "Shared kitchen equipment", "submitted", { amount_requested: 8000 }),
  ];
}

function lead(n: number, name: string, status: BizStatus, opts: Partial<BizLead> = {}): BizLead {
  return {
    id: `b${n}`,
    slug: `sample-business-${n}`,
    name,
    category: ["Cafe", "Barber", "Repair", "Bakery"][n % 4],
    city: "Austin",
    state: "TX",
    phone: null,
    address: null,
    google_url: null,
    google_rating: 4.6,
    reviews_count: 120 + n * 7,
    website_status: "none",
    status,
    demo_url: null,
    demo_generated_at: null,
    demo_deployed_at: null,
    hand_lead: null,
    notes: null,
    kanban_position: n,
    column_entered_at: iso(-n),
    markdown_path: `biz/sample-business-${n}/lead.md`,
    content_checksum: null,
    last_synced_at: null,
    created_at: iso(-30),
    updated_at: iso(-n),
    campaign_id: null,
    tags: [],
    lat: null,
    lng: null,
    production_url: null,
    live_domain: null,
    netlify_site_id: null,
    dns_zone_id: null,
    ssl_state: null,
    live_at: null,
    campaign: null,
    ...opts,
  };
}

export function fixtureProjects(): BizLead[] {
  return [
    lead(1, "Sample Corner Cafe", "interested"),
    lead(2, "Sample Barber Studio", "built"),
    lead(3, "Sample Phone Repair", "closed", {
      live_domain: "sample-repair.example",
      production_url: "https://sample-repair.example",
      live_at: iso(-20),
      ssl_state: "issued",
    }),
    lead(4, "Sample Bakery", "contacted"),
    lead(5, "Sample Tailor", "prospect"),
    lead(6, "Sample Plant Shop", "prospect"),
    lead(7, "Sample Bike Shop", "passed"),
  ];
}

function pin(n: number, comment: string, status: PinStatus, priority: PinPriority): FeedbackPin {
  return {
    id: `p${n}`,
    created_at: iso(-n),
    updated_at: iso(-n),
    page_url: "https://example.org/",
    page_title: ["Home", "Learn", "Grants"][n % 3],
    selector_primary: "main",
    selector_fallback: null,
    element_tag: null,
    element_classes: null,
    element_text: null,
    bounding_box: null,
    comment,
    priority,
    status,
    author_id: null,
    author_email: null,
    author_name: null,
    thread: [],
    element_context: null,
    css_overrides: {},
    screenshot_url: null,
    viewport_width: 390,
  };
}

export function fixturePins(): FeedbackPin[] {
  return [
    pin(1, "The sign-up button is hard to find on a phone.", "open", "high"),
    pin(2, "Typo in the second paragraph.", "open", "normal"),
    pin(3, "Can the lesson list remember where I stopped?", "in-progress", "normal"),
    pin(4, "Fixed: footer link.", "resolved", "low"),
  ];
}

export function fixtureVisits(): PublicVisit[] {
  const pages = ["Home", "Learn", "Grants tracker", "Reciprocates"];
  return pages.map((label, i) => ({
    id: `v${i}`,
    page_path: "/",
    page_label: label,
    page_title: null,
    referrer: null,
    country: null,
    city: null,
    ua: null,
    created_at: new Date(Date.now() - (i + 1) * 47 * 60 * 1000).toISOString(),
  }));
}

export function fixtureGroups(): ReciprocateGroupSummary[] {
  return [
    {
      name: "sample-group-a",
      grants: [],
      activeGrantCount: 2,
      awardedTotal: 12000,
      requestedTotal: 72777,
      profileCount: 3,
      activeProfileCount: 2,
      pendingApplicationCount: 1,
      openInviteCount: 0,
      lastSignalAt: iso(-1),
    },
    {
      name: "sample-group-b",
      grants: [],
      activeGrantCount: 0,
      awardedTotal: 0,
      requestedTotal: 0,
      profileCount: 1,
      activeProfileCount: 0,
      pendingApplicationCount: 0,
      openInviteCount: 1,
      lastSignalAt: null,
    },
  ];
}

export function fixtureDashboardData(): DashboardData {
  return {
    grants: fixtureGrants(),
    projects: fixtureProjects(),
    pins: fixturePins(),
    publicVisits: fixtureVisits(),
    reciprocateGroups: fixtureGroups(),
  };
}
