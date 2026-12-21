// HAND Academy local server for end-to-end tests (learn/dev/stack.sh starts it).
// No dependencies. On 127.0.0.1 only, it:
//   - serves web/ the way Netlify does: a file wins over a plain 301, a folder
//     answers with its index.html, a missing page is /404.html with a 404;
//   - applies the netlify.toml [[headers]] blocks that match (so the real
//     /academy/* Content-Security-Policy reaches the browser);
//   - applies the /academy and /learn redirect rules of web/_redirects, then netlify.toml;
//   - runs netlify/functions/learn-api.js, learn-mcp.js and learn-oauth.js at
//     /.netlify/functions/<name>[/<more>], loaded as CommonJS the way the
//     tests do, and the forced 200 rewrites to them (the sign-in door's
//     /.well-known, /oauth/learn and /api/learn-mcp addresses) with the
//     request's own path, as Netlify hands it to a function;
//   - proxies /rest/v1/* to the local PostgREST, so SUPABASE_URL can be this
//     server, the same shape as a Supabase project URL.
//
// Env: LEARN_E2E_DIR (stack.env lives there), LEARN_E2E_WEB_ROOT (a checkout
// to serve instead of this one). The client IP the functions see is the
// socket address, or the x-e2e-client-ip header (tests use it to act as many
// people; Netlify itself sets x-nf-client-connection-ip and ignores callers).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCjs } from '../tests/helpers/load-cjs.mjs';
import { parseRedirectsFile, parseToml, isLearn } from '../tests/helpers/redirect-rules.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.env.LEARN_E2E_WEB_ROOT || path.join(HERE, '../..'));
const WEB = path.join(ROOT, 'web');
const STATE = process.env.LEARN_E2E_DIR;
const MAX_BODY = 6 * 1024 * 1024; // Netlify's synchronous function payload cap

