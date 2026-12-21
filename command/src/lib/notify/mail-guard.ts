/*
  Mail guard for the Command Center (server-side only): the durable rate
  limiter, the daily send caps, and the log masks. No imports beyond node:
  so `node --test` can load it without Next.

  Counters live in command.rate_hits through command.rate_take (migration
  057, applied in the shared Supabase project); only the service role can
  call it. Keys are hashed, so no raw address or IP lands in the table.

  Caps (rolling 24 h):
    bucket email:command / day        COMMAND_EMAIL_DAILY_CAP, default 15
    bucket email:hand-account / all   EMAIL_ACCOUNT_DAILY_CAP, default 70,
                                      "off" skips it. Shared with the public
                                      site, the inbound forwarder and the
                                      client sites: everything that is NOT
                                      sign-in mail on HAND's Resend account.
  Sign-in mail (Supabase Auth) never passes here, so what is left of the
  account's daily quota stays free for it. Both caps fail closed: when the
  counter cannot be read, no mail goes.
*/
import { createHash } from "node:crypto";

export type TakeResult =
  | { ok: true; allowed: boolean }
  | { ok: false; reason: string };

type FetchLike = typeof fetch;

export const DAY_SECONDS = 24 * 60 * 60;
const DEFAULT_COMMAND_DAILY_CAP = 15;
const DEFAULT_ACCOUNT_DAILY_CAP = 70;

export function hashKey(input: unknown): string {
  return createHash("sha256")
    .update(String(input ?? ""))
    .digest("hex")
    .slice(0, 40);
}

// One hit for (bucket, key) unless the window already holds `limit`. Never throws.
export async function take(
  bucket: string,
  key: string,
  windowSeconds: number,
  limit: number,
  fetchImpl: FetchLike = fetch,
): Promise<TakeResult> {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return { ok: false, reason: "ratelimit-unconfigured" };
  try {
    const res = await fetchImpl(`${url.replace(/\/$/, "")}/rest/v1/rpc/rate_take`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        "Content-Profile": "command",
        Accept: "application/json",
      },
      body: JSON.stringify({
        p_bucket: bucket,
        p_key: key,
        p_window_seconds: windowSeconds,
        p_limit: limit,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.warn(`[ratelimit] rate_take failed ${res.status}: ${body.slice(0, 160)}`);
      return { ok: false, reason: `ratelimit-${res.status}` };
    }
    return { ok: true, allowed: (await res.json()) === true };
  } catch (err) {
    console.warn(`[ratelimit] rate_take threw: ${err instanceof Error ? err.message : String(err)}`);
    return { ok: false, reason: "ratelimit-network" };
  }
}

function intEnv(name: string, fallback: number): number {
  const n = Number.parseInt(process.env[name] || "", 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function commandDailyCap(): number {
  return intEnv("COMMAND_EMAIL_DAILY_CAP", DEFAULT_COMMAND_DAILY_CAP);
}

export function accountDailyCap(): number | null {
  const raw = String(process.env.EMAIL_ACCOUNT_DAILY_CAP || "").trim().toLowerCase();
  if (raw === "off") return null;
  return intEnv("EMAIL_ACCOUNT_DAILY_CAP", DEFAULT_ACCOUNT_DAILY_CAP);
}

// { ok: true } to send, { ok: false, reason } to hold the mail back.
export async function takeMailBudget(
  fetchImpl: FetchLike = fetch,
): Promise<{ ok: true } | { ok: false; reason: "email-daily-cap" | "email-account-cap" | "email-budget-unknown" }> {
  const own = await take("email:command", "day", DAY_SECONDS, commandDailyCap(), fetchImpl);
  if (!own.ok) return { ok: false, reason: "email-budget-unknown" };
  if (!own.allowed) return { ok: false, reason: "email-daily-cap" };
  const cap = accountDailyCap();
  if (cap === null) return { ok: true };
  const account = await take("email:hand-account", "all", DAY_SECONDS, cap, fetchImpl);
  if (!account.ok) return { ok: false, reason: "email-budget-unknown" };
  if (!account.allowed) return { ok: false, reason: "email-account-cap" };
  return { ok: true };
}

// One line, no control characters: a typed name must not add header lines.
export function oneLine(value: unknown, max = 200): string {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

// For logs: "ana@example.com" -> "a***@example.com".
export function maskEmails(value: unknown): string {
  return String(value ?? "").replace(
    /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g,
    "$1***@$2",
  );
}

// The client IP behind Netlify's edge (never stored: callers hash it).
export function clientIpFrom(get: (name: string) => string | null): string {
  return (
    get("x-nf-client-connection-ip") ||
    (get("x-forwarded-for") || "").split(",")[0].trim() ||
    get("x-real-ip") ||
    ""
  );
}
