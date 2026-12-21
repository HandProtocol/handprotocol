/**
 * SpatialEffects: makes the pre-rendered film feel like a space you look into.
 *
 * Wraps the stage (the video layers and posters) in a parallax layer and lays
 * the atmosphere over it: drifting mist, garden light shafts, a scrim behind
 * the booking container, ripples on the water, a soft cursor light, grain and
 * a vignette. Everything above the stage is aria-hidden and ignores the
 * pointer. One rAF loop drives all the motion by writing transforms directly;
 * React only renders when the snapshot changes.
 */
import { useEffect, useRef, type ReactNode } from 'react'
import type { MediaManifest, RestStateId, UiPosition } from '../config/timeline'
import type { CinematicSnapshot } from './types'
import { LivingWater } from './LivingWater'
import { WaterLoop } from './WaterLoop'
import serviceLoop from '../media/loops/service.mp4?url'
import './spatial.css'

export interface SpatialEffectsProps {
  snapshot: CinematicSnapshot
  manifest: MediaManifest
  reducedMotion: boolean
  /** 0..2 multiplier on the parallax (the playground drives it). Default 1. */
  intensity?: number
  /** The film is about to stop: take the rest state's parallax now, while it still moves. */
  landing?: boolean
  children: ReactNode
}

/** Pointer travel at intensity 1, as a fraction of the viewport. */
const PARALLAX_AMP = 0.011
/** Depth of each layer relative to the stage: nearer layers move more. */
const DEPTH = { mist: 1.8, light: 0.6, ripples: 1 } as const
/** Parallax amount while the film's own camera is moving. */
const TRANSITION_AMOUNT = 0.25
/** Manifest scrim value to gradient opacity. */
const SCRIM_GAIN = 1.4

/**
 * Where the water starts in each rest state, as a fraction of the frame height.
 * Ripples only appear below it. Not a timestamp: a place in the picture.
 */
const WATER_LINE: Partial<Record<RestStateId, number>> = {
  SERVICE_IDLE: 0.42,
  DATE_IDLE: 0.62,
  TIME_IDLE: 0.46,
  DETAILS_IDLE: 0.6,
  CONFIRMING: 0.6,
  COMPLETE_IDLE: 0.64,
}

/** Rest states with a real water loop cut for their held frame. Keyed by hold time so a retimed manifest drops it. */
const WATER_CLIP: Partial<Record<RestStateId, { at: number; src: string }>> = {
  SERVICE_IDLE: { at: 6.5, src: serviceLoop },
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

// ---------------------------------------------------------------------------
// Textures, generated once per page in a canvas. No image downloads.

let mistTile: HTMLCanvasElement | null = null
let grainTexture: string | null = null

const MIST_TILE = 256

/** Tileable soft fog: a few octaves of value noise on a wrapping grid. */
function makeMistTile(): HTMLCanvasElement {
  const size = MIST_TILE
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  const img = ctx.createImageData(size, size)
  const octaves = [
    { cells: 3, weight: 0.55 },
    { cells: 6, weight: 0.28 },
    { cells: 12, weight: 0.12 },
    { cells: 24, weight: 0.05 },
  ].map((o) => ({ ...o, grid: Array.from({ length: o.cells * o.cells }, () => Math.random()) }))
  const smooth = (t: number) => t * t * (3 - 2 * t)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0
      for (const o of octaves) {
        const fx = (x / size) * o.cells
        const fy = (y / size) * o.cells
        const x0 = Math.floor(fx)
        const y0 = Math.floor(fy)
        const sx = smooth(fx - x0)
        const sy = smooth(fy - y0)
        const at = (gx: number, gy: number) => o.grid[(gy % o.cells) * o.cells + (gx % o.cells)]
        const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx
        const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx
        v += (top + (bottom - top) * sy) * o.weight
      }
      // Lift the dense parts, leave clear gaps between the banks.
      const a = smooth(clamp01((v - 0.32) / 0.5))
      const i = (y * size + x) * 4
      img.data[i] = 214
      img.data[i + 1] = 230
      img.data[i + 2] = 226
      img.data[i + 3] = Math.round(a * 255)
    }
  }
  ctx.putImageData(img, 0, 0)
  return canvas
}

