// The "gsc" commands: what Google shows for a client's site. Search data is
// saved only through store.mjs (outside the repo); state.json gets the
// property name, the permission and the date of the last pull, no numbers.
// ctx.deps overrides any collaborator below, for the tests.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { gatherFacts } from '../facts.mjs';
import { follow } from '../net.mjs';
import { parseSitemap } from '../sitemap.mjs';
import { auditDirs, loadAudit } from '../state.mjs';
import { c, clientDirs, isHttpUrl, mapLimit, ok, plural, SCRIPTS_DIR, tryUrl, uniq } from '../util.mjs';
import { connect, credentialPaths, getAuth, readOauthClient, SCOPE_READ } from './auth.mjs';
import { createClient, isQuota } from './client.mjs';
import { addDays, coversMore, lastFinalDay, matchProperty, pullSnapshot, windowsFor } from './pull.mjs';
import { assertPrivate, clientKey, configDir, dataRoot, loadSnapshot, pacificDate, saveSnapshot, saveText, snapshotDate, snapshotDir } from './store.mjs';

const UNOFFICIAL = 'unofficial: Google has said it will be taken down, so the REST API stays the default';

function openFile(path) {
  const child = spawn('xdg-open', [path], { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
}

const DEFAULTS = {
  out: (line = '') => console.log(line),
  note: (line) => process.stderr.write(`${c.dim(`  · ${line}`)}\n`),
  ok,
  open: openFile,
  now: () => new Date(),
  isTTY: () => Boolean(process.stdout.isTTY),
  // What Claude Code runs to get request headers for Google's MCP door.
  helper: () => [process.execPath, join(SCRIPTS_DIR, 'seo.mjs')].map((x) => (/^[\w@%+=:,./-]+$/.test(x) ? x : JSON.stringify(x))).join(' ') + ' gsc mcp-headers',
  fetchPage: follow,
  slugs: () => clientDirs().map((x) => x.slug),
  gatherFacts,
  connect,
  latestAudit: (target) => {
    const id = auditDirs(target).at(-1);
    return id ? loadAudit(target, id) : null;
  },
  analysis: () => import('./analyze.mjs'),
  report: () => import('./report.mjs'),
  updates: () => import('./updates.mjs'),
};

// Turns --name=value into a whole number in range, or says what is wrong.
function whole(a, name, fallback, max) {
  if (a[name] === undefined) return fallback;
  const n = Number(a[name]);
  if (a[name] === true || !Number.isInteger(n) || n < 1 || n > max) throw new Error(`--${name} needs a whole number from 1 to ${max}`);
  return n;
}

function day(value, flag) {
  const good = /^\d{4}-\d{2}-\d{2}$/.test(String(value)) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && addDays(value, 0) === value;
  if (!good) throw new Error(`${flag} needs a date like 2026-12-01`);
  return value;
}

function oneOf(value, allowed, flag) {
  if (!allowed.includes(value)) throw new Error(`${flag} must be one of ${allowed.join(', ')}`);
  return value;
}

export async function runGsc(a, ctx) {
  const d = { ...DEFAULTS, ...ctx.deps };
  const opts = d.options || {}; // configDir, dataDir, adcFile, env, base, tokenUrl, sleep
  const [, verb, input] = a._;
  const { script } = ctx;

  const makeClient = (auth, via = 'rest') => (d.client ? d.client({ auth, via }) : createClient({ ...opts, auth, via }));
  const signIn = () => makeClient(getAuth(opts), oneOf(a.via ?? 'rest', ['rest', 'mcp'], '--via'));

  // A client slug, a URL, or a Search Console property name.
  async function targetFor() {
    if (!input) throw new Error(`gsc ${verb} needs a client slug or URL`);
    const domain = /^sc-domain:(.+)$/.exec(input)?.[1];
    return ctx.resolveTarget(domain ? `https://${domain}/` : input);
  }

  // → the sites entry, with `notes` for the report when it is not a clean fit
  async function propertyFor(target, client) {
    const sites = await client.sitesList();
    const exact = sites.find((s) => s.siteUrl === input);
    if (!exact && /^sc-domain:/.test(input)) throw new Error(`this sign-in cannot see the property ${input} (run "gsc sites" for the list)`);
    const found = exact || matchProperty(sites, target);
    if (!found) {
      const swap = (url) => url.replace(/^http(s?):/i, (_, s) => (s ? 'http:' : 'https:'));
      const near = matchProperty(sites, { url: swap(target.productionUrl || target.url) });
      if (near) throw new Error(`no Search Console property for ${target.url} in this sign-in: it only has ${near.siteUrl}, which does not count ${tryUrl(target.url).protocol.slice(0, -1)} pages. Ask the owner to add the right one, best as a Domain property`);
    }
    if (!found) throw new Error(`no Search Console property for ${target.url} in this sign-in: ask the owner to add this account, or run "gsc sites" for the list`);
    return { ...found, notes: coversMore(found.siteUrl, target) ? [`The property ${found.siteUrl} also counts pages that are not part of ${target.url}, so these numbers are for more than this site.`] : [] };
  }

  function savedPull(target) {
    const key = clientKey(target);
    const id = a.id === undefined ? null : day(a.id, '--id');
    const snapshot = loadSnapshot(key, id, opts);
    if (!snapshot) throw new Error(`no saved pull for ${key}${id ? ` on ${id}` : ''}: run "${script} gsc pull ${input}" first`);
    return snapshot;
  }

  async function rankingUpdates() {
    const { loadUpdates } = await d.updates();
    const cacheFile = join(dataRoot(opts), 'google-updates.json');
    assertPrivate(cacheFile);
    return loadUpdates({ cacheFile, now: d.now() });
  }

  async function analysisOf(snapshot, target) {
    const { analyze } = await d.analysis();
    const extra = { facts: null, audit: null, updates: await rankingUpdates() };
    if (target) {
      // Both only add detail, so a site that is down must not stop the report.
      try {
        extra.facts = (await d.gatherFacts(target, ctx.loadState(target))).facts;
      } catch (err) {
        d.note(`the site's facts could not be read: ${err.message}`);
      }
      try {
        extra.audit = d.latestAudit(target);
      } catch (err) {
        d.note(`the last audit could not be read: ${err.message}`);
      }
    }
    return analyze(snapshot, extra);
  }

  async function section(name) {
    const target = await targetFor();
    const format = oneOf(a.format ?? 'text', ['text', 'md', 'html', 'json'], '--format');
    const analysis = await analysisOf(savedPull(target), target);
    const { renderSection } = await d.report();
    d.out(renderSection(analysis, name, { format }));
  }

  async function sitemapUrls(target, snapshot) {
    const tried = new Set();
    const read = async (url, depth = 0) => {
      if (tried.has(url) || tried.size >= 25) return [];
      tried.add(url);
      const { final } = await d.fetchPage(url);
      const map = parseSitemap(final?.status === 200 ? final.text : '');
      const urls = map.urls.map((u) => u.loc);
      if (depth < 2) for (const child of map.children) urls.push(...(await read(child, depth + 1)));
      return urls;
    };
    const candidates = [new URL('sitemap.xml', target.url).href, new URL('/sitemap.xml', target.url).href, ...(snapshot.sitemaps || []).map((s) => s.path)];
    for (const url of uniq(candidates)) {
      const urls = uniq(await read(url));
      if (!urls.length) continue;
      const folder = new URL('.', target.url).pathname;
      return urls.filter((u) => folder === '/' || new URL(u, target.url).pathname.startsWith(folder));
    }
    throw new Error(`no sitemap with pages found for ${target.url}: pass the addresses with --urls=`);
  }

  function clientSteps() {
    const { client } = credentialPaths(opts);
    return [
      'There is no OAuth client file yet. Make one in Google Cloud (console.cloud.google.com), once:',
      '  1. Create a project.',
      '  2. APIs & Services, Library: turn on "Google Search Console API".',
      '  3. OAuth consent screen: user type External, then fill in the app name and emails.',
      '  4. Publish the app so it says "In production". Left in "Testing", the sign-in dies after 7 days.',
      '  5. Clients, Create client: type "Desktop app". Download the JSON right away.',
      `  6. Save it as ${client}`,
      `Then run: ${script} gsc connect`,
      'Google will show an "unverified app" warning. That is expected for your own app.',
    ].join('\n');
  }

  const verbs = {
    async doctor() {
      const line = (good, text) => d.out(`${good ? c.green('✓') : c.red('✗')} ${text}`);
      const explain = (err) => `${err.message}${err.hint ? ` ${err.hint}` : ''}`;
      let auth = null;
      let healthy = true;
      try {
        auth = getAuth(opts);
        line(true, `credential: ${auth.source}`);
        await auth.headers();
        const scopes = (await auth.scopes())?.filter((s) => /webmasters/.test(s)).map((s) => s.split('/').at(-1));
        line(!scopes || scopes.length > 0, `access token: yes${scopes ? `, Search Console permission: ${scopes.join(', ') || 'none'}` : ''}`);
        if (scopes && !scopes.length) healthy = false;
      } catch (err) {
        healthy = false;
        line(false, `sign-in: ${explain(err)}`);
        auth = null;
      }
      try {
        const sites = await makeClient(auth).sitesList();
        line(true, `REST API: reachable, ${plural(sites.length, 'property', 'properties')} in this sign-in`);
      } catch (err) {
        healthy = false;
        // Any HTTP answer, even a refusal, means the API is there.
        if (!auth && err.status === 401) line(true, 'REST API: reachable (not signed in)');
        else line(false, `REST API: ${explain(err)}`);
      }
      try {
        const tools = await makeClient(null, 'mcp').mcpTools();
        line(true, `Google's MCP door: open (${tools.join(', ')}); ${UNOFFICIAL}`);
      } catch (err) {
        d.out(`○ Google's MCP door: not reachable (${err.message}); ${UNOFFICIAL}`);
      }
      try {
        assertPrivate(join(dataRoot(opts), 'gsc', 'probe.json'));
        line(true, `data folder: ${dataRoot(opts)} (private)`);
        assertPrivate(join(configDir(opts), 'gsc-token.json'));
        line(true, `credentials folder: ${configDir(opts)} (private)`);
      } catch (err) {
        healthy = false;
        line(false, err.message);
      }
      if (!healthy) process.exitCode = 1;
      return healthy;
    },

    async connect() {
      const clientFile = a['client-file'];
      if (clientFile === true) throw new Error('--client-file needs a path');
      if (!clientFile && !existsSync(credentialPaths(opts).client)) return d.out(clientSteps());
      const saved = await d.connect({ ...opts, write: a.write === true, port: whole(a, 'port', 8765, 65535), clientFile, log: d.out });
      d.ok(`signed in; saved to ${saved.path}`);
    },

    async sites() {
      const client = signIn();
      const sites = await client.sitesList();
      const owners = new Map();
      for (const slug of d.slugs()) {
        const target = await ctx.resolveTarget(slug).catch(() => null); // no address yet
        const found = target && matchProperty(sites, target);
        if (found) owners.set(found.siteUrl, [...(owners.get(found.siteUrl) || []), slug]);
      }
      const rows = sites.map((s) => ({ siteUrl: s.siteUrl, permissionLevel: s.permissionLevel, clients: owners.get(s.siteUrl) || [] }));
      if (a.json) return d.out(JSON.stringify(rows, null, 2));
      if (!rows.length) return d.out('This sign-in sees no Search Console properties.');
      const width = Math.max(...rows.map((r) => r.siteUrl.length));
      for (const r of rows) d.out(`${r.siteUrl.padEnd(width)}  ${r.permissionLevel.padEnd(18)}  ${r.clients.join(', ') || c.dim('no client')}`);
    },

    async pull() {
      const target = await targetFor();
      const days = whole(a, 'days', 28, 240);
      const months = whole(a, 'months', 16, 16);
      const rows = whole(a, 'rows', 5000, 50000);
      const client = signIn();
      const { siteUrl, permissionLevel, notes } = await propertyFor(target, client);
      const key = clientKey(target);
      const now = d.now();
      const today = pacificDate(now);
      assertPrivate(join(snapshotDir(key, today, opts), 'snapshot.json')); // before the work, not after
      if (!a.json) d.note(`reading ${siteUrl}`);
      const snapshot = await pullSnapshot({ client, siteUrl, permissionLevel, clientKey: key, today, days, months, rows, pulledAt: now.toISOString(), notes });
      // A second pull on the same day keeps the inspections already paid for.
      const earlier = loadSnapshot(key, today, opts);
      if (earlier?.siteUrl === siteUrl) snapshot.inspections = earlier.inspections;
      const path = saveSnapshot(snapshot, opts);

      if (target.slug) {
        const state = ctx.loadState(target);
        const google = { ...state.stages.google, items: { ...state.stages.google.items, 'search-console': 'done' } };
        ctx.saveState(target, { ...state, gsc: { siteUrl, permissionLevel, lastPull: today }, stages: { ...state.stages, google } });
      }

      for (const [name, set] of Object.entries(snapshot.sets)) if (set.error) d.note(`${name} is missing: ${set.error}`);
      for (const n of snapshot.notes) d.note(n);
      if (a.json) return d.out(JSON.stringify(snapshot, null, 2));
      d.ok(`saved ${path}`);
      const { analyze, headline } = await d.analysis();
      for (const text of headline(analyze(snapshot, { updates: await rankingUpdates() }))) d.out(`  ${text}`);
      d.out(c.dim(`\nThe full report: ${script} gsc report ${input} --format=html`));
    },

    async report() {
      const target = await targetFor();
      const format = oneOf(a.format ?? (a.open ? 'html' : 'text'), ['text', 'md', 'html', 'json'], '--format');
      if (a.open && format !== 'html') throw new Error('--open works with --format=html');
      const snapshot = savedPull(target);
      const analysis = await analysisOf(snapshot, target);
      const { renderReport } = await d.report();
      const text = renderReport(analysis, { format });
      if (format === 'text' || format === 'json') return d.out(text);
      const path = saveText(snapshot.client, snapshotDate(snapshot), `report.${format}`, text, opts);
      if (format === 'md') d.out(text);
      d.out(path);
      if (a.open) d.open(path);
    },

    wins: () => section('wins'),
    ai: () => section('ai'),

    async inspect() {
      const target = await targetFor();
      const max = whole(a, 'max', 50, 2000);
      const snapshot = savedPull(target);
      if (a.urls === true) throw new Error('--urls needs a comma-separated list of addresses');
      const given = a.urls ? uniq(String(a.urls).split(',').map((u) => u.trim()).filter(Boolean).map((u) => new URL(u, target.url).href)) : null;
      const all = given || (await sitemapUrls(target, snapshot));
      const urls = all.slice(0, max);
      if (urls.length < all.length) d.note(`checking the first ${urls.length} of ${all.length} pages (raise it with --max=)`);
      const client = makeClient(getAuth(opts));
      let stopped = null; // signed out or quota gone: asking again will not help
      const results = await mapLimit(urls, 2, async (url) => {
        if (stopped) return { url, result: null, error: `not checked: ${stopped}` };
        try {
          return { url, result: await client.inspect(snapshot.siteUrl, url), error: null };
        } catch (err) {
          if (err.status === 401 || isQuota(err)) stopped = err.hint || err.message;
          return { url, result: null, error: err.message };
        }
      });
      // --urls adds to what is saved; a run over the sitemap replaces it.
      // An earlier good answer beats a failed new one.
      const good = new Map((snapshot.inspections || []).filter((x) => x.result && !x.error).map((x) => [x.url, x]));
      const fresh = results.map((r) => (r.error && good.get(r.url)) || r);
      const reused = fresh.filter((r, i) => r !== results[i]).length;
      const kept = given ? (snapshot.inspections || []).filter((x) => !urls.includes(x.url)) : [];
      saveSnapshot({ ...snapshot, inspections: [...kept, ...fresh] }, opts);
      for (const { url, result, error } of results) {
        const s = result?.indexStatusResult || {};
        d.out(`${(error ? 'ERROR' : s.verdict || 'UNKNOWN').padEnd(8)} ${(error || s.coverageState || '').padEnd(44)} ${(s.lastCrawlTime || '').slice(0, 10).padEnd(10)} ${url}`);
      }
      if (stopped) d.note(stopped);
      if (reused) d.note(`kept the earlier answer for ${plural(reused, 'page')} that could not be checked now`);
      d.ok(`${plural(results.filter((r) => !r.error).length, 'page')} checked; saved with the pull of ${snapshotDate(snapshot)}`);
    },

    async sitemaps() {
      const target = await targetFor();
      if (a.submit !== undefined && !isHttpUrl(a.submit)) throw new Error('--submit needs the full address of the sitemap');
      if (a.submit !== undefined && a.yes !== true) return d.out(`Would submit ${a.submit} for ${target.url}. Nothing was sent: add --yes to do it.`);
      const client = makeClient(getAuth(opts));
      const { siteUrl, notes } = await propertyFor(target, client);
      for (const n of notes) d.note(n);
      if (a.submit !== undefined) {
        await client.sitemapSubmit(siteUrl, a.submit);
        return d.ok(`submitted ${a.submit} to ${siteUrl}`);
      }
      const maps = await client.sitemapsList(siteUrl);
      if (!maps.length) return d.out(`Google has no sitemap for ${siteUrl}.`);
      for (const m of maps) d.out(`${m.path}  last read ${(m.lastDownloaded || 'never').slice(0, 10)}  ${m.isPending ? 'pending  ' : ''}${m.errors || 0} errors, ${m.warnings || 0} warnings`);
    },

    async impact() {
      const target = await targetFor();
      const since = day(a.since, '--since');
      const days = whole(a, 'days', 28, 240);
      const format = oneOf(a.format ?? 'text', ['text', 'md', 'html', 'json'], '--format');
      if (a.page === true) throw new Error('--page needs a path or an address');
      const page = a.page || null;
      const lastDay = lastFinalDay(pacificDate(d.now()));
      if (since > lastDay) throw new Error(`Google has no final data after ${since} yet (the newest final day is ${lastDay})`);
      // Before this day Google has nothing, which would read as growth.
      const oldest = windowsFor(pacificDate(d.now())).long.start;
      if (addDays(since, -days) < oldest) throw new Error(`Google keeps 16 months, so with --days=${days} the earliest --since is ${addDays(oldest, days)}`);
      const wanted = addDays(since, days - 1);
      const end = wanted < lastDay ? wanted : lastDay;
      if (end < wanted) d.note(`the days after the change stop at ${end}, so the two sides are not the same length yet`);
      const client = signIn();
      const { siteUrl, notes } = await propertyFor(target, client);
      const filter = page ? { dimensionFilterGroups: [{ filters: [{ dimension: 'page', operator: 'contains', expression: page }] }] } : {};
      const side = async (window) => {
        const ask = async (dimensions) => (await client.queryAll(siteUrl, { startDate: window.start, endDate: window.end, dimensions, type: 'web', dataState: 'final', ...filter })).rows;
        return { window, totals: await ask([]), pages: await ask(['page']), queries: await ask(['query']) };
      };
      const [before, after] = await Promise.all([side({ start: addDays(since, -days), end: addDays(since, -1) }), side({ start: since, end })]);
      const { analyzeImpact } = await d.analysis();
      const { renderImpact } = await d.report();
      d.out(renderImpact(analyzeImpact({ since, days, page, before, after, updates: await rankingUpdates(), notes }), { format }));
    },

    async mcp() {
      const url = 'https://searchconsole.googleapis.com/mcp';
      const add = (scope, config, flags = '') => `claude mcp add-json --scope ${scope} search-console '${JSON.stringify(config).replaceAll("'", "'\\''")}'${flags}`;
      const file = credentialPaths(opts).client;
      const id = existsSync(file) ? readOauthClient(file).client_id : '<client id>';
      d.out(`Google's Search Console MCP door is ${UNOFFICIAL}.`);
      d.out('It has two tools, both read-only: sites_list and query. Use A or B, not both.\n');
      d.out('A. With the Google sign-in this tool already uses (nothing to create). Run from the repo root:\n');
      d.out(`${add('local', { type: 'http', url, headersHelper: d.helper() })}\n`);
      d.out('Claude Code runs that helper each time it connects, so no token is saved in its settings.');
      d.out(`Check it first: "${script} gsc doctor". The tools are there in the next session opened in this folder.\n`);
      d.out("B. With HAND's own OAuth client (it asks for the client secret, which is in the client JSON):\n");
      d.out(`${add('user', { type: 'http', url, oauth: { clientId: id, callbackPort: 8765, scopes: SCOPE_READ } }, ' --client-secret')}\n`);
      d.out('Then type /mcp in Claude Code, pick search-console, and sign in.');
      if (id === '<client id>') d.out(`No client file yet: "${script} gsc connect" prints how to make one.`);
      d.out('\nTo take it out again: claude mcp remove search-console');
      d.out('What Claude reads through it is client search data. Keep it out of the repo, like the reports.');
    },

    // For Claude Code's headersHelper: one JSON object of request headers on
    // stdout and nothing else. The only place a token is printed, and only for
    // the program that asked: it refuses to print one to a terminal.
    async 'mcp-headers'() {
      if (d.isTTY()) throw new Error(`gsc mcp-headers hands a live access token to Claude Code and does not print one to a terminal ("${script} gsc mcp" says how it is used)`);
      const headers = await getAuth(opts).headers();
      const project = headers['x-goog-user-project'];
      d.out(JSON.stringify({ Authorization: headers.authorization, ...(project ? { 'x-goog-user-project': project } : {}) }));
    },
  };

  if (!Object.hasOwn(verbs, verb || '')) throw new Error(`gsc needs one of: ${Object.keys(verbs).join(', ')}`);
  try {
    return await verbs[verb]();
  } catch (err) {
    if (err.hint) throw new Error(`${err.message}\n  ${err.hint}`, { cause: err });
    throw err;
  }
}
