// tsx --test src/lib/grants/paths.test.ts
// A grant slug can never leave funding/grants.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { grantMarkdownPath, grantsDir } from "./paths.ts";

test("a kebab slug maps into funding/grants", () => {
  assert.equal(grantMarkdownPath("nlnet-ngi-zero-2026"), path.join(grantsDir(), "nlnet-ngi-zero-2026.md"));
});

test("traversal, hidden, template and empty slugs are refused", () => {
  for (const bad of ["../x", "a/../../b", "..", "_template", ".env", "", "A-Grant", "a b", "a/b"]) {
    assert.throws(() => grantMarkdownPath(bad), /Not a grant slug/, bad);
  }
});