/**
 * Fine grain as light and dark specks with their own alpha, so it needs no
 * blend mode: a blended full-screen layer was the single most expensive thing
 * on screen under software compositing (measured).
 */
function makeGrainTexture(): string {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  const img = ctx.createImageData(size, size)
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random() + Math.random() - 1 // -1..1, peaked at 0
    const light = v > 0
    img.data[i] = light ? 236 : 6
    img.data[i + 1] = light ? 240 : 12
    img.data[i + 2] = light ? 232 : 12
    img.data[i + 3] = Math.round(Math.abs(v) * 255)
  }
  ctx.putImageData(img, 0, 0)
  return canvas.toDataURL('image/png')
}

// ---------------------------------------------------------------------------
// Mist: two fog banks drawn into a canvas an eighth of the screen's size and
// upscaled by the browser, so the upscale is the blur. Far cheaper to
// composite than full-size animated layers (measured: those cost 200 ms a
// frame under software compositing; this is lost in the noise).

const MIST_DOWNSCALE = 8
const MIST_FRAME_MS = 50
/** Each bank: tile size in CSS px, seconds to drift one tile, direction, vertical offset, alpha. */
const MIST_BANKS = [
  { tile: 1100, period: 190, dir: -1, y: 0, alpha: 0.15 },
  { tile: 1700, period: 150, dir: 1, y: 0.37, alpha: 0.12 },
] as const

interface Mist {
  resize(): void
  draw(seconds: number): void
}

function createMist(canvas: HTMLCanvasElement): Mist | null {
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  mistTile ??= makeMistTile()
  const patterns = MIST_BANKS.map(() => ctx.createPattern(mistTile as HTMLCanvasElement, 'repeat'))
  let w = 1
  let h = 1
  let fade: CanvasGradient | null = null
  return {
    resize() {
      w = Math.max(1, Math.ceil(canvas.clientWidth / MIST_DOWNSCALE))
      h = Math.max(1, Math.ceil(canvas.clientHeight / MIST_DOWNSCALE))
      canvas.width = w
      canvas.height = h
      // Fog lies low: thin at the top of the frame, fuller over the water.
      fade = ctx.createLinearGradient(0, 0, 0, h)
      fade.addColorStop(0, 'rgba(0,0,0,0.35)')
      fade.addColorStop(0.45, 'rgba(0,0,0,0.75)')
      fade.addColorStop(0.8, '#000')
    },
    draw(seconds) {
      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = 1
      ctx.clearRect(0, 0, w, h)
      MIST_BANKS.forEach((bank, i) => {
        const pattern = patterns[i]
        if (!pattern) return
        const tile = bank.tile / MIST_DOWNSCALE
        const x = ((bank.dir * seconds) / bank.period) * tile
        pattern.setTransform(new DOMMatrix().translateSelf(x % tile, bank.y * tile).scaleSelf(tile / MIST_TILE))
        ctx.globalAlpha = bank.alpha
        ctx.fillStyle = pattern
        ctx.fillRect(0, 0, w, h)
      })
      if (fade) {
        ctx.globalAlpha = 1
        ctx.globalCompositeOperation = 'destination-in'
        ctx.fillStyle = fade
        ctx.fillRect(0, 0, w, h)
      }
    },
  }
}

// ---------------------------------------------------------------------------
// Garden light: warm shafts fanning down from the upper left, painted once
// (per resize) into a small canvas and upscaled. CSS only breathes its opacity.

