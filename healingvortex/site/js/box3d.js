/* The hero box in 3D: it shivers, opens, and the stones come out into a slow vortex.
   Loaded late by app.js. three.js r188, minified, served from this site. */
import {
  BackSide, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, CircleGeometry, Color, CylinderGeometry,
  DirectionalLight, DoubleSide, Euler, Group, HemisphereLight, IcosahedronGeometry, LatheGeometry, Matrix4, Mesh,
  MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, NeutralToneMapping, PMREMGenerator, PerspectiveCamera,
  PlaneGeometry, PointLight, Quaternion, SRGBColorSpace, Scene, TorusGeometry, Vector2, Vector3, WebGLRenderer
} from '../assets/vendor/three/three.module.min.js';

/* The logo colours and the box tokens from base.css, as sRGB */
const TEAL = '#51c2c8', GREEN = '#5fc19b', YELLOW = '#dbd343', AMBER = '#f7b44c', CORAL = '#ed654d', RED = '#e92749', PINK = '#ed4f9a', LAVENDER = '#af96c6';
const BOX_TOP = '#256f77', BOX_LEFT = '#0d4e56', BOX_SIDE = '#06373e', BOX_IN = '#0a4048', BAND = '#f3f8fa', SEAL = '#dd2341', SEAL_DARK = '#bc1533', SEAL_INK = '#fafcfd';

/* Box size: x across the front, y up, z towards the front */
const W = 2, H = 1.12, D = 1.7, WALL = 0.05, LID_H = 0.36, HANG = 0.07, BAND_W = 0.44;
const YAW = 0.6;          /* the sealed front turns to the right, as in the drawing */
const LID_OPEN = 2.3;    /* radians */

/* ---------- geometry: every part is one buffer with its colours baked per facet ---------- */
const noise = (n) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };
const at = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) =>
  new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(rx, ry, rz)), new Vector3(sx, sy, sz));

