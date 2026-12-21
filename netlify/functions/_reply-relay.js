// The reply relay: pressing Reply on a forwarded hand@ mail answers the person from hand@handprotocol.org.
// Pure rules only; the mail itself is fetched and sent by resend-inbound-forward.js.
//
// A forward's sender and Reply-To are hand-copy+<id of the original in Resend><seal>@handprotocol.org. Kohsi Mail hands
// hand-copy+anything@ to Resend inbound like hand-copy@ itself (checked 2026-12-19), so the reply comes back to the
// forwarder, which reads the original again to know who to answer. Nothing is stored. The seal keeps anyone from
// making up an address, and the forwarder also asks that the reply comes from one of our own inboxes, proven by DMARC.

const crypto = require('crypto');

const RELAY_SOURCES = ['hand@handprotocol.org', 'hand-copy@handprotocol.org'];
const RELAY_RE = /^hand-copy\+([0-9a-f]{32})([0-9a-f]{20})@handprotocol\.org$/;

const seal = (hex, secret) => crypto.createHmac('sha256', `reply-relay:${secret}`).update(hex).digest('hex').slice(0, 20);

// 62 characters before the @ (the limit is 64). Null for an id that is not a UUID.
function relayAddress(emailId, secret) {
  const hex = String(emailId || '').toLowerCase().replace(/-/g, '');
  return secret && /^[0-9a-f]{32}$/.test(hex) ? `hand-copy+${hex}${seal(hex, secret)}@handprotocol.org` : null;
}

// null: no relay address. { id }: the original's id in Resend. { id: null }: a seal that is not ours.
function readRelay(addresses, secret) {
  const found = addresses.map((a) => RELAY_RE.exec(a)).find(Boolean);
  if (!found) return null;
  const [, hex, given] = found;
  const good = Boolean(secret) && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(seal(hex, secret)));
  return { id: good ? hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5') : null };
}

// Mail programs break plain text at about 78 characters; put those paragraphs back together.
function unwrap(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const before = out[out.length - 1];
    const word = line.split(' ')[0];
    const wrapped = out.length && before.trim() && word && before.length <= 78 && before.length + 1 + word.length > 78
      && !/^([-*•>]|\d+[.)]|\s)/.test(line) && !before.startsWith('>');
    if (wrapped) out[out.length - 1] = `${before.trimEnd()} ${line}`;
    else out.push(line);
  }
  return out.join('\n');
}

// What the person at HAND wrote, without the forward quoted under it (it holds our own notes).
// { ok, text } or { ok: false, why: 'empty' | 'below' | 'unclear' }; 'below' = words typed under or between the quote.
function ownWords(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  let cut = lines.length;
  let quoted = false;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^(_{5,}|-{2,} ?(original|forwarded) message ?-{2,}|\*?from:\*? .*(reachout@|hand-copy\+[0-9a-f]+@)handprotocol\.org)/i.test(lines[i])) { cut = i; break; }
    if (lines[i].startsWith('>')) { cut = i; quoted = true; break; }
    if (/wrote:\s*$/.test(lines[i])) {
      const next = lines.slice(i + 1).find((l) => l.trim());
      if (next !== undefined && !next.startsWith('>')) continue;
      // The "On <date>, <name> wrote:" line can itself be broken over three lines.
      for (let j = i; j >= Math.max(0, i - 2); j -= 1) if (/^On /.test(lines[j])) { cut = j; break; }
      if (cut < lines.length) { quoted = true; break; }
    }
  }
  if (quoted) {
    const first = lines.findIndex((l, i) => i >= cut && l.startsWith('>'));
    if (first >= 0 && lines.slice(first).some((l) => l.trim() && !l.startsWith('>'))) return { ok: false, why: 'below' };
  }
  const own = unwrap(lines.slice(0, cut).join('\n')).trim();
  if (!own) return { ok: false, why: 'empty' };
  if (/reachout@handprotocol\.org|hand-copy[+@]|^Forwarded mail for /im.test(own)) return { ok: false, why: 'unclear' };
  return { ok: true, text: own };
}

// Our own notices have subjects written for us; the person gets one that means something to them.
function relaySubject(original, ours) {
  const subject = String(original || '').replace(/[\r\n]+/g, ' ').trim();
  if (ours) return /^\[Reciprocate intake/i.test(subject) ? 'Re: Your note about your work is in · HAND Protocol' : 'Your message to HAND Protocol';
  return /^re:/i.test(subject) ? subject : `Re: ${subject || 'your message to HAND Protocol'}`;
}

module.exports = { RELAY_SOURCES, relayAddress, readRelay, ownWords, relaySubject };