const LIGHT_DOWNSCALE = 8
/** Each shaft: angle from straight down (deg, positive = toward the right), width (deg), alpha. */
const SHAFTS = [
  { angle: 14, width: 3.2, alpha: 0.2 },
  { angle: 22, width: 1.8, alpha: 0.12 },
  { angle: 31, width: 5.5, alpha: 0.17 },
  { angle: 43, width: 2.4, alpha: 0.1 },
  { angle: 55, width: 4, alpha: 0.08 },
] as const

function paintLight(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = Math.max(1, Math.ceil(canvas.clientWidth / LIGHT_DOWNSCALE))
  const h = Math.max(1, Math.ceil(canvas.clientHeight / LIGHT_DOWNSCALE))
  canvas.width = w
  canvas.height = h
  const sx = w * 0.3
  const sy = -h * 0.25
  const reach = h * 1.35
  for (const shaft of SHAFTS) {
    const a0 = ((shaft.angle - shaft.width / 2) * Math.PI) / 180
    const a1 = ((shaft.angle + shaft.width / 2) * Math.PI) / 180
    const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, reach)
    g.addColorStop(0, `rgba(240, 217, 168, ${shaft.alpha})`)
    g.addColorStop(0.45, `rgba(240, 217, 168, ${shaft.alpha * 0.6})`)
    g.addColorStop(1, 'rgba(240, 217, 168, 0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.moveTo(sx, sy)
    ctx.lineTo(sx + Math.sin(a0) * reach, sy + Math.cos(a0) * reach)
    ctx.lineTo(sx + Math.sin(a1) * reach, sy + Math.cos(a1) * reach)
    ctx.closePath()
    ctx.fill()
  }
  // A soft haze where the light comes in.
  const haze = ctx.createRadialGradient(w * 0.38, 0, 0, w * 0.38, 0, h * 0.8)
  haze.addColorStop(0, 'rgba(240, 217, 168, 0.14)')
  haze.addColorStop(1, 'rgba(240, 217, 168, 0)')
  ctx.fillStyle = haze
  ctx.fillRect(0, 0, w, h)
}

// ---------------------------------------------------------------------------
// The motion loop. Plain objects, mutated in place; no React state per frame.

interface Live {
  intensity: number
  transition: boolean
  /** Travelling, and not yet about to stop: the pointer moves the picture less. */
  calm: boolean
  ripples: boolean
  waterLine: number
  /** Mist is on screen, so its drift is worth drawing. */
  mist: boolean
}

interface Elements {
  stage: HTMLDivElement
  mist: HTMLDivElement
  mistCanvas: HTMLCanvasElement
  light: HTMLDivElement
  canvas: HTMLCanvasElement | null
  cursor: HTMLDivElement
}

interface Ripple {
  x: number
  y: number
  born: number
  life: number
  radius: number
  squash: number
  alpha: number
}

const MAX_RIPPLES = 14
const SLOW_FRAME_MS = 24
const SLOW_FOR_MS = 2000
const WARMUP_MS = 3000

interface Loop {
  /** Wake the loop after something it reads has changed. */
  kick(): void
  stop(): void
}

