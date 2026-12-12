/**
 * The sound layer. Web Audio only, and nothing exists until the visitor turns
 * sound on: the AudioContext, the graph and the bed downloads are all created
 * on the first setEnabled(true), which is always called from a click.
 *
 * Graph: beds + cues -> master (fades) -> limiter -> trim -> speakers.
 * Beds crossfade by scene. Water and garden are synthesized falling water with
 * a loop cut from the film's own track layered on top (the film has no real
 * water sound); if a loop cannot load, the synthesized layer plays alone.
 */
import waterLoopUrl from '../media/audio/water-loop.m4a?url'
import gardenLoopUrl from '../media/audio/garden-loop.m4a?url'
import type { SoundApi } from './types'

type Scene = Parameters<SoundApi['setScene']>[0]
type Cue = Parameters<SoundApi['cue']>[0]
type BedName = 'void' | 'water' | 'garden'

/** Linear output trim after the limiter. Measured (offline render) so the loudest cue peaks near -14 dBFS. */
const TRIM = 0.3
const SCENE_FADE = 1.5
const MASTER_FADE = 0.6

/** Bed levels per scene (0..1 of each bed's own level). */
const SCENE_MIX: Record<Scene, Record<BedName, number>> = {
  silent: { void: 0, water: 0, garden: 0 },
  void: { void: 1, water: 0, garden: 0 },
  water: { void: 0, water: 1, garden: 0 },
  garden: { void: 0, water: 0.35, garden: 1 },
}

/** Exact lengths of the media agent's loops (whole AAC frames at 48 kHz). */
const WATER_LOOP_SECONDS = 553_984 / 48_000
const GARDEN_LOOP_SECONDS = 407_552 / 48_000
/** Level of the film's own loops layered over the synthesized water. */
const FILE_LEVEL = { water: 0.14, garden: 0.28 }

/** Each bed's own level, so the cues sit on top of it. */
const BED_LEVEL: Record<BedName, number> = { void: 0.3, water: 0.32, garden: 0.36 }

type Ctor = typeof AudioContext

function audioContextCtor(): Ctor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { AudioContext?: Ctor; webkitAudioContext?: Ctor }
  return w.AudioContext ?? w.webkitAudioContext ?? null
}

/** Pink-ish noise (Paul Kellet's filter), or brown noise, as a loopable buffer. */
function noiseBuffer(ctx: BaseAudioContext, seconds: number, colour: 'pink' | 'brown'): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds)
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0
  let last = 0
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1
    if (colour === 'pink') {
      b0 = 0.99886 * b0 + white * 0.0555179
      b1 = 0.99332 * b1 + white * 0.0750759
      b2 = 0.969 * b2 + white * 0.153852
      b3 = 0.8665 * b3 + white * 0.3104856
      b4 = 0.55 * b4 + white * 0.5329522
      b5 = -0.7616 * b5 - white * 0.016898
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11
      b6 = white * 0.115926
    } else {
      last = (last + 0.02 * white) / 1.02
      data[i] = last * 3.5
    }
  }
  // Fade the seam so the loop point does not click.
  const seam = Math.min(length >> 1, Math.floor(ctx.sampleRate * 0.05))
  for (let i = 0; i < seam; i++) {
    const g = i / seam
    data[i] = data[i] * g + data[length - seam + i] * (1 - g)
  }
  return buffer
}

/**
 * Slow random wander in -1..1 that the graph can use to modulate itself, so no
 * timers are needed. One second of smooth knots, played back slowed down so a
 * full cycle lasts `seconds`; `rate` is roughly how many changes per second.
 */
