import Link from "next/link";
import { Plus, RefreshCw } from "lucide-react";
import { listGrants } from "@/lib/grants/queries";
import { KanbanBoard } from "@/components/kanban/kanban-board";
import { buttonVariants } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Notice, NoticeCode } from "@/components/states/notice";

/*
  Pipeline kanban. PRD section 7.1 H1.
  Renders the six-column kanban from Supabase. Drag-to-transition writes
  the markdown frontmatter first, then upserts Supabase. The grant cards
  link to /grants/<slug> for the detail view.
*/

export const dynamic = "force-dynamic";

export default async function GrantsPage() {
  const grants = await listGrants();
  const configured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        lead="Funding"
        eyebrow="the grant pipeline"
        title="Grant pipeline"
        intro="Markdown is canonical. Drag a card to change status; the frontmatter and the Supabase row stay in sync. Sort by deadline or by fit."
        actions={
          <Link
            href="/grants/new"
            className={buttonVariants({ variant: "primary", size: "md" })}
          >
            <Plus className="h-4 w-4" aria-hidden />
            New grant
          </Link>
        }
      />

      {!configured && (
        <Notice label="Configuration pending">
            Supabase env vars are not set, so the pipeline is empty in the
            preview. Apply migrations from <NoticeCode>command/supabase/migrations/README.md</NoticeCode>,
            then run <NoticeCode>npm run ingest:grants</NoticeCode> to load every
            file under <NoticeCode>funding/grants/*.md</NoticeCode>.
          </Notice>
      )}

      {configured && grants.length === 0 && (
        <div className="panel p-6 text-center space-y-3">
          <RefreshCw className="mx-auto h-5 w-5 text-[var(--ink-dim)]" />
          <p className="eyebrow">Pipeline · empty</p>
          <p className="text-sm text-[var(--ink-dim)] max-w-md mx-auto">
            No grants in the read replica yet. Run the ingest to populate
            from the canonical markdown files.
          </p>
          <code className="inline-block font-mono text-xs text-[var(--amber-soft)] bg-[rgba(217,119,6,0.08)] border border-[rgba(217,119,6,0.3)] px-2 py-1 rounded">
            npm run ingest:grants
          </code>
        </div>
      )}

      {grants.length > 0 && <KanbanBoard grants={grants} />}
    </div>
  );
}
