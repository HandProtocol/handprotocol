"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { FEEDBACK, SUPPORT_EMAIL, type Recommend, type VisitKind } from "../feedback-copy";
import { KOHSI_KEY, KOHSI_URL } from "../kohsi-booking";
import { newKey } from "../kohsi-list";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SOURCE = /^[a-z0-9-]{1,40}$/;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// The year the page was built in: the first render matches the exported HTML, then the
// visitor's own clock takes over (so a page built in one year still offers the next).
const BUILD_YEAR = 2026;

// Doors that send people here with ?from=<slug>, and what they already tell us.
const PRESETS: Record<string, { visitKind: VisitKind; month: string; year: string }> = {
  "fairy-ball": { visitKind: "gathering", month: "11", year: "2026" },
};

type Draft = {
  name: string;
  email: string;
  visitKind: VisitKind | "";
  month: string; // "01".."12" or ""
  year: string; // "2026" or ""
  held: number; // 0 = not chosen, 1..5
  touched: string;
  tend: string;
  recommend: Recommend | "";
  shareOk: boolean;
  newsletter: boolean;
};

const BLANK: Draft = { name: "", email: "", visitKind: "", month: "", year: "", held: 0, touched: "", tend: "", recommend: "", shareOk: false, newsletter: false };

type Status = "idle" | "sending" | "sent" | "failed" | "capped" | "invalid";
type Field = "visitKind" | "email" | "month" | "held";
type Check = { message: string; field: Field };

// The server's rules (Kohsi POST /v1/feedback), checked here first so nothing is sent to be refused.
function check(d: Draft, now: Date): Check | null {
  if (!d.visitKind) return { message: FEEDBACK.checks.visitKind, field: "visitKind" };
  if (Boolean(d.month) !== Boolean(d.year)) return { message: FEEDBACK.checks.monthHalf, field: "month" };
  if (d.month && d.year) {
    const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    if (`${d.year}-${d.month}` > thisMonth) return { message: FEEDBACK.checks.monthFuture, field: "month" };
  }
  if (!d.held && !d.touched.trim() && !d.tend.trim() && !d.recommend) return { message: FEEDBACK.checks.nothing, field: "held" };
  if (d.newsletter && !d.email.trim()) return { message: FEEDBACK.checks.newsletterEmail, field: "email" };
  if (d.email.trim() && !EMAIL.test(d.email.trim())) return { message: FEEDBACK.checks.emailShape, field: "email" };
  return null;
}

// The body Kohsi takes (the K1 contract): only what was given, plus the exact consent wording.
function feedbackBody(d: Draft, source: string | null) {
  return {
    ...(d.name.trim() ? { name: d.name.trim() } : {}),
    ...(d.email.trim() ? { email: d.email.trim() } : {}),
    visit_kind: d.visitKind,
    ...(d.month && d.year ? { visit_month: `${d.year}-${d.month}` } : {}),
    ...(d.held ? { held: d.held } : {}),
    ...(d.touched.trim() ? { touched: d.touched.trim() } : {}),
    ...(d.tend.trim() ? { tend: d.tend.trim() } : {}),
    ...(d.recommend ? { recommend: d.recommend } : {}),
    share_ok: d.shareOk,
    ...(d.shareOk ? { share_wording: { text: FEEDBACK.share.text, version: FEEDBACK.share.version } } : {}),
    newsletter: d.newsletter,
    ...(d.newsletter ? { newsletter_wording: { text: FEEDBACK.newsletter.text, version: FEEDBACK.newsletter.version } } : {}),
    ...(source ? { source } : {}),
    lang: "en",
  };
}

// What Kohsi made of it. The reflection is private to the collective: it goes to Kohsi and
// nowhere else. If Kohsi cannot take it, the visitor keeps their words and a mailto to the
// collective; it is never detoured through HAND's feedback function.
type Result = { kind: "sent" } | { kind: "invalid"; message: string } | { kind: "capped" } | { kind: "unreachable" };

async function sendFeedback(body: ReturnType<typeof feedbackBody>, key: string): Promise<Result> {
  if (!KOHSI_KEY) return { kind: "unreachable" };
  try {
    const res = await fetch(`${KOHSI_URL}/v1/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${KOHSI_KEY}`, "Idempotency-Key": key },
      body: JSON.stringify(body),
    });
    if (res.ok) return { kind: "sent" };
    if (res.status === 429) return { kind: "capped" };
    if (res.status === 400) {
      const data = await res.json().catch(() => null);
      return { kind: "invalid", message: data?.error?.details?.[0]?.message ?? data?.error?.message ?? "" };
    }
    console.warn("[feedback] Kohsi did not take the reflection", res.status);
    return { kind: "unreachable" };
  } catch (error) {
    console.warn("[feedback] Kohsi unreachable", error);
    return { kind: "unreachable" };
  }
}

