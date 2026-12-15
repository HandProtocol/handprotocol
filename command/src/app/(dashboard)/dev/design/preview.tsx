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
  Body of the dev-only design preview. Loaded only by page.tsx through a
  dynamic import inside a branch the production build removes, so neither
  this file nor the fixtures reach a production bundle.
  Server actions on these components are never called by looking; dragging
  a card here would try a real write, so do not drag in the preview.
*/
export async function DesignPreview({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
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
