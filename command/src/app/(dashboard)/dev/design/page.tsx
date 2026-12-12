import { notFound } from "next/navigation";

import { designPreviewEnabled } from "@/lib/dev/design-preview";
import {
  FIXTURE_TODAY,
  fixtureDashboardData,
  fixtureGrants,
  fixtureProjects,
} from "@/lib/dashboard/fixtures";
import { summarize } from "@/lib/dashboard/summary";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import { KanbanBoard } from "@/components/kanban/kanban-board";
import { SitesTable } from "@/components/develop/sites-table";
import { BizBoard } from "@/components/develop/biz-board";
import { PageHeader } from "@/components/ui/page-header";

/*
  Dev-only design preview: the populated dashboard, grant kanban, project
  board and live-sites table on made-up fixtures. A 404 unless
  designPreviewEnabled() (non-production build AND COMMAND_DESIGN_PREVIEW=1).
  Server actions on these components are never called by looking; dragging
  a card here would try a real write, so do not drag in the preview.
*/
export const dynamic = "force-dynamic";

export default async function DesignPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  if (!designPreviewEnabled()) notFound();
  const { view = "dashboard" } = await searchParams;

  if (view === "kanban") {
    return (
      <div className="space-y-6">
        <PageHeader lead="Design preview" eyebrow="fixtures" title="Grant pipeline" />
        <KanbanBoard grants={fixtureGrants()} />
      </div>
    );
  }
  if (view === "projects") {
    return (
      <div className="space-y-6">
        <PageHeader lead="Design preview" eyebrow="fixtures" title="Projects" />
        <BizBoard leads={fixtureProjects()} campaigns={[]} visitCounts={{ b1: 4, b2: 1 }} />
      </div>
    );
  }
  if (view === "sites") {
    return (
      <div className="space-y-6">
        <PageHeader lead="Design preview" eyebrow="fixtures" title="Live sites" />
        <SitesTable
          sites={fixtureProjects().filter((p) => p.live_domain)}
          visitCounts={{ b3: 12 }}
        />
      </div>
    );
  }
  const data = fixtureDashboardData();
  return (
    <DashboardView data={data} summary={summarize(data, FIXTURE_TODAY)} today={FIXTURE_TODAY} />
  );
}
