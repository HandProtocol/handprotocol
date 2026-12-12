import { Inspector } from "@/components/inspector/inspector";
import { listPins } from "@/lib/inspector/queries";
import { PageHeader } from "@/components/ui/page-header";
import { Notice, NoticeCode } from "@/components/states/notice";

/*
  Page review route. Server component shell that loads the operator's
  pin set, then hands off to the client <Inspector /> component which
  owns the iframe, the bridge, and the pin overlay.

  URL query params:
   ?page=/foundation-campaign/        preselect a HAND surface
   ?pin=<uuid>                         deep-link to a specific note

  The page list comes from INSPECTOR_PAGES in lib/inspector/types.ts.
  The iframe loads via the same-origin /proxy/web rewrite configured in
  next.config.ts so the bridge can read the DOM.
*/

export const dynamic = "force-dynamic";

export default async function InspectorPage() {
  const pins = await listPins();
  const configured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY,
  );

  return (
    <div className="space-y-4">
      <PageHeader
        lead="Signals"
        eyebrow="leave notes on a live page"
        title="Page review"
        intro="Load a HAND page, click an element and leave a note with a priority. Notes land in Feedback for triage, with a one-line alert to the team chat."
      />

      {!configured && (
        <Notice label="Configuration pending">
            Supabase env vars are not set. Page review is read-only
            until <NoticeCode>NEXT_PUBLIC_SUPABASE_URL</NoticeCode>{" "}
            and <NoticeCode>SUPABASE_SERVICE_ROLE_KEY</NoticeCode>{" "}
            land in <NoticeCode>.env.local</NoticeCode> and
            migration <NoticeCode>015_feedback_pins.sql</NoticeCode>{" "}
            is applied.
          </Notice>
      )}

      <Inspector initialPins={pins} />
    </div>
  );
}
