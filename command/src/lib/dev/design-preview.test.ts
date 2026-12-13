/*
  The design preview must be impossible to turn on in production.
  Run: npm test (node:test via tsx).
*/
import { test } from "node:test";
import assert from "node:assert/strict";

import { designPreviewEnabled, isDesignPreviewPath } from "./design-preview";

test("off in production, even with the flag", () => {
  assert.equal(
    designPreviewEnabled({ NODE_ENV: "production", COMMAND_DESIGN_PREVIEW: "1" }),
    false,
  );
});

test("off in development without the flag", () => {
  assert.equal(designPreviewEnabled({ NODE_ENV: "development" }), false);
  assert.equal(
    designPreviewEnabled({ NODE_ENV: "development", COMMAND_DESIGN_PREVIEW: "true" }),
    false,
  );
});

test("on only in development with the flag set to 1", () => {
  assert.equal(
    designPreviewEnabled({ NODE_ENV: "development", COMMAND_DESIGN_PREVIEW: "1" }),
    true,
  );
});

test("preview paths cover /dev and below only", () => {
  assert.equal(isDesignPreviewPath("/dev"), true);
  assert.equal(isDesignPreviewPath("/dev/design"), true);
  assert.equal(isDesignPreviewPath("/develop"), false);
  assert.equal(isDesignPreviewPath("/dashboard"), false);
});