function startLoop(els: Elements, live: Live, onQuality: (level: number) => void): Loop {
  const coarse = window.matchMedia?.('(hover: none) and (pointer: coarse)').matches ?? false
  const ctx = els.canvas?.getContext('2d') ?? null
  const ripples: Ripple[] = []
  const mist = createMist(els.mistCanvas)
  let lastMist = -Infinity
  const mountedAt = performance.now()

  let raf = 0
  let stopped = false
  let last = 0
  let width = window.innerWidth
  let height = window.innerHeight
  let dpr = Math.min(window.devicePixelRatio || 1, 1.5)

  // pointer
  let pointerIn = false
  let pointerX = width / 2
  let pointerY = height / 2
  let lastTouchAt = -Infinity
  let lastSpawnX = -999
  let lastSpawnY = -999
  let lastSpawnAt = 0
  // eased values
  let tx = 0
  let ty = 0
  let cx = 0
  let cy = 0
  let amount = live.calm ? TRANSITION_AMOUNT : 1
  let lightX = pointerX
  let lightY = pointerY
  let cursorShown = false
  let cursorHide: ReturnType<typeof setTimeout> | null = null
  let offX = 0
  let offY = 0
  const written = new Map<HTMLElement, string>()
  /** Only touch the DOM when a value actually changed. */
  const put = (el: HTMLElement, transform: string) => {
    if (written.get(el) === transform) return
    written.set(el, transform)
    el.style.transform = transform
  }
  // adaptive quality
  let quality = 0
  let frameAvg = 16.7
  let slowFor = 0
  let ambientTimer: ReturnType<typeof setTimeout> | null = null

  const ripplesAllowed = () => !!ctx && live.ripples && quality < 1 && !document.hidden

  function resize(): void {
    width = window.innerWidth
    height = window.innerHeight
    dpr = Math.min(window.devicePixelRatio || 1, 1.5)
    if (els.canvas) {
      els.canvas.width = Math.round(width * dpr)
      els.canvas.height = Math.round(height * dpr)
    }
    if (mist) {
      mist.resize()
      mist.draw(performance.now() / 1000)
    }
    kick()
  }

  function spawn(x: number, y: number, strength: number): void {
    if (!ripplesAllowed()) return
    const line = live.waterLine * height
    if (y < line) return
    // Nearer the viewer: bigger, rounder rings. Further away: flatter.
    const depth = clamp01((y - line) / Math.max(1, height - line))
    const scale = Math.min(width, height * 1.6) / 1000
    ripples.push({
      x: x - offX,
      y: y - offY,
      born: performance.now(),
      life: 2200 + Math.random() * 900,
      radius: (55 + 95 * depth) * scale * (0.7 + 0.6 * strength),
      squash: 0.2 + 0.22 * depth,
      alpha: 0.1 + 0.16 * strength,
    })
    if (ripples.length > MAX_RIPPLES) ripples.shift()
    kick()
  }

  function scheduleAmbient(): void {
    if (ambientTimer) clearTimeout(ambientTimer)
    ambientTimer = setTimeout(() => {
      ambientTimer = null
      if (ripplesAllowed() && !live.transition) {
        const line = live.waterLine * height
        spawn(width * (0.12 + Math.random() * 0.76), line + (height - line) * (0.15 + Math.random() * 0.7), 0.15)
      }
      scheduleAmbient()
    }, 5000 + Math.random() * 7000)
  }

  function onMove(e: PointerEvent): void {
    pointerX = e.clientX
    pointerY = e.clientY
    if (e.pointerType === 'touch') {
      lastTouchAt = performance.now()
      pointerIn = false
    } else {
      pointerIn = true
    }
    const now = performance.now()
    const moved = Math.hypot(pointerX - lastSpawnX, pointerY - lastSpawnY)
    if (moved > 90 && now - lastSpawnAt > 180) {
      lastSpawnX = pointerX
      lastSpawnY = pointerY
      lastSpawnAt = now
      spawn(pointerX, pointerY, 0.25)
    }
    kick()
  }

  function onDown(e: PointerEvent): void {
    onMove(e)
    spawn(e.clientX, e.clientY, 1)
  }

  function onLeave(e: MouseEvent): void {
    if (e.relatedTarget === null) {
      pointerIn = false
      kick()
    }
  }

  function onVisibility(): void {
    if (document.hidden) {
      cancelAnimationFrame(raf)
      raf = 0
    } else {
      kick()
    }
  }

  function draw(now: number): void {
    if (!ctx || !els.canvas) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, els.canvas.width, els.canvas.height)
    if (!ripples.length) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.globalCompositeOperation = 'lighter'
    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i]
      const age = (now - r.born) / r.life
      if (age >= 1.45) {
        ripples.splice(i, 1)
        continue
      }
      // Three rings, each starting a little after the last.
      for (let ring = 0; ring < 3; ring++) {
        const k = age - ring * 0.2
        if (k <= 0 || k >= 1) continue
        const grow = 1 - (1 - k) ** 2.4
        const fade = Math.min(1, k * 10) * (1 - k) ** 1.7 * (1 - ring * 0.25)
        const rad = r.radius * (0.08 + grow)
        ctx.lineWidth = 1.4 - 0.7 * k
        ctx.strokeStyle = `rgba(205, 240, 234, ${(r.alpha * fade).toFixed(3)})`
        ctx.beginPath()
        ctx.ellipse(r.x, r.y, rad, rad * r.squash, 0, 0, Math.PI * 2)
        ctx.stroke()
      }
    }
  }

  function tick(now: number): void {
    raf = 0
    const raw = last ? now - last : 16.7
    // Eased motion never jumps more than a tenth of a second at once.
    const dt = Math.min(raw, 100)
    last = now

    // Adaptive quality: long frames for a while drop ripples, then the mist drift.
    // A gap over a second is the tab coming back, not a slow frame.
    if (now - mountedAt > WARMUP_MS && raw < 1000) {
      frameAvg += (raw - frameAvg) * 0.1
      slowFor = frameAvg > SLOW_FRAME_MS ? slowFor + raw : 0
      if (slowFor > SLOW_FOR_MS && quality < 2) {
        quality++
        slowFor = 0
        frameAvg = 16.7
        if (quality >= 1) ripples.length = 0
        onQuality(quality)
      }
    }

    // The mist drifts a few pixels a second: twenty updates a second is plenty.
    const mistMoving = !!mist && live.mist && quality < 2
    if (mistMoving && now - lastMist >= MIST_FRAME_MS) {
      lastMist = now
      mist.draw(now / 1000)
    }

    // Targets: the pointer on desktop; on touch, the last drag, else a slow drift.
    const secs = now / 1000
    const touchRecent = now - lastTouchAt < 3500
    const drifting = coarse && !touchRecent
    if (pointerIn || touchRecent) {
      const gain = touchRecent ? 0.6 : 1
      tx = ((pointerX / width) * 2 - 1) * gain
      ty = ((pointerY / height) * 2 - 1) * gain
    } else if (drifting) {
      tx = 0.55 * Math.sin((secs * Math.PI * 2) / 23)
      ty = 0.4 * Math.sin((secs * Math.PI * 2) / 31 + 1.3)
    } else {
      tx = 0
      ty = 0
    }

    const ease = (tau: number) => 1 - Math.exp(-dt / tau)
    const kp = ease(420)
    cx += (tx - cx) * kp
    cy += (ty - cy) * kp
    const targetAmount = live.calm ? TRANSITION_AMOUNT : 1
    amount += (targetAmount - amount) * ease(600)

    const amp = PARALLAX_AMP * live.intensity * amount
    offX = -cx * amp * width
    offY = -cy * amp * height
    const scale = stageScale(live.intensity)
    const shift = (k: number) => `translate3d(${(offX * k).toFixed(1)}px, ${(offY * k).toFixed(1)}px, 0)`
    put(els.stage, `${shift(1)} scale(${scale.toFixed(4)})`)
    put(els.mist, shift(DEPTH.mist))
    put(els.light, shift(DEPTH.light))
    if (els.canvas) put(els.canvas, shift(DEPTH.ripples))

    // Cursor light, lagging behind the pointer.
    const kc = ease(180)
    lightX += (pointerX - lightX) * kc
    lightY += (pointerY - lightY) * kc
    if (pointerIn !== cursorShown) {
      cursorShown = pointerIn
      // Out of the layout entirely when no mouse is over the page: its blend
      // mode makes the browser composite the whole effects group offscreen.
      if (cursorHide) clearTimeout(cursorHide)
      cursorHide = null
      if (pointerIn) {
        els.cursor.style.display = 'block'
        requestAnimationFrame(() => {
          if (cursorShown) els.cursor.style.opacity = '1'
        })
      } else {
        els.cursor.style.opacity = '0'
        cursorHide = setTimeout(() => {
          if (!cursorShown) els.cursor.style.display = ''
        }, 900)
      }
    }
    put(els.cursor, `translate3d(${lightX.toFixed(1)}px, ${lightY.toFixed(1)}px, 0)`)

    draw(now)

    const settled =
      Math.abs(tx - cx) < 0.0008 &&
      Math.abs(ty - cy) < 0.0008 &&
      Math.abs(targetAmount - amount) < 0.002 &&
      Math.abs(pointerX - lightX) < 0.5 &&
      Math.abs(pointerY - lightY) < 0.5
    if (!settled || drifting || mistMoving || ripples.length > 0) raf = requestAnimationFrame(tick)
    else last = 0
  }

  function kick(): void {
    if (!raf && !stopped && !document.hidden) {
      last = 0
      raf = requestAnimationFrame(tick)
    }
  }

  resize()
  scheduleAmbient()
  window.addEventListener('resize', resize, { passive: true })
  window.addEventListener('pointermove', onMove, { passive: true })
  window.addEventListener('pointerdown', onDown, { passive: true })
  document.addEventListener('mouseout', onLeave, { passive: true })
  document.addEventListener('visibilitychange', onVisibility)
  kick()

  const stop = () => {
    stopped = true
    cancelAnimationFrame(raf)
    if (ambientTimer) clearTimeout(ambientTimer)
    if (cursorHide) clearTimeout(cursorHide)
    els.cursor.style.display = ''
    els.cursor.style.opacity = ''
    window.removeEventListener('resize', resize)
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerdown', onDown)
    document.removeEventListener('mouseout', onLeave)
    document.removeEventListener('visibilitychange', onVisibility)
    for (const el of [els.stage, els.mist, els.light, els.cursor, els.canvas]) {
      if (el) el.style.transform = ''
    }
  }
  return { kick, stop }
}

