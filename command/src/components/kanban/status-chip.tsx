import { cn } from "@/lib/utils";
import type { GrantStatus } from "@/lib/grants/types";
import { GRANT_TONE } from "@/lib/status-tone";

/*
  Status chip for the grant pipeline. The colour comes from the status's
  tone (lib/status-tone.ts): one meaning per hue across the app.
*/

const LABELS: Record<GrantStatus, string> = {
  discovery: "Discovery",
  drafting: "Drafting",
  submitted: "Submitted",
  awarded: "Awarded",
  declined: "Declined",
  withdrawn: "Withdrawn",
  closed: "Closed",
};

export function StatusChip({
  status,
  size = "sm",
  className,
}: {
  status: GrantStatus;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <span
      data-status={status}
      data-tone={GRANT_TONE[status]}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border font-mono uppercase tracking-[0.08em]",
        size === "sm"
          ? "px-2 py-0.5 text-[11px]"
          : "px-2.5 py-1 text-[11px]",
        "status-chip",
        className,
      )}
    >
      <span className="status-dot" aria-hidden />
      {LABELS[status]}
    </span>
  );
}
