"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, FileText, ExternalLink } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

/*
  Generate the password-gated pitch page (call script + demo preview + follow-up
  form) and preview it inline. The page is written to web/demos/<slug>/pitch/
  and goes live, behind the shared pitch password, on the next public-site deploy.
  The password is the public site's DEMOS_PITCH_PASSWORD. This is a browser file, so
  the server page reads it and passes it in; never use a NEXT_PUBLIC_ name for it.
*/

export function PitchPanel({
  slug,
  initialPitchUrl,
  pitchPassword,
}: {
  slug: string;
  initialPitchUrl: string | null;
  pitchPassword: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [html, setHtml] = useState<string | null>(null);
  const [pitchUrl, setPitchUrl] = useState<string | null>(initialPitchUrl);

  async function generate() {
    setBusy(true);
    try {
      const res = await fetch("/api/develop/generate-pitch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Generation failed");
      setHtml(data.html);
      setPitchUrl(data.pitch_url);
      toast.success(
        data.source === "assistant"
          ? "Pitch page + script generated"
          : "Pitch page built (assistant offline, used the default script)",
      );
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Generation failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <button
          type="button"
          onClick={generate}
          disabled={busy}
          className={buttonVariants({ variant: "primary", size: "md" })}
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <FileText className="h-4 w-4" aria-hidden />
          )}
          {busy ? "Building" : pitchUrl ? "Regenerate pitch" : "Generate pitch page"}
        </button>

        {pitchUrl && (
          <a
            href={pitchUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 rounded-md border border-[rgba(245,239,225,0.12)] px-3 py-2 text-xs text-[var(--ink-dim)] hover:text-[var(--ink)] hover:border-[rgba(217,119,6,0.35)] transition-colors"
            title="Gated by the pitch password, live on next deploy"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            <span className="font-mono">{pitchUrl}</span>
          </a>
        )}
      </div>

      <p className="font-mono text-xs uppercase tracking-[0.08em] text-[var(--ink-dim)]">
        {pitchPassword ? (
          <>
            PASSWORD · <span className="normal-case text-[var(--amber-soft)]">{pitchPassword}</span>
          </>
        ) : (
          <>PASSWORD · in the public site&apos;s Netlify settings, DEMOS_PITCH_PASSWORD</>
        )}{" "}
        · HAND THIS URL TO ANY CALLER
      </p>

      {html && (
        <div className="panel overflow-hidden p-0">
          <div className="border-b border-[rgba(245,239,225,0.06)] px-3 py-2">
            <span className="display-eyebrow">Pitch preview</span>
          </div>
          <iframe
            title="Pitch page preview"
            srcDoc={html}
            className="h-[600px] w-full bg-white"
            sandbox="allow-same-origin allow-scripts"
          />
        </div>
      )}
    </div>
  );
}
