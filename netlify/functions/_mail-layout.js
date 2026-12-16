// The one layout of our booking and account mail. Pure: blocks in, { html, text } out.
// A panel in the sender's own color holds the one fact that matters (a time, a name, a few
// words). Under it: what it means, one button, then quiet facts, then why this mail came.
//
//   lookOf(colors)   colors that can be read: each one that carries words is checked against
//                    what it lies on (4.5 to 1), and one that fails gives way to one that passes
//   renderMail(m)    { html, text }
//   mailTo, telTo    links from an address or a number
//
// This is clients/_template/netlify/functions/lib/mail-layout.mjs with a CommonJS ending;
// netlify/tests/mail-layout.test.mjs holds the two together. Change both.

const MIN_CONTRAST = 4.5;
const CARD = '#ffffff', INK = '#1a1f1d', SOFT = '#5c6460', LINE = '#e4e7e3', QUOTE = '#f5f6f4', OUTLINE = '#7f8a84';
const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const SERIF = "Georgia,'Times New Roman',serif";
const NEUTRAL = Object.freeze({ page: '#f1f3ef', panel: '#23463c', panelInk: '#ffffff', panelSoft: '#c6d8d0', button: '#23463c', buttonInk: '#ffffff', link: '#23594a', face: 'sans', logo: '', logoWidth: 150 });

