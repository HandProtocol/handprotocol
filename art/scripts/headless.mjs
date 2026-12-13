// A headless Chromium page over a tiny static server on public/, for scripts that paint
// (scripts/daily.mjs, scripts/timelapse.mjs). Playwright is optional: when it or its browser is missing, open() says why
// and returns null, and the caller carries on without pictures.
// PLAYWRIGHT_MODULE and CHROME_PATH override where they are looked for.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { homedir } from 'node:os';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };

function chromePath(){
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const base = join(homedir(), '.cache/ms-playwright');
  if (!existsSync(base)) return undefined;
  const dir = readdirSync(base).filter(d => d.startsWith('chromium_headless_shell-')).sort().pop();
  const p = dir && join(base, dir, 'chrome-headless-shell-linux64/chrome-headless-shell');
  return p && existsSync(p) ? p : undefined; // undefined: Playwright's own default
}

async function loadPlaywright(){
  const tries = [process.env.PLAYWRIGHT_MODULE, 'playwright',
    join(homedir(), '.nvm/versions/node', process.version, 'lib/node_modules/playwright/index.mjs'),
    join(process.execPath, '../../lib/node_modules/playwright/index.mjs')].filter(Boolean);
  for (const t of tries){
    try { return await import(t); } catch { /* next */ }
  }
  return null;
}

// -> { page, close } or { page: null, why }.
// extra maps a URL path to a file outside root (scripts/frame.js for scripts/timelapse.mjs).
export async function open(root, { extra = {} } = {}){
  const pw = await loadPlaywright();
  if (!pw?.chromium) return { page: null, why: 'Playwright is not installed' };
  const server = createServer(async (req, res) => {
    if (req.url === '/__paint.html'){ res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>paint</title>'); return; }
    if (Object.hasOwn(extra, req.url)){
      try { const body = await readFile(extra[req.url]); res.writeHead(200, { 'content-type': TYPES[extname(req.url)] || 'application/octet-stream' }); res.end(body); }
      catch { res.writeHead(404); res.end(); }
      return;
    }
    const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    try {
      const body = await readFile(join(root, p.endsWith('/') ? p + 'index.html' : p));
      res.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream' }); res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  let browser;
  try {
    browser = await pw.chromium.launch({ executablePath: chromePath(), args: ['--no-sandbox'] });
  } catch (err) {
    server.close();
    return { page: null, why: 'no headless browser (' + String(err.message).split('\n')[0] + ')' };
  }
  const close = async () => { try { await browser.close(); } finally { server.close(); } };
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/__paint.html`);
    return { page, close };
  } catch (err) {
    await close().catch(() => {});
    throw err;
  }
}
