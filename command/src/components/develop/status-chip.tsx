import { cn } from "@/lib/utils";
import type { BizStatus } from "@/lib/develop/types";
import { BIZ_TONE } from "@/lib/status-tone";

/*
  Status chip for business-development leads. Same chip as the grants
  StatusChip; the colour is the status's tone (lib/status-tone.ts): grey
  prospect, amber when the next move is ours, blue once contacted, green
  at closed, faint at passed.
*/

export function BizStatusChip({ status }: { status: BizStatus }) {
  return (
    <span
      data-tone={BIZ_TONE[status]}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.08em]",
        "status-chip",
      )}
    >
      <span className="status-dot" aria-hidden />
      {status}
    </span>
  );
}
