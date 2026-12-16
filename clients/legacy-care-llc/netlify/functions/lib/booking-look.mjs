// The booking mails in the shared layout (lib/mail-layout.mjs), for a site with
// `email: { look: 'panel' }` in site.config.mjs. Each function answers { html, text };
// the subject, the .ics and who gets it stay in lib/booking-email.mjs.
//
// The time is the big fact, one button stands above the details, and a customer is never
// mailed back the notes they typed. A link only opens a page: the tap on that page acts.

import { BOOKING, config, siteName } from './config.mjs';
import { fmtDayLong, fmtTime, zonedParts } from './booking.mjs';
import { mailTo, renderMail, telTo } from './mail-layout.mjs';

const W = {
  en: {
    until: (time, zone) => `until ${time}${zone ? `, ${zone}` : ''}`, to: 'to', where: 'Where', remote: 'By phone or online', today: 'Today', tomorrow: 'Tomorrow',
    received: 'Not confirmed yet', asked: (day) => `You asked for ${day}`, confirmed: 'Confirmed', proposed: 'New time', reminder: 'Reminder', declined: 'Not available', cancelled: 'Cancelled',
    received_body: (n) => `Hi ${n}, we got your request. Nothing is booked yet: you will hear from us to confirm.`,
    confirmed_body: (n) => `Hi ${n}, your booking is set. A calendar file is attached.`,
    proposed_body: (n) => `Hi ${n}, the time you asked for does not work, so here is the closest one. It is yours unless you cancel it.`,
    asked_for: 'You asked for', works: 'This works', cancel: 'Cancel it', another: 'Ask for another time',
    declined_body: (n) => `Hi ${n}, sorry: we could not confirm your request.`,
    cancelled_body: (n) => `Hi ${n}, this booking is cancelled. Book again any time.`,
    reminder_body: (n) => `Hi ${n}, see you soon.`,
    change: 'See or change it', expect: 'What to expect', message: (site) => `Message from ${site}`, reply: 'Questions? Just reply to this email.',
    why: (site) => `You get this because you booked with ${site}.`, why_asked: (site) => `You get this because you asked ${site} for a time.`,
  },
  es: {
    until: (time, zone) => `hasta las ${time}${zone ? `, ${zone}` : ''}`, to: 'a', where: 'Dónde', remote: 'Por teléfono o en línea', today: 'Hoy', tomorrow: 'Mañana',
    received: 'Sin confirmar', asked: (day) => `Pediste el ${day}`, confirmed: 'Confirmada', proposed: 'Nueva hora', reminder: 'Recordatorio', declined: 'No disponible', cancelled: 'Cancelada',
    received_body: (n) => `Hola ${n}, recibimos tu solicitud. Todavía no está reservado: te avisamos para confirmar.`,
    confirmed_body: (n) => `Hola ${n}, tu reserva está lista. Va un archivo de calendario.`,
    proposed_body: (n) => `Hola ${n}, la hora que pediste no es posible, así que va la más cercana. Es tuya a menos que la canceles.`,
    asked_for: 'Pediste', works: 'Me sirve', cancel: 'Cancelarla', another: 'Pedir otra hora',
    declined_body: (n) => `Hola ${n}, lo sentimos: no pudimos confirmar tu solicitud.`,
    cancelled_body: (n) => `Hola ${n}, esta reserva quedó cancelada. Puedes reservar de nuevo cuando quieras.`,
    reminder_body: (n) => `Hola ${n}, nos vemos pronto.`,
    change: 'Ver o cambiar la cita', expect: 'Qué esperar', message: (site) => `Mensaje de ${site}`, reply: '¿Preguntas? Responde a este correo.',
    why: (site) => `Recibes este correo porque reservaste con ${site}.`, why_asked: (site) => `Recibes este correo porque le pediste una hora a ${site}.`,
  },
};
const langOf = (b) => (b.lang === 'es' ? 'es' : 'en');
const upperFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const mapUrl = (address) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address).replace(/'/g, '%27')}`;

function zoneName(iso, tz, lang) {
  const part = new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { timeZone: tz, timeZoneName: 'longGeneric' }).formatToParts(new Date(iso)).find((p) => p.type === 'timeZoneName');
  return part ? part.value : '';
}

// The panel: the day over the time. A window ("Morning") shows its hours, with its name under them.
function panel(b, lang, windowLabel) {
  const w = W[lang];
  const tz = b.tz || (BOOKING && BOOKING.tz) || 'America/Chicago';
  const from = fmtTime(b.starts_at, tz, lang), until = fmtTime(b.ends_at, tz, lang);
  return {
    day: fmtDayLong(b.starts_at, tz, lang), tz,
    ...(windowLabel ? { hero: `${from} ${w.to} ${until}`, under: windowLabel } : { hero: from, under: w.until(until, zoneName(b.starts_at, tz, lang)) }),
  };
}

