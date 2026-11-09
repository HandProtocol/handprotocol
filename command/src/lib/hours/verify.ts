import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";

/*
  Independent re-check of the claude-hours/2 ledger projection.

  Mirrors the operator's local tool (~/.local/bin/claude-hours) exactly:
    canon()   == Python json.dumps(obj, sort_keys=True, separators=(",", ":"))
                 with ensure_ascii, so hashes computed here equal the laptop's.
    compute() == the burst/union algorithm: events chained per session, a gap
                 over 15 min breaks the chain, a burst counts only with a
                 prompt in it, gaps credit the later event's label, a 2-min
                 tail ends each burst, intervals unioned per label.
  Evidence files only hold one local day, so the midnight break never fires
  here. If claude-hours changes its algorithm it bumps `algo`; this file only
  accepts claude-hours/2.
*/

export const SUPPORTED_ALGO = "claude-hours/2";
const IDLE_MS = 15 * 60 * 1000;
const TAIL_MS = 2 * 60 * 1000;
const ZERO = "0".repeat(64);

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

function pyString(s: string): string {
  return JSON.stringify(s).replace(
    /[\u007f-￿]/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}

export function canon(v: Json): string {
  if (v === null) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") {
    if (!Number.isInteger(v)) throw new Error("non-integer number in hashed data");
    return String(v);
  }
  if (typeof v === "string") return pyString(v);
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  return (
    "{" +
    Object.keys(v)
      .sort()
      .map((k) => pyString(k) + ":" + canon(v[k]))
      .join(",") +
    "}"
  );
}

export function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export type EvidenceEvent = {
  t: string; // ISO timestamp
  s: string; // session id
  u: string; // message uuid
  r: string; // role
  p: boolean; // typed by a person
  c: string; // label ("~" = another label, redacted)
  w: string; // why this label
  h: string; // sha256 of the transcript line
};

export type LabelTotals = { seconds: number; sessions: number; prompts: number };

function unionMs(iv: [number, number][]): number {
  iv.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let total = 0;
  let cur: [number, number] | null = null;
  for (const [s, e] of iv) {
    if (cur && s <= cur[1]) cur = [cur[0], Math.max(cur[1], e)];
    else {
      if (cur) total += cur[1] - cur[0];
      cur = [s, e];
    }
  }
  if (cur) total += cur[1] - cur[0];
  return total;
}

/** Same result as claude-hours compute() for one local day of events. */
export function compute(events: EvidenceEvent[]): {
  allSeconds: number;
  labels: Map<string, LabelTotals>;
} {
  const bySession = new Map<string, EvidenceEvent[]>();
  for (const e of events) {
    const list = bySession.get(e.s) ?? [];
    list.push(e);
    bySession.set(e.s, list);
  }
  const segs = new Map<string, [number, number][]>();
  const sessions = new Map<string, Set<string>>();
  const prompts = new Map<string, number>();
  const push = (label: string, seg: [number, number]) => {
    const list = segs.get(label) ?? [];
    list.push(seg);
    segs.set(label, list);
  };
  for (const [sid, list] of bySession) {
    const evs = list
      .map((e) => ({ t: Date.parse(e.t), e }))
      .sort((a, b) => a.t - b.t || (a.e.u < b.e.u ? -1 : a.e.u > b.e.u ? 1 : 0));
    const bursts: (typeof evs)[] = [];
    let cur: typeof evs = [];
    for (const x of evs) {
      if (cur.length && x.t - cur[cur.length - 1].t > IDLE_MS) {
        bursts.push(cur);
        cur = [];
      }
      cur.push(x);
    }
    if (cur.length) bursts.push(cur);
    for (const b of bursts) {
      if (!b.some((x) => x.e.p)) continue;
      for (let i = 1; i < b.length; i++) {
        if (b[i].t > b[i - 1].t) push(b[i].e.c, [b[i - 1].t, b[i].t]);
      }
      const last = b[b.length - 1];
      push(last.e.c, [last.t, last.t + TAIL_MS]);
      for (const x of b) {
        const set = sessions.get(x.e.c) ?? new Set<string>();
        set.add(sid);
        sessions.set(x.e.c, set);
        prompts.set(x.e.c, (prompts.get(x.e.c) ?? 0) + (x.e.p ? 1 : 0));
      }
    }
  }
  const labels = new Map<string, LabelTotals>();
  for (const [label, iv] of segs) {
    labels.set(label, {
      seconds: Math.floor(unionMs([...iv]) / 1000),
      sessions: sessions.get(label)?.size ?? 0,
      prompts: prompts.get(label) ?? 0,
    });
  }
  const all = [...segs.values()].flat();
  return { allSeconds: Math.floor(unionMs(all) / 1000), labels };
}

export function parseEvidence(gz: Buffer): EvidenceEvent[] {
  return gunzipSync(gz)
    .toString("utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as EvidenceEvent);
}

/** PostgREST returns bytea as "\x<hex>". */
export function byteaToBuffer(value: string): Buffer {
  return Buffer.from(value.startsWith("\\x") ? value.slice(2) : value, "hex");
}

export type LedgerEntryRow = { seq: number; hash: string; entry: { [k: string]: Json } };

export function checkChain(entries: LedgerEntryRow[]): string | null {
  let prev = ZERO;
  const sorted = [...entries].sort((a, b) => a.seq - b.seq);
  for (let i = 0; i < sorted.length; i++) {
    const { seq, hash, entry } = sorted[i];
    if (seq !== i) return `entry #${i} is missing`;
    if (entry.seq !== seq || entry.prev !== prev) return `entry #${seq} does not link to #${seq - 1}`;
    if (entry.algo !== SUPPORTED_ALGO) return `entry #${seq} uses ${String(entry.algo)}, not ${SUPPORTED_ALGO}`;
    const body = Object.fromEntries(Object.entries(entry).filter(([k]) => k !== "hash"));
    if (sha256(canon(body)) !== hash || entry.hash !== hash) return `entry #${seq} hash does not match its content`;
    prev = hash;
  }
  return null;
}

export type OpeningRow = {
  seq: number;
  label: string;
  seconds: number;
  sessions: number;
  prompts: number;
  opening: { [k: string]: Json };
  evidence_gz: string;
};

/** null when this label's numbers are proven by its commitment and evidence. */
export function checkOpening(row: OpeningRow, commitments: string[]): string | null {
  const o = row.opening;
  if (o.label !== row.label || o.seconds !== row.seconds || o.sessions !== row.sessions || o.prompts !== row.prompts) {
    return "stored numbers differ from the sealed opening";
  }
  if (!commitments.includes(sha256(canon(o)))) return "opening is not committed in its ledger entry";
  const gz = byteaToBuffer(row.evidence_gz);
  if (sha256(gz) !== o.evidence_sha256) return "evidence file does not match its fingerprint";
  const got = compute(parseEvidence(gz)).labels.get(row.label) ?? { seconds: 0, sessions: 0, prompts: 0 };
  if (got.seconds !== row.seconds || got.sessions !== row.sessions || got.prompts !== row.prompts) {
    return `evidence gives ${got.seconds}s, ledger says ${row.seconds}s`;
  }
  return null;
}
