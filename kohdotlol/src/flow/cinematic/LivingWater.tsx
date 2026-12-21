/**
 * LivingWater: keeps the picture alive while the film holds a frame.
 *
 * The camera in the film never stops, so a looped rest state jumps back every
 * pass. The state holds one frame instead, and this layer draws moving water
 * over it in WebGL. No camera movement, no seam. Three things move:
 *
 * - the pool ripples (water is found by its colour: blue well above red);
 * - water that is falling in the picture runs along its own path (`runs`);
 * - light off the pool plays over the stone. On a phone the booking panel covers
 *   the pool, so on the steps with no falling water this light is what moves.
 *
 * Only water that is in the picture moves. Water drawn into its dark parts
 * catches the stair shadows and looks pasted on (tried 2026-12-20).
 *
 * Stone is left uncovered, or only as covered as the light on it needs, so the
 * layer can fade in while the crop still glides and out as the film moves on. Slow frames
 * cost it resolution first; if they stay slow, or WebGL is missing, it is off.
 */
import { useEffect, useRef } from 'react'

/** Places are fractions of the frame, from the top-left. */
export interface WaterScene {
  /** Where the pool starts. */
  waterLine: number
  /** Falling water already in the picture: its box, and its direction at the top and the bottom of it. */
  runs?: ReadonlyArray<{ box: readonly [number, number, number, number]; from: readonly [number, number]; to: readonly [number, number] }>
  /** 0..1 pool light on the stone. */
  caustics?: number
}

interface LivingWaterProps {
  /** The held frame's still (the state's poster), used when the film has no frame to give. */
  src: string
  active: boolean
  scene: WaterScene
}

const MAX_RUNS = 5
/** The stage's crop glides for 1600 ms (stage.css) after a state arrives: follow it for a little longer. */
const GLIDE_MS = 2000
const FRAME_MS = 1000 / 30
const RAMP_S = 1.2
/** Low Power Mode on an iPhone draws 30 frames a second (33 ms): that is not slow. */
const SLOW_MS = 45
/** Pixel ratios to try, best first. */
const SHARPNESS = [1.5, 1, 0.6]

const VERTEX = `
attribute vec2 p;
varying vec2 vUv;
void main() {
  vUv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  gl_Position = vec4(p, 0.0, 1.0);
}`

