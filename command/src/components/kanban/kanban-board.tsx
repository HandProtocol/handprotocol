"use client";

import { useCallback, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowDownAZ, ArrowUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  KANBAN_COLUMNS,
  type GrantRecord,
  type GrantStatus,
} from "@/lib/grants/types";
import { updateGrantStatus } from "@/lib/grants/actions";
import { pulse, burst } from "@/lib/motion/anime";
import { GrantCard } from "./grant-card";
import { StatusChip } from "./status-chip";
import { buttonVariants } from "@/components/ui/button";
import { money } from "@/lib/dashboard/summary";

/*
  Pipeline kanban. Phase 1 feature H1 plus the polish pass.

  Six columns matching the PRD's transition states. Drag-to-transition
  fires the server action, which writes the markdown frontmatter first
  and then upserts the Supabase row.

  Sort toggle switches between default (deadline-ascending) and fit-
  score-descending.

  Polish pass:
  - Pulse on successful drop
  - Burst particles on awarded transition
  - Column headers show count and total expected value
  - HUD eyebrow uses display font
*/

type SortMode = "deadline" | "fit";

/* Commas, no rounding (DESIGN.md); a dot for an empty column. */
function formatTotalValue(amount: number): string {
  return amount === 0 ? "·" : money(amount);
}

/* Same set the home page's "Expected" uses (lib/dashboard/summary.ts). */
const OPEN_STATUSES: GrantStatus[] = ["discovery", "drafting", "submitted"];

function expectedValue(g: GrantRecord): number {
  const ask = g.amount_requested ?? 0;
  if (g.status === "awarded") return g.amount_awarded ?? ask;
  if (g.status === "declined" || g.status === "withdrawn") return 0;
  // For in-flight grants, weight ask by fit-score / 5 as a crude proxy
  const fit = g.fit_score ?? 3;
  return ask * (fit / 5);
}

