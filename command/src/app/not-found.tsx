import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { StatePanel, StateScreen } from "@/components/states/state-panel";

/* Any address the Command Center does not know. */
export default function NotFound() {
  return (
    <StateScreen>
      <StatePanel
        eyebrow="Not found · 404"
        title="There is no page at this address"
        body="The link may be old or mistyped. Everything else in the Command Center is where you left it."
      >
        <Link href="/dashboard" className={buttonVariants({ variant: "primary" })}>
          Go to the dashboard
        </Link>
      </StatePanel>
    </StateScreen>
  );
}
