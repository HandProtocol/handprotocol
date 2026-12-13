import type { GrantStatus } from "@/lib/grants/types";
import type { BizStatus } from "@/lib/develop/types";
import type { InboxStatus } from "@/lib/inbox/types";

/*
  One meaning per status colour (DESIGN.md "Status colours, one meaning
  each"). Every status maps to one of six tones; `.status-chip[data-tone]`
  in globals.css paints it. Red is never a status, and amber here only ever
  means "waiting on the operator".
*/
export type StatusTone = "idle" | "yours" | "theirs" | "live" | "won" | "ended";

export const GRANT_TONE: Record<GrantStatus, StatusTone> = {
  discovery: "idle",
  drafting: "yours",
  submitted: "theirs",
  awarded: "won",
  declined: "ended",
  withdrawn: "ended",
  closed: "ended",
};

export const BIZ_TONE: Record<BizStatus, StatusTone> = {
  prospect: "idle",
  built: "yours",
  contacted: "theirs",
  interested: "yours",
  closed: "won",
  passed: "ended",
};

export const INBOX_TONE: Record<InboxStatus, StatusTone> = {
  needs_triage: "yours",
  becomes_grant: "won",
  becomes_funder: "won",
  discarded: "ended",
};

/** Hex values for places CSS variables cannot reach (map markers). */
export const TONE_HEX: Record<StatusTone, string> = {
  idle: "#8e8a7e",
  yours: "#ffba49",
  theirs: "#6b8eff",
  live: "#73c9c1",
  won: "#4ade80",
  ended: "#4a4940",
};
