// Website-round application handler for apply.handprotocol.org (/apply/).
//
// Where an application lands (no new tables; all existing HAND paths):
//   1. command.inbox_items in Supabase (source "api", status "needs_triage"),
//      the Command Center quick-capture inbox at /inbox. This is the record.
//   2. A ping in the Telegram "Alerts" topic (_telegram.js), live site only.
//   3. An email to EMAIL_TO_OPS with Reply-To set to the applicant
//      (_email.js, capped site-wide), live site only.
// The applicant is never emailed from here. On a preview or branch deploy
// (any host that is not handprotocol.org or one of its subdomains) only step 1
// runs, and the inbox title starts with "[preview]" so it is easy to delete.
//
// Accepts JSON (the JS form) or a plain urlencoded POST (the no-JS form). A
// plain POST gets a 303 to /apply/thanks/ on success, or a short HTML page that
// lists what to fix.
//
// Spam rails: a honeypot field, a too-fast-to-be-human check (only when the JS
// form sent its start time), required fields and allowed values checked here,
// a cap on links in free text, per-IP and site-wide hourly limits, and the same
// email twice in a day is accepted without side effects.
//
// Env vars (all already set on the HAND Netlify site):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   inbox write + rate limits
//   TELEGRAM_BOT_TOKEN, FORUM_GROUP_ID, ALERTS_TOPIC_ID   ops ping
//   RESEND_API_KEY, EMAIL_FROM, EMAIL_TO_OPS  ops email
//   APPLY_HOURLY_CAP   optional, site-wide applications per hour (default 30)

const { take, hashKey } = require('./_ratelimit.js');
const { notify, escapeHtml } = require('./_telegram.js');
const { sendEmail } = require('./_email.js');

const IP_LIMIT = 5;
const HOUR = 3600;
const DAY = 24 * HOUR;
const MIN_FILL_MS = 4000;
const MAX_LINKS_IN_TEXT = 3;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Allowed values. Keys are what the form sends; labels are what ops reads.
const ORG_TYPES = {
  local_business: 'Local business',
  community_project: 'Community project or nonprofit',
  grassroots: 'Grassroots group or collective',
  solo: 'Solo practitioner or creator',
  other: 'Something else'
};
const NEEDS = {
  new_site: 'A first website',
  redo_site: 'A better version of my current site',
  booking: 'Bookings, orders or a contact form',
  google: 'Showing up on Google and Maps',
  not_sure: 'Not sure yet'
};
const BUDGETS = {
  none: "Can't pay right now",
  under_250: 'Under $250',
  b250_750: '$250 to $750',
  b750_2000: '$750 to $2,000',
  over_2000: 'More than $2,000'
};
const TIMELINES = {
  asap: 'As soon as possible',
  months: 'In the next 1 to 3 months',
  exploring: 'Just exploring'
};
const HEARD = {
  friend: 'A friend or customer',
  instagram: 'Instagram or social media',
  search: 'Google or a search',
  event: 'A HAND event',
  volunteer: 'Someone from HAND reached out',
  other: 'Somewhere else'
};

function clip(value, max) {
  const s = (value == null ? '' : String(value)).replace(/\r\n?/g, '\n').trim();
  return s.length > max ? s.slice(0, max) : s;
}

function oneLine(value, max) {
  return clip(value, max * 2).replace(/\s+/g, ' ').slice(0, max);
}

function countLinks(text) {
  return (String(text).match(/https?:\/\/|www\./gi) || []).length;
}

function headerOf(event, name) {
  const headers = (event && event.headers) || {};
  return String(headers[name] || headers[name.toLowerCase()] || '');
}

function clientIp(event) {
  // Netlify sets x-nf-client-connection-ip itself; callers can't spoof it.
  return (headerOf(event, 'x-nf-client-connection-ip') || headerOf(event, 'client-ip') || 'unknown').split(',')[0].trim();
}

