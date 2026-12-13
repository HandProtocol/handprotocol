"use client";

import { useEffect } from "react";
import Link from "next/link";

import { Button, buttonVariants } from "@/components/ui/button";
import { StatePanel, StateScreen } from "@/components/states/state-panel";

/* Errors outside the dashboard shell: sign-in, invites, the apply form. */
export default function RootError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <StateScreen>
      <StatePanel
        eyebrow="Error"
        title="This page could not load"
        body="Something failed on our side. Try again; if it keeps happening, send the reference below to whoever runs the Command Center."
        detail={error.digest ? `Reference ${error.digest}` : undefined}
      >
        <Button variant="primary" onClick={() => unstable_retry()}>
          Try again
        </Button>
        <Link href="/auth/login" className={buttonVariants({ variant: "ghost" })}>
          Go to sign-in
        </Link>
      </StatePanel>
    </StateScreen>
  );
}