function wanderSource(ctx: BaseAudioContext, seconds: number, rate: number): AudioBufferSourceNode {
  const length = ctx.sampleRate
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  const points = Math.max(4, Math.round(seconds * rate))
  const knots = Array.from({ length: points }, () => Math.random() * 2 - 1)
  for (let i = 0; i < length; i++) {
    const p = (i / length) * points
    const k = Math.floor(p)
    const f = p - k
    const a = knots[k % points]
    const b = knots[(k + 1) % points] // wraps, so the loop is seamless
    data[i] = a + (b - a) * f * f * (3 - 2 * f)
  }
  const src = loopSource(ctx, buffer)
  src.playbackRate.value = 1 / seconds
  return src
}

/**
 * Browsers trim AAC padding slightly differently (Chromium drops 16-32
 * samples), which can leave a step at the loop point. A 3 ms dip to silence
 * on both sides of the wrap is inaudible and removes any click.
 */
function smoothSeam(buffer: AudioBuffer): void {
  const n = Math.min(Math.floor(buffer.sampleRate * 0.003), buffer.length >> 2)
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const d = buffer.getChannelData(ch)
    for (let i = 0; i < n; i++) {
      const g = i / n
      d[i] *= g
      d[d.length - 1 - i] *= g
    }
  }
}

function loopSource(ctx: BaseAudioContext, buffer: AudioBuffer): AudioBufferSourceNode {
  const src = ctx.createBufferSource()
  src.buffer = buffer
  src.loop = true
  return src
}

interface Bed {
  /** Scene crossfade gain. */
  mix: GainNode
  /** Fades a source in when it arrives. */
  inner: GainNode
  started: boolean
  stops: Array<() => void>
}

