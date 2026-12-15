import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import {
  assertCapabilityProof,
  type Capability,
  type CapabilityProof,
} from "./profile";

/*
  The one service-role client for server-action writes. The service role
  bypasses RLS, so the capability check in app code is the real gate. This
  helper refuses to build a client without a proof from requireCapability(),
  optionally for one of `caps`. Pass the proof down to any helper that
  writes, so a path that skipped the check cannot reach the database.
*/
export function serviceWriteConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY,
  );
}

export function serviceWriteClient(
  proof: CapabilityProof,
  ...caps: Capability[]
) {
  assertCapabilityProof(proof, ...caps);
  return createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      db: { schema: "command" },
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );
}
