// The shared mail layout (netlify/functions/_mail-layout.js) and HAND's own mails in it.
// Nothing is sent: fake fetch only (helpers/fake-net.mjs).
// Run: node --test netlify/tests/mail-layout.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fakeNet, load } from './helpers/fake-net.mjs';

const root = new URL('../../', import.meta.url);
const read = (path) => fs.readFileSync(new URL(path, root), 'utf8');
const { contrast, lookOf, mailTo, renderMail, telTo } = load('_mail-layout');

let net;
beforeEach(() => { net = fakeNet(); });
afterEach(() => net.restore());
const post = (name, body) => load(name).handler({ httpMethod: 'POST', headers: { 'x-nf-client-connection-ip': '203.0.113.9' }, body: JSON.stringify(body) });

test('the client template and HAND carry the same layout', () => {
  const body = (source) => source.slice(source.indexOf('const MIN_CONTRAST')).replace(/\n(export|module\.exports =) \{/, '\nEND {');
  assert.equal(body(read('netlify/functions/_mail-layout.js')), body(read('clients/_template/netlify/functions/lib/mail-layout.mjs')));
});

test('lookOf: every pair that carries words reads at 4.5 to 1, whatever it is given', () => {
  const wants = [
    {}, { panel: 'red' }, { panel: '#ffffff', panelInk: '#ffffff', button: '#ffff00', buttonInk: '#ffffff', link: '#ffff00', page: '#000000' },
    { panel: '#e8311a', button: '#e8311a', buttonInk: '#ffffff' }, { panel: '#777777', panelSoft: '#888888' }, { panel: '#07060b', button: '#8b3dff', link: '#b48cff' },
  ];
  for (const want of wants) {
    const look = lookOf(want);
    for (const [ink, ground] of [[look.panelInk, look.panel], [look.panelSoft, look.panel], [look.buttonInk, look.button], [look.link, '#ffffff'], [look.link, '#f5f6f4'], ['#5c6460', look.page]]) {
      assert.ok(contrast(ink, ground) >= 4.5, `${ink} on ${ground} for ${JSON.stringify(want)}`);
    }
  }
  assert.equal(lookOf({ panel: '#07060b', logo: 'https://example.com/logo.svg?v=1' }).logo, '', 'mail programs show no SVG');
});

test('renderMail: escapes everything, refuses odd links, sets the language, says the same in text', () => {
  const m = renderMail({
    lang: 'es', subject: '<s>', name: 'A & B', status: 'Confirmada', over: 'jueves', hero: '<b>2:00 PM</b>', title: 'T', paras: ['one\ntwo'],
    button: { label: 'Ver', url: 'https://example.com/?a=1&b="x"' }, second: { label: 'No', url: 'javascript:alert(1)' },
    quote: { text: '<script>', who: 'Ana' }, facts: [['Dónde', 'Calle 1'], ['Vacío', ''], ['Tel', '555', 'tel:555']], why: 'Porque sí.',
  });
  assert.match(m.html, /^<!doctype html><html lang="es">/);
  assert.doesNotMatch(m.html, /<script>|<b>2|javascript:|Vacío|\?a=1/);
  assert.match(m.html, /&lt;script&gt;/);
  assert.match(m.html, /href="tel:555"/);
  assert.equal(m.text.split('\n\n')[0], 'Confirmada\njueves, <b>2:00 PM</b>');
  assert.match(m.text, /Dónde: Calle 1/);
  assert.doesNotMatch(m.text, /Vacío|javascript/);
});

test('mailTo and telTo make links the layout takes, and nothing more', () => {
  assert.equal(mailTo("o'brien+x@mail.example.org"), 'mailto:o%27brien+x@mail.example.org');
  assert.equal(mailTo('a?bcc=b@example.com'), 'mailto:a%3Fbcc%3Db@example.com');
  assert.equal(telTo('(512) 555-0101'), 'tel:5125550101');
  assert.equal(telTo('none'), '');
});

test('the intake notice has a text part with everything the HTML part says, and no raw codes', async () => {
  const res = await post('intake', {
    variant: 'business', name: 'Ana Lopez', email: 'ana@example.com', location: 'Austin, TX', role: 'Baker',
    story: 'We run a bakery <co-op> on the east side.\nWe want a site.', signals: ['website', 'llc'], variant_fields: { llc_status: 'not_formed' },
  });
  assert.equal(res.statusCode, 200);
  const notice = net.sent.find((m) => /Reciprocate intake/.test(m.subject));
  for (const part of [notice.text, notice.html]) {
    for (const said of ['Ana Lopez', 'ana@example.com', 'Austin, TX', 'Baker', 'We want a site.', 'Website, LLC formation', 'not formed', 'Reply within 5 business days']) assert.ok(part.includes(said), said);
    assert.doesNotMatch(part, /llc_status|not_formed/);
  }
  assert.match(notice.text, /<co-op>/);
  assert.doesNotMatch(notice.html, /<co-op>/);
  assert.match(notice.html, /href="mailto:ana@example.com"[^>]*>Reply to Ana</);
});

test("receipts: the button stands above the small print, and the text part is the one it was", async (t) => {
  // the list's contact is the one call the fake network does not know
  const fake = globalThis.fetch;
  globalThis.fetch = (url, init) => (/\/audiences\//.test(url) ? Promise.resolve({ ok: true, status: 200, json: async () => ({ id: 'c' }) }) : fake(url, init));
  process.env.RESEND_AUDIENCE_ID = 'aud';
  t.after(() => { delete process.env.RESEND_AUDIENCE_ID; });
  await post('subscribe', { email: 'ana@example.com', name: 'Ana', audience: 'curious' });
  const receipt = net.sent.find((m) => m.to === 'ana@example.com');
  assert.match(receipt.text, /^Hi Ana,\n\nThanks for joining the HAND Protocol list\./);
  assert.ok(receipt.html.indexOf('Start the free course') < receipt.html.indexOf('Reply to this email any time'));
  assert.ok(receipt.html.indexOf('Reply to this email any time') < receipt.html.indexOf('You got this because'));
  const ops = net.sent.find((m) => /New mailing-list signup/.test(m.subject));
  assert.match(ops.html, /Reply to Ana</);
});

test("a yuhm notice carries its news in the subject; any other page's note keeps the page", async () => {
  await post('feedback', { source: 'yuhm Alert', title: 'FOOD IS HERE · Dove Springs', path: '/app/', text: 'Tacos\n\nAt the park' });
  await post('feedback', { source: 'yuhm', title: 'yuhm Coordination', path: '/app/', text: 'The map is hard to read' });
  assert.equal(net.sent[0].subject, 'FOOD IS HERE · Dove Springs');
  assert.match(net.sent[0].text, /^Tacos\n\nAt the park/);
  assert.doesNotMatch(net.sent[0].text + net.sent[0].html, /anon/);
  assert.equal(net.sent[1].subject, '🪶 Feedback · yuhm · /app/');
});
