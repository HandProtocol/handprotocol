/*
  Dashboard read model. Run: npm test (node:test via tsx).
*/
import { test } from "node:test";
import assert from "node:assert/strict";

import { dayLabel, money, summarize, type DashboardData } from "./summary";
import { fixtureDashboardData, FIXTURE_TODAY } from "./fixtures";

test("money keeps every dollar, with commas", () => {
  assert.equal(money(0), "$0");
  assert.equal(money(22777), "$22,777");
  assert.equal(money(1250000.4), "$1,250,000");
});

test("day labels", () => {
  assert.equal(dayLabel(-2), "2d past");
  assert.equal(dayLabel(0), "Today");
  assert.equal(dayLabel(1), "Tomorrow");
  assert.equal(dayLabel(12), "12d");
});

test("empty data gives zeros and an empty needs-you list", () => {
  const empty: DashboardData = {
    grants: [],
    projects: [],
    pins: [],
    publicVisits: [],
    reciprocateGroups: [],
  };
  const s = summarize(empty, FIXTURE_TODAY);
  assert.equal(s.needsYou.length, 0);
  assert.equal(s.expected, 0);
  assert.equal(s.grantPipeline.every((p) => p.count === 0), true);
});

test("fixtures: deadlines inside a week come first, then feedback", () => {
  const s = summarize(fixtureDashboardData(), FIXTURE_TODAY);
  assert.ok(s.needsYou.length >= 3);
  assert.ok(s.needsYou[0].key.startsWith("deadline-"));
  assert.ok(s.needsYou.some((i) => i.key === "feedback"));
  // Submitted grants are out the door: never in needs-you.
  assert.ok(!s.needsYou.some((i) => i.title === "Submitted fixture grant"));
  const total = s.grantPipeline.reduce((n, p) => n + p.count, 0);
  assert.equal(total, fixtureDashboardData().grants.filter((g) => g.status !== "closed").length);
});
