// Renders a painting in a headless browser and crops square app icons from it:
// icons/icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png.
// Usage: node scripts/icons.mjs [seed]
// Needs Playwright installed globally; set PLAYWRIGHT_MODULE and CHROME_PATH
// if yours lives elsewhere.
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { readdirSync } from 'node:fs';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const seed = Number(process.argv[2] || 426558) >>> 0;
const pwPath = process.env.PLAYWRIGHT_MODULE || join(homedir(), '.nvm/versions/node', process.version, 'lib/node_modules/playwright/index.mjs');
const { chromium } = await import(pwPath);

function chromePath(){
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const base = join(homedir(), '.cache/ms-playwright');
  const dir = readdirSync(base).filter(d => d.startsWith('chromium_headless_shell-')).sort().pop();
  return dir ? join(base, dir, 'chrome-headless-shell-linux64/chrome-headless-shell') : undefined;
}

const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  if (req.url === '/__icons.html'){ res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>icons</title>'); return; }
  const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  try {
    const body = await readFile(join(root, p.endsWith('/') ? p + 'index.html' : p));
    res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' }); res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ executablePath: chromePath(), args: ['--no-sandbox'] });
try {
  const page = await browser.newPage();
  await page.goto(base + '/__icons.html');
  const icons = await page.evaluate(async seed => {
    const { createPainter } = await import('/js/paint.js');
    for (const [family, file] of [['JetBrains Mono', 'jetbrains-mono-latin'], ['Caveat', 'caveat-latin']]){
      document.fonts.add(await new FontFace(family, `url(/fonts/${file}.woff2)`).load());
    }
    const data = await (await fetch('/data/repo.json')).json();
    const sheet = document.createElement('canvas');
    const painter = createPainter(sheet, data);
    for (const _ of painter.paint(seed, { marks: false, channels: false }));
    const big = painter.lastLayout.slice().sort((a, b) => b.r - a.r)[0];
    // side / pool diameter: plain icons crop close; maskable keeps the pool
    // inside the centre safe circle.
    const crop = (size, spread) => {
      const side = Math.min(sheet.height, big.r * 2 * spread);
      const x = Math.max(0, Math.min(sheet.width - side, big.x - side / 2));
      const y = Math.max(0, Math.min(sheet.height - side, big.y - side / 2));
      const c = document.createElement('canvas'); c.width = c.height = size;
      const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
      g.drawImage(sheet, x, y, side, side, 0, 0, size, size);
      return c.toDataURL('image/png');
    };
    return {
      'icon-192.png': crop(192, 1.3),
      'icon-512.png': crop(512, 1.3),
      'icon-maskable-512.png': crop(512, 1.75),
      'apple-touch-icon.png': crop(180, 1.3)
    };
  }, seed);
  await mkdir(join(root, 'icons'), { recursive: true });
  for (const [name, url] of Object.entries(icons)){
    await writeFile(join(root, 'icons', name), Buffer.from(url.split(',')[1], 'base64'));
    console.log('wrote icons/' + name);
  }
} finally {
  await browser.close(); server.close();
}