function part(geometry, colour, matrix, cut = 0.06) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (matrix) g.applyMatrix4(matrix);
  return { pos: g.attributes.position.array, colour: new Color(colour), cut };
}
/* cut: how far each facet drifts from the base colour. Large on gems, slight on card. */
function build(parts) {
  const size = parts.reduce((n, p) => n + p.pos.length, 0);
  const pos = new Float32Array(size), col = new Float32Array(size);
  const c = new Color(), white = new Color(1, 1, 1);
  let o = 0;
  for (const p of parts) {
    pos.set(p.pos, o);
    for (let i = 0; i < p.pos.length; i += 9) {
      const k = noise(i / 9 + p.pos.length) * 2 - 1;
      c.copy(p.colour).multiplyScalar(1 + k * p.cut);
      if (k > 0 && p.cut > 0.15) c.lerp(white, k * p.cut * 0.6);
      for (let v = 0; v < 9; v += 3) c.toArray(col, o + i + v);
    }
    o += p.pos.length;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('color', new BufferAttribute(col, 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}
const slab = (w, h, d, x, y, z, colour, cut) => part(new BoxGeometry(w, h, d), colour, at(x, y, z), cut);

function bodyGeometry() {
  const y = H / 2;
  return build([
    slab(W, H, WALL, 0, y, (D - WALL) / 2, BOX_LEFT, 0.12), slab(W, H, WALL, 0, y, (WALL - D) / 2, BOX_IN),
    slab(WALL, H, D - WALL * 2, (WALL - W) / 2, y, 0, BOX_SIDE, 0.12), slab(WALL, H, D - WALL * 2, (W - WALL) / 2, y, 0, BOX_LEFT, 0.12),
    slab(W - WALL, WALL, D - WALL, 0, WALL / 2, 0, BOX_IN),
    slab(BAND_W, H + 0.004, 0.02, 0, y, D / 2 + 0.006, BAND, 0.02),
    /* the wax seal, a little uneven at the edge */
    part(sealDisc(), SEAL_DARK, at(0, 0.4, D / 2 + 0.04, Math.PI / 2), 0.1)
  ]);
}
function sealDisc() {
  const g = new CylinderGeometry(0.3, 0.325, 0.07, 26, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const a = Math.round(Math.atan2(p.getZ(i), p.getX(i)) * 26 / (2 * Math.PI) + 26) % 26;
    const k = 1 + (noise(a) - 0.5) * 0.07;
    p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k);
  }
  return g;
}
/* The lid's origin is its hinge: the bottom of its back edge */
function lidGeometry() {
  const w = W + HANG * 2, d = D + HANG * 2, top = LID_H - WALL / 2, z = d / 2;
  return build([
    slab(w, WALL, d, 0, top, z, BOX_TOP, 0.12),
    slab(w - WALL * 2, 0.01, d - WALL * 2, 0, top - WALL / 2 - 0.006, z, BOX_LEFT, 0.1),
    slab(w, LID_H - WALL, WALL, 0, (LID_H - WALL) / 2, d - WALL / 2, BOX_LEFT, 0.12), slab(w, LID_H - WALL, WALL, 0, (LID_H - WALL) / 2, WALL / 2, BOX_LEFT),
    slab(WALL, LID_H - WALL, d - WALL * 2, (WALL - w) / 2, (LID_H - WALL) / 2, z, BOX_SIDE, 0.12), slab(WALL, LID_H - WALL, d - WALL * 2, (w - WALL) / 2, (LID_H - WALL) / 2, z, BOX_LEFT, 0.12),
    slab(BAND_W, 0.02, d + 0.03, 0, LID_H + 0.006, z, BAND, 0.02),
    slab(BAND_W, LID_H + 0.01, 0.02, 0, LID_H / 2, d + 0.006, BAND, 0.02)
  ]);
}
/* Tissue: two zigzag collars round the inside of the rim, and a crumpled bed */
function tissueGeometry() {
  const parts = [];
  const strip = (x0, z0, x1, z1, n, high, out, colour, seed) => {
    const v = [];
    const nx = (z1 - z0), nz = -(x1 - x0), len = Math.hypot(nx, nz);
    const p = (t, y, lean) => [x0 + (x1 - x0) * t + nx / len * lean, y, z0 + (z1 - z0) * t + nz / len * lean];
    for (let i = 0; i < n; i++) {
      const a = p(i / n, 0, 0), b = p((i + 1) / n, 0, 0);
      const tip = p((i + 0.35 + noise(seed + i) * 0.3) / n, high * (0.72 + noise(seed * 3 + i) * 0.45), out * (0.6 + noise(seed + i * 7) * 0.8));
      const l = p(i / n, high * 0.42, out * 0.4), r = p((i + 1) / n, high * 0.42, out * 0.4);
      v.push(...a, ...b, ...l, ...b, ...r, ...l, ...l, ...r, ...tip);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(v), 3));
    parts.push(part(g, colour, null, 0.16));
  };
  const collar = (x, z, high, out, colour, s) => {
    strip(x, z, -x, z, 7, high, out, colour, s); strip(-x, -z, x, -z, 7, high, out, colour, s + 20);
    strip(-x, z, -x, -z, 6, high, out, colour, s + 40); strip(x, -z, x, z, 6, high, out, colour, s + 60);
  };
  collar(W / 2 - WALL - 0.02, D / 2 - WALL - 0.02, 0.62, -0.07, PINK, 1);
  collar(W / 2 - WALL - 0.13, D / 2 - WALL - 0.13, 0.52, -0.02, '#f7a3cb', 9);
  const bed = new PlaneGeometry(W - 0.3, D - 0.3, 8, 7).rotateX(-Math.PI / 2);
  const p = bed.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, 0.1 + noise(i + 3) * 0.2);
  parts.push(part(bed, '#f9b8d6', null, 0.12));
  return build(parts);
}

/* Stones, each about one unit tall before it is scaled */
const lathe = (points, sides) => new LatheGeometry(points.map(([r, y]) => new Vector2(r, y)), sides);
const crystal = (r, h, twin) => lathe(twin
  ? [[0, -h], [r * 0.95, -h * 0.58], [r, h * 0.5], [0, h]]
  : [[0, -h], [r * 0.8, -h * 0.98], [r, h * 0.42], [0, h]], 6);
