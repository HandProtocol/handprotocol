import type { ElementType, ReactNode } from "react";

import { cn } from "@/lib/utils";

/*
  The empty state (DESIGN.md "Empty states"): what is here, how to fill it,
  one button. A dashed hairline frame and a quiet icon in a ring, so an
  empty area reads as a slot waiting for work, not as an error.
*/
export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
  compact = false,
  className,
}: {
  icon?: ElementType;
  title: ReactNode;
  body?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-[10px] border border-dashed border-[var(--hairline-strong)] text-center",
        compact ? "px-4 py-6" : "px-6 py-10",
        className,
      )}
    >
      {Icon && (
        <span className="mb-1 grid h-9 w-9 place-items-center rounded-full border border-[var(--hairline-strong)] text-[var(--ink-dim)]">
          <Icon className="h-4 w-4" aria-hidden />
        </span>
      )}
      <p className="text-sm text-[var(--ink)]">{title}</p>
      {body && (
        <p className="max-w-sm text-xs leading-relaxed text-[var(--ink-dim)]">{body}</p>
      )}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
