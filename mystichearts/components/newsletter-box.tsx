"use client";

import { useId, useState, type FormEvent } from "react";
import { NEWSLETTER, NEWSLETTER_WORDING, SUPPORT_EMAIL } from "./feedback-copy";
import { joinList } from "./kohsi-list";
import "./newsletter-box.css";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type State = "idle" | "sending" | "done" | "failed" | "invalid";

// Maria's newsletter box: on the feedback page and in the Say hello leaf. One email field, a
// confirm link from Kohsi before anyone is on the list (joinList). `heading` keeps the outline
// right wherever it sits.
export function NewsletterBox({ heading = 2, className = "", anchor }: { heading?: 2 | 3; className?: string; anchor?: string }) {
  const id = useId();
  const [state, setState] = useState<State>("idle");
  const [email, setEmail] = useState("");
  const H = heading === 2 ? "h2" : "h3";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state === "sending") return;
    const form = new FormData(event.currentTarget);
    const website = String(form.get("website") || "").trim();
    const address = email.trim();
    if (!EMAIL.test(address)) {
      setState("invalid");
      return;
    }
    setState("sending");
    const ok = await joinList({ email: address, wording: { text: NEWSLETTER_WORDING, version: NEWSLETTER.version }, source: "site", website });
    setState(ok ? "done" : "failed");
  }

  const mailto = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Newsletter")}&body=${encodeURIComponent(`Please add me to the Mystic Hearts newsletter: ${email.trim()}`)}`;

  return (
    <section id={anchor} className={`nl ${className}`} aria-labelledby={`${id}-h`}>
      <p className="nl-eyebrow">{NEWSLETTER.eyebrow}</p>
      <H className="nl-title" id={`${id}-h`}>
        {NEWSLETTER.headline}
      </H>
      <p className="nl-body">{NEWSLETTER.body}</p>
      {state === "done" ? (
        <div className="nl-done" role="status">
          <p>{NEWSLETTER.done}</p>
          <p>{NEWSLETTER.confirm}</p>
        </div>
      ) : (
        <form className="nl-form" onSubmit={submit} noValidate>
          <label className="nl-label" htmlFor={`${id}-email`}>
            {NEWSLETTER.field}
          </label>
          <div className="nl-row">
            <input
              id={`${id}-email`}
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              maxLength={320}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (state === "invalid") setState("idle");
              }}
              aria-invalid={state === "invalid" || undefined}
              aria-describedby={state === "invalid" ? `${id}-err` : undefined}
            />
            <button className="nl-btn" type="submit" disabled={state === "sending"}>
              {state === "sending" ? NEWSLETTER.sending : NEWSLETTER.button}
            </button>
          </div>
          <input className="hp" name="website" type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" />
          {state === "invalid" && (
            <p className="nl-error" id={`${id}-err`} role="alert">
              Add your email address so we know where to write.
            </p>
          )}
          {state === "failed" && (
            <p className="nl-error" role="alert">
              That did not go through. Write to us at <a href={mailto}>{SUPPORT_EMAIL}</a> and we will add you there.
            </p>
          )}
          <p className="nl-fine">
            {NEWSLETTER.fine} <a href={`${basePath}/privacy/`}>Privacy</a>
          </p>
        </form>
      )}
    </section>
  );
}
