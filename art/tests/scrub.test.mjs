import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrubLine, scrubText, stripBlockComments, pickCode, isUnwritten, setDenyWords } from '../scripts/scrub.mjs';

const F = 'web';
const keeps = (line, expected = line.trim()) => assert.equal(scrubLine(line, F), expected, line);
const drops = line => assert.equal(scrubLine(line, F), null, line);

test('keeps ordinary code lines, trimmed', () => {
  keeps('  const total = items.reduce((s, x) => s + x, 0);');
  keeps('function renderCard(item) {');
  keeps('.card__title { margin: 0 0 4px; }');
  keeps('return json(200, { ok: true });');
});

test('drops comment lines of every style', () => {
  drops('// const x = compute(y);');
  drops('/* const x = compute(y); */');
  drops(' * @param {string} name the name = value');
  drops('# x = compute(y) in python');
  drops('-- select count(*) from items;');
  drops('<!-- <div class="x"></div> -->');
  drops('const x = compute(y); */');
});

test('keeps CSS selectors and custom properties that look like comment markers', () => {
  keeps('#main { display: grid; }');
  keeps('--bg-raised: oklch(0.19 0.006 75);');
  keeps('*{box-sizing:border-box;min-width:0}');
});

test('strips trailing comments', () => {
  keeps('const step = 0.01; // fine tune this later', 'const step = 0.01;');
  keeps('x = compute(y)  # the slow part', 'x = compute(y)');
});

test('drops lines inside block comments', () => {
  const text = 'const a = make(1);\n/*\nconst hidden = make(2);\n*/\nconst b = make(3);\n<!--\n<div class="hide" id="x">\n-->\n';
  assert.deepEqual(scrubText(text, F, 'js'), ['const a = make(1);', 'const b = make(3);']);
  const py = 'def run_job(x):\n    """\n    value = helper(x)\n    """\n    return helper(x)\n';
  assert.deepEqual(scrubText(py, F, 'py'), ['def run_job(x):', 'return helper(x)']);
  assert.match(stripBlockComments('a = 1;\n/* open\nb = 2;'), /^a = 1;\n\n$/);
});

test('drops emails, URLs and domains', () => {
  drops("const to = 'jane.doe@example.com';");
  drops('const to = user + "@" + host; to = "x@example.org"');
  drops("fetch('https://example.com/api', opts)");
  drops('const u = "www.example.com" + path;');
  drops("const host = 'api.example.org';");
  drops('const site = `${slug}.example.net`;');
});

test('drops long digit runs, IPs, hex runs and token-like runs', () => {
  drops('const n = callMe(5551234567);');
  drops("const ip = connect('192.0.2.10');");
  drops('const base = `203.0.113.${i}`;');
  drops("const sha = check('a3f9c2d4e5b6a7f8');");
  drops("const k = use('abcdefghijklmnopqrstuvwxyz12');");
  drops("assert.equal(classify('sk_test_' + 'b'.repeat(30)), 1);");
});

test('drops sensitive words, any case', () => {
  for (const w of ['password', 'Passwd', 'SECRET', 'getToken', 'apiKey', 'api_key', 'Bearer', 'credentials', 'cookie', 'private_key', 'phone', 'emailInput']){
    drops(`const value = read(${w});`);
  }
  drops('const userSsn = read(form);');
  drops('const user_ssn = read(form);');
  keeps('const className = read(form);');
});

test('drops environment reads and key-shaped names', () => {
  drops('const url = process.env.SITE_URL || null;');
  drops('const k = import.meta.env.VITE_THING ?? null;');
  drops('if (!serviceKey) return { ok: false };');
  drops('const SOME_KEY = load(file);');
});

test('drops AI model names, place names, coordinates and off-voice words', () => {
  drops('export class ClaudeProvider implements Provider {');
  drops('export class XAIProvider implements LLMProvider {');
  drops("const model = pick('gpt', opts);");
  drops("...tagRegion(austin.gauges, 'river'),");
  drops('return lng > -12.05 && lng < -11.45;');
  drops('const at = place(12.34567, -65.4321);');
  drops('const rewardPoints = total * rate;');
  drops('.bonus-chip { color: red; }');
  keeps('const learner = byId(id);');
});

test('blanks long string literals in the same quote style', () => {
  keeps("const msg = render('This sentence is long enough to blank', x);", "const msg = render('…', x);");
  keeps('const msg = render("This sentence is long enough to blank", x);', 'const msg = render("…", x);');
  keeps('const msg = render(`This sentence is long enough to blank`, x);', 'const msg = render(`…`, x);');
});

test('blanks literals that read like names or places', () => {
  keeps("const owner = lookup('Jane Doe', list);", "const owner = lookup('…', list);");
  keeps("const city = lookup('Springfield', list);", "const city = lookup('…', list);");
  keeps("const where = lookup('in Anytown', list);", "const where = lookup('…', list);");
  keeps("const who = lookup('José', list);", "const who = lookup('…', list);");
  keeps("const slug = lookup('sample-cafe-anytown', list);", "const slug = lookup('…', list);");
  keeps("headers: { 'Content-Type': 'text/html' },", "headers: { '…': 'text/html' },");
  keeps('<p class="script" data-reveal>Jane\'s</p>', '<p class="script" data-reveal>…</p>');
});

