// One pattern for the browsers a visit count leaves out: crawlers, link
// previews, headless browsers and uptime checks. visit.js, biz-visit.js and
// learn-beacon.js all use it, so the list lives here once.

const BOT_RE = /bot|crawler|spider|crawl|slurp|bingpreview|facebookexternalhit|embedly|quora|pinterest|vkshare|whatsapp|telegrambot|preview|headless|lighthouse|pingdom|monitor|uptime/i;

// headers: a Netlify event's headers (lower-case names).
const isBot = (headers) => BOT_RE.test(String((headers || {})['user-agent'] || ''));

module.exports = { BOT_RE, isBot };
