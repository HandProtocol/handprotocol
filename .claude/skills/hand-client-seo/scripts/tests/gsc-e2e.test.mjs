// The whole road through seo.mjs itself, both halves real: a throwaway repo
// holding a copy of the scripts and one made-up client, the mock playing
// Google, and a preload that fixes the clock and refuses every address that is
// not the mock, so nothing here can reach the network or the real home folder.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from '../lib/gsc/analyze.mjs';
import { startMock } from './helpers/gsc-mock.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SKILLS = resolve(HERE, '../../..');
const FIXTURE = JSON.parse(readFileSync(join(HERE, 'fixtures/gsc/snapshot-full.json'), 'utf8'));
// Evening in Austin, already the 28th in UTC: every date we print must say the 27th.
const NOW = '2026-12-28T03:00:00.000Z';
const DAY = '2026-12-27';
const TOKEN = 'dummy-access-e2e';
// From the build contract, written out so a renamed set fails here.
const SET_NAMES = [
  'totals.current', 'totals.previous', 'daily.long', 'queries.current', 'queries.previous', 'pages.current', 'pages.previous',
  'queryPages.current', 'countries.current', 'devices.current', 'appearance.current', 'branded.current', 'branded.previous',
  'ai.totals.current', 'ai.totals.previous', 'ai.daily.long', 'ai.pages.current', 'ai.pages.previous', 'ai.countries.current', 'ai.devices.current',
];

let mock;
let root;
let repo;
let env;

// The fixture's rows for one request, found by what was asked.
function fixtureRows(body) {
  const scope = body.scope || 'overall';
  const window = body.dimensions?.[0] === 'date' ? 'long' : body.endDate === FIXTURE.windows.previous.end ? 'previous' : 'current';
  const set = Object.values(FIXTURE.sets).find((s) => s.scope === scope && s.window === window && s.dimensions.join() === (body.dimensions || []).join());
  if (!set) throw new Error(`the fixture has no set for ${JSON.stringify(body)}`);
  return set.rows;
}

// Not spawnSync: the mock answers from this same process.
function seo(argv, extra = {}, { handsOverToken = false } = {}) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [join(repo, '.claude/skills/hand-client-seo/scripts/seo.mjs'), ...argv], { cwd: repo, env: { ...env, ...extra } });
    let out = '';
    let err = '';
    child.stdout.on('data', (x) => (out += x));
    child.stderr.on('data', (x) => (err += x));
    child.on('close', (code) => {
      // Only mcp-headers may put the token on stdout, for the program that asked. Never on stderr.
      assert.ok(!`${handsOverToken ? '' : out}${err}`.includes(TOKEN), 'the token was printed');
      done({ code, out, err });
    });
  });
}
async function good(...argv) {
  const r = await seo(argv);
  assert.equal(r.code, 0, `${argv.join(' ')}\n${r.out}\n${r.err}`);
  assert.doesNotMatch(r.out, /undefined|NaN|\[object Object\]/, argv.join(' '));
  return r;
}
const saved = (name) => join(root, 'data/gsc/example-client', DAY, name);
const snapshot = () => JSON.parse(readFileSync(saved('snapshot.json'), 'utf8'));
const gitStatus = () => spawnSync('git', ['status', '--porcelain', '-uall'], { cwd: repo, encoding: 'utf8' }).stdout;