test('build-time deny words and phrases drop a line in any spelling', () => {
  setDenyWords(['janedoe', 'sampleco'], ['acme cafe anytown']);
  try {
    drops('const who = janedoe.render(x);');
    drops('const v = new JaneDoe(x);');
    drops('<a class="logo" href="/">SampleCo = x</a>');
    drops('create table if not exists app.acme_cafe_anytown_items (');
    drops('const AcmeCafeAnytown = () => load();');
    keeps('const cafe = acme(anytown);');
  } finally { setDenyWords([]); }
  keeps('const who = janedoe.render(x);');
});

test('blanks HTML text nodes that read like prose', () => {
  keeps('<p class="lede">Visit Jane Doe today</p>', '<p class="lede">…</p>');
});

test('drops lines that end up mostly blanked', () => {
  drops("const T = 'This sentence is long enough to blank';");
  drops("x('Long string number one here', 'Long string number two here', 'Three')");
});

test('drops prose and capitalised word pairs outside quotes', () => {
  drops('By the end you will have run a plain <strong>audit</strong> (a');
  drops('return render(x) || Jane Doe;');
  keeps('<h1 class="t">Jane Doe</h1> = {x}', '<h1 class="t">…</h1> = {x}');
  keeps('create table if not exists app.items (');
});

test('keeps only lines 12 to 70 characters that look like code', () => {
  drops('x = f();');
  drops('const x = f(' + 'a, '.repeat(30) + ');');
  drops('import plainwords from here and there');
  drops('just some lower words');
  keeps('let index = 0;');
});

test('unwritten folders return nothing', () => {
  for (const f of ['rr', 'kc-collective', 'biz', 'funding', 'governance', 'docs', 'plans', '.claude', '.github']){
    assert.equal(isUnwritten(f), true, f);
    assert.equal(scrubLine('const total = sum(items);', f), null, f);
    assert.deepEqual(scrubText('const total = sum(items);\n', f, 'js'), []);
  }
  assert.equal(isUnwritten('web'), false);
});

test('pickCode is unique, bounded, varied and deterministic', () => {
  const lines = [];
  for (let i = 0; i < 30; i++){
    lines.push(`function f${i}(x) {`, `const v${i} = (a) => a + ${i};`, `.c${i} { margin: ${i}px; }`, `return v${i};`, `const v${i} = (a) => a + ${i};`);
  }
  const a = pickCode(lines, 20, 42), b = pickCode(lines, 20, 42), c = pickCode(lines, 20, 7);
  assert.equal(a.length, 20);
  assert.equal(new Set(a).size, 20);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.ok(a.some(l => l.startsWith('function')) && a.some(l => l.includes('=>')) && a.some(l => l.startsWith('.c')));
  assert.equal(pickCode(['const a = 1;'], 44, 'seed').length, 1);
  assert.deepEqual(pickCode([], 44, 1), []);
});

test('drops phone numbers, street addresses, ZIP codes and card numbers in any spacing', () => {
  drops("const tel = '(512) 555 0199';");
  drops("const tel = '+1 512 555 0199';");
  drops("const tel = '512.555.0199';");
  drops("const addr = '1200 E 6th St';");
  drops("const zip = { zip: '78701', st: 'tx' };");
  drops("const card = '4242 4242 4242 4242';");
  keeps('--bg-raised: oklch(0.19 0.006 75);');
});

test('drops short key and hash formats, and values split with +', () => {
  drops("const k = 'AKIAABCDEFGHIJKLMNOP';");
  drops("const k = 'eyJhbGciOiJIUzI1NiJ9.e30';");
  drops("const h = '$2b$10$abcdefghijklmnopq';");
  drops("const ssh = 'ssh-rsa AAAAB3Nza';");
  drops("const pw = 'hunter2';");
  drops("const PASS = 'hunter2hunter2';");
  drops("const s = 'ab12cd34' + 'ef56ab78' + 'cd90ef12';");
  drops("const k = 're_' + 'AbCdEf12_GhIjKl34';");
  drops("const mail = user + '@' + 'gmail' + '.com';");
  drops("const h = 'handprotocol' + '.org';");
  drops("const k = 'sb_publishable_abc';");
  keeps("const total = count + extra + more;");
  keeps(".swatch { color: '#c47f22'; width: '30px'; }");
});

// The hidden words are written here in ROT13, so the test file does not spell them out either.
const rot13 = s => s.replace(/[a-z]/g, c => String.fromCharCode((c.charCodeAt(0) - 84) % 26 + 97));
test('drops internal names, AI providers and models, brands and swear words', () => {
  for (const w of ['ervzntvar enapu', 'zrfdhvgbf', 'zpqnqr', 'xbuynof', 'barfbhepr', 'qnam', 'onfgebc', 'csyhtreivyyr'])
    drops(`const s = '${rot13(w)}'; f(s);`);
  for (const w of ['groq', 'perplexity', 'cohere', 'ollama']) drops(`const prov = '${w}'; f(prov);`);
  drops("const model = 'o3-mini'; f(model);");
  drops("const hasTickets = EVENT.partifulUrl.length > 0;");
  drops('{chain.isBrale ? (render(chain)) : null}');
  drops(`const x = '${rot13('fuvg')}'; f(x);`);
  drops(`alert('${rot13('jgs')}'); f(x);`);
  keeps('const branch = refs.find(isMain);');
});

test('blanks handles and drops escaped at-signs', () => {
  keeps("const tg = notify('@SomeName_bot', text);", "const tg = notify('…', text);");
  drops("const at = 'hand' + '\\u0040' + 'x';");
  drops("const mail = `${u}\\x40gmail`;");
});
