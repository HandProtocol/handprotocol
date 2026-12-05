"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { revokeInvite } from "@/lib/invites/actions";
import { buttonVariants } from "@/components/ui/button";

/*
  Revoke (hard-delete) a pending invite. Admin only — the parent section gates
  on can(profile,'users.manage') before rendering it.
*/
export function RevokeInviteButton({ code }: { code: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function onRevoke() {
    setBusy(true);
    try {
      await revokeInvite(code);
      toast.success("Invite revoked");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not revoke");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={onRevoke}
      disabled={busy}
      aria-label="Revoke invite"
      className={buttonVariants({ variant: "danger", size: "sm" })}
    >
      {busy ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
      ) : (
        <Trash2 className="h-3.5 w-3.5" aria-hidden />
      )}
      Revoke
    </button>
  );
}
