// node --test --experimental-strip-types src/lib/notify/mail-guard.test.ts
// Command mail guard: the Command cap and the shared account ceiling, both
// fail closed; masks and one-line subjects. Faked fetch, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { clientIpFrom, maskEmails, oneLine, takeMailBudget } from "./mail-guard.ts";

type Answer = boolean | "error";
function fakeFetch(answers: Record<string, Answer>, calls: Array<{ p_bucket: string; p_limit: number }>) {
  return (async (_url: string, init: { body: string }) => {
    const b = JSON.parse(init.body);
    calls.push(b);
    const v = b.p_bucket in answers ? answers[b.p_bucket] : true;
    if (v === "error") return { ok: false, status: 503, text: async () => "down", json: async () => ({}) };
    return { ok: true, status: 200, json: async () => v, text: async () => "" };
  }) as unknown as typeof fetch;
}

function withEnv(env: Record<string, string | undefined>, fn: () => Promise<void>) {
  const keys = ["SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "COMMAND_EMAIL_DAILY_CAP", "EMAIL_ACCOUNT_DAILY_CAP"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: "https://db.test", SUPABASE_SERVICE_ROLE_KEY: "k" }, env);
  const realWarn = console.warn;
  console.warn = () => {};
  return fn().finally(() => {
    console.warn = realWarn;
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  });
}

test("takes the Command cap (15) then the account ceiling (70)", () => withEnv({}, async () => {
  const calls: Array<{ p_bucket: string; p_limit: number }> = [];
  assert.deepEqual(await takeMailBudget(fakeFetch({}, calls)), { ok: true });
  assert.deepEqual(calls.map((c) => [c.p_bucket, c.p_limit]), [["email:command", 15], ["email:hand-account", 70]]);
}));

test("full or unreadable counters hold the mail back", () => withEnv({}, async () => {
  assert.deepEqual(await takeMailBudget(fakeFetch({ "email:command": false }, [])), { ok: false, reason: "email-daily-cap" });
  assert.deepEqual(await takeMailBudget(fakeFetch({ "email:hand-account": false }, [])), { ok: false, reason: "email-account-cap" });
  assert.deepEqual(await takeMailBudget(fakeFetch({ "email:command": "error" }, [])), { ok: false, reason: "email-budget-unknown" });
  assert.deepEqual(await takeMailBudget(fakeFetch({ "email:hand-account": "error" }, [])), { ok: false, reason: "email-budget-unknown" });
}));

test("no Supabase env: held back, never sent unmetered", () => withEnv({ NEXT_PUBLIC_SUPABASE_URL: undefined }, async () => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  assert.deepEqual(await takeMailBudget(fakeFetch({}, [])), { ok: false, reason: "email-budget-unknown" });
}));

test("env sets the caps; EMAIL_ACCOUNT_DAILY_CAP=off skips the ceiling", () => withEnv({ COMMAND_EMAIL_DAILY_CAP: "4", EMAIL_ACCOUNT_DAILY_CAP: "off" }, async () => {
  const calls: Array<{ p_bucket: string; p_limit: number }> = [];
  assert.deepEqual(await takeMailBudget(fakeFetch({}, calls)), { ok: true });
  assert.deepEqual(calls.map((c) => [c.p_bucket, c.p_limit]), [["email:command", 4]]);
}));

test("masks, one-line subjects, client IP", () => {
  assert.equal(maskEmails("ack to agentkoh010@gmail.com failed"), "ack to a***@gmail.com failed");
  assert.equal(oneLine("Hi\r\nBcc: x@y.z"), "Hi Bcc: x@y.z");
  const h: Record<string, string> = { "x-forwarded-for": "203.0.113.9, 10.0.0.1" };
  assert.equal(clientIpFrom((n) => h[n] ?? null), "203.0.113.9");
});
