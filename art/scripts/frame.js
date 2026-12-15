// One timelapse frame, painted in the headless page (scripts/timelapse.mjs serves this file at
// /__frame.js next to public/). It uses paint.js's public API only: createPainter(canvas, data,
// { width, height, labelScale }) and paint(seed, opts) with a timelapse frame's options (the
// day's sizes, focus, commits and signature; see paintSteps). The data is the pinned layout from
// scripts/timelapse.mjs, so pools grow in place. The 16:9 card is the landscape painting with the
// date and the site mark along the top (the painting pencils the day's focus itself, top left).
// The 9:16 card is painted again on a portrait sheet (job.portrait) that fills the width, so the
// names can be read on a phone, with the title, date and focus above it and the mark below.
import { createPainter, W, H } from '/js/paint.js';

const PAPER = '#f6f1e6';
const INK = a => `rgba(60,56,50,${a})`;
let fonts = null;

export function loadFonts(){
  fonts ||= (async () => {
    for (const [family, file] of [['JetBrains Mono', 'jetbrains-mono-latin'], ['Caveat', 'caveat-latin'], ['Inter Tight', 'inter-tight-latin']])
      document.fonts.add(await new FontFace(family, `url(/fonts/${file}.woff2)`).load());
  })();
  return fonts;
}

function pencil(g, text, x, y, size, { a = .8, align = 'left', rot = 0, weight = 500 } = {}){
  g.save(); g.translate(x, y); g.rotate(rot);
  g.font = `${weight} ${size}px Caveat, cursive`; g.textAlign = align; g.fillStyle = INK(a);
  g.fillText(text, 0, 0); g.restore();
}

// Shrink a line of pencil until it fits `max` pixels.
function fitSize(g, text, size, max){
  for (; size > 18; size -= 2){ g.font = `500 ${size}px Caveat, cursive`; if (g.measureText(text).width <= max) break; }
  return size;
}

function card(w, h){
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.fillStyle = PAPER; g.fillRect(0, 0, w, h);
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  return { c, g };
}

// Downscale in halves so the wash stays soft (the painting is 2400 wide).
function scaled(sheet, w, h){
  let src = sheet;
  while (src.width / 2 >= w * 1.05){
    const t = document.createElement('canvas'); t.width = Math.round(src.width / 2); t.height = Math.round(src.height / 2);
    const tg = t.getContext('2d'); tg.imageSmoothingQuality = 'high'; tg.drawImage(src, 0, 0, t.width, t.height); src = t;
  }
  return src;
}

// -> { h, v }: JPEG data URLs of the 1920x1080 and 1080x1920 frames.
export async function renderFrame({ data, opts, seed, date, focus, mark, title, portrait = null, jpeg = 0.86 }){
  await loadFonts();
  const sheet = document.createElement('canvas');
  for (const _ of createPainter(sheet, data).paint(seed, opts));

  // 16:9: the date and the mark along the top, the painting below them.
  const H1 = card(1920, 1080), g = H1.g;
  const top = 108, ph = 1080 - top - 14, pw = Math.round(ph * W / H), px = Math.round((1920 - pw) / 2);
  g.drawImage(scaled(sheet, pw, ph), px, top, pw, ph);
  pencil(g, date, 64, 76, 62, { a: .85, rot: -.008 });
  pencil(g, mark, 1920 - 64, 72, 32, { a: .55, align: 'right' });

  // 9:16: a portrait sheet 40px in from each side, title, date and focus above it, the mark below.
  // Without a portrait paper (an older job), the landscape painting fills the width instead.
  const V = card(1080, 1920), v = V.g;
  let src = sheet;
  if (portrait){
    src = document.createElement('canvas');
    for (const _ of createPainter(src, data, portrait).paint(seed, { ...opts, note: false }));
  }
  const vw = portrait ? 1000 : 1080, vh = Math.round(vw * src.height / src.width), vx = Math.round((1080 - vw) / 2);
  const vy = Math.min(1920 - vh - 150, 400);
  v.drawImage(scaled(src, vw, vh), vx, vy, vw, vh);
  pencil(v, title, 540, vy - 250, fitSize(v, title, 92, 960), { a: .85, align: 'center', rot: -.01 });
  pencil(v, date, 540, vy - 150, 64, { a: .8, align: 'center' });
  pencil(v, focus, 540, vy - 70, fitSize(v, focus, 46, 1000), { a: .7, align: 'center' });
  pencil(v, mark, 540, Math.min(1880, vy + vh + 100), 40, { a: .55, align: 'center' });

  return { h: H1.c.toDataURL('image/jpeg', jpeg), v: V.c.toDataURL('image/jpeg', jpeg) };
}
