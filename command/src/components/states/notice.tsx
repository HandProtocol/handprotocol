import type { ReactNode } from "react";
import { AlertTriangle, Info, Wrench } from "lucide-react";

import { cn } from "@/lib/utils";

/*
  The notice (DESIGN.md "Empty, loading, error and degraded states"): a
  degraded or pending-config line. A tinted panel with a full hairline in
  the tone and a leading icon (no side stripe). One sentence; commands go
  in <Notice.Code>.
*/
const TONES = {
  pending: {
    icon: Wrench,
    box: "border-[var(--amber-line)] bg-[var(--amber-wash)]",
    ink: "text-[var(--amber-soft)]",
  },
  info: {
    icon: Info,
    box: "border-[var(--hairline-strong)] bg-[var(--bg-2)]",
    ink: "text-[var(--ink-2)]",
  },
  danger: {
    icon: AlertTriangle,
    box: "border-[color-mix(in_oklab,var(--danger)_45%,transparent)] bg-[color-mix(in_oklab,var(--danger)_7%,transparent)]",
    ink: "text-[var(--danger-ink)]",
  },
} as const;

export function Notice({
  tone = "pending",
  label,
  children,
  className,
}: {
  tone?: keyof typeof TONES;
  label: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const t = TONES[tone];
  const Icon = t.icon;
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn("flex gap-3 rounded-[10px] border px-4 py-3", t.box, className)}
    >
      <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", t.ink)} aria-hidden />
      <div className="min-w-0 space-y-1">
        <p className={cn("text-xs italic", t.ink)}>{label}</p>
        <div className="text-sm leading-relaxed text-[var(--ink)]">{children}</div>
      </div>
    </div>
  );
}

export function NoticeCode({ children }: { children: ReactNode }) {
  return (
    <code className="rounded border border-[var(--hairline-strong)] bg-[var(--well)] px-1.5 py-0.5 font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-xs text-[var(--ink)]">
      {children}
    </code>
  );
}