// Where it happens, by kind: the customer's own address, the business's (email.address), or neither.
function whereFact(b, lang) {
  const kind = b.location_kind || (BOOKING && BOOKING.location.kind) || '';
  const own = [b.address, b.city].filter(Boolean).join(', ');
  if (kind === 'remote') return [W[lang].where, W[lang].remote];
  if (kind === 'at_owner' && config.mailLook.address) return [W[lang].where, config.mailLook.address, mapUrl(config.mailLook.address)];
  return [W[lang].where, own];
}

// The foot: why it came, then the business's own address, phone and site when set.
function foot(why) {
  const { address, phone } = config.mailLook;
  return [why, [siteName(), address, phone.replace(/ /g, '\u00a0'), config.productionUrl.replace(/^https?:\/\//, '')].filter(Boolean).join(' · ')].join('\n');
}

const mail = (m) => renderMail({ look: config.mailLook.look, name: siteName(), preheader: [m.over, m.hero, m.title].filter(Boolean).join(', '), ...m });

// kind: received | confirmed | proposed | declined | cancelled | reminder
// c: { b, subject, windowLabel, manageUrl, bookUrl, intakeRows, confirmWithin, expect, askedFor, reason, canReply, now }
export function customerLook(kind, c) {
  const { b } = c;
  const lang = langOf(b), w = W[lang], site = siteName();
  const at = panel(b, lang, c.windowLabel);
  const change = { label: w.change, url: c.manageUrl };
  const closed = kind === 'declined' || kind === 'cancelled';
  const base = {
    lang, subject: c.subject, status: w[kind], over: upperFirst(at.day), hero: at.hero, under: at.under, title: b.service_label,
    paras: [w[`${kind}_body`](b.name)], note: [c.canReply ? w.reply : ''], why: foot(kind === 'received' || kind === 'declined' ? w.why_asked(site) : w.why(site)),
  };
  if (closed) {
    const reason = String(c.reason || '').trim();
    return mail({ ...base, gone: true, under: '', quote: reason ? { text: reason, who: w.message(site) } : null, button: { label: w.another, url: c.bookUrl } });
  }
  if (kind === 'received') return mail({ ...base, over: w.asked(at.day), paras: [...base.paras, c.confirmWithin], button: change, facts: [whereFact(b, lang), ...(c.intakeRows || [])] });
  const held = { ...base, facts: [whereFact(b, lang), [w.expect, c.expect]] };
  if (kind === 'proposed') {
    return mail({
      ...held, was: c.askedFor ? { label: w.asked_for, text: c.askedFor } : null,
      pair: [{ label: w.works, url: `${c.manageUrl}${c.manageUrl.includes('?') ? '&' : '?'}ok=1` }, { label: w.cancel, url: c.manageUrl }],
      second: { label: w.another, url: c.manageUrl },
    });
  }
  if (kind === 'reminder') {
    const days = Math.round((Date.parse(zonedParts(new Date(b.starts_at), at.tz).date) - Date.parse(zonedParts(c.now || new Date(), at.tz).date)) / 86400000);
    const near = days === 0 ? w.today : days === 1 ? w.tomorrow : '';
    return mail({ ...held, over: near ? `${near}, ${at.day}` : base.over, button: change });
  }
  return mail({ ...held, button: change });
}

// The owner's two mails, in English like the editor. new: Confirm and Decline side by side.
// c: { b, subject, windowLabel, links, intakeRows, emailed, warnings }; emailed: their address works
export function ownerLook(kind, c) {
  const { b, links } = c;
  const at = panel(b, 'en', c.windowLabel);
  const own = [b.address, b.city].filter(Boolean).join(', ');
  const base = {
    subject: c.subject, over: at.day, hero: at.hero, under: at.under, why: `You get this because you take bookings for ${siteName()}.`,
    facts: [
      ['Phone', b.phone, telTo(b.phone)],
      ['Email', b.email, b.email ? mailTo(b.email) : ''],
      ['Best way', [b.contact_pref, b.lang === 'es' ? 'in Spanish' : ''].filter(Boolean).join(', ')],
      ['Where', own, own ? mapUrl(own) : ''],
      ...(c.intakeRows || []),
    ],
  };
  if (kind === 'owner_cancelled') return mail({ ...base, status: 'Cancelled', gone: true, under: '', title: `${b.name} cancelled: ${b.service_label}`, paras: ['This time is free again.'], button: { label: 'Open in the editor', url: links.open } });
  return mail({
    ...base, status: 'New request', title: `${b.name} asks for ${b.service_label}`, paras: [...c.warnings, c.emailed ? `${b.name} is emailed either way.` : `${b.name} left no email that works: you tell them.`],
    quote: b.notes ? { text: b.notes, who: `${b.name}, on the form` } : null,
    pair: [{ label: 'Confirm', url: links.confirm }, { label: 'Decline', url: links.decline }], second: { label: 'Open in the editor', url: links.open },
    note: ['Each button opens a page where one more tap does it.', c.emailed ? 'Reply to this email to answer them directly.' : ''],
  });
}