// The reflection as words, for the mailto when Kohsi could not take it.
function asLetter(d: Draft) {
  const kind = FEEDBACK.visitKind.options.find(([k]) => k === d.visitKind)?.[1];
  const rec = FEEDBACK.recommend.options.find(([k]) => k === d.recommend)?.[1];
  const lines: (string | null)[] = [
    kind ? `What brought me: ${kind}` : null,
    d.month && d.year ? `When I visited: ${MONTHS[Number(d.month) - 1]} ${d.year}` : null,
    d.held ? `How safe and held I felt: ${d.held} of 5, ${FEEDBACK.held.labels[d.held - 1]}` : null,
    d.touched.trim() ? `What touched me most: ${d.touched.trim()}` : null,
    d.tend.trim() ? `What you could tend to more lovingly: ${d.tend.trim()}` : null,
    rec ? `Would I recommend Mystic Hearts: ${rec}` : null,
    `You may share my words, first name only: ${d.shareOk ? "yes" : "no"}`,
    d.newsletter ? "Please add me to the newsletter." : null,
    "",
    d.name.trim() || null,
    d.email.trim() || null,
  ];
  return lines.filter((line): line is string => line !== null).join("\n").trim();
}

function Heart({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 22" aria-hidden="true" focusable="false">
      <path d="M12 20.5C6.2 16.2 2 12.6 2 8.1 2 4.9 4.4 2.5 7.4 2.5c1.9 0 3.6 1 4.6 2.6 1-1.6 2.7-2.6 4.6-2.6 3 0 5.4 2.4 5.4 5.6 0 4.5-4.2 8.1-10 12.4Z" />
    </svg>
  );
}

// The page is exported as static HTML: the first render has no query and the build's year, then
// the visitor's own address and clock take over (no setState in an effect, no hydration mismatch).
const noSubscribe = () => () => {};
const readFrom = () => {
  const from = new URLSearchParams(window.location.search).get("from")?.trim().toLowerCase() ?? "";
  return SOURCE.test(from) ? from : "";
};