function lump(detail, rough, sx, sy, sz, seed) {
  const g = new IcosahedronGeometry(1, detail), p = g.attributes.position, v = new Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const key = Math.round(v.x * 50) * 3.1 + Math.round(v.y * 50) * 7.7 + Math.round(v.z * 50) * 13.3 + seed;
    v.multiplyScalar(1 - rough * noise(key));
    p.setXYZ(i, v.x * sx, v.y * sy, v.z * sz);
  }
  return g;
}
const point = (colour) => build([part(crystal(0.36, 1, true), colour, at(0, 0, 0, 0.0, 0.3, 0.05), 0.3)]);
const raw = (colour, seed) => build([part(lump(1, 0.5, 1.25, 0.9, 0.86, seed), colour, null, 0.24)]);
const pebble = (colour, seed) => build([part(lump(1, 0.07, 1.08, 0.62, 0.84, seed), colour, null, 0.1)]);
const cluster = (colour) => build([
  part(crystal(0.25, 0.8), colour, at(0, 0.15, 0, 0, 0.2, 0.04), 0.3), part(crystal(0.19, 0.6), colour, at(0.34, -0.06, 0.06, 0.1, 0, -0.5), 0.3),
  part(crystal(0.2, 0.62), colour, at(-0.34, -0.04, 0.04, 0.05, 0.4, 0.45), 0.3), part(crystal(0.17, 0.5), colour, at(0.08, -0.1, 0.32, 0.6, 0, -0.1), 0.3),
  part(crystal(0.17, 0.52), colour, at(-0.06, -0.08, -0.32, -0.55, 0, 0.15), 0.3), part(lump(1, 0.3, 0.52, 0.26, 0.46, 5), colour, at(0, -0.55, 0), 0.3)
]);
const pendant = (colour) => build([
  part(lathe([[0, -1], [0.44, 0.12], [0.26, 0.42], [0, 0.46]], 6), colour, null, 0.3),
  part(new CylinderGeometry(0.2, 0.29, 0.2, 6), '#c9d1d6', at(0, 0.5, 0), 0.12), part(new TorusGeometry(0.17, 0.05, 5, 12), '#dde4e8', at(0, 0.76, 0), 0.12)
]);
const card = () => build([
  slab(1.1, 1.5, 0.05, 0, 0, 0, '#f3f8fa', 0.02), slab(0.98, 1.38, 0.056, 0, 0, 0, '#cfeef0', 0.01),
  part(crystal(0.2, 0.36, true), LAVENDER, at(0, 0.22, 0.03, 0, 0.3, 0.2, 1, 1, 0.25), 0.3), part(crystal(0.2, 0.36, true), PINK, at(0, 0.22, -0.03, 0, 0.3, 0.2, 1, 1, 0.25), 0.3),
  slab(0.6, 0.06, 0.066, 0, -0.32, 0, '#256f77', 0), slab(0.4, 0.06, 0.066, 0, -0.46, 0, '#256f77', 0)
]);
const candle = () => build([
  part(new CylinderGeometry(0.62, 0.62, 0.86, 18), GREEN, at(0, -0.2, 0), 0.08), part(new CylinderGeometry(0.635, 0.635, 0.34, 18, 1, true), '#f3f8fa', at(0, -0.2, 0), 0.02),
  part(new CylinderGeometry(0.55, 0.55, 0.06, 18), '#fbfdfe', at(0, 0.25, 0), 0.02), part(new CylinderGeometry(0.03, 0.03, 0.2, 5), '#202225', at(0, 0.36, 0), 0),
  part(lathe([[0, -0.16], [0.12, -0.02], [0, 0.32]], 6), AMBER, at(0, 0.58, 0), 0.25)
]);

