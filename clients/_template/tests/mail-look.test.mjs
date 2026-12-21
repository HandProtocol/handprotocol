// The shared mail layout on a client site (site.config.mjs email.look = 'panel'): the
// booking mails, the form mails, the sign-in mail, and the page "This works" opens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config, normalizeConfig, normalizeMailLook } from '../netlify/functions/lib/config.mjs';
import { ENGINE_DEFAULTS, SECTION_KEY, settingsFrom } from '../netlify/functions/lib/booking.mjs';
import { expectFor } from '../netlify/functions/lib/booking-form.mjs';
import { renderManagePage } from '../netlify/functions/lib/booking-page.mjs';
import { customerCancelledEmail, customerConfirmedEmail, customerDeclinedEmail, customerReceivedEmail, customerReminderEmail, ownerCancelledEmail, ownerNewRequestEmail } from '../netlify/functions/lib/booking-email.mjs';
import { loginEmailHtml } from '../netlify/functions/lib/email.mjs';
import { confirmationHtml, dayText, notificationHtml, notificationText, rows } from '../netlify/functions/lib/forms.mjs';

const THEME = { bg: '#07060b', ink: '#f4f1fb', 'ink-2': '#c9c2dd', accent: '#8b3dff', 'accent-deep': '#5a1fd6', 'on-accent': '#ffffff' };
const CARD = { theme: THEME, fonts: { display: "'Syne', system-ui, sans-serif" } };
config.mailLook = normalizeMailLook({ look: 'panel', address: '100 Example Street, Austin, TX', phone: '(512) 555-0199' }, CARD);

const SETTINGS = settingsFrom({ [SECTION_KEY]: ENGINE_DEFAULTS });
const INTAKE = [{ key: 'year', label: 'Year', label_es: 'Año', type: 'text', options: [] }];
const B = {
  id: 'b1', status: 'confirmed', service_key: 'brakes', service_label: 'Brakes <b>', starts_at: '2026-09-17T19:00:00Z', ends_at: '2026-09-17T20:00:00Z', tz: 'America/Chicago', window: '',
  name: 'Ana', phone: '(512) 555-0101', email: 'ana@example.com', lang: 'en', contact_pref: 'text', location_kind: 'at_owner', address: '', city: '', intake: { year: '2019' }, notes: 'The gate code is 4411', created_at: '2026-09-16T15:00:00Z',
};
const WINDOW = { ...B, window: 'Morning', starts_at: '2026-09-17T13:00:00Z', ends_at: '2026-09-17T17:00:00Z' };
const base = { manageUrl: 'https://s/m?t=x', bookUrl: 'https://s/#book', intake: INTAKE, settings: SETTINGS, canReply: true };
const hero = (m) => /<h1[^>]*>([^<]*)</.exec(m.html)[1];
const before = (html, a, b) => { assert.ok(html.includes(a), a); assert.ok(html.includes(b), b); assert.ok(html.indexOf(a) < html.indexOf(b), `${a} stands above ${b}`); };

test('no email.look: no look, so an older site keeps its card; an unknown look is refused', () => {
  const c = { slug: 'old-site', name: 'X', theme: { bg: '#000', ink: '#fff', accent: '#f00' } };
  assert.equal(normalizeConfig(c).mailLook, null);
  assert.equal(normalizeConfig({ ...c, email: { replyTo: 'a@b.co' } }).mailLook, null);
  assert.throws(() => normalizeConfig({ ...c, email: { look: 'fancy' } }), /email\.look/);
  assert.ok(normalizeConfig({ ...c, email: { look: 'panel' } }).mailLook.look.panel);
});

test('colors come from the theme: a dark ground is the panel, else the accent; own colors win; a serif display font carries over', () => {
  assert.equal(normalizeMailLook({ look: 'panel' }, CARD).look.panel, '#07060b');
  const light = normalizeMailLook({ look: 'panel' }, { theme: { bg: '#fffaf0', ink: '#222222', accent: '#14605d' }, fonts: { display: "'Cormorant', Georgia, serif" } }).look;
  assert.deepEqual([light.panel, light.page, light.face], ['#14605d', '#fffaf0', 'serif']);
  assert.equal(normalizeMailLook({ look: 'panel', colors: { panel: '#17120e' } }, CARD).look.panel, '#17120e');
});