export function FeedbackForm() {
  // ?from=<slug> names the door that sent the visitor; a known door also fills in what it knows.
  const from = useSyncExternalStore(noSubscribe, readFrom, () => "");
  const thisYear = useSyncExternalStore(noSubscribe, () => Math.max(BUILD_YEAR, new Date().getFullYear()), () => BUILD_YEAR);
  const source = from || null;
  const initial = useMemo<Draft>(() => (PRESETS[from] ? { ...BLANK, ...PRESETS[from] } : BLANK), [from]);
  // null: untouched, so the draft is whatever the door filled in
  const [edits, setEdits] = useState<Draft | null>(null);
  const draft = edits ?? initial;
  const [status, setStatus] = useState<Status>("idle");
  const [serverMessage, setServerMessage] = useState("");
  const [problem, setProblem] = useState<Check | null>(null);
  const [sentNewsletter, setSentNewsletter] = useState(false);
  const keyRef = useRef<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const thanksRef = useRef<HTMLHeadingElement>(null);
  const firstRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (status === "sent") {
      thanksRef.current?.focus({ preventScroll: true });
      thanksRef.current?.scrollIntoView({ block: "center", behavior: "instant" });
    }
  }, [status]);

  const update = <K extends keyof Draft>(field: K, value: Draft[K]) => {
    setEdits((d) => ({ ...(d ?? initial), [field]: value }));
    keyRef.current = null; // new words, a new request
    setProblem(null);
  };

  // A month alone is enough: the year fills in as the most recent one that month has passed in,
  // so nobody meets "choose both" for leaving the year to us. Clearing the month clears the year.
  const pickMonth = (month: string) => {
    const now = new Date();
    const year = !month ? "" : draft.year || String(Number(month) > now.getMonth() + 1 ? now.getFullYear() - 1 : now.getFullYear());
    setEdits((d) => ({ ...(d ?? initial), month, year }));
    keyRef.current = null;
    setProblem(null);
  };

  const focusField = (field: Field) => {
    const form = formRef.current;
    if (!form) return;
    const target =
      field === "held"
        ? form.querySelector<HTMLInputElement>('input[name="held"]')
        : form.querySelector<HTMLElement>(field === "month" ? "#fb-month" : field === "email" ? "#fb-email" : "#fb-kind");
    target?.focus();
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === "sending") return;
    const form = new FormData(event.currentTarget);
    if (String(form.get("website") || "").trim()) {
      setStatus("sent"); // honeypot: a bot is thanked and nothing is sent
      return;
    }
    const found = check(draft, new Date());
    if (found) {
      setProblem(found);
      focusField(found.field);
      return;
    }
    setProblem(null);
    setStatus("sending");
    if (!keyRef.current) keyRef.current = newKey();
    const result = await sendFeedback(feedbackBody(draft, source), keyRef.current);
    if (result.kind === "sent") {
      setSentNewsletter(draft.newsletter);
      setStatus("sent");
      return;
    }
    if (result.kind === "invalid") setServerMessage(result.message);
    setStatus(result.kind === "capped" ? "capped" : result.kind === "invalid" ? "invalid" : "failed");
  }

  const again = () => {
    setEdits(null);
    setStatus("idle");
    setProblem(null);
    setServerMessage("");
    setSentNewsletter(false);
    keyRef.current = null;
    requestAnimationFrame(() => {
      firstRef.current?.focus({ preventScroll: true });
      formRef.current?.scrollIntoView({ block: "start", behavior: "instant" });
    });
  };

  if (status === "sent") {
    return (
      <div className="fb-thanks">
        <Heart className="fb-thanks-mark" />
        <h2 className="fb-thanks-title" ref={thanksRef} tabIndex={-1}>
          {FEEDBACK.thanks.headline}
        </h2>
        <p>{FEEDBACK.thanks.body}</p>
        {sentNewsletter && <p className="fb-thanks-note">{FEEDBACK.thanks.confirm}</p>}
        <button type="button" className="fb-link-btn" onClick={again}>
          {FEEDBACK.thanks.again}
        </button>
      </div>
    );
  }

  const mailto = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("A reflection from my visit")}&body=${encodeURIComponent(asLetter(draft))}`;
  const heldLabel = draft.held ? FEEDBACK.held.labels[draft.held - 1] : "";
  const newsletterNeedsEmail = draft.newsletter && !draft.email.trim();
  const years = [thisYear, thisYear - 1, thisYear - 2].map(String);
  if (draft.year && !years.includes(draft.year)) years.unshift(draft.year);

  return (
    <form className="fb-form" ref={formRef} onSubmit={submit} noValidate aria-describedby="fb-required-note">
      <p className="fb-vh" id="fb-required-note">
        Only what brought you here is needed, and one more thing of your choosing.
      </p>

      <div className="fb-pair">
        <div className="fb-field">
          <label htmlFor="fb-name">{FEEDBACK.name}</label>
          <input ref={firstRef} id="fb-name" name="name" type="text" autoComplete="given-name" maxLength={80} value={draft.name} onChange={(e) => update("name", e.target.value)} />
        </div>
        <div className="fb-field">
          <label htmlFor="fb-email">{FEEDBACK.email}</label>
          <input
            id="fb-email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            maxLength={320}
            value={draft.email}
            onChange={(e) => update("email", e.target.value)}
            aria-invalid={problem?.field === "email" || undefined}
            aria-describedby={newsletterNeedsEmail ? "fb-news-hint" : undefined}
          />
        </div>
      </div>

      <div className="fb-field">
        <label htmlFor="fb-kind">{FEEDBACK.visitKind.label}</label>
        <select
          id="fb-kind"
          name="visit_kind"
          value={draft.visitKind}
          onChange={(e) => update("visitKind", e.target.value as VisitKind | "")}
          aria-invalid={problem?.field === "visitKind" || undefined}
          aria-required="true"
        >
          <option value="">{FEEDBACK.visitKind.placeholder}</option>
          {FEEDBACK.visitKind.options.map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </div>

      <fieldset className="fb-field fb-when">
        <legend>{FEEDBACK.visitMonth.label}</legend>
        <div className="fb-pair fb-pair--tight">
          <div className="fb-sub">
            <label htmlFor="fb-month">{FEEDBACK.visitMonth.month}</label>
            <select id="fb-month" name="month" value={draft.month} onChange={(e) => pickMonth(e.target.value)} aria-invalid={problem?.field === "month" || undefined}>
              <option value="">{FEEDBACK.visitMonth.month}</option>
              {MONTHS.map((m, i) => (
                <option key={m} value={String(i + 1).padStart(2, "0")}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div className="fb-sub">
            <label htmlFor="fb-year">{FEEDBACK.visitMonth.year}</label>
            <select id="fb-year" name="year" value={draft.year} onChange={(e) => update("year", e.target.value)}>
              <option value="">{FEEDBACK.visitMonth.year}</option>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
        </div>
      </fieldset>

      <fieldset className="fb-field fb-hearts">
        <legend>{FEEDBACK.held.label}</legend>
        <div className="fb-hearts-row" data-held={draft.held}>
          {FEEDBACK.held.labels.map((label, i) => {
            const n = i + 1;
            return (
              <label key={label} className="fb-heart" data-on={draft.held >= n || undefined}>
                <input
                  className="fb-vh"
                  type="radio"
                  name="held"
                  value={n}
                  checked={draft.held === n}
                  onChange={() => update("held", n)}
                  onClick={() => draft.held === n && update("held", 0)}
                />
                <Heart className="fb-heart-svg" />
                <span className="fb-vh">
                  {n} of 5, {label}
                </span>
              </label>
            );
          })}
        </div>
        <p className="fb-held-words" aria-hidden="true">
          {heldLabel || " "}
        </p>
      </fieldset>

      <div className="fb-field">
        <label htmlFor="fb-touched">{FEEDBACK.touched.label}</label>
        <textarea id="fb-touched" name="touched" rows={4} maxLength={2000} placeholder={FEEDBACK.touched.placeholder} value={draft.touched} onChange={(e) => update("touched", e.target.value)} />
      </div>

      <div className="fb-field">
        <label htmlFor="fb-tend">{FEEDBACK.tend.label}</label>
        <textarea id="fb-tend" name="tend" rows={4} maxLength={2000} placeholder={FEEDBACK.tend.placeholder} value={draft.tend} onChange={(e) => update("tend", e.target.value)} />
      </div>

      <fieldset className="fb-field fb-recommend">
        <legend>{FEEDBACK.recommend.label}</legend>
        <div className="fb-chips">
          {FEEDBACK.recommend.options.map(([key, label]) => (
            <label key={key} className="fb-chip">
              <input
                className="fb-vh"
                type="radio"
                name="recommend"
                value={key}
                checked={draft.recommend === key}
                onChange={() => update("recommend", key)}
                onClick={() => draft.recommend === key && update("recommend", "")}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="fb-ticks">
        <label className="fb-tick">
          <input type="checkbox" name="share_ok" checked={draft.shareOk} onChange={(e) => update("shareOk", e.target.checked)} />
          <span>{FEEDBACK.share.text}</span>
        </label>
        <label className="fb-tick">
          <input type="checkbox" name="newsletter" checked={draft.newsletter} onChange={(e) => update("newsletter", e.target.checked)} />
          <span>{FEEDBACK.newsletter.text}</span>
        </label>
        {newsletterNeedsEmail && (
          <p className="fb-hint" id="fb-news-hint" aria-live="polite">
            {FEEDBACK.checks.newsletterEmail}
          </p>
        )}
      </div>

      <input className="hp" name="website" type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" />

      {problem && (
        <p className="fb-error" role="alert">
          {problem.message}
        </p>
      )}
      {status === "invalid" && (
        <p className="fb-error" role="alert">
          {serverMessage ? `${serverMessage.charAt(0).toUpperCase()}${serverMessage.slice(1).replace(/\.?$/, ".")}` : "Something in the form was not accepted."} Check it and send again, or write to us at{" "}
          <a href={mailto}>{SUPPORT_EMAIL}</a>.
        </p>
      )}
      {status === "capped" && (
        <p className="fb-error" role="alert">
          We have received many reflections today, so this one did not send. Your words are still here: write to us at <a href={mailto}>{SUPPORT_EMAIL}</a> and they come with you.
        </p>
      )}
      {status === "failed" && (
        <p className="fb-error" role="alert">
          That did not go through. Your words are still here: write to us at <a href={mailto}>{SUPPORT_EMAIL}</a> and they come with you, or try again in a little while.
        </p>
      )}

      <div className="fb-send">
        <button className="fb-btn" type="submit" disabled={status === "sending"}>
          <Heart className="fb-btn-mark" />
          {status === "sending" ? FEEDBACK.sending : FEEDBACK.button}
        </button>
        <p className="fb-privacy">
          {FEEDBACK.privacyNote} <a href={`${basePath}/privacy/`}>{FEEDBACK.privacyLink}</a>.
        </p>
      </div>
    </form>
  );
}