const hex = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : '');
const channels = (c) => [1, 3, 5].map((at) => Number.parseInt(c.slice(at, at + 2), 16));
const mix = (top, bottom, share) => `#${channels(top).map((v, at) => Math.round(v * share + channels(bottom)[at] * (1 - share)).toString(16).padStart(2, '0')).join('')}`;
function luminance(c) {
  const [r, g, b] = channels(c).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const reads = (ink, ground) => Boolean(ink && ground) && contrast(ink, ground) >= MIN_CONTRAST;
const firstThat = (list, ok) => list.map(hex).find((c) => c && ok(c));

// want: { page, panel, panelInk, panelSoft, button, buttonInk, link, face: 'sans'|'serif', logo, logoWidth }
// No usable panel means the whole neutral look: half of one look and half of another is neither.
function lookOf(want = {}) {
  const panel = hex(want.panel);
  const panelInk = panel && firstThat([want.panelInk, '#ffffff', INK], (c) => reads(c, panel));
  if (!panelInk) return NEUTRAL;
  const panelSoft = firstThat([want.panelSoft, mix(panelInk, panel, 0.78), panelInk], (c) => reads(c, panel));
  const button = firstThat([want.button, panel], (g) => [want.buttonInk, '#ffffff', INK].some((c) => reads(hex(c), g)));
  const buttonInk = firstThat([want.buttonInk, '#ffffff', INK], (c) => reads(c, button));
  const link = firstThat([want.link, button, panel, NEUTRAL.link], (c) => reads(c, CARD) && reads(c, QUOTE));
  const page = firstThat([want.page, mix(panel, '#ffffff', 0.07), NEUTRAL.page], (g) => reads(SOFT, g));
  // Mail programs show no SVG, so an SVG logo is left out and the name stands there instead.
  const logo = typeof want.logo === 'string' && /^https:\/\/[^\s<>"'`]+$/i.test(want.logo) && !/\.svgz?([?#]|$)/i.test(want.logo) ? want.logo : '';
  const logoWidth = Math.min(170, Math.max(60, Math.round(Number(want.logoWidth)) || NEUTRAL.logoWidth));
  return Object.freeze({ page, panel, panelInk, panelSoft, button, buttonInk, link, face: want.face === 'serif' ? 'serif' : 'sans', logo, logoWidth });
}

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const lines = (v) => esc(v).replace(/\n/g, '<br>');
const href = (url) => (typeof url === 'string' && /^(https?:\/\/|mailto:|tel:)[^\s<>"'`]+$/i.test(url) ? url : '');
// Links made from an address or a number somebody typed. '' when there is nothing to dial.
const mailTo = (address) => `mailto:${encodeURIComponent(String(address || '').trim()).replace(/%40/g, '@').replace(/%2B/gi, '+').replace(/'/g, '%27')}`;
const telTo = (phone) => { const digits = String(phone || '').replace(/[^\d+]/g, ''); return digits ? `tel:${digits}` : ''; };
const filled = (v) => String(v == null ? '' : v).trim() !== '';

// m, every block optional but name and hero:
//   lang, subject, look (lookOf), name (who it is from), preheader (the line beside the subject in an inbox)
//   status              one or two words at the top of the panel: "Confirmed"
//   over, hero, under   the line above, the one fact, the line below it; gone: it no longer holds (struck through)
//   was                 { label, text }: the time this one takes the place of
//   title, paras        a heading and paragraphs
//   quote               { text, who }: a person's own words; a long one goes under the buttons by itself
//   button, pair, second   { label, url }: the main button, or two side by side; a quiet link under them
//   items               [{ label, text }]: several things at once
//   facts               [[label, value, url?]]: an empty one is left out
//   note                [small lines]; why: why this mail came
function renderMail(m) {
  const b = m.look || NEUTRAL;
  const serif = b.face === 'serif';
  const face = serif ? SERIF : SANS;
  const heavy = serif ? 400 : 700;
  const table = (rows) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>`;
  const p = (inner, css = '') => `<p class="ink" style="margin:0;font:400 16px/1.55 ${SANS};color:${INK};${css}">${inner}</p>`;
  const soft = (inner, size = 14, css = '') => `<p class="soft" style="margin:0;font:400 ${size}px/1.55 ${SANS};color:${SOFT};${css}">${inner}</p>`;
  const link = (a) => `<a class="link" href="${esc(a.url)}" style="color:${b.link};text-decoration:underline">${esc(a.label)}</a>`;
  const btn = (a, main = true) => `<a class="${main ? 'btn' : 'btn2'}" href="${esc(a.url)}" style="display:block;padding:15px 12px;border-radius:10px;background:${main ? b.button : CARD};border:1px solid ${main ? b.button : OUTLINE};color:${main ? b.buttonInk : INK};font:600 17px/1.3 ${SANS};text-align:center;text-decoration:none">${esc(a.label)}</a>`;

  const hero = String(m.hero == null ? '' : m.hero);
  const [size, small] = hero.length <= 11 ? [46, 42] : hero.length <= 22 ? [32, 29] : [25, 23];
  const mark = b.logo
    ? `<img src="${esc(b.logo)}" width="${b.logoWidth}" alt="${esc(m.name)}" style="display:block;border:0;width:${b.logoWidth}px;max-width:100%;height:auto;color:${b.panelInk};font:${heavy} 17px/1.3 ${face}">`
    : `<span style="font:${heavy} 17px/1.3 ${face};color:${b.panelInk}">${esc(m.name)}</span>`;
  const panelLine = (text, px, top) => `<p style="margin:${top}px 0 0;font:400 ${px}px/1.4 ${SANS};color:${b.panelSoft}">${text}</p>`;
  const panel = `<tr><td class="x" style="padding:26px 36px 30px;background:${b.panel};border-radius:16px 16px 0 0">
${table(`<tr><td style="vertical-align:middle">${mark}</td>${filled(m.status) ? `<td align="right" style="vertical-align:middle;padding-left:12px;font:600 14px/1.3 ${SANS};color:${b.panelSoft}">${esc(m.status)}</td>` : ''}</tr>`)}
${filled(m.over) ? panelLine(esc(m.over), 18, 30) : '<div style="height:24px;line-height:24px;font-size:0">&nbsp;</div>'}
<h1 class="hero" style="margin:4px 0 0;font:${heavy} ${size}px/1.15 ${face};color:${b.panelInk};letter-spacing:${serif ? '-0.3px' : size === 46 ? '-1.2px' : '-0.4px'};word-break:break-word${m.gone ? ';text-decoration:line-through' : ''}">${esc(hero)}</h1>
${filled(m.under) ? panelLine(esc(m.under), 16, 8) : ''}${m.was && filled(m.was.text) ? panelLine(`${esc(m.was.label)} <s>${esc(m.was.text)}</s>`, 15, 10) : ''}
</td></tr>`;

  const paras = (m.paras || []).filter(filled);
  const pair = (m.pair || []).filter((a) => a && href(a.url));
  const button = pair.length !== 2 && m.button && href(m.button.url) ? m.button : pair.length === 1 ? pair[0] : null;
  const second = m.second && href(m.second.url) ? m.second : null;
  const items = (m.items || []).filter((i) => i && filled(i.label));
  const facts = (m.facts || []).filter((f) => f && filled(f[1]));
  const notes = (m.note || []).filter(filled);
  const quote = m.quote && filled(m.quote.text) ? m.quote : null;
  const quoteLast = quote && String(quote.text).length > 160;

  const body = [];
  const add = (inner, gap) => body.push(`<tr><td class="x" style="padding:${body.length ? gap : 28}px 36px 0">${inner}</td></tr>`);
  const addQuote = () => add(table(`<tr><td class="quote" style="padding:14px 18px;background:${QUOTE};border-radius:10px">${p(lines(quote.text), 'word-break:break-word')}${filled(quote.who) ? soft(esc(quote.who), 14, 'padding-top:6px') : ''}</td></tr>`), 18);
  if (filled(m.title)) add(`<h2 class="ink" style="margin:0;font:${serif ? 400 : 600} 21px/1.3 ${face};color:${INK}">${esc(m.title)}</h2>`, 0);
  paras.forEach((one, at) => add(p(lines(one)), at === 0 && filled(m.title) ? 8 : 12));
  if (quote && !quoteLast) addQuote();
  if (items.length) add(table(items.map((i) => `<tr><td class="line" style="padding:12px 0;border-top:1px solid ${LINE}">${p(esc(i.label), 'font-weight:600')}${filled(i.text) ? soft(lines(i.text), 15) : ''}</td></tr>`).join('')), 18);
  if (pair.length === 2) add(table(`<tr><td width="50%" style="padding-right:6px;vertical-align:top">${btn(pair[0])}</td><td width="50%" style="padding-left:6px;vertical-align:top">${btn(pair[1], false)}</td></tr>`), 22);
  else if (button) add(btn(button), 22);
  if (second) add(`<p class="soft" style="margin:0;font:400 15px/1.5 ${SANS};color:${SOFT};text-align:center">${link(second)}</p>`, 14);
  if (quoteLast) addQuote();
  if (facts.length) add(table(facts.map(([label, value, url]) => `<tr><td class="soft line" valign="top" width="34%" style="padding:12px 12px 12px 0;border-top:1px solid ${LINE};font:400 15px/1.45 ${SANS};color:${SOFT};word-break:break-word">${esc(label)}</td><td class="ink line" valign="top" style="padding:12px 0;border-top:1px solid ${LINE};font:400 15px/1.45 ${SANS};color:${INK};word-break:break-word;overflow-wrap:anywhere">${href(url) ? link({ url, label: value }) : lines(value)}</td></tr>`).join('')), 24);
  notes.forEach((one, at) => add(soft(lines(one)), at === 0 ? 16 : 8));

  const html = `<!doctype html><html lang="${m.lang === 'es' ? 'es' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${esc(m.subject)}</title>
<style>:root{color-scheme:light dark}@media (max-width:480px){.x{padding-left:22px!important;padding-right:22px!important}.wrap{padding:12px 8px 28px!important}.hero{font-size:${small}px!important}}
@media (prefers-color-scheme:dark){.page{background:#101312!important}.card{background:#1b1f1d!important}.ink{color:#eef1ef!important}.soft{color:#a9b2ad!important}.line{border-color:#303633!important}.quote{background:#252a28!important}.link{color:#9fd8c6!important}.btn{border-color:#7f8a84!important}.btn2{background:#1b1f1d!important;color:#eef1ef!important}}</style></head>
<body class="page" style="margin:0;padding:0;background:${b.page};-webkit-text-size-adjust:100%">${filled(m.preheader) ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(m.preheader)}</div>` : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="page" style="background:${b.page}"><tr><td align="center" class="wrap" style="padding:32px 16px 40px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;text-align:left">${panel}<tr><td class="card" style="background:${CARD};border-radius:0 0 16px 16px;padding-bottom:30px">${table(body.join(''))}</td></tr>
${filled(m.why) ? `<tr><td class="x soft" style="padding:18px 36px 0;font:400 13px/1.6 ${SANS};color:${SOFT};word-break:break-word">${lines(m.why)}</td></tr>` : ''}</table></td></tr></table></body></html>`;

  const act = (a) => `${a.label}: ${a.url}`;
  const text = [
    [m.status, [m.over, hero].filter(filled).join(', '), m.under, m.was && filled(m.was.text) ? `${m.was.label} ${m.was.text}` : ''],
    [m.title, paras[0]],
    ...paras.slice(1).map((one) => [one]),
    quote ? [`"${quote.text}"`, quote.who] : [],
    ...items.map((i) => [i.label, i.text]),
    [...(pair.length === 2 ? pair : button ? [button] : []), ...(second ? [second] : [])].map(act),
    facts.map(([label, value]) => `${label}: ${value}`),
    notes,
    [m.why],
  ].map((block) => block.filter(filled).join('\n')).filter(Boolean).join('\n\n') + '\n';
  return { html, text };
}

module.exports = { NEUTRAL, contrast, lookOf, mailTo, renderMail, telTo };