test('confirmed: the time is the big fact, the button stands above the details, the notes are not mailed back', () => {
  const m = customerConfirmedEmail({ ...base, booking: B, expect: 'Bring the keys.', ics: 'BEGIN:VCALENDAR' });
  assert.equal(m.subject, 'Confirmed: Thursday, September 17 · 2:00 PM to 3:00 PM');
  assert.equal(hero(m), '2:00 PM');
  assert.match(m.html, /Thursday, September 17</);
  assert.match(m.html, /until 3:00 PM, Central Time/);
  before(m.html, '>See or change it<', '>Where<');
  assert.match(m.html, /href="https:\/\/www\.google\.com\/maps[^"]*Example%20Street/);
  assert.match(m.html, /Bring the keys\./);
  assert.match(m.html, /Just reply to this email/);
  assert.doesNotMatch(m.html + m.text, /4411|Brakes <b><|We reach you by/);
  assert.match(m.text, /See or change it: https:\/\/s\/m\?t=x/);
  assert.equal(m.attachments[0].filename, 'booking.ics');
  assert.doesNotMatch(customerConfirmedEmail({ ...base, canReply: false, booking: B }).html, /Just reply/);
});

test('a window shows its hours with its name under them; a customer visit shows their own address; remote shows none', () => {
  const m = customerConfirmedEmail({ ...base, booking: { ...WINDOW, location_kind: 'at_customer', address: '1 Main St', city: 'Kyle' } });
  assert.equal(hero(m), '8:00 AM to 12:00 PM');
  assert.match(m.html, />Morning</);
  assert.match(m.text, /Where: 1 Main St, Kyle/);
  assert.match(customerConfirmedEmail({ ...base, booking: { ...B, location_kind: 'remote' } }).text, /Where: By phone or online/);
});

test('a new time: This works beside Cancel it, the old time struck through, and a page that says it holds', () => {
  const m = customerConfirmedEmail({ ...base, booking: B, proposed: true, askedFor: 'Wednesday, September 16 · 1:00 PM to 2:00 PM' });
  before(m.html, '>This works<', '>Cancel it<');
  before(m.html, '>Cancel it<', '>Where<');
  assert.match(m.html, /href="https:\/\/s\/m\?t=x&amp;ok=1"[^>]*>This works</);
  assert.match(m.html, /You asked for <s>Wednesday, September 16/);
  const es = customerConfirmedEmail({ ...base, booking: { ...B, lang: 'es' }, proposed: true, askedFor: 'x' });
  assert.match(es.html, /<html lang="es">/);
  assert.match(es.html, />Me sirve</);
  const at = Date.parse('2026-09-16T00:00:00Z');
  const page = (b, now = at) => renderManagePage({ booking: b, token: 't', settings: SETTINGS, works: true, now });
  assert.match(page(B), /Good, see you then\. It is already confirmed/);
  assert.match(page(B), /value="cancel"/);
  assert.match(page({ ...B, lang: 'es' }), /Ya está confirmada/);
  for (const other of [page({ ...B, status: 'cancelled' }), page({ ...B, status: 'requested' }), page(B, Date.parse('2026-09-18T00:00:00Z')), renderManagePage({ booking: B, token: 't', settings: SETTINGS, now: at })]) assert.doesNotMatch(other, /see you then/);
});