/** The stage is scaled up just enough that the largest translation never shows an edge. */
function stageScale(intensity: number): number {
  return 1.02 + 2.2 * PARALLAX_AMP * Math.max(0, intensity)
}

// ---------------------------------------------------------------------------

export function SpatialEffects({ snapshot, manifest, reducedMotion, intensity = 1, landing = false, children }: SpatialEffectsProps) {
  const state = manifest.states[snapshot.state] ?? manifest.states[snapshot.target]
  const effects = state.effects
  const position: UiPosition = state.ui.position
  const transition = snapshot.phase === 'transition'
  const calm = transition && !landing
  const ripplesOn = effects.ripples && !reducedMotion && !transition
  const level = Math.max(0, Math.min(2, intensity))
  const mistOn = effects.mist > 0
  // A held frame over water: keep the water moving (see LivingWater).
  const livingWater =
    !reducedMotion && !transition && state.kind === 'rest' && state.idle.mode === 'hold' && effects.ripples
  const clip = WATER_CLIP[snapshot.target]
  const waterClip =
    livingWater && snapshot.media === 'ready' && clip && state.idle.mode === 'hold' && state.idle.at === clip.at
      ? clip.src
      : null

  const rootRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const mistRef = useRef<HTMLDivElement>(null)
  const mistCanvasRef = useRef<HTMLCanvasElement>(null)
  const lightRef = useRef<HTMLDivElement>(null)
  const lightCanvasRef = useRef<HTMLCanvasElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const cursorRef = useRef<HTMLDivElement>(null)
  const loopRef = useRef<Loop | null>(null)

  const live = useRef<Live>({ intensity: level, transition, calm, ripples: ripplesOn, waterLine: 0.6, mist: true }).current
  live.intensity = level
  live.transition = transition
  live.calm = calm
  live.ripples = ripplesOn
  live.waterLine = WATER_LINE[snapshot.target] ?? 0.6
  live.mist = mistOn

  // Textures, once.
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    grainTexture ??= makeGrainTexture()
    root.style.setProperty('--fx-grain-tex', `url(${grainTexture})`)
  }, [])

  // The light shafts are still pictures: painted on mount and on resize only.
  useEffect(() => {
    const canvas = lightCanvasRef.current
    if (!canvas) return
    const paint = () => paintLight(canvas)
    paint()
    window.addEventListener('resize', paint, { passive: true })
    return () => window.removeEventListener('resize', paint)
  }, [])

  // The motion loop: none at all under reduced motion.
  useEffect(() => {
    const root = rootRef.current
    const mistCanvas = mistCanvasRef.current
    if (!root || !mistCanvas) return
    if (reducedMotion) {
      // Still mist: one frame, redrawn only when the window changes size.
      const mist = createMist(mistCanvas)
      if (!mist) return
      const paint = () => {
        mist.resize()
        mist.draw(0)
      }
      paint()
      window.addEventListener('resize', paint, { passive: true })
      return () => window.removeEventListener('resize', paint)
    }
    if (!stageRef.current || !mistRef.current || !lightRef.current || !cursorRef.current) return
    root.dataset.quality = '0'
    const loop = startLoop(
      {
        stage: stageRef.current,
        mist: mistRef.current,
        mistCanvas,
        light: lightRef.current,
        canvas: canvasRef.current,
        cursor: cursorRef.current,
      },
      live,
      (q) => {
        root.dataset.quality = String(q)
      },
    )
    loopRef.current = loop
    return () => {
      loopRef.current = null
      loop.stop()
    }
  }, [reducedMotion, live])

  // Settle into the new intensity, phase or ripple setting even when idle.
  useEffect(() => {
    loopRef.current?.kick()
  }, [level, transition, calm, ripplesOn, mistOn])

  // The manifest's scrim is a 0..1 feel; 0.55 (the usual rest value) maps to
  // about 0.85 opacity of the gradient, which is what white 15 px text over
  // sunlit limestone needs (measured from screenshots, see spatial.css).
  const scrim = clamp01(effects.scrim * SCRIM_GAIN)
  const side = (p: UiPosition) => (position === p ? scrim : 0)

  return (
    <div ref={rootRef} className="flow-spatial" data-reduced={reducedMotion ? '' : undefined}>
      <div ref={stageRef} className="flow-spatial__stage">
        {children}
        <LivingWater src={state.poster} active={livingWater && !waterClip} waterLine={WATER_LINE[snapshot.target] ?? 0.6} />
        <WaterLoop src={waterClip ?? serviceLoop} active={waterClip !== null} />
      </div>
      <div className="flow-spatial__fx" aria-hidden="true">
        <div className="flow-spatial__mist" style={{ opacity: clamp01(effects.mist) }}>
          <div ref={mistRef} className="flow-spatial__depth flow-spatial__depth--mist">
            <canvas ref={mistCanvasRef} className="flow-spatial__fog" />
          </div>
        </div>
        <div className="flow-spatial__light" style={{ opacity: clamp01(effects.light) }}>
          <div ref={lightRef} className="flow-spatial__depth flow-spatial__depth--light">
            <canvas ref={lightCanvasRef} className="flow-spatial__shafts" />
          </div>
        </div>
        {!reducedMotion && (
          <canvas
            ref={canvasRef}
            className="flow-spatial__ripples"
            style={{ opacity: ripplesOn ? 1 : 0 }}
          />
        )}
        <div className="flow-spatial__cursor" ref={cursorRef} />
        <div className="flow-spatial__scrim flow-spatial__scrim--left" style={{ opacity: side('left') }} />
        <div className="flow-spatial__scrim flow-spatial__scrim--right" style={{ opacity: side('right') }} />
        <div className="flow-spatial__scrim flow-spatial__scrim--center" style={{ opacity: side('center') }} />
        <div className="flow-spatial__scrim flow-spatial__scrim--bottom" style={{ opacity: scrim }} />
        <div className="flow-spatial__vignette" />
        <div className="flow-spatial__grain" />
      </div>
    </div>
  )
}

export default SpatialEffects