// highp matters: mediump is 16 bits on an iPhone, too coarse for offsets this small.
const FRAGMENT = `
precision highp float;
uniform sampler2D img;
uniform vec2 uvScale;
uniform vec2 uvOffset;
uniform float t;
uniform float amp;
uniform float waterLine;
uniform float caustics;
uniform vec4 runBox[${MAX_RUNS}];
uniform vec4 runDir[${MAX_RUNS}];
varying vec2 vUv;

float water(vec3 c) { return smoothstep(0.05, 0.17, c.b - c.r); }
float hash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1137));
  p += dot(p, p.yx + 19.19);
  return fract((p.x + p.y) * p.x * 7.13);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}

void main() {
  vec2 uv = uvOffset + vUv * uvScale;
  vec3 base = texture2D(img, uv).rgb;
  float lum = dot(base, vec3(0.3, 0.59, 0.11));
  float isWater = water(base);

  // ---- the pool
  float gate = smoothstep(0.0, 0.06, uv.y - waterLine);
  // 0 at the far edge of the pool, 1 nearest the viewer: nearer waves are bigger and slower.
  float depth = clamp((uv.y - waterLine) / max(0.001, 1.0 - waterLine), 0.0, 1.0);
  float f = mix(110.0, 40.0, depth);
  float wx = sin(uv.y * f + t * 1.5 + sin(uv.x * 9.0 + t * 0.5) * 1.5) * 0.6
           + sin((uv.x * 0.5 + uv.y) * f * 0.7 - t * 1.0) * 0.4;
  float wy = sin(uv.y * f * 1.4 - t * 1.3 + sin(uv.x * 14.0 - t * 0.7));
  vec2 off = vec2(wx * 0.0030, wy * 0.0034) * mix(0.45, 1.0, depth) * amp;
  vec3 moved = texture2D(img, uv + off).rgb;
  float cover = isWater * water(moved) * gate;
  vec3 col = moved + 0.05 * amp * smoothstep(0.55, 1.0, wy * 0.5 + 0.5);

  // ---- water already falling in the picture: slide it along its path, two copies taking turns
  for (int i = 0; i < ${MAX_RUNS}; i++) {
    vec4 box = runBox[i];
    if (box.z <= box.x || uv.x < box.x || uv.x > box.z || uv.y < box.y || uv.y > box.w) continue;
    float down = (uv.y - box.y) / (box.w - box.y);
    vec2 dir = mix(runDir[i].xy, runDir[i].zw, smoothstep(0.0, 0.8, down));
    float edge = smoothstep(0.0, 0.015, min(min(uv.x - box.x, box.z - uv.x), min(uv.y - box.y, box.w - uv.y)));
    float a = fract(t * 0.9), b = fract(a + 0.5);
    vec3 ca = texture2D(img, uv - dir * 0.055 * (a - 0.5)).rgb;
    vec3 cb = texture2D(img, uv - dir * 0.055 * (b - 0.5)).rgb;
    float wa = (1.0 - abs(2.0 * a - 1.0)) * water(ca), wb = (1.0 - abs(2.0 * b - 1.0)) * water(cb);
    vec3 run = (ca * wa + cb * wb + base * 0.02) / (wa + wb + 0.02);
    // Brighter water running down it: threads in a straight fall, soft pulses in a curved one.
    float straight = 1.0 - smoothstep(0.0, 0.2, abs(runDir[i].x));
    float thread = noise(vec2(uv.x * mix(70.0, 240.0, straight), uv.y * mix(26.0, 15.0, straight) - t * 6.0));
    run += vec3(0.26, 0.38, 0.36) * smoothstep(0.55, 0.95, thread) * amp;
    float m = isWater * edge * amp;
    col = mix(col, run, m);
    cover = max(cover, m);
  }

  vec3 light = vec3(0.0);

  // ---- light off the pool, on the stone
  if (caustics > 0.0) {
    vec2 q = mod(vec2(uv.x * 1.7778, uv.y) * 15.0, 6.28318) - 250.0;
    vec2 w = q;
    float net = 1.0;
    for (int i = 0; i < 4; i++) {
      float k = t * 0.55 * (1.0 - 3.5 / float(i + 1));
      w = q + vec2(cos(k - w.x) + sin(k + w.y), sin(k - w.y) + cos(k + w.x));
      net += 1.0 / length(vec2(q.x / (sin(w.x + k) / 0.005), q.y / (cos(w.y + k) / 0.005)));
    }
    net = 1.17 - pow(net / 4.0, 1.4);
    net = clamp(pow(abs(net), 6.0), 0.0, 1.0);
    float stone = smoothstep(0.26, 0.5, lum) * (1.0 - isWater);
    light += vec3(0.20, 0.27, 0.24) * net * stone * caustics;
  }

  // Light on the picture, as an ordinary covering pixel: the least opacity that can show it.
  // Colour brighter than its opacity is out of range, and what a browser does with it is its own choice.
  vec3 under = mix(base, col, cover);
  vec3 lit = min(under + light * amp, vec3(1.0));
  vec3 need = (lit - under) / max(vec3(1.0) - under, vec3(0.02));
  float a = clamp(max(cover, max(need.r, max(need.g, need.b)) * 1.02), 0.0, 1.0);
  // What has to be drawn at opacity a so that the frame behind it ends up as lit.
  vec3 ink = clamp(lit - base * (1.0 - a), vec3(0.0), vec3(a));
  gl_FragColor = vec4(ink, a);
}`

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader)
    return null
  }
  return shader
}

/** object-position as two fractions; the stage sets it as percentages. */
function parsePosition(value: string): [number, number] {
  const parts = value.split(/\s+/).map((v) => (v.endsWith('%') ? parseFloat(v) / 100 : NaN))
  const x = Number.isFinite(parts[0]) ? parts[0] : 0.5
  const y = Number.isFinite(parts[1]) ? parts[1] : 0.5
  return [x, y]
}