// Live means the real site: handprotocol.org or a subdomain of it. Deploy
// previews (*.netlify.app) and local dev are not live.
function isLiveHost(event) {
  const host = (headerOf(event, 'x-forwarded-host') || headerOf(event, 'host')).split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
  return host === 'handprotocol.org' || host.endsWith('.handprotocol.org');
}

function parseBody(event) {
  const type = headerOf(event, 'content-type').toLowerCase();
  const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '');
  if (type.includes('application/json')) {
    return { data: JSON.parse(raw || '{}'), plain: false };
  }
  // urlencoded: repeated keys (needs) become arrays.
  const params = new URLSearchParams(raw);
  const data = {};
  for (const [k, v] of params) {
    if (k in data) data[k] = [].concat(data[k], v);
    else data[k] = v;
  }
  return { data, plain: true };
}

// Returns { app } or { errors: [{ field, message }] }.
function validate(input) {
  const errors = [];
  const name = oneLine(input.name, 120);
  const email = oneLine(input.email, 200).toLowerCase();
  const phone = oneLine(input.phone, 40);
  const business = oneLine(input.business, 160);
  const orgType = oneLine(input.org_type, 40);
  const location = oneLine(input.location, 160);
  const link = oneLine(input.link, 300);
  const needsRaw = Array.isArray(input.needs) ? input.needs : (input.needs ? [input.needs] : []);
  const needs = needsRaw.map((n) => String(n)).filter((n) => NEEDS[n]).slice(0, 5);
  const story = clip(input.story, 1500);
  const budget = oneLine(input.budget, 40);
  const timeline = oneLine(input.timeline, 40);
  const heard = oneLine(input.heard, 40);
  const note = clip(input.note, 600);
  const consent = input.consent === true || input.consent === 'yes' || input.consent === 'on';

  if (!name) errors.push({ field: 'name', message: 'What should we call you?' });
  if (!email || !EMAIL_RE.test(email)) errors.push({ field: 'email', message: 'Please enter an email we can reach you at.' });
  if (phone && !/^[0-9+().\-\s]{7,40}$/.test(phone)) errors.push({ field: 'phone', message: 'That phone number looks off. Digits only is fine, or leave it blank.' });
  if (!business) errors.push({ field: 'business', message: 'What is the business or project called?' });
  if (!ORG_TYPES[orgType]) errors.push({ field: 'org_type', message: 'Pick the closest match.' });
  if (!location) errors.push({ field: 'location', message: 'Which city or neighborhood are you in?' });
  if (story.length < 15) errors.push({ field: 'story', message: 'Tell us a little more, a sentence or two is plenty.' });
  if (!BUDGETS[budget]) errors.push({ field: 'budget', message: 'Pick one. "Can\'t pay right now" is a fine answer.' });
  if (!TIMELINES[timeline]) errors.push({ field: 'timeline', message: 'Pick one.' });
  if (heard && !HEARD[heard]) errors.push({ field: 'heard', message: 'Pick one, or leave it blank.' });
  if (!consent) errors.push({ field: 'consent', message: 'We need your OK to contact you about this application.' });
  if (countLinks(story) + countLinks(note) > MAX_LINKS_IN_TEXT) {
    errors.push({ field: 'story', message: 'Please keep links to the website field.' });
  }

  if (errors.length) return { errors };
  return { app: { name, email, phone, business, orgType, location, link, needs, story, budget, timeline, heard, note } };
}

function inboxBody(app) {
  const lines = [
    `Name: ${app.name}`,
    `Email: ${app.email}`,
    `Phone: ${app.phone || '(not given)'}`,
    '',
    `Business: ${app.business}`,
    `Type: ${ORG_TYPES[app.orgType]}`,
    `Location: ${app.location}`,
    `Link: ${app.link || '(none)'}`,
    '',
    `Wants: ${app.needs.map((n) => NEEDS[n]).join(', ') || '(not ticked)'}`,
    `Budget: ${BUDGETS[app.budget]}`,
    `Timeline: ${TIMELINES[app.timeline]}`,
    `Heard about HAND: ${app.heard ? HEARD[app.heard] : '(not given)'}`,
    '',
    'In their words:',
    app.story
  ];
  if (app.note) lines.push('', 'Anything else:', app.note);
  lines.push('', 'Consent: agreed to be contacted about this application.');
  return lines.join('\n');
}

