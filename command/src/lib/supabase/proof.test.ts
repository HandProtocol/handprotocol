// tsx --test src/lib/supabase/proof.test.ts
// Capability proofs: only proveCapability()/requireCapability() can make
// one, look-alikes and copies are refused, and the write helper demands one.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assertCapabilityProof,
  isCapabilityProof,
  proveCapability,
  requireCapability,
  type CommandProfile,
  type CommandRole,
} from "./profile.ts";
import { serviceWriteClient } from "./service-write.ts";

function profile(role: CommandRole, status: CommandProfile["status"] = "active"): CommandProfile {
  return { id: "u1", user_id: "u1", role, status, display_name: null, reciprocate_group: null };
}

test("a role that holds the capability gets a frozen proof with its profile fields", () => {
  const proof = proveCapability(profile("funding_lead"), "grants.manage");
  assert.ok(Object.isFrozen(proof));
  assert.equal(proof.capability, "grants.manage");
  assert.equal(proof.id, "u1");
  assert.equal(proof.role, "funding_lead");
  assert.ok(isCapabilityProof(proof));
  assert.ok(isCapabilityProof(proof, "grants.manage"));
  assert.ok(isCapabilityProof(proof, "develop.manage", "grants.manage"));
});

test("admin gets a proof for any capability", () => {
  assert.ok(isCapabilityProof(proveCapability(profile("admin"), "users.manage"), "users.manage"));
});

test("a role without the capability gets no proof", () => {
  assert.throws(() => proveCapability(profile("develop_rep"), "grants.manage"), /Forbidden/);
  assert.throws(() => proveCapability(profile("viewer"), "comment"), /Forbidden/);
  assert.throws(() => proveCapability(profile("contributor"), "feedback.triage"), /Forbidden/);
});

test("pending, suspended and missing profiles get no proof", () => {
  assert.throws(() => proveCapability(profile("admin", "pending"), "grants.manage"), /Forbidden/);
  assert.throws(() => proveCapability(profile("admin", "suspended"), "grants.manage"), /Forbidden/);
  assert.throws(() => proveCapability(null, "grants.manage"), /Forbidden/);
});

test("a proof for one capability does not pass for another", () => {
  const proof = proveCapability(profile("funding_lead"), "grants.manage");
  assert.equal(isCapabilityProof(proof, "develop.manage"), false);
  assert.throws(() => assertCapabilityProof(proof, "develop.manage"), /develop\.manage/);
});

test("a hand-made look-alike is refused, even with the real symbol copied on", () => {
  const real = proveCapability(profile("admin"), "grants.manage");
  const fake = Object.freeze({ ...real });
  assert.equal(isCapabilityProof(fake), false);
  const sym = Object.getOwnPropertySymbols(real)[0];
  const forged = Object.freeze({ ...profile("admin"), capability: "grants.manage", [sym]: true });
  assert.equal(isCapabilityProof(forged), false);
  assert.equal(isCapabilityProof({ capability: "grants.manage" }), false);
  assert.equal(isCapabilityProof(null), false);
  assert.equal(isCapabilityProof("grants.manage"), false);
});

test("the service-role write helper refuses anything but a real proof", () => {
  const real = proveCapability(profile("develop_rep"), "develop.manage");
  const fake = Object.freeze({ ...real });
  // @ts-expect-error a plain profile is not a proof
  assert.throws(() => serviceWriteClient(profile("admin")), /proof/);
  assert.throws(() => serviceWriteClient(fake as typeof real), /proof/);
  assert.throws(() => serviceWriteClient(real, "grants.manage"), /grants\.manage/);
});

test("the write helper builds a client for a real proof", () => {
  const keep = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:1";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
  try {
    const client = serviceWriteClient(proveCapability(profile("develop_rep"), "develop.manage"), "develop.manage");
    assert.equal(typeof client.from, "function");
  } finally {
    if (keep.url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = keep.url;
    if (keep.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = keep.key;
  }
});

test("requireCapability fails closed with no session or env", async () => {
  const keep = process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  try {
    await assert.rejects(() => requireCapability("grants.read"), /No command profile/);
  } finally {
    if (keep !== undefined) process.env.NEXT_PUBLIC_SUPABASE_URL = keep;
  }
});
