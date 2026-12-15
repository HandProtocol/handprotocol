import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/*
  The one page header (DESIGN.md "Page header"). Eyebrow (italic label,
  optional amber lead word), title, one or two lines of intro in ink-2,
  actions at the right. Under 640px the actions drop to their own row and
  the primary goes full width.
*/
export function PageHeader({
  eyebrow,
  lead,
  title,
  intro,
  actions,
  meta,
  className,
}: {
  /** Italic label above the title. */
  eyebrow?: ReactNode;
  /** Optional amber lead word in the eyebrow, e.g. the area name. */
  lead?: ReactNode;
  title: ReactNode;
  intro?: ReactNode;
  actions?: ReactNode;
  /** A quiet line under the intro: counts, sync time. */
  meta?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "flex flex-col gap-4 border-b border-[var(--hairline)] pb-5 sm:flex-row sm:items-end sm:justify-between",
        className,
      )}
    >
      <div className="min-w-0 space-y-1.5">
        {(eyebrow || lead) && (
          <p className="eyebrow">
            {lead && <span className="amber">{lead}</span>}
            {lead && eyebrow ? " " : null}
            {eyebrow}
          </p>
        )}
        <h1 className="text-2xl font-semibold tracking-[-0.02em] text-[var(--ink)]">
          {title}
        </h1>
        {intro && (
          <p className="max-w-[68ch] text-sm leading-relaxed text-[var(--ink-2)]">
            {intro}
          </p>
        )}
        {meta && <div className="pt-1 text-xs text-[var(--ink-dim)]">{meta}</div>}
      </div>
      {actions && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:[&>*:last-child]:flex-1">
          {actions}
        </div>
      )}
    </header>
  );
}
