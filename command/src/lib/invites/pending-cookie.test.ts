/*
  Invite links for signed-out visitors. Run: npm test (node:test via tsx).

  Regression: /auth/invite/<code> used to set the `pending_invite` cookie while
  the page rendered, which Next 16 forbids, so every signed-out invitee got a
  500. The cookie now rides the proxy's redirect instead.
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";

import {
  PENDING_INVITE_COOKIE,
  inviteCodeFromPath,
  inviteLoginPath,
  signedOutInviteRedirect,
} from "./pending-cookie";
import { updateSession } from "../supabase/middleware";

const ORIGIN = "http://127.0.0.1:3311";

function pathAndQuery(location: string | null): string {
  assert.ok(location, "expected a Location header");
  const url = new URL(location);
  return url.pathname + url.search;
}

test("reads the code from an invite path only", () => {
  assert.equal(inviteCodeFromPath("/auth/invite/abc123"), "abc123");
  assert.equal(inviteCodeFromPath("/auth/invite/abc123/"), "abc123");
  assert.equal(inviteCodeFromPath("/auth/invite/"), null);
  assert.equal(inviteCodeFromPath("/auth/invite/a/b"), null);
  assert.equal(inviteCodeFromPath("/auth/login"), null);
});

test("sign-in URL brings the visitor back to the invite", () => {
  assert.equal(
    inviteLoginPath("abc123"),
    "/auth/login?next=%2Fauth%2Finvite%2Fabc123",
  );
});

test("signed-out redirect goes to sign-in and stashes the code", () => {
  const res = signedOutInviteRedirect(
    new NextRequest(`${ORIGIN}/auth/invite/abc123`),
  );
  assert.ok(res);
  assert.equal(res.status, 307);
  assert.equal(
    pathAndQuery(res.headers.get("location")),
    "/auth/login?next=%2Fauth%2Finvite%2Fabc123",
  );
  const cookie = res.cookies.get(PENDING_INVITE_COOKIE);
  assert.equal(cookie?.value, "abc123");
  assert.equal(cookie?.httpOnly, true);
  assert.equal(cookie?.path, "/");
});

test("non-invite paths are left alone", () => {
  assert.equal(
    signedOutInviteRedirect(new NextRequest(`${ORIGIN}/dashboard`)),
    null,
  );
});

test("proxy: signed-out invite request redirects to sign-in with the cookie", async () => {
  // A local address that refuses connections: no real Supabase is touched,
  // and with no session cookie there is nothing to send anyway.
  const saved = {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    key: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  };
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:1";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";
  try {
    const res = await updateSession(
      new NextRequest(`${ORIGIN}/auth/invite/abc123`),
    );
    assert.equal(res.status, 307);
    assert.equal(
      pathAndQuery(res.headers.get("location")),
      "/auth/login?next=%2Fauth%2Finvite%2Fabc123",
    );
    assert.equal(res.cookies.get(PENDING_INVITE_COOKIE)?.value, "abc123");
  } finally {
    if (saved.url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = saved.url;
    if (saved.key === undefined)
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = saved.key;
  }
});

test("the invite page never writes cookies while rendering", () => {
  const src = readFileSync(
    join(process.cwd(), "src/app/auth/invite/[code]/page.tsx"),
    "utf8",
  );
  assert.doesNotMatch(src, /from\s+["']next\/headers["']/);
  assert.doesNotMatch(src, /\bcookies\(\)/);
  assert.doesNotMatch(src, /\.set\(\s*["']pending_invite/);
});