function inboxTitle(app, live) {
  const tag = app.budget === 'none' ? 'free' : 'discounted';
  return `${live ? '' : '[preview] '}Website application (${tag}): ${app.business}, ${app.location}`.slice(0, 300);
}

function linkUrl(link) {
  if (!link) return null;
  if (/^https?:\/\//i.test(link)) return link;
  if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(link)) return `https://${link}`;
  return null; // e.g. "@handle"; it stays in the body
}

async function writeInbox(app, live) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return { ok: false, reason: 'supabase-unconfigured' };
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/inbox_items`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'Content-Profile': 'command',
        Prefer: 'return=representation'
      },
      body: JSON.stringify({
        title: inboxTitle(app, live),
        url: linkUrl(app.link),
        body: inboxBody(app),
        source: 'api',
        status: 'needs_triage'
      })
    });
    if (!res.ok) {
      console.error('[apply] inbox insert failed', res.status, (await res.text()).slice(0, 200));
      return { ok: false, reason: `inbox-${res.status}` };
    }
    const rows = await res.json().catch(() => []);
    return { ok: true, id: rows && rows[0] && rows[0].id };
  } catch (err) {
    console.error('[apply] inbox insert threw', err && err.message);
    return { ok: false, reason: 'inbox-network' };
  }
}

function opsEmailHtml(app) {
  const row = (k, v) => `<tr><td style="padding:4px 12px 4px 0;color:#6B7280;font-size:13px;vertical-align:top;">${escapeHtml(k)}</td><td style="padding:4px 0;font-size:14px;color:#111827;">${escapeHtml(v)}</td></tr>`;
  return `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,sans-serif;max-width:640px;margin:0 auto;padding:24px;color:#111827;">
      <p style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#B45309;margin:0 0 12px;">New website application</p>
      <h1 style="font-size:22px;margin:0 0 20px;">${escapeHtml(app.business)} &middot; ${escapeHtml(app.location)}</h1>
      <table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin-bottom:20px;">
        ${row('Name', app.name)}${row('Email', app.email)}${row('Phone', app.phone || '-')}
        ${row('Type', ORG_TYPES[app.orgType])}${row('Link', app.link || '-')}
        ${row('Wants', app.needs.map((n) => NEEDS[n]).join(', ') || '-')}
        ${row('Budget', BUDGETS[app.budget])}${row('Timeline', TIMELINES[app.timeline])}
        ${row('Heard via', app.heard ? HEARD[app.heard] : '-')}
      </table>
      <div style="background:#FBF8F1;border:1px solid #FEF3C7;border-radius:12px;padding:16px 20px;">
        <p style="font-size:15px;line-height:1.65;margin:0;white-space:pre-wrap;">${escapeHtml(app.story)}</p>
        ${app.note ? `<p style="font-size:14px;line-height:1.6;margin:12px 0 0;white-space:pre-wrap;color:#4B5563;">${escapeHtml(app.note)}</p>` : ''}
      </div>
      <p style="font-size:13px;color:#6B7280;margin-top:20px;">It is in the Command Center inbox (needs triage). Replying to this email reaches the applicant.</p>
    </div>`;
}

function json(statusCode, body) {
  return { statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) };
}

function thanksRedirect() {
  return { statusCode: 303, headers: { Location: '/apply/thanks/', 'Cache-Control': 'no-store' }, body: '' };
}

function plainPage(statusCode, title, items) {
  const list = items.map((m) => `<li>${escapeHtml(m)}</li>`).join('');
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)} · HAND Protocol</title>
<style>body{font:17px/1.6 Inter,system-ui,sans-serif;color:#1c1917;background:#fbf8f1;margin:0;padding:40px 20px}main{max-width:560px;margin:0 auto}h1{font-size:1.6rem;letter-spacing:-0.02em}li{margin:6px 0}a{color:#b45309}</style></head>
<body><main><h1>${escapeHtml(title)}</h1><ul>${list}</ul><p><a href="javascript:history.back()">Go back to your answers</a> (they should still be there), or email <a href="mailto:hand@handprotocol.org">hand@handprotocol.org</a>.</p></main></body></html>`;
  return { statusCode, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }, body: html };
}

