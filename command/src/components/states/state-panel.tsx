import type { ReactNode } from "react";

/*
  One look for the not-found and error screens (DESIGN.md "Empty, loading,
  error and degraded states"): an eyebrow, one line on what happened, one
  line on what still works, then the way out.
*/
export function StatePanel({
  eyebrow,
  title,
  body,
  children,
  detail,
}: {
  eyebrow: string;
  title: string;
  body: ReactNode;
  children?: ReactNode;
  detail?: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-lg py-10">
      <div className="panel space-y-4 p-6">
        <p className="eyebrow">{eyebrow}</p>
        <div className="space-y-2">
          <h1 className="text-xl font-medium tracking-tight text-[var(--ink)]">
            {title}
          </h1>
          <p className="text-sm text-[var(--ink-dim)]">{body}</p>
        </div>
        {children ? (
          <div className="flex flex-wrap items-center gap-3 border-t border-[rgba(245,239,225,0.06)] pt-4">
            {children}
          </div>
        ) : null}
        {detail ? (
          <p className="text-xs text-[var(--ink-dim)]">{detail}</p>
        ) : null}
      </div>
    </div>
  );
}

/* Full-screen frame for states outside the dashboard shell. */
export function StateScreen({ children }: { children: ReactNode }) {
  return (
    <div className="hud-surface relative flex min-h-screen items-center justify-center px-4">
      <div className="hud-bracket hud-bracket-tl" />
      <div className="hud-bracket hud-bracket-tr" />
      <div className="hud-bracket hud-bracket-bl" />
      <div className="hud-bracket hud-bracket-br" />
      {children}
    </div>
  );
}