/* What comes out, in order: shape, size, orbit radius, orbit height, speed, starting angle */
const PIECES = [
  [() => point(LAVENDER), 0.52, 1.8, 1.95, 0.2, 2.75],
  [() => cluster(PINK), 0.52, 1.25, 2.75, 0.24, 0.35],
  [() => pebble(RED, 2), 0.3, 1.9, 2.2, 0.2, 0.95],
  [() => raw(AMBER, 4), 0.38, 1.6, 2.8, 0.22, 4.3],
  [() => point(TEAL), 0.46, 0.55, 3.35, 0.36, 5.4],
  [() => pebble(YELLOW, 8), 0.28, 1.25, 1.85, 0.25, 1.7],
  [() => card(), 0.34, 2.1, 2.5, 0.2, 5.9],
  [() => build([part(new IcosahedronGeometry(1, 2), CORAL, null, 0.1)]), 0.27, 0.6, 2.05, 0.34, 2.2],
  [() => raw(TEAL, 6), 0.32, 2.0, 2.3, 0.2, 3.6],
  [() => pendant(GREEN), 0.42, 1.2, 3.4, 0.26, 2.5],
  [() => candle(), 0.32, 1.95, 2.1, 0.2, 5.0],
  [() => pebble(LAVENDER, 12), 0.22, 1.0, 1.95, 0.3, 4.6]
];
const TILT = 0.42;        /* the vortex leans: low in front, high behind, so it clears the open lid */
const RISE = 1.15, GAP = 0.085;

const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : (1 - Math.pow(2, -10 * t)) / (1 - 1 / 1024));
const clamp = (t) => Math.min(1, Math.max(0, t));

