// tsx --test src/lib/develop/paths.test.ts
// A lead slug can never leave biz/<slug> or web/demos/<slug>.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { bizDir, bizLeadMarkdownPath, demoPitchPath, demosDir } from "./paths.ts";

test("a kebab slug maps into biz/ and web/demos/", () => {
  assert.equal(bizLeadMarkdownPath("joes-bbq"), path.join(bizDir(), "joes-bbq", "lead.md"));
  assert.equal(demoPitchPath("joes-bbq"), path.join(demosDir(), "joes-bbq", "pitch", "index.html"));
});

test("traversal and odd slugs are refused", () => {
  for (const bad of ["../x", "..", "_registry", ".git", "", "Joes", "a/b"]) {
    assert.throws(() => bizLeadMarkdownPath(bad), /Not a lead slug/, bad);
    assert.throws(() => demoPitchPath(bad), /Not a lead slug/, bad);
  }
});
