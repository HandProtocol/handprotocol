import { Suspense } from "react";
import { listBizLeads } from "@/lib/develop/queries";
import { listGrants } from "@/lib/grants/queries";
import { listPins } from "@/lib/inspector/queries";
import { listPublicVisits } from "@/lib/public/queries";
import { listReciprocateGroups } from "@/lib/reciprocates/queries";
import { summarize } from "@/lib/dashboard/summary";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import { InviteRedeemedToast } from "@/components/settings/invite-redeemed-toast";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const [grants, projects, pins, publicVisits, reciprocateGroups] =
    await Promise.all([
      listGrants(),
      listBizLeads(),
      listPins(),
      listPublicVisits(24),
      listReciprocateGroups(),
    ]);

  const today = new Date();
  const data = { grants, projects, pins, publicVisits, reciprocateGroups };

  return (
    <>
      <Suspense fallback={null}>
        <InviteRedeemedToast />
      </Suspense>
      <DashboardView data={data} summary={summarize(data, today)} today={today} />
    </>
  );
}