before(async () => {
  mock = await startMock({ token: TOKEN, rows: fixtureRows, sitemaps: FIXTURE.sitemaps });
  mock.sitemapXml = '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/</loc></url><url><loc>https://example.com/classes/</loc></url></urlset>';
  root = mkdtempSync(join(tmpdir(), 'gsc-e2e-'));
  repo = join(root, 'repo');
  for (const skill of ['hand-client-seo', 'hand-client-site']) cpSync(join(SKILLS, skill, 'scripts'), join(repo, '.claude/skills', skill, 'scripts'), { recursive: true });
  const client = join(repo, 'clients/example-client');
  mkdirSync(join(client, 'netlify/functions/lib'), { recursive: true });
  writeFileSync(join(client, 'site.config.mjs'), "export default { slug: 'example-client' };\n");
  writeFileSync(join(client, 'netlify/functions/lib/config.mjs'), "export const config = { name: 'Stillwater Movement Studio', productionUrl: 'https://example.com', seo: { address: { addressLocality: 'Fernhollow' } } };\n");
  // A saved audit that knows a page Google never showed.
  const audit = join(client, 'seo/audits/2026-12-01T00-00-00');
  mkdirSync(audit, { recursive: true });
  writeFileSync(join(audit, 'audit.json'), JSON.stringify({ pages: [{ url: 'https://example.com/never-seen/', status: 200, indexable: true, title: 'x' }] }));
  const git = (...argv) => assert.equal(spawnSync('git', argv, { cwd: repo }).status, 0, argv.join(' '));
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'start');

  const preload = join(root, 'preload.mjs');
  writeFileSync(preload, `
const RealDate = Date;
const NOW = RealDate.parse(${JSON.stringify(NOW)});
globalThis.Date = class extends RealDate {
  constructor(...a) { super(...(a.length ? a : [NOW])); }
  static now() { return NOW; }
};
const realFetch = globalThis.fetch;
const MOCK = process.env.GSC_API_BASE;
globalThis.fetch = async (url, init) => {
  const u = new URL(url);
  if (u.origin === MOCK) return realFetch(url, init);
  if (u.host === 'example.com') return realFetch(MOCK + u.pathname, init);
  if (u.host === 'status.search.google.com') return Response.json([{ begin: '2026-12-01T08:00:00+00:00', end: '2026-12-10T08:00:00+00:00', external_desc: 'December 2026 made-up update', service_name: 'Ranking', affected_products: [{ title: 'Ranking' }] }]);
  throw new Error('the test tried to reach ' + u.host);
};
`);
  env = {
    PATH: process.env.PATH,
    HOME: join(root, 'home'),
    NO_COLOR: '1',
    NODE_OPTIONS: `--import=${preload}`,
    GSC_API_BASE: mock.origin,
    GSC_TOKEN_URL: mock.tokenUrl,
    GSC_ACCESS_TOKEN: TOKEN,
    HAND_SEO_DATA_DIR: join(root, 'data'),
    HAND_SEO_CONFIG_DIR: join(root, 'config'),
  };
  mkdirSync(env.HOME);
});
after(async () => {
  await mock?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

test('doctor and sites', async () => {
  const doctor = await good('gsc', 'doctor');
  assert.match(doctor.out, /GSC_ACCESS_TOKEN variable/);
  assert.match(doctor.out, /REST API: reachable, 1 property/);
  assert.match(doctor.out, /MCP door: open/);
  assert.match(doctor.out, /data folder: .*\(private\)/);
  const [site] = JSON.parse((await good('gsc', 'sites', '--json')).out);
  assert.deepEqual(site, { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner', clients: ['example-client'] });
});

test('a data folder git could commit is refused before any request, and nothing is written', async () => {
  const before = mock.requests.length;
  const status = gitStatus();
  const dir = join(repo, 'clients/example-client/seo/search');
  const r = await seo(['gsc', 'pull', 'example-client'], { HAND_SEO_DATA_DIR: dir });
  assert.equal(r.code, 1);
  assert.match(r.err, /refusing to write private search data .* not ignored\. Set HAND_SEO_DATA_DIR/);
  assert.equal(existsSync(dir), false);
  assert.equal(gitStatus(), status);
  assert.equal(mock.requests.slice(before).filter((q) => q.route === 'query').length, 0);
});

test('pull: every set the contract names, and the analysis reads it without loss', async () => {
  const r = await good('gsc', 'pull', 'example-client');
  assert.match(r.out, /120 clicks/);
  const s = snapshot();
  assert.deepEqual(Object.keys(s.sets).sort(), [...SET_NAMES].sort());
  assert.deepEqual(Object.keys(s).sort(), Object.keys(FIXTURE).sort());
  assert.deepEqual(s.windows, FIXTURE.windows);
  assert.deepEqual(s.sets, FIXTURE.sets);
  assert.deepEqual(analyze(s), analyze({ ...FIXTURE, pulledAt: NOW, inspections: null }));
  assert.equal(statSync(saved('snapshot.json')).mode & 0o777, 0o600);

  // The public repo gains one state file: the property and a date, no numbers.
  assert.equal(gitStatus().trim(), '?? clients/example-client/seo/state.json');
  const state = JSON.parse(readFileSync(join(repo, 'clients/example-client/seo/state.json'), 'utf8'));
  assert.deepEqual(state.gsc, { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner', lastPull: DAY });
  assert.equal(state.stages.google.items['search-console'], 'done');
});

test('pull --via=mcp saves the same rows', async () => {
  const rest = snapshot();
  const queries = mock.to('query').length;
  await good('gsc', 'pull', 'example-client', '--via=mcp');
  const mcp = snapshot();
  assert.equal(mock.to('query').length, queries, 'no search query went over REST');
  assert.equal(mcp.via, 'mcp');
  assert.deepEqual({ ...mcp, via: 'rest' }, rest);
});

test('inspect and sitemaps', async () => {
  const r = await good('gsc', 'inspect', 'example-client');
  assert.match(r.out, /PASS .*Submitted and indexed .*https:\/\/example\.com\/classes\//);
  assert.deepEqual(snapshot().inspections.map((x) => x.url), ['https://example.com/', 'https://example.com/classes/']);
  assert.match((await good('gsc', 'sitemaps', 'example-client')).out, /sitemap\.xml {2}last read 2026-12-20 {2}0 errors, 2 warnings/);
  assert.match((await good('gsc', 'sitemaps', 'example-client', '--submit=https://example.com/sitemap.xml')).out, /Nothing was sent/);
  assert.equal(mock.to('submit').length, 0);
});

test('report in four formats, wins and ai', async () => {
  const text = (await good('gsc', 'report', 'example-client')).out;
  const md = (await good('gsc', 'report', 'example-client', '--format=md')).out;
  const htmlOut = (await good('gsc', 'report', 'example-client', '--format=html')).out;
  assert.equal(htmlOut.trim(), saved('report.html'));
  const html = readFileSync(saved('report.html'), 'utf8');
  for (const [name, x] of Object.entries({ text, md, html })) {
    assert.match(x, /December 2026 made-up update/, `${name} names the ranking update`);
    assert.match(x, /pulled Dec(ember)? 27/, `${name} says the Pacific day`);
    assert.doesNotMatch(x, /Dec(ember)? 28/, name);
  }
  assert.ok(md.includes(readFileSync(saved('report.md'), 'utf8').trim()));
  const json = JSON.parse((await good('gsc', 'report', 'example-client', '--format=json')).out);
  assert.equal(json.overview.current.clicks, 120);
  assert.equal(json.index.pages.length, 2);
  assert.ok(json.quickWins.length);
  assert.ok(json.pages.neverShown.includes('https://example.com/never-seen/'), 'the saved audit reaches the analysis');
  assert.ok(json.local.placesKnown && json.local.placeCount > 0, 'the town from the client config reaches the analysis');
  assert.ok((await good('gsc', 'wins', 'example-client')).out.includes(json.quickWins[0].query));
  const ai = (await good('gsc', 'ai', 'example-client')).out;
  assert.match(ai, /AI/);
  assert.doesNotMatch(ai, /position/i);
  assert.deepEqual(readdirSync(dirname(saved('x'))).sort(), ['report.html', 'report.md', 'snapshot.json']);
});

test('impact and mcp', async () => {
  // 28 days before and after 27 November are exactly the fixture's two windows.
  const r = await good('gsc', 'impact', 'example-client', '--since=2026-11-27', '--format=json');
  const x = JSON.parse(r.out);
  assert.deepEqual([x.windows.before, x.windows.after].map((w) => [w.start, w.end]), [['2026-10-30', '2026-11-26'], ['2026-11-27', '2026-12-24']]);
  assert.match((await good('gsc', 'impact', 'example-client', '--since=2026-11-27')).out, /120/);
  assert.match((await good('gsc', 'mcp')).out, /claude mcp add-json .*unofficial|unofficial[\s\S]*claude mcp add-json/);
  // The helper Claude Code would run: piped, so not a terminal. One JSON object, the token it was given.
  const helper = await seo(['gsc', 'mcp-headers'], {}, { handsOverToken: true });
  assert.equal(helper.code, 0, helper.err);
  assert.deepEqual(JSON.parse(helper.out), { Authorization: `Bearer ${TOKEN}` });
  assert.equal(gitStatus().trim(), '?? clients/example-client/seo/state.json', 'still nothing else in the repo');
  assert.deepEqual(readdirSync(env.HOME), [], 'the home folder was not touched');
});