export function createSound(): SoundApi {
  let ctx: AudioContext | null = null
  let master: GainNode | null = null
  let cueBus: GainNode | null = null
  let enabled = false
  let destroyed = false
  let scene: Scene = 'silent'
  let suspendTimer: ReturnType<typeof setTimeout> | null = null
  const beds = new Map<BedName, Bed>()
  let pink: AudioBuffer | null = null
  let brown: AudioBuffer | null = null
  let onVisibility: (() => void) | null = null

  function noise(colour: 'pink' | 'brown'): AudioBuffer {
    const c = ctx as AudioContext
    if (colour === 'pink') return (pink ??= noiseBuffer(c, 6, 'pink'))
    return (brown ??= noiseBuffer(c, 6, 'brown'))
  }

  function audible(): boolean {
    return enabled && !destroyed && typeof document !== 'undefined' && !document.hidden
  }

  function fadeMaster(to: number): void {
    if (!ctx || !master) return
    const t = ctx.currentTime
    master.gain.cancelScheduledValues(t)
    master.gain.setValueAtTime(master.gain.value, t)
    master.gain.linearRampToValueAtTime(to, t + MASTER_FADE)
  }

  /** Fade in or out to match `enabled` and tab visibility; suspend the context when silent. */
  function applyAudible(): void {
    if (!ctx) return
    if (suspendTimer) {
      clearTimeout(suspendTimer)
      suspendTimer = null
    }
    if (audible()) {
      void ctx.resume().catch(() => {})
      fadeMaster(1)
    } else {
      fadeMaster(0)
      const c = ctx
      suspendTimer = setTimeout(() => {
        suspendTimer = null
        if (!audible() && c.state === 'running') void c.suspend().catch(() => {})
      }, MASTER_FADE * 1000 + 100)
    }
  }

  function build(): boolean {
    const Ctx = audioContextCtor()
    if (!Ctx) return false
    try {
      // Default ('interactive') latency: the cues answer clicks.
      ctx = new Ctx()
    } catch {
      return false
    }
    const c = ctx
    const limiter = c.createDynamicsCompressor()
    limiter.threshold.value = -10
    limiter.knee.value = 4
    limiter.ratio.value = 20
    limiter.attack.value = 0.003
    limiter.release.value = 0.25
    const trim = c.createGain()
    trim.gain.value = TRIM
    master = c.createGain()
    master.gain.value = 0
    master.connect(limiter).connect(trim).connect(c.destination)
    cueBus = c.createGain()
    cueBus.connect(master)

    for (const name of ['void', 'water', 'garden'] as BedName[]) {
      const mix = c.createGain()
      mix.gain.value = 0
      const inner = c.createGain()
      inner.gain.value = 0
      inner.connect(mix).connect(master)
      beds.set(name, { mix, inner, started: false, stops: [] })
    }

    onVisibility = () => applyAudible()
    document.addEventListener('visibilitychange', onVisibility)
    return true
  }

  function bringIn(bed: Bed): void {
    if (!ctx) return
    const t = ctx.currentTime
    bed.inner.gain.cancelScheduledValues(t)
    bed.inner.gain.setValueAtTime(0, t)
    bed.inner.gain.linearRampToValueAtTime(1, t + SCENE_FADE)
  }

  /** A low hum for the void: brown noise under a lowpass, a faint 55 Hz body, breathing slowly. */
  function startVoid(bed: Bed): void {
    const c = ctx as AudioContext
    const src = loopSource(c, noise('brown'))
    const lp = c.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 140
    lp.Q.value = 0.4
    const body = c.createOscillator()
    body.frequency.value = 55
    const bodyGain = c.createGain()
    bodyGain.gain.value = 0.05
    const breath = c.createGain()
    breath.gain.value = 0.8
    const wander = wanderSource(c, 40, 0.15)
    const depth = c.createGain()
    depth.gain.value = 0.2
    wander.connect(depth).connect(breath.gain)
    src.connect(lp).connect(breath)
    body.connect(bodyGain).connect(breath)
    const level = c.createGain()
    level.gain.value = BED_LEVEL.void
    breath.connect(level).connect(bed.inner)
    src.start()
    body.start()
    wander.start()
    bed.stops.push(() => {
      src.stop()
      body.stop()
      wander.stop()
    })
    bringIn(bed)
  }

  /**
   * Distant falling water, synthesized: a pink-noise hiss through a wandering
   * band-pass over a brown-noise rumble, with slow random swells. `bright`
   * lifts the band for the garden.
   */
  function startSynthWater(bed: Bed, bright: boolean): void {
    const c = ctx as AudioContext
    const level = c.createGain()
    level.gain.value = bright ? BED_LEVEL.garden * 0.7 : BED_LEVEL.water
    level.connect(bed.inner)

    const hiss = loopSource(c, noise('pink'))
    const band = c.createBiquadFilter()
    band.type = 'bandpass'
    band.frequency.value = bright ? 1600 : 1000
    band.Q.value = 0.6
    const top = c.createBiquadFilter()
    top.type = 'lowpass'
    top.frequency.value = bright ? 5200 : 3800
    const hissGain = c.createGain()
    hissGain.gain.value = 0.9
    hiss.connect(band).connect(top).connect(hissGain).connect(level)

    const rumble = loopSource(c, noise('brown'))
    const low = c.createBiquadFilter()
    low.type = 'lowpass'
    low.frequency.value = 320
    const rumbleGain = c.createGain()
    rumbleGain.gain.value = 0.6
    rumble.connect(low).connect(rumbleGain).connect(level)

    // Slow random movement of the band and of the hiss level: water, not static.
    const bandWander = wanderSource(c, 23, 0.6)
    const bandDepth = c.createGain()
    bandDepth.gain.value = bright ? 500 : 380
    bandWander.connect(bandDepth).connect(band.frequency)
    const swell = wanderSource(c, 31, 0.35)
    const swellDepth = c.createGain()
    swellDepth.gain.value = 0.3
    swell.connect(swellDepth).connect(hissGain.gain)

    const nodes = [hiss, rumble, bandWander, swell]
    // Start the noises at different offsets so the two loops never line up.
    hiss.start(0, Math.random() * 5)
    rumble.start(0, Math.random() * 5)
    bandWander.start()
    swell.start()
    bed.stops.push(() => nodes.forEach((n) => n.stop()))
  }

  /**
   * Layer a loop cut from the film's own track over the bed. The film has no
   * real water sound (the media agent's analysis: the "water" loop is the
   * score's held C drone, the garden loop a faint air), so these sit on top of
   * the synthesized water rather than replacing it. If the file cannot load or
   * decode, the synthesized layer simply carries on alone.
   */
  function layerFile(bed: Bed, url: string, loopSeconds: number, gain: number): void {
    const c = ctx as AudioContext
    fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`audio ${r.status}`)
        return r.arrayBuffer()
      })
      .then((data) => c.decodeAudioData(data))
      .then((buffer) => {
        if (destroyed || ctx !== c) return
        smoothSeam(buffer)
        const src = loopSource(c, buffer)
        // A decoder that ignores the MP4 edit list leaves AAC priming at the
        // head: loop only the last `loopSeconds`, which is the seamless cut.
        const extra = buffer.duration - loopSeconds
        if (extra > 0.002 && extra < 0.1) {
          src.loopStart = extra
          src.loopEnd = buffer.duration
        }
        const level = c.createGain()
        const t = c.currentTime
        level.gain.setValueAtTime(0, t)
        level.gain.linearRampToValueAtTime(gain, t + SCENE_FADE)
        src.connect(level).connect(bed.inner)
        src.start(t, extra > 0.002 && extra < 0.1 ? extra : 0)
        bed.stops.push(() => src.stop())
      })
      .catch(() => {
        // The synthesized layer is already playing.
      })
  }

  function ensureBed(name: BedName): void {
    const bed = beds.get(name)
    if (!bed || bed.started) return
    bed.started = true
    if (name === 'void') {
      startVoid(bed)
      return
    }
    const garden = name === 'garden'
    startSynthWater(bed, garden)
    bringIn(bed)
    if (garden) layerFile(bed, gardenLoopUrl, GARDEN_LOOP_SECONDS, FILE_LEVEL.garden)
    else layerFile(bed, waterLoopUrl, WATER_LOOP_SECONDS, FILE_LEVEL.water)
  }

  function applyScene(): void {
    if (!ctx) return
    const mix = SCENE_MIX[scene]
    const t = ctx.currentTime
    for (const [name, bed] of beds) {
      const to = mix[name]
      if (to > 0) ensureBed(name)
      bed.mix.gain.cancelScheduledValues(t)
      bed.mix.gain.setValueAtTime(bed.mix.gain.value, t)
      bed.mix.gain.setTargetAtTime(to, t, SCENE_FADE / 3)
    }
  }

  // ---- cues: all synthesized, short and quiet ----

  function env(g: AudioParam, t: number, peak: number, attack: number, decay: number): void {
    g.setValueAtTime(0.0001, t)
    g.exponentialRampToValueAtTime(peak, t + attack)
    g.exponentialRampToValueAtTime(0.0001, t + attack + decay)
  }

  function tone(
    type: OscillatorType,
    from: number,
    to: number,
    glide: number,
    t: number,
    peak: number,
    attack: number,
    decay: number,
    out: AudioNode,
  ): void {
    const c = ctx as AudioContext
    const osc = c.createOscillator()
    osc.type = type
    osc.frequency.setValueAtTime(from, t)
    if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, t + glide)
    const g = c.createGain()
    env(g.gain, t, peak, attack, decay)
    osc.connect(g).connect(out)
    osc.start(t)
    osc.stop(t + attack + decay + 0.05)
  }

  function noiseBurst(t: number, type: BiquadFilterType, from: number, to: number, q: number, peak: number, attack: number, decay: number, out: AudioNode): void {
    const c = ctx as AudioContext
    const src = c.createBufferSource()
    src.buffer = noise('pink')
    const f = c.createBiquadFilter()
    f.type = type
    f.Q.value = q
    f.frequency.setValueAtTime(from, t)
    f.frequency.exponentialRampToValueAtTime(to, t + attack + decay)
    const g = c.createGain()
    env(g.gain, t, peak, attack, decay)
    src.connect(f).connect(g).connect(out)
    src.start(t, Math.random() * 4)
    src.stop(t + attack + decay + 0.05)
  }

  function playCue(name: Cue): void {
    const c = ctx as AudioContext
    const out = cueBus as GainNode
    const t = c.currentTime + 0.01
    switch (name) {
      case 'select':
        // A droplet: a sine blip falling fast, with a faint higher glint.
        tone('sine', 1500, 520, 0.08, t, 0.32, 0.003, 0.2, out)
        tone('sine', 2900, 1700, 0.05, t, 0.05, 0.002, 0.08, out)
        break
      case 'advance':
        // A deeper swell: water moving through stone.
        noiseBurst(t, 'bandpass', 260, 900, 1.2, 0.6, 0.18, 0.45, out)
        tone('sine', 196, 174.6, 0.5, t, 0.28, 0.12, 0.5, out)
        tone('sine', 293.7, 261.6, 0.5, t + 0.04, 0.08, 0.12, 0.45, out)
        break
      case 'back':
        noiseBurst(t, 'bandpass', 700, 350, 1.4, 0.3, 0.06, 0.22, out)
        tone('sine', 520, 392, 0.14, t, 0.2, 0.01, 0.25, out)
        break
      case 'error': {
        // Two low, muted notes falling a step: not a buzzer.
        const muted = c.createBiquadFilter()
        muted.type = 'lowpass'
        muted.frequency.value = 900
        muted.connect(out)
        tone('triangle', 233.1, 233.1, 0, t, 0.28, 0.01, 0.22, muted)
        tone('triangle', 196, 196, 0, t + 0.2, 0.28, 0.01, 0.32, muted)
        break
      }
      case 'bloom': {
        // A slow warm swell on a D major pentatonic chord, voices arriving one by one.
        const warm = c.createBiquadFilter()
        warm.type = 'lowpass'
        warm.frequency.setValueAtTime(700, t)
        warm.frequency.linearRampToValueAtTime(2200, t + 2)
        warm.frequency.linearRampToValueAtTime(1200, t + 4)
        warm.connect(out)
        const notes = [146.83, 220, 293.66, 329.63, 369.99, 493.88]
        notes.forEach((hz, i) => {
          const start = t + i * 0.16
          const g = c.createGain()
          g.gain.setValueAtTime(0, start)
          g.gain.linearRampToValueAtTime(0.06, start + 1.3)
          g.gain.setTargetAtTime(0.0001, start + 1.6, 0.7)
          g.connect(warm)
          for (const detune of [-6, 5]) {
            const osc = c.createOscillator()
            osc.type = i < 2 ? 'triangle' : 'sine'
            osc.frequency.value = hz
            osc.detune.value = detune
            osc.connect(g)
            osc.start(start)
            osc.stop(t + 4.2)
          }
        })
        break
      }
    }
  }

  return {
    setEnabled(on: boolean) {
      if (destroyed) return
      enabled = on
      if (on && !ctx && !build()) {
        enabled = false
        return
      }
      if (!ctx) return
      if (on) applyScene()
      applyAudible()
    },
    setScene(next: Scene) {
      scene = next
      if (ctx && !destroyed) applyScene()
    },
    cue(name: Cue) {
      if (!ctx || !audible() || ctx.state !== 'running') return
      try {
        playCue(name)
      } catch {
        // A cue is decoration; never let it throw into a click handler.
      }
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      enabled = false
      if (suspendTimer) clearTimeout(suspendTimer)
      if (onVisibility) document.removeEventListener('visibilitychange', onVisibility)
      for (const bed of beds.values()) {
        for (const stop of bed.stops) {
          try {
            stop()
          } catch {
            // already stopped
          }
        }
      }
      beds.clear()
      void ctx?.close().catch(() => {})
      ctx = null
    },
  }
}
