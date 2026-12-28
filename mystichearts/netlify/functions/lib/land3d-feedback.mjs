// The Feedback button of the private 3D page (/3dland/): what somebody writes is kept (migration 077, land3d_feedback) and
// then emailed to the address in LAND3D_FEEDBACK_TO. Kept first: when the mail service is away the words are still there,
// and mailed_at stays empty. Read the list with tools/feedback.mjs in the page's own repository.
//
//   PUT /3dland/api/feedback/<uuid> { text, place }   anybody who is signed in. Sent twice, kept and mailed once
//   GET /3dland/api/feedback                          the owners: the newest 200
//
// The words are a stranger's. They are shown and mailed as text, and nothing is ever decided from them.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, MAX = 2000;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const line = (v, max) => Array.from(String(v ?? '').replace(/[\u0000-\u001f\u007f\ud800-\udfff]+/gu, ' ').trim()).slice(0, max).join('');
const words = (v) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f\ud800-\udfff]+/gu, '').trim();

// `me` is { role: 'owner' | 'team' | 'guest', email, name }; `to()` the address, '' for none; `practice()` on a preview.
export function makeFeedback({ sb, json, fail, house, to, practice }) {
  const rpc = async (name, body) => (await sb(`/rest/v1/rpc/land3d_feedback_${name}`, { method: 'POST', body, within: 8000 })).json().catch(() => null);
  const missing = (err) => { if (err.db === 404) throw fail(404, 'Feedback is not switched on for this page yet.'); throw err; };

  async function mail(me, text, place) {
    const key = process.env.RESEND_API_KEY, from = process.env.EMAIL_FROM, addr = to(); if (!key || !from || !addr) return false;
    const where = [place.room, place.screen].filter(Boolean).join(' · '), subject = `${practice() ? '[preview] ' : ''}3D house feedback from ${me.name}`;
    const html = `<div style="font:16px/1.55 Helvetica,Arial,sans-serif;color:#191a25;max-width:560px"><p style="margin:0 0 4px"><b>${esc(me.name)}</b> (${esc(me.email)}) wrote:</p><p style="white-space:pre-wrap;margin:0 0 16px;padding:14px 16px;background:#eeeef6;border-radius:10px">${esc(text)}</p><p style="margin:0;color:#4b4c61;font-size:14px">${where ? `${esc(where)}<br>` : ''}The email is what they typed at the door; nobody has checked it. Kept on the 3D house feedback list.</p></div>`;
    try {
      const res = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(7000),
        body: JSON.stringify({ from, to: [addr], reply_to: me.email, subject, html, text: `${me.name} (${me.email}) wrote:\n\n${text}\n\n${where}\nThe email is what they typed at the door; nobody has checked it.` }) });
      if (!res.ok) console.error(`[3dland feedback] the mail service said ${res.status}`); return res.ok;
    } catch (err) { console.error('[3dland feedback] mail', err && err.message); return false; }
  }

  return async function feedback(req, [id, more], me) {
    if (id === undefined && req.method === 'GET') {
      if (me.role !== 'owner') throw fail(403, 'Only the owners can read the feedback.');
      const list = await rpc('list', { p_house: house() }).catch(missing); return json(200, { feedback: (list || []).map((f) => ({ ...f, at: Date.parse(f.at) })) });
    }
    if (!UUID_RE.test(String(id)) || more !== undefined) throw fail(404, 'Nothing at this address.');
    if (req.method !== 'PUT') throw fail(405, 'Not that way.');
    const raw = await req.text(); if (raw.length > 12000) throw fail(413, 'That is too much at once.');
    let sent; try { sent = JSON.parse(raw); } catch { sent = null; } if (!sent || typeof sent !== 'object') throw fail(400, 'That did not arrive whole. Try again.');
    const text = words(sent.text); if (!text) throw fail(400, 'Write a few words first.'); if (Array.from(text).length > MAX) throw fail(400, `That is longer than ${MAX} letters. Send it in two parts.`);
    const p = sent.place && typeof sent.place === 'object' ? sent.place : {}, place = { room: line(p.room, 80), view: line(p.view, 300), screen: line(p.screen, 40), look: line(p.look, 10) };
    const r = await rpc('add', { e: { id, house: house(), email: me.email, name: me.name, role: me.role, body: text, place } }).catch(missing);
    if (!r) throw new Error('the feedback was not kept'); if (r.refused) throw fail(429, 'That is a lot at once. Wait a little, then send the rest.');
    if (r.mail && await mail(me, text, place)) await rpc('mailed', { p_id: id }).catch((err) => console.error('[3dland feedback]', err.message));
    return json(200, { ok: true });
  };
}
