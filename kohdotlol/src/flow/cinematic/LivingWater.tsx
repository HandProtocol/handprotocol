/**
 * LivingWater: keeps the water moving while the film holds a frame.
 *
 * The camera in the film never stops, so a looped rest state jumps back every
 * pass. Where that shows (the courtyard, the garden) the state holds one frame
 * instead, and this layer redraws that frame in WebGL with the pool's pixels
 * gently displaced: real picture, moving water, no seam. Water is found by its
 * colour (turquoise: blue well above red) below a water line, so stone edges
 * stay still. It sits inside the parallax layer, exactly over the stage, and
 * fades in once the crop has settled; it disappears at once when the film
 * moves on. If WebGL is missing or frames run long, it simply stays off.
 */
import { useEffect, useRef } from 'react'

interface LivingWaterProps {
  /** The held frame (the state's poster, cut from the same frame). */
  src: string
  active: boolean
  /** Where the water starts, as a fraction of the frame height. */
  waterLine: number
}

/** Wait for the stage's crop to finish gliding to the new focal point (stage.css: 1600 ms). */
const SETTLE_MS = 1800
const FRAME_MS = 1000 / 30
const RAMP_S = 2.5
const SLOW_MS = 45

const VERTEX = `
attribute vec2 p;
varying vec2 vUv;
void main() {
  vUv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  gl_Position = vec4(p, 0.0, 1.0);
}`

const FRAGMENT = `
precision mediump float;
uniform sampler2D img;
uniform vec2 uvScale;
uniform vec2 uvOffset;
uniform float t;
uniform float amp;
uniform float waterLine;
varying vec2 vUv;

float water(vec3 c) { return smoothstep(0.05, 0.17, c.b - c.r); }

void main() {
  vec2 uv = uvOffset + vUv * uvScale;
  vec3 base = texture2D(img, uv).rgb;
  float gate = smoothstep(0.0, 0.06, uv.y - waterLine);
  // 0 at the far edge of the pool, 1 nearest the viewer: nearer waves are bigger and slower.
  float depth = clamp((uv.y - waterLine) / max(0.001, 1.0 - waterLine), 0.0, 1.0);
  float f = mix(110.0, 40.0, depth);
  float wx = sin(uv.y * f + t * 1.2 + sin(uv.x * 9.0 + t * 0.4) * 1.5) * 0.6
           + sin((uv.x * 0.5 + uv.y) * f * 0.7 - t * 0.8) * 0.4;
  float wy = sin(uv.y * f * 1.4 - t * 1.0 + sin(uv.x * 14.0 - t * 0.6));
  vec2 off = vec2(wx * 0.0021, wy * 0.0025) * mix(0.45, 1.0, depth) * amp * gate;
  vec3 moved = texture2D(img, uv + off).rgb;
  float m = water(base) * water(moved) * gate;
  vec3 col = mix(base, moved, m);
  // A faint glint where the surface tilts toward the light.
  col += m * amp * 0.03 * smoothstep(0.55, 1.0, wy * 0.5 + 0.5);
  gl_FragColor = vec4(col, 1.0);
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

export function LivingWater({ src, active, waterLine }: LivingWaterProps) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!active || !canvas) return
    let cancelled = false
    let raf = 0
    let settle: ReturnType<typeof setTimeout> | null = null
    const cleanups: Array<() => void> = []

    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false })
    if (!gl) return

    const image = new Image()
    image.decoding = 'async'
    image.src = src
    const ready = image.decode().catch(() => undefined)
    const waited = new Promise<void>((resolve) => {
      settle = setTimeout(resolve, SETTLE_MS)
    })

    Promise.all([ready, waited]).then(() => {
      if (cancelled || !image.naturalWidth || gl.isContextLost()) return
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
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image)

      const u = (name: string) => gl.getUniformLocation(program, name)
      const uScale = u('uvScale')
      const uOffset = u('uvOffset')
      const uT = u('t')
      const uAmp = u('amp')
      gl.uniform1f(u('waterLine'), waterLine)

      cleanups.push(() => {
        gl.deleteTexture(texture)
        gl.deleteBuffer(buffer)
        gl.deleteProgram(program)
        gl.deleteShader(vs)
        gl.deleteShader(fs)
      })

      /** Match the stage's object-fit: cover and its current object-position exactly. */
      const layout = () => {
        const w = canvas.clientWidth
        const h = canvas.clientHeight
        if (!w || !h) return
        const scale = Math.min(Math.min(window.devicePixelRatio || 1, 1.5), 1920 / w)
        canvas.width = Math.round(w * scale)
        canvas.height = Math.round(h * scale)
        gl.viewport(0, 0, canvas.width, canvas.height)
        const shown = canvas.parentElement?.querySelector<HTMLElement>('.flow-stage__video, .flow-stage__poster')
        const [px, py] = parsePosition(shown ? getComputedStyle(shown).objectPosition : '50% 50%')
        const cover = Math.max(w / image.naturalWidth, h / image.naturalHeight)
        const dw = image.naturalWidth * cover
        const dh = image.naturalHeight * cover
        gl.uniform2f(uScale, w / dw, h / dh)
        gl.uniform2f(uOffset, -((w - dw) * px) / dw, -((h - dh) * py) / dh)
      }
      layout()
      window.addEventListener('resize', layout, { passive: true })
      cleanups.push(() => window.removeEventListener('resize', layout))

      const begun = performance.now()
      let last = 0
      let avg = FRAME_MS
      let slowFor = 0
      let shown = false
      const draw = (now: number) => {
        raf = requestAnimationFrame(draw)
        if (now - last < FRAME_MS - 2) return
        const dt = last ? now - last : FRAME_MS
        last = now
        // Long frames for two seconds: this is a decoration, so it bows out.
        if (dt < 1000) {
          avg += (dt - avg) * 0.1
          slowFor = avg > SLOW_MS ? slowFor + dt : 0
          if (slowFor > 2000) {
            cancelAnimationFrame(raf)
            delete canvas.dataset.on
            return
          }
        }
        const secs = (now - begun) / 1000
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
      if (settle) clearTimeout(settle)
      cancelAnimationFrame(raf)
      // Off at once: the film is about to move under it.
      delete canvas.dataset.on
      canvas.removeEventListener('webglcontextlost', onLost)
      cleanups.forEach((fn) => fn())
    }
  }, [active, src, waterLine])

  return <canvas ref={ref} className="flow-spatial__water" aria-hidden="true" />
}
