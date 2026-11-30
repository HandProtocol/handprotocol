import { KOHSI_KEY, KOHSI_URL } from "./kohsi-booking";

// A fresh Idempotency-Key (randomUUID needs a secure context; plain http on a LAN has none).
export const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

// The collective's own list in Kohsi (POST /v1/list/signups). Kohsi mails a confirm link from
// the collective, and only that link's button puts the address on the list. It answers 202 for
// every well-formed signup (new, already on the list, or a filled honeypot), so the reply never
// says whether an address is known. `wording` is exactly the words the person saw beside the box
// or button. `source` tells the roster which door it came through (Kohsi accepts site,
// say_hello or feedback; record 0170).
// Used by Say hello's "Keep me posted" and by the newsletter boxes.
export async function joinList({
  email,
  name,
  wording,
  source,
  website,
}: {
  email: string;
  name?: string;
  wording: { text: string; version: string };
  source: "site" | "say_hello";
  website?: string;
}): Promise<boolean> {
  if (!KOHSI_KEY) return false;
  try {
    const res = await fetch(`${KOHSI_URL}/v1/list/signups`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${KOHSI_KEY}`, "Idempotency-Key": newKey() },
      body: JSON.stringify({
        email,
        ...(name ? { name } : {}),
        lang: "en",
        wording: { text: wording.text, version: wording.version, checked: true },
        source,
        ...(website ? { website } : {}),
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
