import Link from "next/link";
import { CheckCircle2, ShieldCheck, TriangleAlert } from "lucide-react";
import { RANGES, type HoursData, type ProofResult, type RangeKey } from "@/lib/hours/queries";
import { BarTable, Panel, StatTile } from "@/components/hours/bar-table";
import { cn } from "@/lib/utils";

/* The /hours view. Pure: renders HoursData; the page does auth + loading. */

const hrs = (s: number) => `${(s / 3600).toFixed(1)}h`;
const usd = (n: number) =>
  n >= 100 ? `$${Math.round(n).toLocaleString("en-US")}` : `$${n.toFixed(2)}`;
const tok = (n: number) =>
  n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1e3)}K`;
const day = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

/** "claude-opus-5-5" -> "Opus 5.5" */
const modelName = (id: string) => {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?$/.exec(id);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}` : id;
};

function daysCovered(since: string | null, firstDate: string | undefined): number {
  const start = since ?? firstDate;
  if (!start) return 0;
  return Math.max(1, Math.round((Date.now() - new Date(`${start}T00:00:00`).getTime()) / 86_400_000) + 1);
}

export function HoursView({
  data,
  range,
  proof,
}: {
  data: HoursData;
  range: RangeKey;
  proof: ProofResult | null;
}) {
  const { hours, usage, plan, ledger } = data;
  const span = daysCovered(data.since, usage.byDay[0]?.key ?? hours.byDay[0]?.key);
  const planCost = plan ? (plan.monthlyUsd * span) / 30.44 : 0;
  const handShare = usage.allProjectsUsd ? usage.totalUsd / usage.allProjectsUsd : 0;
  const ctx = usage.tokens.input + usage.tokens.cacheRead + usage.tokens.cacheWrite;

  return (
    <div className="space-y-8">
      <header className="space-y-3">
        <p className="display-eyebrow">
          <span className="amber">Ledger</span> admin only
        </p>
        <h1 className="text-2xl font-medium tracking-tight">Hours &amp; usage</h1>
        <p className="max-w-2xl text-sm text-[var(--ink-dim)]">
          Hands-on hours and Claude Code use for HAND work, measured from session logs on the
          operator&apos;s laptop and sealed daily into a tamper-evident ledger. Other projects stay on the
          laptop.
        </p>
        <nav aria-label="Range" className="flex flex-wrap gap-2 pt-1">
          {RANGES.map((r) => (
            <Link
              key={r.key}
              href={`/hours?range=${r.key}`}
              className={cn(
                "rounded-full border px-3 py-1 font-mono text-xs",
                r.key === range
                  ? "border-[var(--amber)] bg-[var(--amber)]/15 text-[var(--amber-soft)]"
                  : "border-[var(--hud)] text-[var(--ink-dim)] hover:text-[var(--ink)]",
              )}
              aria-current={r.key === range ? "page" : undefined}
            >
              {r.label}
            </Link>
          ))}
        </nav>
      </header>

      {!data.hasData ? (
        <div className="panel p-6 text-sm text-[var(--ink-dim)]">
          Nothing published yet. On the laptop, run <code className="font-mono">claude-publish</code>; the
          daily timer does it after sealing each day.
        </div>
      ) : (
        <>
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Summary">
            <StatTile label="Hands-on hours" value={hrs(hours.totalSeconds)} note="Sealed days, summed per client" />
            <StatTile label="API value" value={usd(usage.totalUsd)} note="HAND work at API list prices" />
            <StatTile
              label="Per hands-on hour"
              value={hours.totalSeconds ? usd(usage.totalUsd / (hours.totalSeconds / 3600)) : "–"}
              note="API value ÷ hours"
            />
            <StatTile
              label="HAND's share of the plan"
              value={plan ? usd(planCost * handShare) : "–"}
              note={
                plan
                  ? `${Math.round(handShare * 100)}% of all use, of ${usd(planCost)} ${plan.name} over ${span} days`
                  : "No plan set"
              }
            />
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel
              title="Hours by client"
              note="A minute worked on two clients in parallel sessions counts for both. Split rows are exchanges that named several clients."
            >
              <BarTable
                caption="Hands-on hours by client"
                bars={hours.byClient}
                format={hrs}
                extra={[
                  { header: "Days", cell: (b) => `${b.days}d` },
                  { header: "Prompts", cell: (b) => `${b.prompts}` },
                ]}
              />
              {hours.incompleteDays.length ? (
                <p className="text-xs text-[var(--ink-dim)]">
                  Possibly incomplete (older sessions already pruned when sealed): {hours.incompleteDays.join(", ")}
                </p>
              ) : null}
            </Panel>
            <Panel title="Hours by day" note="Sum of client hours per sealed day.">
              <BarTable
                caption="Hands-on hours by day"
                bars={hours.byDay.map((b) => ({ ...b, label: day(b.key) }))}
                format={hrs}
              />
            </Panel>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title="Usage by project" note="API list-price value of the Claude Code work in each HAND folder.">
              <BarTable caption="API value by project" bars={usage.byProject} format={usd} />
            </Panel>
            <Panel
              title="Usage by model"
              note={`${usage.msgs.toLocaleString("en-US")} replies. Sub-agents ${usd(usage.subagentUsd)} (${
                usage.totalUsd ? Math.round((100 * usage.subagentUsd) / usage.totalUsd) : 0
              }%).`}
            >
              <BarTable
                caption="API value by model"
                bars={usage.byModel.map((b) => ({ ...b, label: modelName(b.key) }))}
                format={usd}
                extra={[
                  { header: "Replies", cell: (b) => b.msgs.toLocaleString("en-US") },
                  { header: "Output", cell: (b) => tok(b.output) },
                ]}
              />
              <dl className="grid grid-cols-2 gap-3 pt-2 text-xs sm:grid-cols-4">
                {[
                  ["Context read", tok(ctx)],
                  ["From cache", ctx ? `${((100 * usage.tokens.cacheRead) / ctx).toFixed(1)}%` : "–"],
                  ["Written", tok(usage.tokens.output)],
                  ["Effort", usage.effort.map((e) => e.label).slice(0, 3).join(" · ") || "–"],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt className="display-eyebrow">{k}</dt>
                    <dd className="mt-1 font-mono text-[var(--ink)]">{v}</dd>
                  </div>
                ))}
              </dl>
            </Panel>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title="Usage by day" note="API list-price value per day, HAND projects.">
              <BarTable
                caption="API value by day"
                bars={usage.byDay.map((b) => ({ ...b, label: day(b.key) }))}
                format={usd}
              />
            </Panel>
            <Panel title="When the work happens" note="API value by hour of day, local time.">
              <BarTable caption="API value by hour of day" bars={usage.byHour.filter((b) => b.value > 0)} format={usd} />
            </Panel>
          </div>

          <Panel
            title="Proof"
            note="Each sealed day is chained to the one before by its fingerprint. Every number above can be re-derived here from the uploaded evidence: message timings and fingerprints of the original log lines, no message text."
          >
            {ledger ? (
              <dl className="grid gap-3 text-xs sm:grid-cols-3">
                <div>
                  <dt className="display-eyebrow">Ledger head</dt>
                  <dd className="mt-1 break-all font-mono text-[var(--ink)]">
                    #{ledger.headSeq} {ledger.headHash}
                  </dd>
                </div>
                <div>
                  <dt className="display-eyebrow">Sealed entries</dt>
                  <dd className="mt-1 font-mono text-[var(--ink)]">{ledger.entries}</dd>
                </div>
                <div>
                  <dt className="display-eyebrow">Last upload</dt>
                  <dd className="mt-1 font-mono text-[var(--ink)]">{new Date(ledger.lastUpload).toLocaleString("en-US")}</dd>
                </div>
              </dl>
            ) : null}

            {proof ? (
              proof.chain || proof.failures.length ? (
                <div className="space-y-2 rounded-md border border-[var(--danger)]/60 p-4 text-sm" role="status">
                  <p className="flex items-center gap-2 font-medium text-[var(--ink)]">
                    <TriangleAlert className="h-4 w-4 text-[var(--danger)]" aria-hidden /> Proof check failed
                  </p>
                  {proof.chain ? <p className="text-[var(--ink-dim)]">Chain: {proof.chain}</p> : null}
                  <ul className="list-disc pl-5 text-[var(--ink-dim)]">
                    {proof.failures.slice(0, 20).map((f) => (
                      <li key={`${f.date}-${f.label}`}>
                        {f.date} {f.label}: {f.problem}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="flex items-center gap-2 text-sm text-[var(--ink)]" role="status">
                  <CheckCircle2 className="h-4 w-4 text-[var(--ok,#10b981)]" aria-hidden />
                  Verified: chain intact, {proof.checked} client-days re-derived from their evidence.
                </p>
              )
            ) : (
              <Link
                href={`/hours?range=${range}&proof=1`}
                className="inline-flex items-center gap-2 rounded-md bg-[var(--amber)] px-4 py-2 text-sm font-medium text-[var(--bg)] hover:bg-[var(--amber-soft)]"
              >
                <ShieldCheck className="h-4 w-4" aria-hidden /> Run proof check
              </Link>
            )}
            {usage.pricesAsOf ? (
              <p className="text-xs text-[var(--ink-faint)]">
                API values use Anthropic list prices as of {usage.pricesAsOf}.
              </p>
            ) : null}
          </Panel>
        </>
      )}
    </div>
  );
}
