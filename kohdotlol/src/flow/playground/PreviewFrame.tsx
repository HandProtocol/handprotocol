/**
 * The preview, rendered inside the director's <iframe> (/playground?frame=1).
 *
 * It is its own document on purpose: CinematicStage picks the mobile crop with
 * window.matchMedia, SpatialEffects measures and listens on window, and the
 * engine picks the film file from the window's short side. Inside an iframe of
 * the preset's true CSS size all three see the simulated viewport, so nothing
 * here fakes "mobile".
 *
 * The real engine, the real stage and the real effects run here. The director
 * sends the working manifest, options and commands by postMessage.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import { createMockAdapter, type MockFailMode } from '../booking/mock'
import type { BookingEngine, BookingStep } from '../booking/types'
import { useBooking } from '../booking/useBooking'
import { CinematicStage } from '../cinematic/CinematicStage'
import { framingFor } from '../cinematic/engineLogic'
import type { StageEngine } from '../cinematic/engine'
import { SpatialEffects } from '../cinematic/SpatialEffects'
import type { CinematicSnapshot } from '../cinematic/types'
import { useCinematicEngine } from '../cinematic/useCinematicEngine'
import type { MediaManifest, RestStateId, UiPosition } from '../config/timeline'
import {
  restBefore,
  stateAt,
  type DirectorMessage,
  type FrameCommand,
  type FrameMessage,
  type FrameOptions,
  type FrameStatus,
} from './model'
import './playground.css'

// Present only once the interface agent has written them; an empty object until then.
const containerModules = import.meta.glob('../booking/ui/BookingContainer.tsx')
const flowStyles = import.meta.glob('../flow.css')

interface ContainerProps {
  booking: BookingEngine
  visible: boolean
  position: UiPosition
  onCue: (name: 'select' | 'advance' | 'back' | 'error' | 'bloom') => void
}
type Container = ComponentType<ContainerProps>

const REST_FOR_STEP: Record<BookingStep, RestStateId> = {
  service: 'SERVICE_IDLE',
  date: 'DATE_IDLE',
  time: 'TIME_IDLE',
  details: 'DETAILS_IDLE',
  done: 'COMPLETE_IDLE',
}

function post(message: FrameMessage): void {
  if (window.parent !== window) window.parent.postMessage(message, window.location.origin)
}

function typingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(target.tagName)
}

export default function PreviewFrame() {
  const [sync, setSync] = useState<{ manifest: MediaManifest; options: FrameOptions } | null>(null)
  const lastManifest = useRef<{ json: string; manifest: MediaManifest } | null>(null)

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return
      const message = event.data as DirectorMessage | undefined
      if (!message || message.source !== 'flow-director' || message.type !== 'sync') return
      // Keep the manifest's identity when only options changed, so the engine is not poked.
      const json = JSON.stringify(message.manifest)
      if (lastManifest.current?.json !== json) lastManifest.current = { json, manifest: message.manifest }
      setSync({ manifest: lastManifest.current.manifest, options: message.options })
    }
    const onKey = (event: KeyboardEvent) => {
      if (typingTarget(event.target) || event.altKey || event.metaKey) return
      post({ source: 'flow-frame', type: 'key', key: event.key, code: event.code, shift: event.shiftKey, ctrl: event.ctrlKey })
      if (event.key === ' ' || event.key.startsWith('Arrow')) event.preventDefault()
    }
    window.addEventListener('message', onMessage)
    window.addEventListener('keydown', onKey)
    post({ source: 'flow-frame', type: 'hello' })
    return () => {
      window.removeEventListener('message', onMessage)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  if (!sync) {
    return (
      <div className="flow flow-playground-frame">
        <p className="pgf-note">Waiting for the director. Open /playground, not this frame.</p>
      </div>
    )
  }
  // A different film source needs a new engine: the engine chooses its file once.
  return <FrameStage key={sync.options.media} manifest={sync.manifest} options={sync.options} />
}

function FrameStage({ manifest, options }: { manifest: MediaManifest; options: FrameOptions }) {
  const [stalledUrl] = useState(() => (options.media === 'stalled' && 'MediaSource' in window ? URL.createObjectURL(new MediaSource()) : ''))
  useEffect(
    () => () => {
      if (stalledUrl) URL.revokeObjectURL(stalledUrl)
    },
    [stalledUrl],
  )

  // Failure rehearsal: the same manifest with a film that never arrives, or one that is not a film.
  const effective = useMemo<MediaManifest>(() => {
    if (options.media === 'normal') return manifest
    const src = options.media === 'stalled' && stalledUrl ? stalledUrl : '/__playground-missing__/film.mp4'
    return { ...manifest, sources: [{ src, type: 'video/mp4' }] }
  }, [manifest, options.media, stalledUrl])

  const { engine, snapshot } = useCinematicEngine(effective, { pace: options.pace, reducedMotion: options.reducedMotion })

  const [scrubbing, setScrubbing] = useState(false)
  const [playing, setPlaying] = useState(false)
  const live = useRef({ scrubbing: false, follow: options.followPlayhead, manifest: effective })
  live.current.follow = options.followPlayhead
  live.current.manifest = effective

  /**
   * engine.scrub() leaves snapshot.state on the last rest state, so the crop
   * and effects would not follow the playhead. This view of the same engine
   * reports the state under the playhead while scrubbing (playground only).
   */
  const view = useMemo<StageEngine>(() => {
    let from: CinematicSnapshot | null = null
    let out: CinematicSnapshot | null = null
    return {
      ...engine,
      getSnapshot: () => {
        const real = engine.getSnapshot()
        if (!live.current.scrubbing || !live.current.follow) return real
        const id = stateAt(live.current.manifest, real.time)
        const kind = live.current.manifest.states[id].kind
        if (id === real.state && kind === real.phase) return real
        if (from !== real || out === null || out.state !== id) {
          from = real
          out = { ...real, state: id, phase: kind }
        }
        return out
      },
    }
  }, [engine])
  const shown = view.getSnapshot()
  const framing = framingFor(effective, shown, options.pace)

  /* ---------- commands ---------- */

  const clock = useRef<{ raf: number; time: number; speed: number; last: number } | null>(null)
  const ticket = useRef(0)

  const stopClock = useCallback(() => {
    if (clock.current) cancelAnimationFrame(clock.current.raf)
    clock.current = null
    setPlaying(false)
  }, [])

  const enterScrub = useCallback(() => {
    ticket.current++
    live.current.scrubbing = true
    setScrubbing(true)
  }, [])

  const leaveScrub = useCallback(() => {
    stopClock()
    ticket.current++
    live.current.scrubbing = false
    setScrubbing(false)
  }, [stopClock])

  /** goTo that also works straight after a scrub (see the report: engine gap 2). */
  const settle = useCallback(
    (id: RestStateId, instant: boolean) => {
      const wasScrubbing = live.current.scrubbing
      leaveScrub()
      const sameRest = engine.getSnapshot().target === id
      const done = engine.goTo(id, { instant })
      if (wasScrubbing && sameRest) {
        // The engine believes it is already resting there, but the playhead was dragged away.
        // A fresh copy of the manifest makes it notice and return to the rest range.
        engine.setManifest({ ...live.current.manifest })
      }
      return done
    },
    [engine, leaveScrub],
  )

  const run = useCallback(
    (command: FrameCommand) => {
      switch (command.name) {
        case 'scrub':
          stopClock()
          enterScrub()
          engine.scrub(command.time)
          break
        case 'play': {
          stopClock()
          if (command.speed === null) break
          enterScrub()
          const end = live.current.manifest.duration - 0.05
          const state = { raf: 0, time: command.from >= end - 0.05 ? 0 : command.from, speed: command.speed, last: performance.now() }
          const tick = (stamp: number) => {
            const dt = Math.min(0.25, Math.max(0, (stamp - state.last) / 1000))
            state.last = stamp
            state.time += dt * state.speed
            if (state.time >= end) {
              engine.scrub(end)
              stopClock()
              return
            }
            engine.scrub(state.time)
            state.raf = requestAnimationFrame(tick)
          }
          clock.current = state
          state.raf = requestAnimationFrame(tick)
          setPlaying(true)
          break
        }
        case 'rest':
          void settle(command.id, true)
          break
        case 'goTo':
          void settle(command.id, false)
          break
        case 'playInto': {
          const before = restBefore(live.current.manifest, command.id)
          const transition = live.current.manifest.states[command.id]
          if (!before || transition.kind !== 'transition') break
          const to = transition.settlesTo
          const jump = settle(before, true)
          const mine = ticket.current
          void jump.then(() => {
            if (ticket.current === mine) void engine.goTo(to)
          })
          break
        }
        case 'skip':
          engine.skip()
          break
      }
    },
    [engine, enterScrub, settle, stopClock],
  )

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return
      const message = event.data as DirectorMessage | undefined
      if (message && message.source === 'flow-director' && message.type === 'command') run(message.command)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [run])

  useEffect(() => post({ source: 'flow-frame', type: 'ready' }), [])

  useEffect(() => stopClock, [stopClock])

  /* ---------- the real booking interface, if it exists yet ---------- */

  const [real, setReal] = useState<{ status: FrameStatus['realBooking']; Container: Container | null }>({ status: 'off', Container: null })
  useEffect(() => {
    if (!options.realBooking) {
      setReal({ status: 'off', Container: null })
      return
    }
    const load = Object.values(containerModules)[0]
    if (!load) {
      setReal({ status: 'missing', Container: null })
      return
    }
    let alive = true
    setReal({ status: 'loading', Container: null })
    void (async () => {
      try {
        await Promise.all(Object.values(flowStyles).map((style) => style()))
        const mod = (await load()) as { BookingContainer?: Container; default?: Container }
        const found = mod.BookingContainer ?? mod.default
        if (!found) throw new Error('BookingContainer.tsx has no BookingContainer export')
        if (alive) setReal({ status: 'mounted', Container: found })
      } catch (error) {
        console.warn('[playground] the real booking interface did not load', error)
        if (alive) setReal({ status: 'missing', Container: null })
      }
    })()
    return () => {
      alive = false
    }
  }, [options.realBooking])

  const [bookingTarget, setBookingTarget] = useState<RestStateId | null>(null)
  const onBookingTarget = useCallback(
    (target: RestStateId) => {
      setBookingTarget(target)
      void settle(target, false)
    },
    [settle],
  )
  useEffect(() => {
    if (real.status !== 'mounted') setBookingTarget(null)
  }, [real.status])

  /* ---------- where the interface would be ---------- */

  let uiTarget: RestStateId = snapshot.target
  let uiShown = snapshot.uiVisible
  if (scrubbing && options.followPlayhead) {
    const state = effective.states[shown.state]
    if (state.kind === 'transition') {
      const to = effective.states[state.settlesTo]
      const progress = (snapshot.time - state.start) / Math.max(1e-6, state.end - state.start)
      uiTarget = state.settlesTo
      uiShown = to.ui.visible && progress >= state.uiRevealAt
    } else {
      uiTarget = state.id
      uiShown = state.ui.visible
    }
  }
  if (real.status === 'mounted' && bookingTarget) {
    uiShown = snapshot.uiVisible && snapshot.target === bookingTarget
    uiTarget = bookingTarget
  }
  const uiPosition = effective.states[uiTarget].ui.position

  /* ---------- report to the director ---------- */

  const [resizes, setResizes] = useState(0)
  useEffect(() => {
    const onResize = () => setResizes((n) => n + 1)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    const stage = document.querySelector<HTMLElement>('.flow-stage')
    const videos = Array.from(document.querySelectorAll<HTMLVideoElement>('.flow-stage__video'))
    const status: FrameStatus = {
      snapshot,
      crop: stage?.dataset.crop === 'mobile' ? 'mobile' : 'wide',
      videoSrc: videos.map((video) => video.currentSrc).find((src) => src !== '') ?? '',
      viewport: { width: window.innerWidth, height: window.innerHeight },
      playing,
      scrubbing,
      shownState: shown.state,
      uiShown,
      realBooking: real.status,
    }
    post({ source: 'flow-frame', type: 'status', status })
  }, [snapshot, shown.state, playing, scrubbing, uiShown, real.status, resizes])

  const intensity = options.effects ? options.intensity : 0

  return (
    <div
      className="flow flow-playground-frame"
      data-state={shown.state}
      data-phase={shown.phase}
      data-media={snapshot.media}
      data-ui={uiShown ? 'shown' : 'hidden'}
      data-ui-position={uiPosition}
      data-reduced-motion={options.reducedMotion ? 'true' : 'false'}
      data-effects={options.effects ? 'on' : 'off'}
    >
      <SpatialEffects snapshot={shown} manifest={effective} reducedMotion={options.reducedMotion} intensity={intensity} landing={framing.id === shown.target}>
        <CinematicStage engine={view} manifest={effective} framing={framing} />
      </SpatialEffects>

      {real.status === 'mounted' && real.Container ? (
        <RealBooking
          key={options.failMode ?? 'none'}
          Container={real.Container}
          failMode={options.failMode}
          visible={uiShown}
          position={uiPosition}
          onTarget={onBookingTarget}
        />
      ) : (
        options.standIn && (
          <div className="pgf-standin" data-position={uiPosition} data-shown={uiShown ? 'true' : 'false'} aria-hidden="true">
            <div className="pgf-standin__slab">
              <strong>interface</strong>
              <span>{uiTarget}</span>
              <span className="pgf-standin__wide">{uiPosition} / 420 px</span>
              <span className="pgf-standin__phone">bottom sheet</span>
            </div>
          </div>
        )
      )}
    </div>
  )
}

function RealBooking({
  Container,
  failMode,
  visible,
  position,
  onTarget,
}: {
  Container: Container
  failMode: MockFailMode | null
  visible: boolean
  position: UiPosition
  onTarget: (target: RestStateId) => void
}) {
  const adapter = useMemo(() => createMockAdapter({ fail: failMode }), [failMode])
  const booking = useBooking(adapter)
  const target: RestStateId = booking.state.submit === 'sending' ? 'CONFIRMING' : REST_FOR_STEP[booking.state.step]
  useEffect(() => onTarget(target), [onTarget, target])
  const onCue = useCallback(() => {}, [])
  return (
    <main className="flow-main">
      <Container booking={booking} visible={visible} position={position} onCue={onCue} />
    </main>
  )
}