export function readStackEnv(dir) {
  const out = {};
  for (const line of fs.readFileSync(path.join(dir, 'stack.env'), 'utf8').split('\n')) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

// ---- netlify.toml headers -------------------------------------------------
export function parseHeaderBlocks(toml) {
  return toml.split(/^\[\[headers\]\]\s*$/m).slice(1).map((block) => {
    const body = block.split(/^\[\[/m)[0];
    const forM = /^\s*for\s*=\s*"([^"]+)"/m.exec(body);
    const values = {};
    const vals = body.split(/^\s*\[headers\.values\]\s*$/m)[1] || '';
    for (const line of vals.split('\n')) {
      const m = /^\s*([A-Za-z0-9-]+)\s*=\s*"(.*)"\s*$/.exec(line);
      if (m) values[m[1]] = m[2].replace(/\\"/g, '"');
    }
    return { for: forM ? forM[1] : null, values };
  }).filter((b) => b.for);
}

const globRe = (g) => new RegExp(`^${g.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);

function headersFor(blocks, urlPath) {
  const out = {};
  for (const b of blocks) if (globRe(b.for).test(urlPath)) Object.assign(out, b.values);
  return out;
}

// ---- redirects --------------------------------------------------------------
function learnRules(root) {
  const mine = (r) => isLearn(r) || r.to.startsWith('/.netlify/functions/learn-');
  const file = parseRedirectsFile(fs.readFileSync(path.join(root, 'web/_redirects'), 'utf8')).filter(mine);
  const toml = parseToml(fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8')).filter(mine);
  return [...file, ...toml];
}

function matchRule(rule, urlPath) {
  if (rule.from.endsWith('/*')) {
    const base = rule.from.slice(0, -1);
    if (!urlPath.startsWith(base)) return null;
    return rule.to.replace(':splat', urlPath.slice(base.length));
  }
  return rule.from === urlPath ? rule.to : null;
}

// ---- static -----------------------------------------------------------------
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.vtt': 'text/vtt',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.mp4': 'video/mp4',
};

// The file Netlify would serve for a path, or null. { file, slash } where
// slash means "a folder asked for without its trailing slash".
function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch (_) { return null; }
  const abs = path.join(WEB, rel);
  if (!abs.startsWith(WEB)) return null;
  try {
    const st = fs.statSync(abs);
    if (st.isFile()) return { file: abs };
    if (st.isDirectory()) {
      const idx = path.join(abs, 'index.html');
      if (fs.existsSync(idx)) return urlPath.endsWith('/') ? { file: idx } : { slash: true };
    }
  } catch (_) { /* not there */ }
  if (!urlPath.endsWith('/') && fs.existsSync(`${abs}.html`)) return { file: `${abs}.html` };
  return null;
}

// ---- functions ----------------------------------------------------------------
function loadFunctions() {
  return {
    'learn-api': loadCjs(path.join(ROOT, 'netlify/functions/learn-api.js')),
    'learn-mcp': loadCjs(path.join(ROOT, 'netlify/functions/learn-mcp.js')),
    'learn-oauth': loadCjs(path.join(ROOT, 'netlify/functions/learn-oauth.js')),
  };
}

async function runFunction(fn, req, res, body, urlObj) {
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
  headers['x-nf-client-connection-ip'] = headers['x-e2e-client-ip'] || req.socket.remoteAddress;
  delete headers['x-e2e-client-ip'];
  const event = {
    httpMethod: req.method,
    path: urlObj.pathname,
    headers,
    queryStringParameters: Object.fromEntries(urlObj.searchParams),
    rawQuery: urlObj.search.replace(/^\?/, ''),
    body: body.toString('utf8'),
    isBase64Encoded: false,
  };
  let out;
  try {
    out = await fn.handler(event, {});
  } catch (err) {
    console.error('function threw', err);
    out = { statusCode: 502, headers: { 'Content-Type': 'text/plain' }, body: 'function threw' };
  }
  res.writeHead(out.statusCode || 200, out.headers || {});
  res.end(out.body || '');
}

// ---- PostgREST proxy ---------------------------------------------------------------
function proxyRest(env, req, res, body, urlObj) {
  const target = `${urlObj.pathname.replace(/^\/rest\/v1/, '') || '/'}${urlObj.search}`;
  const headers = { ...req.headers };
  delete headers.host;
  delete headers['content-length'];
  const up = http.request({ host: '127.0.0.1', port: Number(env.REST_PORT), method: req.method, path: target, headers }, (r) => {
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  // A gateway in front of a stopped PostgREST answers 503, as Supabase's does.
  up.on('error', () => {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: 'local postgrest unreachable' }));
  });
  up.end(body.length ? body : undefined);
}

export function createServer({ env, port }) {
  const blocks = parseHeaderBlocks(fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8'));
  const rules = learnRules(ROOT);
  const fns = loadFunctions();
  const origin = `http://127.0.0.1:${port}`;

  return http.createServer((req, res) => {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) tooBig = true;
      else chunks.push(c);
    });
    req.on('end', async () => {
      const urlObj = new URL(req.url, origin);
      const p = urlObj.pathname;
      const body = Buffer.concat(chunks);
      if (tooBig) {
        res.writeHead(413, { 'Content-Type': 'text/plain' });
        res.end('payload too large');
        return;
      }
      if (p.startsWith('/rest/v1/')) return proxyRest(env, req, res, body, urlObj);
      const fnName = /^\/\.netlify\/functions\/([a-z-]+)(\/.*)?$/.exec(p);
      if (fnName) {
        const fn = fns[fnName[1]];
        if (!fn) { res.writeHead(404); res.end('no such function'); return; }
        return runFunction(fn, req, res, body, urlObj);
      }

      // A forced 200 rewrite to a function runs it with this request's path.
      for (const r of rules) {
        const to = r.force && r.status === 200 ? matchRule(r, p) : null;
        const fnTo = to && /^\/\.netlify\/functions\/([a-z-]+)(\/.*)?$/.exec(to);
        if (fnTo) {
          const fn = fns[fnTo[1]];
          if (!fn) { res.writeHead(404); res.end('no such function'); return; }
          return runFunction(fn, req, res, body, urlObj);
        }
      }

      const found = staticFile(p);
      if (!found || rules.some((r) => r.force && matchRule(r, p))) {
        for (const r of rules) {
          const to = matchRule(r, p);
          if (to && (!found || r.force)) {
            // A 404 rule serves its page with that status, as Netlify does.
            if (r.status === 404) {
              res.writeHead(404, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-store', ...headersFor(blocks, p) });
              res.end(fs.readFileSync(path.join(WEB, to)));
              return;
            }
            res.writeHead(r.status, { Location: `${to}${urlObj.search}`, ...headersFor(blocks, p) });
            res.end();
            return;
          }
        }
      }
      if (found && found.slash) {
        res.writeHead(301, { Location: `${p}/${urlObj.search}` });
        res.end();
        return;
      }
      const file = found ? found.file : path.join(WEB, '404.html');
      const status = found ? 200 : 404;
      const hdrs = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', ...headersFor(blocks, p) };
      // Local runs re-read every file: no caching surprises between runs.
      hdrs['Cache-Control'] = 'no-store';
      fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(status, hdrs);
        res.end(req.method === 'HEAD' ? undefined : data);
      });
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!STATE) {
    console.error('LEARN_E2E_DIR is not set (learn/dev/stack.sh up sets it)');
    process.exit(2);
  }
  const env = readStackEnv(STATE);
  const port = Number(process.env.LEARN_E2E_PORT || env.WEB_PORT);
  // The functions read process.env at call time. Telegram, Resend and email
  // variables are never set here (stack.sh also unsets them).
  for (const k of Object.keys(process.env)) if (/^(TELEGRAM|RESEND|EMAIL|FORUM_GROUP|ALERTS_TOPIC|ACTIVITY_TOPIC)/.test(k)) delete process.env[k];
  process.env.SUPABASE_URL = `http://127.0.0.1:${port}`;
  process.env.SUPABASE_SERVICE_ROLE_KEY = env.SERVICE_KEY;
  process.env.LEARN_COACH_PASSWORD = env.COACH_PASSWORD;
  // Netlify sets URL to the site's own address; learn-mcp allows it as an Origin.
  process.env.URL = `http://127.0.0.1:${port}`;
  // The sign-in door names this server as its issuer and the MCP resource.
  process.env.LEARN_OAUTH_BASE = `http://127.0.0.1:${port}`;
  createServer({ env, port }).listen(port, '127.0.0.1', () => {
    console.log(`learn-e2e server on http://127.0.0.1:${port}/ serving ${WEB}`);
  });
}