function fail(plain, statusCode, message, extra) {
  if (plain) return plainPage(statusCode, 'That did not go through', [message]);
  return json(statusCode, { error: message, ...(extra || {}) });
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });

  let parsed;
  try {
    parsed = parseBody(event);
  } catch (err) {
    return json(400, { error: 'Invalid request' });
  }
  const { data, plain } = parsed;
  const ok = () => (plain ? thanksRedirect() : json(200, { status: 'received' }));

  // Honeypot, and a form finished faster than a person can type: fake success
  // so a bot learns nothing.
  if (data.hp_note && String(data.hp_note).trim()) return ok();
  const started = Number(data.started_at);
  if (Number.isFinite(started) && started > 0 && Date.now() - started < MIN_FILL_MS) return ok();

  const result = validate(data);
  if (result.errors) {
    if (plain) return plainPage(422, 'A few answers need a look', result.errors.map((e) => e.message));
    return json(422, { errors: result.errors });
  }
  const app = result.app;

  const ipLimit = await take('apply:ip', hashKey(`ip:${clientIp(event)}`), HOUR, IP_LIMIT);
  if (ipLimit.ok && !ipLimit.allowed) {
    return fail(plain, 429, 'Too many applications from here in the last hour. Please email hand@handprotocol.org.');
  }
  const cap = Number.parseInt(process.env.APPLY_HOURLY_CAP || '', 10);
  const siteLimit = await take('apply:site', 'site', HOUR, Number.isFinite(cap) && cap > 0 ? cap : 30);
  if (siteLimit.ok && !siteLimit.allowed) {
    return fail(plain, 429, 'We are getting a lot of applications right now. Please try again in an hour.');
  }

  const live = isLiveHost(event);

  // Same email twice in a day: say thanks, do nothing (double-click, re-submit).
  const dup = await take('apply:email', hashKey(`email:${app.email}:${live ? 'live' : 'preview'}`), DAY, 1);
  if (dup.ok && !dup.allowed) return plain ? thanksRedirect() : json(200, { status: 'already_received' });

  const inbox = await writeInbox(app, live);

  let pinged = { ok: false, reason: 'preview' };
  let emailed = { ok: false, reason: 'preview' };
  if (live) {
    pinged = await notify('alerts', {
      title: 'New website application',
      lines: [
        `${escapeHtml(app.business)} (${escapeHtml(ORG_TYPES[app.orgType])}), ${escapeHtml(app.location)}`,
        `Budget: ${escapeHtml(BUDGETS[app.budget])} · ${escapeHtml(TIMELINES[app.timeline])}`,
        inbox.ok ? 'In the Command Center inbox.' : 'Inbox write FAILED: details are in the ops email.'
      ]
    });
    emailed = await sendEmail({
      subject: `[Website application] ${app.business} · ${BUDGETS[app.budget]}`,
      html: opsEmailHtml(app),
      text: inboxBody(app),
      replyTo: app.email
    });
  }

  if (!inbox.ok && !pinged.ok && !emailed.ok) {
    console.error('[apply] nothing recorded', { inbox: inbox.reason, telegram: pinged.reason, email: emailed.reason });
    return fail(plain, 502, 'We could not save your application. Please email hand@handprotocol.org and we will take it from there.');
  }
  return ok();
};

// Exposed for tests.
exports._internal = { validate, isLiveHost, inboxBody, inboxTitle, linkUrl, parseBody };