export function LivingWater({ src, active, scene }: LivingWaterProps) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!active || !canvas) return
    let cancelled = false
    let raf = 0
    const cleanups: Array<() => void> = []

    const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false })
    if (!gl) return

    // The picture to keep alive: the film's own held frame where it has one, so the water lines up with
    // whatever frame it stopped on; otherwise the state's still (cut from the same frame).
    const image = new Image()
    image.decoding = 'async'
    image.src = src
    const heldFilm = (): HTMLVideoElement | null => {
      const films = (canvas.closest('.flow') ?? document).querySelectorAll<HTMLVideoElement>('.flow-stage__video') ?? []
      for (const film of films) {
        if (film.paused && !film.seeking && film.readyState >= 2 && film.videoWidth && getComputedStyle(film).opacity === '1') return film
      }
      return null
    }
    const settle = new Promise<HTMLVideoElement | null>((resolve) => {
      // The film may still be pausing for a frame or two when the rest begins.
      const begun = performance.now()
      const look = () => {
        if (cancelled) return resolve(null)
        const film = heldFilm()
        if (film || performance.now() - begun > 600) return resolve(film)
        raf = requestAnimationFrame(look)
      }
      look()
    })
    const ready = Promise.all([settle, image.decode().catch(() => undefined)]).then(([film]) => film)

    void ready.then((film) => {
      if (cancelled || gl.isContextLost()) return
      const source: HTMLVideoElement | HTMLImageElement | null = film ?? (image.naturalWidth ? image : null)
      if (!source) return
      const sourceW = film ? film.videoWidth : image.naturalWidth
      const sourceH = film ? film.videoHeight : image.naturalHeight
      const vs = compile(gl, gl.VERTEX_SHADER, VERTEX)
      const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT)
      const program = gl.createProgram()
      if (!vs || !fs || !program) return
      gl.attachShader(program, vs)
      gl.attachShader(program, fs)
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return
      gl.useProgram(program)

      const buffer = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
      const loc = gl.getAttribLocation(program, 'p')
      gl.enableVertexAttribArray(loc)
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)

      const texture = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source)
      } catch {
        if (source === image || !image.naturalWidth) return
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image)
      }

      const u = (name: string) => gl.getUniformLocation(program, name)
      const uScale = u('uvScale')
      const uOffset = u('uvOffset')
      const uT = u('t')
      const uAmp = u('amp')
      gl.uniform1f(u('waterLine'), scene.waterLine)
      gl.uniform1f(u('caustics'), scene.caustics ?? 0)
      const boxes = new Float32Array(MAX_RUNS * 4)
      const dirs = new Float32Array(MAX_RUNS * 4)
      scene.runs?.slice(0, MAX_RUNS).forEach((run, i) => {
        boxes.set(run.box, i * 4)
        dirs.set([...run.from, ...run.to], i * 4)
      })
      gl.uniform4fv(u('runBox'), boxes)
      gl.uniform4fv(u('runDir'), dirs)

      cleanups.push(() => {
        gl.deleteTexture(texture)
        gl.deleteBuffer(buffer)
        gl.deleteProgram(program)
        gl.deleteShader(vs)
        gl.deleteShader(fs)
      })

      /** Match the stage's object-fit: cover and its current object-position exactly. */
      const follow = () => {
        const w = canvas.clientWidth
        const h = canvas.clientHeight
        if (!w || !h) return
        const shown = canvas.parentElement?.querySelector<HTMLElement>('.flow-stage__video, .flow-stage__poster')
        const [px, py] = parsePosition(shown ? getComputedStyle(shown).objectPosition : '50% 50%')
        const cover = Math.max(w / sourceW, h / sourceH)
        const dw = sourceW * cover
        const dh = sourceH * cover
        gl.uniform2f(uScale, w / dw, h / dh)
        gl.uniform2f(uOffset, -((w - dw) * px) / dw, -((h - dh) * py) / dh)
      }
      let sharpness = 0
      const layout = () => {
        const w = canvas.clientWidth
        const h = canvas.clientHeight
        if (!w || !h) return
        const scale = Math.min(window.devicePixelRatio || 1, SHARPNESS[sharpness], 1920 / w)
        canvas.width = Math.round(w * scale)
        canvas.height = Math.round(h * scale)
        gl.viewport(0, 0, canvas.width, canvas.height)
        follow()
      }
      layout()
      window.addEventListener('resize', layout, { passive: true })
      cleanups.push(() => window.removeEventListener('resize', layout))

      let begun = 0
      let last = 0
      let avg = FRAME_MS
      let slowFor = 0
      let shown = false
      const draw = (now: number) => {
        raf = requestAnimationFrame(draw)
        if (now - last < FRAME_MS - 2) return
        const dt = last ? now - last : FRAME_MS
        last = now
        begun ||= now
        // Long frames for two seconds: draw fewer pixels, and in the end bow out. It is a decoration.
        if (dt < 1000) {
          avg += (dt - avg) * 0.1
          slowFor = avg > SLOW_MS ? slowFor + dt : 0
          if (slowFor > 2000 && sharpness < SHARPNESS.length - 1) {
            sharpness++
            slowFor = 0
            avg = FRAME_MS
            layout()
          } else if (slowFor > 2000) {
            cancelAnimationFrame(raf)
            delete canvas.dataset.on
            return
          }
        }
        const secs = (now - begun) / 1000
        if (now - begun < GLIDE_MS) follow()
        gl.uniform1f(uT, secs)
        gl.uniform1f(uAmp, Math.min(1, secs / RAMP_S))
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
        if (!shown) {
          shown = true
          canvas.dataset.on = ''
        }
      }
      raf = requestAnimationFrame(draw)
    })

    const onLost = (e: Event) => {
      e.preventDefault()
      cancelAnimationFrame(raf)
      delete canvas.dataset.on
    }
    canvas.addEventListener('webglcontextlost', onLost)

    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      // Fades out quickly (spatial.css): the film is about to move under it.
      delete canvas.dataset.on
      canvas.removeEventListener('webglcontextlost', onLost)
      cleanups.forEach((fn) => fn())
    }
  }, [active, src, scene])

  return <canvas ref={ref} className="flow-spatial__water" aria-hidden="true" />
}