test('received says it is not confirmed; declined and cancelled strike the time and give the reason as a message', () => {
  const r = customerReceivedEmail({ ...base, booking: { ...B, status: 'requested' }, confirmWithin: 'Within 2 hours.' });
  assert.match(r.html, /Not confirmed yet/);
  assert.match(r.html, /You asked for Thursday, September 17/);
  assert.match(r.text, /Within 2 hours\.[\s\S]*Year: 2019/);
  for (const m of [customerDeclinedEmail({ ...base, booking: B, reason: 'Out of town' }), customerCancelledEmail({ ...base, booking: B, reason: 'Out of town' })]) {
    assert.match(m.html, /line-through">2:00 PM</);
    assert.match(m.text, /"Out of town"\nMessage from /);
    assert.match(m.html, /href="https:\/\/s\/#book"[^>]*>Ask for another time</);
  }
  assert.doesNotMatch(customerCancelledEmail({ ...base, booking: B }).html, /Message from/);
});

test('reminders name the day by the calendar where the booking is, never a countdown', () => {
  const at = (now, lang = 'en') => customerReminderEmail({ ...base, booking: { ...B, lang }, now: new Date(now) }).text;
  assert.match(at('2026-09-17T16:00:00Z'), /Today, Thursday, September 17, 2:00 PM/);
  assert.match(at('2026-09-17T03:00:00Z'), /Tomorrow, Thursday, September 17/); // still the 16th in Austin
  assert.match(at('2026-09-16T19:00:00Z', 'es'), /Mañana, jueves, 17 de septiembre/);
  assert.doesNotMatch(at('2026-09-17T16:00:00Z'), /in \d+ hours?/i);
});

test('the owner: Confirm beside Decline above the details, tappable phone and email, their words quoted, the overlap said first', () => {
  const m = ownerNewRequestEmail({ ...base, booking: { ...WINDOW, lang: 'es' }, overlap: { requested: 1, confirmed: [{ name: 'Cal' }] }, links: { confirm: 'https://s/a?do=confirm', decline: 'https://s/a?do=decline', open: 'https://s/admin/#bookings' } });
  assert.match(m.html, /<html lang="en">/);
  before(m.html, '1 other person asked for this time', '>Confirm<');
  before(m.html, '>Confirm<', '>Decline<');
  before(m.html, '>Decline<', '>Phone<');
  assert.match(m.html, /href="tel:5125550101"/);
  assert.match(m.html, /href="mailto:ana@example\.com"/);
  assert.match(m.html, /The gate code is 4411/);
  assert.match(m.text, /Best way: text, in Spanish/);
  assert.match(ownerCancelledEmail({ ...base, booking: B, links: { open: 'https://s/admin/#bookings' } }).text, /This time is free again\./);
});

test('what to expect: the service has its own words, else the site setting, in the reader\'s language', () => {
  const booking = { services: [{ key: 'call', label: 'Call', expect: 'We call you.', expect_es: 'Te llamamos.' }, { key: 'visit', label: 'Visit' }] };
  const settings = { expect: { en: 'Site words.', es: 'Palabras del sitio.' } };
  assert.equal(expectFor({ service_key: 'call', lang: 'en' }, {}, settings, booking), 'We call you.');
  assert.equal(expectFor({ service_key: 'call', lang: 'es' }, {}, settings, booking), 'Te llamamos.');
  assert.equal(expectFor({ service_key: 'visit', lang: 'es' }, {}, settings, booking), 'Palabras del sitio.');
  assert.equal(expectFor({ service_key: 'gone', lang: 'en' }, {}, settings, booking), 'Site words.');
});

const FORM = { label: 'Private tour', fields: [{ key: 'name', label: 'Name' }, { key: 'date', label: 'Date' }, { key: 'phone', label: 'Phone' }], confirm: { subject: 'Hi {name}', body: 'Hi {name}, thanks.\n\nWe write back today.' }, panel: (d, { day, forOwner }) => ({ over: forOwner ? 'Private tour for' : 'You asked for', hero: day(d.date) }) };
const DATA = { name: 'Ana Rivera', email: 'ana@example.com', phone: '(512) 555-0101', date: '2026-12-18', message: 'See https://bad.example now\nplease' };

test('a date from a form reads as a day, in either look; anything else is left alone', () => {
  assert.equal(dayText('2026-12-18'), 'Friday, December 18, 2026');
  for (const odd of ['2026-02-31', '12/18/2026', '', null, 'x2026-12-18']) assert.equal(dayText(odd), '');
  assert.deepEqual(rows(FORM, DATA)[1], ['Date', 'Friday, December 18, 2026']);
});

test('forms: the owner gets a Reply button above the details; the visitor gets nothing back they typed but a first name', () => {
  const html = notificationHtml(FORM, DATA);
  before(html, '>Reply to Ana<', '>Phone<');
  assert.match(html, /href="tel:5125550101"/);
  assert.match(notificationText(FORM, DATA), /"See https:\/\/bad\.example now/);
  const mail = confirmationHtml(FORM, DATA, { canReply: true });
  assert.match(mail, /You asked for<[\s\S]*>Friday, December 18</);
  assert.match(mail, /Hi Ana, thanks\./);
  assert.match(mail, /href="tel:5125550199"[^>]*>Call us</);
  assert.doesNotMatch(mail, /Rivera|bad\.example|555-0101/);
});

test('the sign-in mail keeps its link, spelled out too', () => {
  const html = loginEmailHtml({ link: 'https://s/api/auth/verify?token=abc', name: 'Studio' });
  assert.match(html, /href="https:\/\/s\/api\/auth\/verify\?token=abc"[^>]*>Open my editor</);
  assert.equal(html.split('https://s/api/auth/verify?token=abc').length, 3);
});