export function KanbanBoard({ grants }: { grants: GrantRecord[] }) {
  const router = useRouter();
  const boardRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState<{
    slug: string;
    from: GrantStatus;
  } | null>(null);
  const [overColumn, setOverColumn] = useState<GrantStatus | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>("deadline");
  const [pending, startTransition] = useTransition();

  const sorter = useCallback(
    (a: GrantRecord, b: GrantRecord) => {
      if (sortMode === "fit") {
        const fa = a.fit_score ?? -1;
        const fb = b.fit_score ?? -1;
        if (fa !== fb) return fb - fa;
      }
      if (a.deadline && b.deadline) return a.deadline.localeCompare(b.deadline);
      if (a.deadline && !b.deadline) return -1;
      if (!a.deadline && b.deadline) return 1;
      return a.kanban_position - b.kanban_position;
    },
    [sortMode],
  );

  const columns = useMemo(() => {
    return KANBAN_COLUMNS.map((col) => {
      const colGrants = grants.filter((g) => g.status === col.status).sort(sorter);
      const totalValue = colGrants.reduce((sum, g) => sum + expectedValue(g), 0);
      return { ...col, grants: colGrants, totalValue };
    });
  }, [grants, sorter]);

  // Open grants only, weighted by fit, so it matches the home page.
  const totalPipelineValue = useMemo(
    () =>
      grants
        .filter((g) => OPEN_STATUSES.includes(g.status))
        .reduce((sum, g) => sum + expectedValue(g), 0),
    [grants],
  );

  const handleDragStart = useCallback(
    (slug: string) => {
      const g = grants.find((x) => x.slug === slug);
      if (g) setDragging({ slug, from: g.status });
    },
    [grants],
  );

  const handleDragEnd = useCallback(() => {
    setDragging(null);
    setOverColumn(null);
  }, []);

  const handleDrop = useCallback(
    (toStatus: GrantStatus, dropTarget: HTMLElement) => {
      if (!dragging) return;
      if (dragging.from === toStatus) {
        setDragging(null);
        setOverColumn(null);
        return;
      }
      const slug = dragging.slug;
      setDragging(null);
      setOverColumn(null);
      startTransition(async () => {
        try {
          await updateGrantStatus(slug, toStatus);
          toast.success(`Moved to ${toStatus}`);
          // Motion: pulse on every transition, burst on awarded
          pulse(dropTarget);
          if (toStatus === "awarded") burst(dropTarget, 44);
          router.refresh();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Move failed");
        }
      });
    },
    [dragging, router],
  );

  return (
    <div className="space-y-4" ref={boardRef}>
      {/* Toolbar */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--ink-dim)]">
          <span>
            <b className="font-medium tabular-nums text-[var(--ink)]">{grants.length}</b> grants
          </span>
          <span aria-hidden>·</span>
          <span>
            <b className="font-medium tabular-nums text-[var(--ink)]">{formatTotalValue(totalPipelineValue)}</b> expected from open grants
          </span>
          <span aria-hidden>·</span>
          <span className="italic">Drag a card to move it</span>
          {pending && (
            <span
              data-tone="live"
              className="status-chip inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] uppercase tracking-[0.08em]"
            >
              <span className="status-dot live-dot" aria-hidden />
              Syncing
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() =>
            setSortMode((m) => (m === "deadline" ? "fit" : "deadline"))
          }
          className={buttonVariants({ variant: "ghost", size: "sm" })}
          title="Toggle sort"
        >
          {sortMode === "fit" ? (
            <ArrowDownAZ className="h-3.5 w-3.5" aria-hidden />
          ) : (
            <ArrowUpDown className="h-3.5 w-3.5" aria-hidden />
          )}
          <span className="">
            Sort by {sortMode === "fit" ? "fit" : "deadline"}
          </span>
        </button>
      </div>

      {/* Columns */}
      {/* Phone: one column. md to xl: sideways scroll with a right-edge fade
          until the end. xl+: all six fit, Declined and Withdrawn narrower. */}
      <div
        className="kanban-scroll grid grid-cols-1 gap-3 md:grid-flow-col md:grid-cols-none md:auto-cols-[minmax(15rem,1fr)] md:overflow-x-auto md:snap-x md:snap-mandatory md:pb-2 xl:grid-flow-row xl:auto-cols-auto xl:grid-cols-[repeat(4,minmax(9rem,1fr))_repeat(2,minmax(9rem,0.7fr))] xl:snap-none"
        onScroll={(e) => {
          const el = e.currentTarget;
          el.dataset.end = String(el.scrollLeft + el.clientWidth >= el.scrollWidth - 4);
        }}
      >
        {columns.map((col) => {
          const isOver = overColumn === col.status;
          return (
            <section
              key={col.status}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (overColumn !== col.status) setOverColumn(col.status);
              }}
              onDragLeave={(e) => {
                const related = e.relatedTarget as HTMLElement | null;
                if (!related || !e.currentTarget.contains(related)) {
                  if (overColumn === col.status) setOverColumn(null);
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                handleDrop(col.status, e.currentTarget as HTMLElement);
              }}
              className={cn(
                "kanban-column panel relative flex min-h-[24rem] snap-start flex-col",
                isOver &&
                  "border-[rgba(217,119,6,0.45)] shadow-[0_0_24px_rgba(217,119,6,0.15)]",
              )}
              data-status={col.status}
            >
              {/* Money sits on the eyebrow line so the chip row never
                  overflows the narrow Declined and Withdrawn columns. */}
              <header className="space-y-1.5 border-b border-[rgba(245,239,225,0.06)] px-3 py-2.5">
                <div className="flex items-baseline gap-2">
                  <span className="min-w-0 truncate pr-0.5 text-xs italic text-[var(--ink-dim)]">
                    {col.eyebrow.charAt(0) + col.eyebrow.slice(1).toLowerCase()}
                  </span>
                  <span
                    className="relative ml-auto shrink-0 display-stat text-xs text-[var(--ink-dim)]"
                    title="Expected value of this column"
                  >
                    <span className="sr-only">Expected </span>
                    {formatTotalValue(col.totalValue)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <StatusChip status={col.status} />
                  <span className="display-stat text-base leading-none">
                    {col.grants.length}
                  </span>
                </div>
              </header>

              <div className="flex-1 space-y-2 overflow-y-auto p-2">
                {col.grants.length === 0 && (
                  <p
                    className={cn(
                      "rounded-md border border-dashed px-3 py-8 text-center text-xs transition-colors",
                      isOver
                        ? "border-[var(--amber-line)] text-[var(--amber-soft)]"
                        : "border-[var(--hairline-strong)] text-[var(--ink-dim)]",
                    )}
                  >
                    {isOver ? "Drop to move it here" : `Nothing in ${col.label}.`}
                  </p>
                )}
                {col.grants.map((g) => (
                  <GrantCard
                    key={g.id}
                    grant={g}
                    isDragging={dragging?.slug === g.slug}
                    onDragStart={handleDragStart}
                    onDragEnd={handleDragEnd}
                  />
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
