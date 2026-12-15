import { PinsKanban } from "@/components/pins/pins-kanban";
import { listPins } from "@/lib/inspector/queries";
import { PageHeader } from "@/components/ui/page-header";
import { Notice, NoticeCode } from "@/components/states/notice";

/*
  Feedback triage kanban. Three columns matching the schema status enum:
  Open / In progress / Resolved.

  Click a card to jump back to page review with that note preselected
  (?page=<page_url>&pin=<id>). Drag to a column to update its status
  via the server action.

  Pairs with /review for capture, triage here.
*/

export const dynamic = "force-dynamic";

export default async function PinsPage() {
  const pins = await listPins();
  const configured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        lead="Signals"
        eyebrow="notes from the public site"
        title="Feedback"
        intro="Drag a card across columns to change its triage status. Open a card to jump to page review with that note selected."
      />

      {!configured && (
        <Notice label="Configuration pending">
            Supabase env vars are not set. Feedback lives in{" "}
            <NoticeCode>command.feedback_pins</NoticeCode> once
            migration <NoticeCode>015_feedback_pins.sql</NoticeCode>{" "}
            is applied.
          </Notice>
      )}

      <PinsKanban pins={pins} />
    </div>
  );
}
