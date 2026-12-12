import { NextResponse } from "next/server";
import { can, getCurrentProfile, type Capability } from "./profile";

/**
 * Gate for API routes (2026-12-12). The proxy lets all of /api/ through
 * without a session, so each route that spends AI credits or writes must
 * check here first. Returns a response to send back, or null to go on.
 */
export async function guardApi(cap: Capability): Promise<NextResponse | null> {
  const profile = await getCurrentProfile();
  if (!profile) {
    return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  }
  if (!can(profile, cap)) {
    return NextResponse.json({ error: "Your role can't do this." }, { status: 403 });
  }
  return null;
}
