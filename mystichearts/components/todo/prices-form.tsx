"use client";

// Maria's prices form at /todo/prices: every offer with its placeholder name and price. She keeps,
// changes or removes each one; the answers land on the team list as a task for koH to apply in Stripe.

import { useEffect, useState } from "react";
import { OFFERS, type Offer } from "./offers";
import s from "./todo.module.css";

type Choice = "keep" | "change" | "remove";
type Row = { key: string; choice: Choice; name: string; price: string; note: string };

const BRAND = { thh: "Three Hands Healing sessions", mhhc: "Mystic Hearts: the house, gifts and support" } as const;
const money = (o: Offer) => (o.price == null ? "No price yet" : `$${o.price} ${o.unit}`);

export function PricesForm() {
  const [phase, setPhase] = useState<"loading" | "signin" | "ready" | "sent">("loading");
  const [rows, setRows] = useState<Row[]>(() =>
    OFFERS.map((o) => ({ key: o.key, choice: "keep", name: o.name, price: o.price == null ? "" : String(o.price), note: "" })),
  );
  const [house, setHouse] = useState("");
  const [payWhen, setPayWhen] = useState("");
  const [other, setOther] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/todo/me", { credentials: "same-origin" })
      .then((r) => setPhase(r.ok ? "ready" : "signin"))
      .catch(() => setPhase("signin"));
  }, []);

  const set = (key: string, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  async function send() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/todo/prices", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows, house, payWhen, other }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Something went wrong.");
      setPhase("sent");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (phase === "loading") return <main className={s.page}><p className={s.quiet}>Loading…</p></main>;
  if (phase === "signin")
    return (
      <main className={s.page}>
        <h1 className={s.title}>Prices and names</h1>
        <p className={s.lead}>Sign in on the team list first, then come back here.</p>
        <a className={s.primary} href="/todo/">Go to the team list</a>
      </main>
    );
  if (phase === "sent")
    return (
      <main className={s.page}>
        <h1 className={s.title}>Thank you</h1>
        <p className={s.lead}>Your answers are on the team list. koH will update the prices and let you know when they are live.</p>
        <a className={s.primary} href="/todo/">Back to the team list</a>
      </main>
    );

  return (
    <main className={s.page}>
      <header className={s.head}>
        <div>
          <p className={s.eyebrow}>Mystic Hearts · Team list</p>
          <h1 className={s.title}>Prices and names</h1>
          <p className={s.lead}>These prices are placeholders so payments can work today. Keep each one, change it, or take it off.</p>
        </div>
        <a className={s.link} href="/todo/">Back to the list</a>
      </header>

      {(["thh", "mhhc"] as const).map((brand) => (
        <section key={brand} className={s.area}>
          <div className={s.areaHead}><h2>{BRAND[brand]}</h2></div>
          <ul className={s.list}>
            {OFFERS.filter((o) => o.brand === brand).map((o) => {
              const r = rows.find((x) => x.key === o.key)!;
              return (
                <li key={o.key} className={s.task}>
                  <div className={s.taskLine}>
                    <span className={s.taskTitle}>{o.name}</span>
                    <span className={s.meta}>{money(o)}</span>
                  </div>
                  <div className={s.filters} role="radiogroup" aria-label={`${o.name}: keep, change or take it off`}>
                    {(["keep", "change", "remove"] as const).map((c) => (
                      <button
                        key={c}
                        type="button"
                        role="radio"
                        aria-checked={r.choice === c}
                        className={r.choice === c ? s.chipOn : s.chip}
                        onClick={() => set(o.key, { choice: c })}
                      >
                        {c === "keep" ? "Keep" : c === "change" ? "Change" : "Take it off"}
                      </button>
                    ))}
                  </div>
                  {r.choice === "change" && (
                    <div className={s.fieldRow}>
                      <label className={s.field}>
                        Name
                        <input className={s.input} value={r.name} maxLength={120} onChange={(e) => set(o.key, { name: e.target.value })} />
                      </label>
                      <label className={s.field}>
                        Price in dollars
                        <input
                          className={s.input}
                          inputMode="decimal"
                          value={r.price}
                          maxLength={10}
                          onChange={(e) => set(o.key, { price: e.target.value.replace(/[^0-9.]/g, "") })}
                        />
                      </label>
                      <label className={s.field}>
                        Anything else
                        <input className={s.input} value={r.note} maxLength={300} onChange={(e) => set(o.key, { note: e.target.value })} />
                      </label>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      <section className={s.area}>
        <div className={s.areaHead}><h2>A few questions</h2></div>
        <label className={s.field}>
          The healing house: what does a rental cost (per night, day or event), is there a deposit, and do you approve each request?
          <textarea className={s.textarea} value={house} maxLength={1000} onChange={(e) => setHouse(e.target.value)} />
        </label>
        <label className={s.field}>
          When should people pay for a session: when they book, a deposit when they book, or after?
          <textarea className={s.textarea} value={payWhen} maxLength={600} onChange={(e) => setPayWhen(e.target.value)} />
        </label>
        <label className={s.field}>
          Anything missing, or anything else to change?
          <textarea className={s.textarea} value={other} maxLength={1500} onChange={(e) => setOther(e.target.value)} />
        </label>
      </section>

      {error && <p className={s.error} role="alert">{error}</p>}
      <button className={s.primary} disabled={busy} onClick={send}>{busy ? "Sending…" : "Send my answers"}</button>
    </main>
  );
}
