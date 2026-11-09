import { createClient } from "@/lib/supabase/server";
import { checkChain, checkOpening, type LedgerEntryRow, type OpeningRow } from "./verify";

/*
  Reads for /hours (admin only; RLS on every table enforces it too).
  The data is a HAND-only projection published from the operator's laptop by
  claude-publish (see migration 062). Display names arrive with the data, so
  no client names live in this public repo.
*/

export const RANGES = [
  { key: "7", label: "7 days", days: 7 },
  { key: "30", label: "30 days", days: 30 },
  { key: "90", label: "90 days", days: 90 },
  { key: "all", label: "All", days: null },
] as const;
export type RangeKey = (typeof RANGES)[number]["key"];

const PAGE = 1000;

type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

async function fetchAll<T>(page: (from: number, to: number) => Page<T>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

export function sinceFor(range: RangeKey): string | null {
  const r = RANGES.find((x) => x.key === range);
  if (!r?.days) return null;
  const d = new Date();
  d.setDate(d.getDate() - (r.days - 1));
  return d.toISOString().slice(0, 10);
}

type LedgerRow = {
  seq: number;
  date: string;
  kind: string;
  possibly_incomplete: boolean;
  hash: string;
  uploaded_at: string;
};
type OpeningSummary = {
  seq: number;
  label: string;
  client_name: string | null;
  seconds: number;
  sessions: number;
  prompts: number;
};
export type UsageRow = {
  date: string;
  project: string;
  model: string;
  msgs: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_5m_tokens: number;
  cache_write_1h_tokens: number;
  usd: number;
  subagent_usd: number;
  prices_as_of: string;
};

export const SPLIT = "Split between clients";

export type Bar = { key: string; label: string; value: number; detail?: string };

export type HoursData = {
  hasData: boolean;
  since: string | null;
  hours: {
    totalSeconds: number;
    byClient: (Bar & { days: number; prompts: number; shared: boolean })[];
    byDay: Bar[];
    incompleteDays: string[];
  };
  usage: {
    totalUsd: number;
    allProjectsUsd: number;
    subagentUsd: number;
    msgs: number;
    tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
    byModel: (Bar & { msgs: number; output: number })[];
    byProject: Bar[];
    byDay: Bar[];
    byHour: Bar[];
    effort: Bar[];
    pricesAsOf: string | null;
  };
  plan: { name: string; monthlyUsd: number } | null;
  ledger: { entries: number; headSeq: number; headHash: string; lastUpload: string } | null;
};

function sortBars<T extends Bar>(bars: T[]): T[] {
  return bars.sort((a, b) => b.value - a.value);
}

function addTo(map: Map<string, number>, key: string, v: number) {
  map.set(key, (map.get(key) ?? 0) + v);
}

export type RawHours = {
  ledger: LedgerRow[];
  openings: OpeningSummary[];
  usage: UsageRow[];
  hourly: { project: string; hour: number; usd: number }[];
  effort: { effort: string; msgs: number }[];
  totals: { date: string; all_usd: number }[];
  plan: { name: string; monthly_usd: number } | null;
};

export async function loadHours(range: RangeKey): Promise<HoursData> {
  const supabase = await createClient();
  const since = sinceFor(range);
  const after = <Q extends { gte: (c: string, v: string) => Q }>(q: Q) => (since ? q.gte("date", since) : q);

  const [ledger, usage, hourly, effort, totals, planRes] = await Promise.all([
    fetchAll<LedgerRow>((f, t) =>
      supabase.from("hours_ledger").select("seq, date, kind, possibly_incomplete, hash, uploaded_at").order("seq").range(f, t),
    ),
    fetchAll<UsageRow>((f, t) => after(supabase.from("usage_daily").select("*")).order("date").range(f, t)),
    fetchAll<{ project: string; hour: number; usd: number }>((f, t) =>
      after(supabase.from("usage_hourly").select("project, hour, usd")).range(f, t),
    ),
    fetchAll<{ effort: string; msgs: number }>((f, t) =>
      after(supabase.from("usage_effort").select("effort, msgs")).range(f, t),
    ),
    fetchAll<{ date: string; all_usd: number }>((f, t) =>
      after(supabase.from("usage_day_totals").select("date, all_usd")).range(f, t),
    ),
    supabase.from("usage_plan").select("name, monthly_usd").maybeSingle(),
  ]);

  const seqs = latestInRange(ledger, since).map((e) => e.seq);
  const openings = seqs.length
    ? await fetchAll<OpeningSummary>((f, t) =>
        supabase
          .from("hours_openings")
          .select("seq, label, client_name, seconds, sessions, prompts")
          .in("seq", seqs)
          .range(f, t),
      )
    : [];
  const plan = planRes.data as RawHours["plan"];
  return shapeHours({ ledger, openings, usage, hourly, effort, totals, plan }, since);
}

/** Latest entry per day wins (a "restate" supersedes the original seal). */
function latestInRange(ledger: LedgerRow[], since: string | null): LedgerRow[] {
  const latest = new Map<string, LedgerRow>();
  for (const e of [...ledger].sort((a, b) => a.seq - b.seq)) latest.set(e.date, e);
  return [...latest.values()].filter((e) => !since || e.date >= since);
}

/** Pure: raw rows -> what the page shows. */
export function shapeHours(raw: RawHours, since: string | null): HoursData {
  const { ledger, usage, hourly, effort, totals } = raw;
  const inRange = latestInRange(ledger, since);
  const seqDate = new Map(inRange.map((e) => [e.seq, e.date]));
  const openings = raw.openings.filter((o) => seqDate.has(o.seq));

  const client = new Map<string, { seconds: number; days: Set<string>; prompts: number; shared: boolean }>();
  const hoursDay = new Map<string, number>();
  let totalSeconds = 0;
  for (const o of openings) {
    // Exchanges that named several clients fold into one row; the tooltip lists them.
    const name = o.label.startsWith("shared:") ? SPLIT : (o.client_name ?? o.label);
    const c = client.get(name) ?? { seconds: 0, days: new Set(), prompts: 0, shared: o.label.startsWith("shared:") };
    c.seconds += o.seconds;
    c.prompts += o.prompts;
    c.days.add(seqDate.get(o.seq)!);
    client.set(name, c);
    addTo(hoursDay, seqDate.get(o.seq)!, o.seconds);
    totalSeconds += o.seconds;
  }

  const model = new Map<string, { usd: number; msgs: number; output: number }>();
  const project = new Map<string, number>();
  const usageDay = new Map<string, number>();
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let totalUsd = 0;
  let subagentUsd = 0;
  let msgs = 0;
  for (const r of usage) {
    const usd = Number(r.usd);
    const m = model.get(r.model) ?? { usd: 0, msgs: 0, output: 0 };
    m.usd += usd;
    m.msgs += r.msgs;
    m.output += Number(r.output_tokens);
    model.set(r.model, m);
    addTo(project, r.project, usd);
    addTo(usageDay, r.date, usd);
    tokens.input += Number(r.input_tokens);
    tokens.output += Number(r.output_tokens);
    tokens.cacheRead += Number(r.cache_read_tokens);
    tokens.cacheWrite += Number(r.cache_write_5m_tokens) + Number(r.cache_write_1h_tokens);
    totalUsd += usd;
    subagentUsd += Number(r.subagent_usd);
    msgs += r.msgs;
  }
  const hour = new Map<string, number>();
  for (const h of hourly) addTo(hour, String(h.hour), Number(h.usd));
  const eff = new Map<string, number>();
  for (const e of effort) addTo(eff, e.effort, e.msgs);
  const head = ledger[ledger.length - 1];

  return {
    hasData: ledger.length > 0 || usage.length > 0,
    since,
    hours: {
      totalSeconds,
      byClient: sortBars(
        [...client].map(([name, c]) => ({
          key: name,
          label: name,
          value: c.seconds,
          days: c.days.size,
          prompts: c.prompts,
          shared: c.shared,
        })),
      ),
      byDay: [...hoursDay].sort(([a], [b]) => a.localeCompare(b)).map(([d, v]) => ({ key: d, label: d, value: v })),
      incompleteDays: inRange.filter((e) => e.possibly_incomplete).map((e) => e.date),
    },
    usage: {
      totalUsd,
      allProjectsUsd: totals.reduce((s, t) => s + Number(t.all_usd), 0),
      subagentUsd,
      msgs,
      tokens,
      byModel: sortBars([...model].map(([k, m]) => ({ key: k, label: k, value: m.usd, msgs: m.msgs, output: m.output }))),
      byProject: sortBars([...project].map(([k, v]) => ({ key: k, label: k, value: v }))),
      byDay: [...usageDay].sort(([a], [b]) => a.localeCompare(b)).map(([d, v]) => ({ key: d, label: d, value: v })),
      byHour: Array.from({ length: 24 }, (_, h) => ({
        key: String(h),
        label: `${String(h).padStart(2, "0")}:00`,
        value: hour.get(String(h)) ?? 0,
      })),
      effort: sortBars([...eff].map(([k, v]) => ({ key: k, label: k, value: v }))),
      pricesAsOf: usage[0]?.prices_as_of ?? null,
    },
    plan: raw.plan ? { name: raw.plan.name, monthlyUsd: Number(raw.plan.monthly_usd) } : null,
    ledger: head
      ? { entries: ledger.length, headSeq: head.seq, headHash: head.hash, lastUpload: head.uploaded_at }
      : null,
  };
}

export type ProofResult = {
  chain: string | null;
  checked: number;
  failures: { date: string; label: string; problem: string }[];
};

/** Re-prove every published HAND number from its evidence. Heavier: on demand only. */
export async function runProof(): Promise<ProofResult> {
  const supabase = await createClient();
  const entries = await fetchAll<LedgerEntryRow & { date: string }>((f, t) =>
    supabase.from("hours_ledger").select("seq, hash, entry, date").order("seq").range(f, t),
  );
  const chain = checkChain(entries);
  const bySeq = new Map(entries.map((e) => [e.seq, e]));
  const failures: ProofResult["failures"] = [];
  let checked = 0;
  // Evidence files are a few hundred KB each; page in small batches.
  for (let from = 0; ; from += 20) {
    const { data, error } = await supabase
      .from("hours_openings")
      .select("seq, label, seconds, sessions, prompts, opening, evidence_gz")
      .order("seq")
      .order("label")
      .range(from, from + 19);
    if (error) throw new Error(error.message);
    for (const row of (data ?? []) as OpeningRow[]) {
      const entry = bySeq.get(row.seq);
      const commitments = (entry?.entry.commitments ?? []) as string[];
      const problem = entry ? checkOpening(row, commitments) : "no ledger entry";
      if (problem) failures.push({ date: entry?.date ?? "?", label: row.label, problem });
      checked++;
    }
    if (!data || data.length < 20) break;
  }
  return { chain, checked, failures };
}
