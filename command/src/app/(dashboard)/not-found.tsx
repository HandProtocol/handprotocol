import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { StatePanel } from "@/components/states/state-panel";

/* A record that does not exist (a grant, funder or lead slug), inside the shell. */
export default function DashboardNotFound() {
  return (
    <StatePanel
      eyebrow="Not found · 404"
      title="Nothing here by that name"
      body="The record may have been renamed or removed. The rest of the desk still works."
    >
      <Link href="/dashboard" className={buttonVariants({ variant: "primary" })}>
        Go to the dashboard
      </Link>
      <Link href="/grants" className={buttonVariants({ variant: "ghost" })}>
        Open the grant pipeline
      </Link>
    </StatePanel>
  );
}
