"use client";

import { useEffect } from "react";
import Link from "next/link";

import { Button, buttonVariants } from "@/components/ui/button";
import { StatePanel } from "@/components/states/state-panel";

/* A screen inside the dashboard failed to render. The shell stays up. */
export default function DashboardError({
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
    <StatePanel
      eyebrow="Error"
      title="This screen could not load"
      body="Nothing was lost: the markdown files are canonical and safe, and the rest of the desk still works. Try again, or come back to this screen later."
      detail={error.digest ? `Reference ${error.digest}` : undefined}
    >
      <Button variant="primary" onClick={() => unstable_retry()}>
        Try again
      </Button>
      <Link href="/dashboard" className={buttonVariants({ variant: "ghost" })}>
        Go to the dashboard
      </Link>
    </StatePanel>
  );
}