function gradient(draw, w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

export async function start(hero, options) {
  const art = hero.querySelector('.hero-art');
  const root = document.documentElement;
  const frozen = options.frozen;
  const small = matchMedia('(max-width: 699px)');
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  await document.fonts.load('800 100px Gabarito', '1.11').catch(() => {});

  const canvas = document.createElement('canvas');
  canvas.className = 'box3d';
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setClearColor(0, 0);
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1;

  const scene = new Scene();
  const camera = new PerspectiveCamera(26, 1, 1, 60);

  /* Reflections: a small pale studio with bright panels, drawn once */
  {
    const studio = new Scene();
    const box = new BoxGeometry(1, 1, 1);
    const panel = (level, x, y, z, sx, sy, sz) => {
      const m = new Mesh(box, new MeshBasicMaterial({ color: new Color(level, level, level) }));
      m.position.set(x, y, z); m.scale.set(sx, sy, sz); studio.add(m);
    };
    studio.add(new Mesh(new IcosahedronGeometry(12, 2), new MeshBasicMaterial({ color: new Color(0.26, 0.3, 0.33), side: BackSide })));
    panel(9, 0, 9, 1, 7, 0.2, 4); panel(7, -8, 3, 4, 0.2, 6, 2.4); panel(5, 7, 2, 6, 2, 5, 0.2); panel(3, 3, 5, -8, 5, 2, 0.2); panel(0.05, 0, -8, 0, 14, 0.2, 14);
    const pmrem = new PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(studio, 0.03).texture;
    pmrem.dispose();
    studio.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  }
  const sun = new DirectionalLight('#ffffff', 2.7);
  sun.position.set(4, 5, 3.4);
  scene.add(sun, new HemisphereLight('#ffffff', '#8fb4c0', 0.45));

  const boxPaint = new MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.55, envMapIntensity: 0.55 });
  const polish = new MeshPhysicalMaterial({ vertexColors: true, flatShading: true, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.2 });
  const paper = new MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, side: DoubleSide, emissive: PINK, emissiveIntensity: 0, envMapIntensity: 0.7 });

  const world = new Group();   /* leans toward the pointer */
  const turned = new Group();  /* the box's own angle; the stones share it */
  const box = new Group();     /* shivers */
  turned.rotation.y = YAW;
  world.add(turned); turned.add(box); scene.add(world);

  const soft = gradient((x, w, h) => {
    const g = x.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(12,40,48,.62)'); g.addColorStop(0.55, 'rgba(12,40,48,.3)'); g.addColorStop(1, 'rgba(12,40,48,0)');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
  }, 128, 128);
  const shadow = new Mesh(new PlaneGeometry(3.7, 3.3), new MeshBasicMaterial({ map: soft, transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = -0.02;
  turned.add(shadow);

  const body = new Mesh(bodyGeometry(), boxPaint);
  const lid = new Mesh(lidGeometry(), boxPaint);
  lid.position.set(0, H - LID_H + WALL + 0.015, -D / 2 - HANG);
  const lidY = lid.position.y;
  const tissue = new Mesh(tissueGeometry(), paper);
  tissue.position.y = 0.66;
  const face = new Mesh(new CircleGeometry(0.285, 40), new MeshStandardMaterial({
    roughness: 0.4, envMapIntensity: 0.6,
    map: gradient((x, w) => {
      x.fillStyle = SEAL; x.fillRect(0, 0, w, w);
      x.fillStyle = SEAL_DARK; x.beginPath(); x.moveTo(0, w); x.lineTo(w, 0); x.lineTo(w, w); x.fill();
      x.strokeStyle = SEAL_INK; x.globalAlpha = 0.75; x.lineWidth = 5; x.beginPath(); x.arc(w / 2, w / 2, w * 0.41, 0, 7); x.stroke();
      x.globalAlpha = 1; x.fillStyle = SEAL_INK; x.font = '800 94px Gabarito, system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
      x.fillText('1.11', w / 2, w / 2 + 33);
    }, 256, 256)
  }));
  face.material.map.anisotropy = 4;
  face.position.set(0, 0.4, D / 2 + 0.077);
  box.add(body, lid, tissue, face);

  /* Light out of the box: a soft glow standing in the mouth, square to the viewer, and a lamp among the tissue */
  const flare = new Mesh(new PlaneGeometry(4.4, 4.4), new MeshBasicMaterial({
    transparent: true, depthWrite: false, opacity: 0,
    map: gradient((x, w, h) => {
      const g = x.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(255,238,120,.9)'); g.addColorStop(0.3, 'rgba(255,236,140,.45)'); g.addColorStop(0.65, 'rgba(255,238,150,.13)'); g.addColorStop(1, 'rgba(255,240,170,0)');
      x.fillStyle = g; x.fillRect(0, 0, w, h);
    }, 256, 256)
  }));
  flare.position.y = H + 0.25; flare.rotation.y = -YAW;
  turned.add(flare);
  const lamp = new PointLight('#ffe58a', 0, 5, 1.6);
  lamp.position.set(0, H + 0.35, 0);
  turned.add(lamp);

  const pieces = PIECES.map(([make, size, r, h, speed, a], i) => {
    const mesh = new Mesh(make(), polish);
    turned.add(mesh);
    return { mesh, size, r, h, speed, a, i, sx: 0.1 + noise(i + 50) * 0.25, sy: 0.35 + noise(i + 70) * 0.35, rx: (noise(i + 90) - 0.5) * 0.9, rz: (noise(i + 110) - 0.5) * 0.9, born: RISE + i * GAP };
  });

  /* ---------- the one timeline ---------- */
  let grow = 1, lift = 0;
  function pose(t) {
    const shake = t > 0.2 && t < 0.62 ? Math.sin((t - 0.2) / 0.42 * Math.PI) : 0;
    box.rotation.z = Math.sin(t * 62) * 0.02 * shake;
    box.position.y = Math.abs(Math.sin(t * 31)) * 0.035 * shake;
    const open = ease((t - 0.7) / 0.9);
    /* shut, it sits exactly where the drawn box was; opening, it settles lower to make room */
    const settle = ease((t - 0.7) / 1.5);
    world.scale.setScalar(grow + (1 - grow) * settle);
    world.position.y = lift * (1 - settle);
    lid.rotation.x = -LID_OPEN * open;
    lid.position.y = lidY + 0.02 * shake * Math.abs(Math.sin(t * 40));
    const puff = ease((t - 0.8) / 1.1);
    tissue.scale.y = 0.55 + 0.6 * puff;
    const spill = ease((t - 0.72) / 0.8) * (1 - 0.4 * clamp((t - 2.6) / 2));
    flare.material.opacity = spill;
    lamp.intensity = 5 * spill;
    paper.emissiveIntensity = 0.35 * spill;
    for (const p of pieces) {
      const age = t - p.born, m = p.mesh;
      m.visible = age > 0;
      if (!m.visible) continue;
      const up = ease(age / 2.4), out = ease((age - 0.12) / 3);
      const a = p.a + p.speed * age - 1.5 * (1 - out);
      const x = Math.cos(a) * p.r, z = Math.sin(a) * p.r * 0.95;
      const y = p.h - z * TILT;
      m.position.set(x * out, 0.7 + (y - 0.7) * up + 2.2 * up * (1 - up), z * out);
      m.rotation.set(p.rx + Math.sin(t * p.sx + p.i) * 0.35, p.i + t * p.sy + 3 * out, p.rz + Math.cos(t * p.sx + p.i) * 0.25);
      m.scale.setScalar(p.size * (0.35 + 0.65 * ease(age / 0.9)));
    }
  }

  /* ---------- framing: everything the vortex ever reaches fits the canvas ---------- */
  const reach = [];
  const add = (x, y, z, pad) => { for (const dx of [-pad, pad]) for (const dy of [-pad, pad]) reach.push(new Vector3(x + dx, y + dy, z)); };
  for (const p of pieces) for (let k = 0; k < 24; k++) {
    const a = k / 24 * 2 * Math.PI, z = Math.sin(a) * p.r * 0.95;
    add(Math.cos(a) * p.r, p.h - z * TILT, z, p.size * 0.95);
  }
  const corners = [];
  for (const x of [-1, 1]) for (const z of [-1, 1]) for (const y of [0, H]) corners.push(new Vector3(x * (W / 2 + HANG), y, z * (D / 2 + HANG)));
  reach.push(...corners);
  for (const x of [-1, 1]) reach.push(new Vector3(x * 1.3, -0.1, 1.2));   /* room for the shadow */
  for (const x of [-1, 1]) reach.push(new Vector3(x * (W / 2 + HANG), lidY + Math.sin(LID_OPEN) * (D + HANG * 2), -D / 2 - HANG + Math.cos(LID_OPEN) * (D + HANG * 2)));
  for (const v of reach) v.applyAxisAngle(camera.up, YAW);

  const look = new Vector3(0, 1.4, 0), away = new Vector3(0, Math.sin(0.4), Math.cos(0.4)), v = new Vector3();
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'replay';
  button.setAttribute('aria-label', 'Open the box again');
  button.hidden = true;
  hero.querySelector('.hero-act').after(button);

  let tier = 0;
  function frame() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(tier ? 1 : Math.min(devicePixelRatio || 1, small.matches ? 1.5 : 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    look.set(0, 1.4, 0);
    let far = 12;
    for (let n = 0; n < 14; n++) {
      camera.position.copy(away).multiplyScalar(far).add(look);
      camera.lookAt(look);
      camera.updateMatrixWorld();
      let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
      for (const p of reach) {
        v.copy(p).project(camera);
        x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
      }
      const half = Math.tan(camera.fov * Math.PI / 360) * far;
      v.set(1, 0, 0).applyQuaternion(camera.quaternion);
      look.addScaledVector(v, (x0 + x1) / 2 * half * camera.aspect);
      v.set(0, 1, 0).applyQuaternion(camera.quaternion);
      look.addScaledVector(v, (y0 + y1) / 2 * half);
      far *= Math.max(x1 - x0, y1 - y0) / 2 / 0.965;
    }
    /* the replay button sits over the drawn-out box */
    const c = canvas.getBoundingClientRect(), o = hero.getBoundingClientRect();
    let x0 = 1e5, x1 = 0, y0 = 1e5, y1 = 0;
    for (const p of corners) {
      v.copy(p).project(camera);
      const x = (v.x + 1) / 2 * w, y = (1 - v.y) / 2 * h;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const drawn = art.querySelector('.box').getBoundingClientRect();
    const unit = h / (2 * Math.tan(camera.fov * Math.PI / 360) * far) * Math.cos(0.4);
    grow = drawn.width / (x1 - x0);
    lift = (c.top + (y0 + y1) / 2 - drawn.top - drawn.height / 2) / unit - (grow - 1) * H / 2;
    Object.assign(button.style, { left: `${c.left - o.left + x0}px`, top: `${c.top - o.top + y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` });
  }

  /* ---------- running ---------- */
  let t = frozen === null ? 0 : frozen, last = 0, raf = 0, ready = false, onScreen = true, lost = false;
  let px = 0, py = 0, lx = 0, ly = 0;
  /* A slow device gets a lighter scene: first fewer pixels, then the opening once and a still. */
  let slowSum = 0, slowN = 0, rest = false;
  const paused = () => root.classList.contains('motion-off');
  function draw() {
    world.rotation.set(ly * 0.07, lx * 0.12, 0);
    pose(t);
    renderer.render(scene, camera);
  }
  function tick(now) {
    raf = requestAnimationFrame(tick);
    const raw = now - last;
    const dt = Math.min(0.25, raw / 1000);
    last = now;
    t += dt;
    /* judge the frame rate every second and a half of drawing, after the first second has warmed up */
    if (raw < 400 && t > 1) { slowSum += raw; slowN++; }
    if (slowSum >= 1500 && tier < 2) {
      const each = slowSum / slowN;
      slowSum = slowN = 0;
      if (each > 80) { tier = 2; t = Math.max(t, 9.01); frame(); }
      else if (each > 36 && ++tier === 1) frame();
    }
    if (window.__hvdebug) canvas.dataset.q = `${tier}${rest ? ' rest' : ''} t=${t.toFixed(1)}`;
    if (tier === 2 && t > 9) { rest = true; draw(); sync(); if (window.__hvdebug) canvas.dataset.q = `${tier} rest t=${t.toFixed(1)}`; return; }
    const k = 1 - Math.exp(-dt * 4);
    lx += (px - lx) * k; ly += (py - ly) * k;
    draw();
  }
  function sync() {
    const run = ready && !lost && frozen === null && onScreen && !document.hidden && !paused() && !still.matches && !rest;
    if (run && !raf) { last = performance.now(); raf = requestAnimationFrame(tick); }
    if (!run && raf) { cancelAnimationFrame(raf); raf = 0; }
    button.hidden = !ready || lost || paused() || still.matches;
    hero.classList.toggle('is-3d', ready && !lost && !still.matches);
  }

  art.append(canvas);
  frame();
  pose(9);
  if (renderer.extensions.has('KHR_parallel_shader_compile')) await renderer.compileAsync(scene, camera);
  else renderer.compile(scene, camera);
  draw();
  hero.classList.add('is-3d-in');
  if (frozen === null) await new Promise((r) => setTimeout(r, 320));
  ready = true;
  sync();

  new ResizeObserver(() => { frame(); draw(); }).observe(canvas);
  new IntersectionObserver((e) => { onScreen = e[e.length - 1].isIntersecting; sync(); }).observe(canvas);
  new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('visibilitychange', sync);
  still.addEventListener('change', sync);
  canvas.addEventListener('webglcontextlost', () => { lost = true; hero.classList.remove('is-3d-in'); sync(); });
  if (matchMedia('(hover: hover) and (min-width: 960px)').matches) {
    addEventListener('pointermove', (e) => { px = e.clientX / innerWidth * 2 - 1; py = e.clientY / innerHeight * 2 - 1; }, { passive: true });
  }
  button.addEventListener('click', () => { if (frozen === null) { t = 0; rest = false; sync(); } });
  if (frozen !== null) window.hvBox = { renderer, pieces, pose, draw, lid, turned, at: (s) => { t = s; draw(); } };
}
