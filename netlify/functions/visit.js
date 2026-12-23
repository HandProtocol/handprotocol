// Page-visit beacon receiver. The client (web/assets/visit-beacon.js) fires a
// navigator.sendBeacon POST once per browser session per high-value page; this
// function validates the path against an allowlist, filters obvious crawlers,
// persists the visit to command.public_visits, and posts a one-line note into
// the Telegram Activity topic. Mystic Hearts and Three Hands Healing ping here too, from their
// own addresses (SITES below; their page scripts are mystichearts/public/assets/visit.js and the
// end of clients/3handshealing/public/assets/site.js).
//
// Best-effort and non-blocking: the beacon is fire-and-forget, so we always
// 204 quickly and never surface errors to the visitor.
//
// Env vars (Netlify dashboard, Site settings, Environment):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY                persist the visit
//   TELEGRAM_BOT_TOKEN, FORUM_GROUP_ID, ACTIVITY_TOPIC_ID  optional ping

const { notify, escapeHtml } = require('./_telegram.js');

const ALLOWED_PATHS = new Set([
  '/',
  '/donate-crypto/',
  '/deck/',
  '/governance/',
  '/sovereign-reciprocates/',
  '/p/',
  '/p/2/',
]);

const PAGE_LABELS = {
  '/': 'Foundation campaign',
  '/donate-crypto/': 'Crypto donation',
  '/deck/': 'Pitch deck',
  '/governance/': 'Governance',
  '/sovereign-reciprocates/': 'Sovereign Reciprocates',
  '/p/': 'Projects (proposal)',
  '/p/2/': 'Projects (proposal 2)',
};

