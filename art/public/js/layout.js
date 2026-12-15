// The desk layout: painting | splitter | colour map. Pure maths, no DOM, so the tests can drive it.
// The splitter's value is the painting's share of the row, in percent (the primary pane, as the
// ARIA window-splitter pattern has it); what is stored is the colour map's width in CSS pixels,
// which stays the same feel when the window changes size.

export const MAP_DEFAULT = 330, MAP_MIN = 240, MAP_MAX = 620, PAINT_MIN = 420, SPLIT_W = 14;
export const STEP = 16, BIG_STEP = 64;
export const STORE_KEY = 'hand-art-layout';

// The widest the map may be in a row this wide (the painting keeps at least PAINT_MIN).
export const maxMapWidth = total => Math.max(MAP_MIN, Math.min(MAP_MAX, Math.floor(total - SPLIT_W - PAINT_MIN)));

export function clampMap(w, total){
  const n = Number(w);
  const v = Number.isFinite(n) ? Math.round(n) : MAP_DEFAULT;
  return Math.min(maxMapWidth(total), Math.max(MAP_MIN, v));
}

// Pointer at clientX over a row spanning [left, right]: the map is what lies right of the splitter's centre.
export const mapFromPointer = (clientX, left, right) => clampMap(right - clientX - SPLIT_W / 2, right - left);

// Keyboard: ArrowLeft/Right move the splitter (so the map grows as it moves left), Home/End go to
// the ends, PageUp/PageDown take big steps. Returns the new width, or null for any other key.
export function mapFromKey(key, w, total, { shift = false } = {}){
  const step = shift ? BIG_STEP : STEP;
  switch (key){
    case 'ArrowLeft': return clampMap(w + step, total);
    case 'ArrowRight': return clampMap(w - step, total);
    case 'PageUp': return clampMap(w + BIG_STEP, total);
    case 'PageDown': return clampMap(w - BIG_STEP, total);
    case 'Home': return maxMapWidth(total);   // splitter all the way left
    case 'End': return MAP_MIN;               // splitter all the way right
    default: return null;
  }
}

// The splitter's aria values: the painting's share of the row.
export function splitValues(w, total){
  const pct = x => Math.round((total - SPLIT_W - x) / total * 100);
  return { now: pct(clampMap(w, total)), min: pct(maxMapWidth(total)), max: pct(MAP_MIN) };
}

// What localStorage holds, read back safely: { map, collapsed }.
export function readStored(text){
  let o = null;
  try { o = JSON.parse(text); } catch { /* ignore */ }
  const map = o && Number.isFinite(o.map) ? Math.min(MAP_MAX, Math.max(MAP_MIN, Math.round(o.map))) : MAP_DEFAULT;
  return { map, collapsed: !!(o && o.collapsed === true) };
}
export const writeStored = ({ map, collapsed }) => JSON.stringify({ map: Math.round(map), collapsed: !!collapsed });

// The largest box of the given aspect that fits [w, h].
export function fit(w, h, aspect){
  if (!(w > 0 && h > 0)) return { width: 0, height: 0 };
  return w / h > aspect ? { width: h * aspect, height: h } : { width: w, height: w / aspect };
}

// A point on screen to canvas pixels, given the canvas's on-screen box.
export const toCanvasPoint = (clientX, clientY, box, W, H) => ({ x: (clientX - box.left) / box.width * W, y: (clientY - box.top) / box.height * H });
