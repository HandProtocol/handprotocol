"use client";

import { useActionState } from "react";
import { CheckCircle2, Copy, RadioTower, Webhook } from "lucide-react";
import {
  createInboundWebhookAction,
  enableReceivingAction,
  type ResendActionState,
} from "@/lib/resend/actions";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const INITIAL_STATE: ResendActionState = {
  ok: false,
  message: "",
};

function CopySecretButton({ value }: { value: string }) {
  return (
    <button
      type="button"
      onClick={() => navigator.clipboard?.writeText(value)}
      className={buttonVariants({ variant: "ghost", size: "sm" })}
    >
      <Copy className="h-3 w-3" aria-hidden />
      Copy secret
    </button>
  );
}

export function ResendActionPanel() {
  const [receivingState, enableReceiving, receivingPending] = useActionState(
    enableReceivingAction,
    INITIAL_STATE,
  );
  const [webhookState, createWebhook, webhookPending] = useActionState(
    createInboundWebhookAction,
    INITIAL_STATE,
  );

  return (
    <section aria-labelledby="actions-heading" className="panel p-5 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="actions-heading" className="display-eyebrow">
            OPERATIONS
          </h2>
          <p className="mt-1 text-sm text-[var(--ink-dim)]">
            These actions require a full-access Resend key in the Command Center
            environment. They do not expose the key to the browser.
          </p>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <form action={enableReceiving} className="rounded-md border border-[rgba(245,239,225,0.07)] p-4">
          <div className="flex items-center gap-2 text-sm text-[var(--ink)]">
            <RadioTower className="h-4 w-4 text-[var(--amber-soft)]" aria-hidden />
            Enable receiving
          </div>
          <p className="mt-2 min-h-12 text-xs leading-5 text-[var(--ink-dim)]">
            Turns on inbound mail capability for handprotocol.org inside Resend.
            DNS still needs the receiving MX record shown by Resend.
          </p>
          <button
            type="submit"
            disabled={receivingPending}
            className={cn(buttonVariants({ variant: "primary", size: "md" }), "mt-4")}
          >
            {receivingPending ? "Enabling..." : "Enable receiving"}
          </button>
          {receivingState.message ? (
            <p
              className={`mt-3 text-xs leading-5 ${
                receivingState.ok ? "text-[var(--status-won-ink)]" : "text-[var(--danger-ink)]"
              }`}
            >
              {receivingState.message}
            </p>
          ) : null}
        </form>

        <form action={createWebhook} className="rounded-md border border-[rgba(245,239,225,0.07)] p-4">
          <div className="flex items-center gap-2 text-sm text-[var(--ink)]">
            <Webhook className="h-4 w-4 text-[var(--amber-soft)]" aria-hidden />
            Create inbound webhook
          </div>
          <p className="mt-2 min-h-12 text-xs leading-5 text-[var(--ink-dim)]">
            Registers the Netlify forwarding endpoint for email.received events.
            Save the signing secret immediately.
          </p>
          <button
            type="submit"
            disabled={webhookPending}
            className={cn(buttonVariants({ variant: "primary", size: "md" }), "mt-4")}
          >
            {webhookPending ? "Creating..." : "Create webhook"}
          </button>
          {webhookState.message ? (
            <p
              className={`mt-3 text-xs leading-5 ${
                webhookState.ok ? "text-[var(--status-won-ink)]" : "text-[var(--danger-ink)]"
              }`}
            >
              {webhookState.ok ? (
                <CheckCircle2 className="mr-1 inline h-3 w-3" aria-hidden />
              ) : null}
              {webhookState.message}
            </p>
          ) : null}
          {webhookState.signingSecret ? (
            <div className="mt-3 space-y-2 rounded-md border border-[rgba(217,119,6,0.3)] bg-[rgba(217,119,6,0.08)] p-3">
              <p className="display-eyebrow text-[var(--amber-soft)]">
                Signing secret
              </p>
              <code className="block break-all text-xs text-[var(--ink)]">
                {webhookState.signingSecret}
              </code>
              <CopySecretButton value={webhookState.signingSecret} />
            </div>
          ) : null}
        </form>
      </div>
    </section>
  );
}