// HAND Academy (koH 2026-12-12: "make sure the alert system of visits to learn is deployed"): the
// course home and each lesson folder. Its visitors are anonymous (its terms): no IP or
// browser line goes to Telegram, and the browser line is not stored.
// The pages moved from /learn/ to /academy/ in December 2026. A visit is stored under the first
// address (storedPath), so a page's count runs on over the move.
const LEARN_RE = /^\/(?:academy|learn)\/(?:[a-z0-9-]{1,40}\/){0,2}$/;
const isLearn = (path) => LEARN_RE.test(path) && !/^\/(?:academy|learn)\/coach\//.test(path);
const storedPath = (path) => path.replace(/^\/academy\//, '/learn/');
const lessonOf = (path) => path.split('/').slice(2).filter(Boolean).join('/');
// A private link carries its token in the query (/academy/join/?i=...), and the page opened after it
// names that link as where the reader came from: our own pages are kept without query or fragment.
const refOf = (raw) => {
  const ref = clip(raw, 400);
  return /^https?:\/\/[^/?#]+\/(?:academy|learn)(?:[/?#]|$)/i.test(ref) ? ref.split(/[?#]/)[0] : ref;
};
const allowed = (path) => ALLOWED_PATHS.has(path) || isLearn(path);
const labelOf = (path) => PAGE_LABELS[path] || (isLearn(path) ? `HAND Academy · ${lessonOf(path) || 'home'}` : path);

// Sites HAND looks after that ping here too (koH 2026-12-18: visitor notices for Mystic Hearts
// and Three Hands Healing). Their visitors are anonymous, as on HAND Academy: no IP or browser
// line goes to Telegram, and the browser line is not stored. A ping counts only when the
// browser says it came from the site's own address, and never for a team or sign-in page.
const SITES = {
  mystichearts: { name: 'Mystic Hearts', host: 'mysticheartshealing.com' },
  '3handshealing': { name: 'Three Hands Healing', host: '3handshealing.com' },
};
const SITE_PATH_RE = /^\/(?:[a-z0-9-]{1,40}\/){0,3}$/;
const SITE_PRIVATE_RE = /^\/(?:todo|admin|booking|review|api)\//;
const siteAllowed = (path) => SITE_PATH_RE.test(path) && !SITE_PRIVATE_RE.test(path);
function siteOf(name, headers) {
  const site = Object.prototype.hasOwnProperty.call(SITES, name) ? SITES[name] : null;
  if (!site) return null;
  const origin = String((headers || {}).origin || '').toLowerCase();
  return origin === `https://${site.host}` || origin === `https://www.${site.host}` ? site : null;
}
// A page of the same site is not where the visitor came from.
const outsideRef = (raw, host) => {
  const ref = clip(raw, 400);
  return new RegExp(`^https?://(?:www\\.)?${host.replace(/\./g, '\\.')}(?:[/?#]|$)`, 'i').test(ref) ? '' : ref;
};

const { BOT_RE } = require('./_bots.js');

function noContent() {
  return {
    statusCode: 204,
    headers: corsHeaders(),
    body: '',
  };
}

function corsHeaders() {
  return {
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

function clip(input, max) {
  const value = String(input || '').trim();
  return value.length > max ? value.slice(0, max) : value;
}

function normalizePath(raw) {
  let p = String(raw || '').trim();
  if (!p.startsWith('/')) return '';
  p = p.split('?')[0].split('#')[0];
  if (p === '/foundation-campaign' || p === '/foundation-campaign/') return '/';
  if (!p.endsWith('/')) p += '/';
  return p;
}

function decodeGeo(header) {
  if (!header) return { city: '', country: '' };
  try {
    const geo = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
    return {
      city: geo.city || '',
      country: (geo.country && (geo.country.name || geo.country.code)) || '',
    };
  } catch (_) {
    return { city: '', country: '' };
  }
}

async function persistVisit(row) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return;

  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/public_visits`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'Content-Profile': 'command',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify(row),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.error('visit insert failed', { status: res.status, detail: detail.slice(0, 300) });
    }
  } catch (err) {
    console.error('visit insert error', err);
  }
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return noContent();
  if (event.httpMethod !== 'POST') return noContent();

  const headers = event.headers || {};
  const ua = headers['user-agent'] || '';
  if (BOT_RE.test(ua)) return noContent();

  let body;
  try {
    // the other sites post from another address, as plain text so the browser asks no leave first
    const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body;
    body = JSON.parse(raw || '{}');
  } catch (_) {
    return noContent();
  }
  if (!body || typeof body !== 'object') return noContent();

  const named = typeof body.site === 'string' && body.site !== '';
  const site = named ? siteOf(body.site, headers) : null;
  if (named && !site) return noContent();

  const path = normalizePath(body.path);
  if (site ? !siteAllowed(path) : !allowed(path)) return noContent();
  // anonymous: no IP or browser line in the alert, no browser line stored
  const learn = Boolean(site) || isLearn(path);
  const label = site ? `${site.name} · ${path === '/' ? 'home' : path.slice(1, -1)}` : labelOf(path);
  const shown = site ? `${site.host}${path}` : path;

  const { city, country } = decodeGeo(headers['x-nf-geo']);
  const ip = headers['x-nf-client-connection-ip'] || headers['x-forwarded-for'] || '';
  const ref = site ? outsideRef(body.ref, site.host) : refOf(body.ref);

  await persistVisit({
    page_path: site ? shown : learn ? storedPath(path) : path,
    page_label: label,
    page_title: clip(body.title, 180) || null,
    referrer: ref || null,
    country: country || null,
    city: city || null,
    ua: learn ? null : clip(ua, 240) || null,
  });

  try {
    await notify('activity', {
      title: `👀 Visit · ${escapeHtml(label)}`,
      lines: [
        `<code>${escapeHtml(shown)}</code>`,
        city || country ? `📍 ${escapeHtml([city, country].filter(Boolean).join(', '))}` : '',
        ref ? `↩ ${escapeHtml(ref)}` : '',
        ip && !learn ? `<i>${escapeHtml(String(ip).split(',')[0].trim())}</i>` : '',
        ua && !learn ? `<i>${escapeHtml(ua.slice(0, 160))}</i>` : '',
      ].filter(Boolean),
    });
  } catch (_) {
    // Telegram is optional; never block the beacon.
  }

  return noContent();
};
