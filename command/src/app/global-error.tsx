"use client";

import "./globals.css";

/* Last resort when the root layout itself fails. Plain HUD-dark, no shell. */
export default function GlobalError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  return (
    <html lang="en" data-theme="hud-dark">
      <body className="hud-surface flex min-h-screen items-center justify-center px-4">
        <div className="panel w-full max-w-lg space-y-4 p-6">
          <p className="eyebrow">Error</p>
          <h1 className="text-xl font-medium tracking-tight">
            The Command Center could not start
          </h1>
          <p className="text-sm text-[var(--ink-dim)]">
            The markdown files are canonical and safe. Try again in a moment.
          </p>
          <button
            type="button"
            onClick={() => unstable_retry()}
            className="inline-flex h-9 items-center rounded-md bg-[var(--amber)] px-3.5 text-sm font-medium text-[var(--on-primary)] hover:bg-[var(--amber-soft)]"
          >
            Try again
          </button>
          {error.digest ? (
            <p className="text-xs text-[var(--ink-dim)]">Reference {error.digest}</p>
          ) : null}
        </div>
      </body>
    </html>
  );
}
