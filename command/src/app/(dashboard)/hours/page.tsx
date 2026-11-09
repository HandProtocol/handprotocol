import { notFound } from "next/navigation";
import { getCurrentProfile } from "@/lib/supabase/profile";
import { loadHours, runProof, RANGES, type RangeKey } from "@/lib/hours/queries";
import { HoursView } from "@/components/hours/hours-view";

/*
  Hours & usage. Admin only.

  HAND work measured from Claude Code sessions on the operator's laptop
  (claude-hours + claude-usage), published here as a HAND-only projection.
  Other projects never leave the laptop. "Run proof check" re-derives every
  number on this page from the uploaded evidence (lib/hours/verify.ts).
*/

export const dynamic = "force-dynamic";

export default async function HoursPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; proof?: string }>;
}) {
  const profile = await getCurrentProfile();
  if (!profile || profile.status !== "active" || profile.role !== "admin") notFound();

  const params = await searchParams;
  const range: RangeKey = RANGES.some((r) => r.key === params.range) ? (params.range as RangeKey) : "30";
  const data = await loadHours(range);
  const proof = params.proof === "1" ? await runProof() : null;
  return <HoursView data={data} range={range} proof={proof} />;
}
