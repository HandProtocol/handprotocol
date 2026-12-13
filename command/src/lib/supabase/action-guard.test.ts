// tsx --test src/lib/supabase/action-guard.test.ts
// Guard test: every exported server action calls requireCapability(), and
// action modules get their service-role client only from serviceWriteClient()
// (which demands the proof). A source scan, so a new ungated action fails
// here before it ships. The service role bypasses RLS: this is the gate.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// Actions that are open on purpose. Each needs a reason a reviewer can check.
const OPEN_ACTIONS: Record<string, string> = {
  "lib/applications/actions.ts#submitApplication":
    "public apply form: honeypot, field limits and a rate limit; inserts a pending application only",
  "lib/invites/actions.ts#redeemInvite":
    "needs a signed-in user; the one-time invite code is the grant",
};

// Modules that still build their own service-role client, with the reason.
const OWN_CLIENT: Record<string, string> = {
  "lib/applications/actions.ts": "the public apply form writes before anyone has a role",
  "lib/invites/actions.ts": "redeemInvite runs before the user has a role",
  "lib/search/queries.ts": "read only; falls back to the service role when the session client cannot be built",
};

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

function isServerModule(source: string): boolean {
  // The directive must be the first statement (comments may come first).
  const stripped = source.replace(/^(\s*(\/\/[^\n]*\n|\/\*[\s\S]*?\*\/))*\s*/, "");
  return /^["']use server["']/.test(stripped);
}

type Action = { name: string; body: string };

function exportedActions(source: string): Action[] {
  const out: Action[] = [];
  const re = /^export\s+(?:async\s+)?function\s+(\w+)/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    const start = m.index;
    // The body ends at the first top-level "}" alone on its line.
    const rest = source.slice(start);
    const close = rest.search(/\n\}\s*(\n|$)/);
    out.push({ name: m[1], body: close === -1 ? rest : rest.slice(0, close) });
  }
  // `export const x = async (...) =>` would dodge the scan; refuse it.
  assert.equal(/^export\s+const\s+\w+\s*=\s*async/m.test(source), false, "use `export async function` in server modules");
  return out;
}

const serverModules = walk(SRC)
  .map((file) => ({ rel: path.relative(SRC, file).split(path.sep).join("/"), source: fs.readFileSync(file, "utf8") }))
  .filter((m) => isServerModule(m.source));

test("the scan finds the known server action modules", () => {
  const rels = serverModules.map((m) => m.rel);
  for (const known of ["lib/grants/actions.ts", "lib/develop/actions.ts", "lib/inbox/actions.ts", "lib/invites/actions.ts"]) {
    assert.ok(rels.includes(known), `missing ${known}`);
  }
});

test("every exported server action calls requireCapability() or is listed as open", () => {
  const missing: string[] = [];
  for (const mod of serverModules) {
    for (const action of exportedActions(mod.source)) {
      const key = `${mod.rel}#${action.name}`;
      if (OPEN_ACTIONS[key]) continue;
      if (!/\brequireCapability\(\s*["'][a-z.]+["']\s*\)/.test(action.body)) missing.push(key);
    }
  }
  assert.deepEqual(missing, [], `server actions with no capability check:\n  ${missing.join("\n  ")}`);
});

test("open actions on the list still exist (no stale exemptions)", () => {
  for (const key of Object.keys(OPEN_ACTIONS)) {
    const [rel, name] = key.split("#");
    const mod = serverModules.find((m) => m.rel === rel);
    assert.ok(mod, `${rel} is not a server module`);
    assert.ok(exportedActions(mod.source).some((a) => a.name === name), `${key} no longer exists`);
  }
});

test("server modules get a service-role client only through serviceWriteClient()", () => {
  const offenders = serverModules
    .filter((m) => !OWN_CLIENT[m.rel])
    .filter((m) => /SUPABASE_SERVICE_ROLE_KEY|createAdminClient\(/.test(m.source))
    .map((m) => m.rel);
  assert.deepEqual(offenders, [], `build the client with serviceWriteClient(proof):\n  ${offenders.join("\n  ")}`);
});

test("the scan itself flags an ungated action and passes a gated one", () => {
  const sample = [
    '"use server";',
    "export async function open(id: string) {",
    "  const client = serviceWriteClient(x);",
    "}",
    "export async function shut({",
    "  id,",
    "}: { id: string }) {",
    '  const proof = await requireCapability("grants.manage");',
    "}",
  ].join("\n");
  assert.ok(isServerModule(sample));
  const actions = exportedActions(sample);
  assert.deepEqual(actions.map((a) => a.name), ["open", "shut"]);
  assert.equal(/\brequireCapability\(/.test(actions[0].body), false);
  assert.equal(/\brequireCapability\(/.test(actions[1].body), true);
});

// API routes: the proxy lets all of /api/ through, so each route checks.
const OPEN_ROUTES: Record<string, string> = {
  "app/api/inbox/capture/route.ts": "machine capture: shared secret header, compared in constant time; 503 when unset",
  "app/api/notify/signin/route.ts": "reads the session user; 401 without one; only posts a sign-in notice",
};

test("every API route calls guardApi() or is listed with its own check", () => {
  const routes = walk(path.join(SRC, "app", "api"))
    .filter((f) => f.endsWith(`${path.sep}route.ts`))
    .map((f) => ({ rel: path.relative(SRC, f).split(path.sep).join("/"), source: fs.readFileSync(f, "utf8") }));
  assert.ok(routes.length >= 6, "the scan should see the API routes");
  const missing = routes
    .filter((r) => !OPEN_ROUTES[r.rel])
    .filter((r) => !/\bguardApi\(\s*["'][a-z.]+["']\s*\)/.test(r.source))
    .map((r) => r.rel);
  assert.deepEqual(missing, [], `API routes with no guardApi():\n  ${missing.join("\n  ")}`);
  for (const rel of Object.keys(OPEN_ROUTES)) {
    assert.ok(routes.some((r) => r.rel === rel), `${rel} no longer exists`);
  }
  const capture = routes.find((r) => r.rel === "app/api/inbox/capture/route.ts");
  assert.match(capture!.source, /timingSafeEqual/);
  const signin = routes.find((r) => r.rel === "app/api/notify/signin/route.ts");
  assert.match(signin!.source, /auth\.getUser\(\)/);
});
