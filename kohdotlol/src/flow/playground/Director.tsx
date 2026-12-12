/**
 * The cinematic director: find cut points, loop ranges, speeds and interface
 * placements by eye, then carry them back to src/flow/config/timeline.ts.
 *
 * The preview is the real stage, effects and engine in an <iframe> of this
 * same route (see PreviewFrame.tsx for why). This component owns the working
 * copy of the manifest and every control.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { MOCK_FAIL_MODES, type MockFailMode } from '../booking/mock'
import { loopTiming } from '../cinematic/engineLogic'
import {
  clearSavedManifest,
  defaultManifest,
  loadManifest,
  saveManifest,
  type CinematicStateId,
  type MediaManifest,
  type RestStateId,
} from '../config/timeline'
import { Inspector, NumberField, Segmented, Slider } from './Inspector'
import {
  JOURNEY,
  PREVIEW_QUERY,
  STATE_ORDER,
  clamp,
  defaultFrameOptions,
  diffManifest,
  exportFragment,
  exportJson,
  fpsOf,
  frameOf,
  frameTime,
  importJson,
  moveEdge,
  patchState,
  restBefore,
  round,
  showLeaf,
  snapToFrame,
  stateAt,
  type DirectorMessage,
  type FrameCommand,
  type FrameMessage,
  type FrameOptions,
  type FrameStatus,
  type MediaRehearsal,
} from './model'
import { Timeline } from './Timeline'
import './playground.css'

interface Preset {
  id: string
  label: string
  /** null: as wide as the pane allows, 16:9. */
  size: { width: number; height: number } | null
}

const PRESETS: Preset[] = [
  { id: 'desktop', label: 'Desktop 16:9', size: null },
  { id: 'laptop', label: 'Laptop 1440x900', size: { width: 1440, height: 900 } },
  { id: 'phone', label: 'Phone 390x844', size: { width: 390, height: 844 } },
  { id: 'small', label: 'Small phone 360x640', size: { width: 360, height: 640 } },
]

const SPEEDS = [0.25, 0.5, 1, 2]

const SHORTCUTS: Array<[string, string]> = [
  ['Space', 'play / pause from the playhead'],
  ['← →', 'one frame (Shift: ten)'],
  ['[ ]', 'previous / next state'],
  ['R', 'rest in the selected state (a transition: play into it)'],
  ['N / B', 'journey: next / back'],
  ['Esc', 'skip the transition'],
  ['I / O', 'selected start / end = playhead'],
  ['F', 'focal crosshair'],
  ['L', 'link shared edges'],
  ['1 2 3 4', 'viewport presets'],
  ['Ctrl+Z', 'undo'],
  ['Ctrl+S', 'save to this browser'],
]

/** True when the key belongs to the focused control (typing, a slider's arrows, a checkbox's Space). */
function isTyping(target: EventTarget | null, key: string): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return true
  if (target instanceof HTMLInputElement) {
    if (target.type === 'checkbox' || target.type === 'radio') return key === ' '
    if (target.type === 'range') return key.startsWith('Arrow')
    return true
  }
  return false
}

interface KeyLike {
  key: string
  shift: boolean
  ctrl: boolean
}

export default function Director() {
  /* ---------- the working copy ---------- */

  const [manifest, setManifest] = useState<MediaManifest>(loadManifest)
  const [savedJson, setSavedJson] = useState<string | null>(() => {
    const loaded = loadManifest()
    return loaded === defaultManifest ? null : exportJson(loaded)
  })
  const manifestRef = useRef(manifest)
  manifestRef.current = manifest
  const past = useRef<MediaManifest[]>([])
  const lastPush = useRef(0)

  const edit = useCallback((next: MediaManifest) => {
    const prev = manifestRef.current
    if (next === prev) return
    const now = performance.now()
    // One undo step per gesture: edits closer than half a second apart share one.
    if (now - lastPush.current > 500) {
      past.current.push(prev)
      if (past.current.length > 200) past.current.shift()
    }
    lastPush.current = now
    manifestRef.current = next
    setManifest(next)
  }, [])

  const undo = useCallback(() => {
    const prev = past.current.pop()
    if (!prev) return
    lastPush.current = 0
    manifestRef.current = prev
    setManifest(prev)
  }, [])

  const [selected, setSelected] = useState<CinematicStateId>('SERVICE_IDLE')
  const [linked, setLinked] = useState(true)
  const [zoom, setZoom] = useState(1)
  const fps = fpsOf(manifest)

  /* ---------- the preview frame ---------- */

  const [options, setOptions] = useState<FrameOptions>(defaultFrameOptions)
  const option = <K extends keyof FrameOptions>(key: K, value: FrameOptions[K]) => setOptions((o) => ({ ...o, [key]: value }))
  const [presetId, setPresetId] = useState('desktop')
  const preset = PRESETS.find((p) => p.id === presetId) ?? PRESETS[0]
  const [status, setStatus] = useState<FrameStatus | null>(null)
  const [pending, setPending] = useState<number | null>(null)
  const [hellos, setHellos] = useState(0)
  const frame = useRef<HTMLIFrameElement>(null)
  const resume = useRef<RestStateId | null>(null)

  const send = useCallback((message: DirectorMessage) => {
    frame.current?.contentWindow?.postMessage(message, window.location.origin)
  }, [])

  const command = useCallback(
    (cmd: FrameCommand) => {
      if (cmd.name === 'scrub') setPending(cmd.time)
      else if (cmd.name !== 'skip') setPending(null)
      send({ source: 'flow-director', type: 'command', command: cmd })
    },
    [send],
  )

  useEffect(() => {
    send({ source: 'flow-director', type: 'sync', manifest, options })
  }, [send, manifest, options, hellos])

  const onKeyRef = useRef<(key: KeyLike) => boolean>(() => false)

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return
      const message = event.data as FrameMessage | undefined
      if (!message || message.source !== 'flow-frame') return
      if (message.type === 'hello') setHellos((n) => n + 1)
      else if (message.type === 'ready') {
        if (resume.current && resume.current !== 'LOADING') {
          send({ source: 'flow-director', type: 'command', command: { name: 'rest', id: resume.current } })
        }
      } else if (message.type === 'status') {
        setStatus(message.status)
        if (message.status.scrubbing) setPending(null)
        resume.current = message.status.snapshot.target
      } else if (message.type === 'key') onKeyRef.current({ key: message.key, shift: message.shift, ctrl: message.ctrl })
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [send])

  const snapshot = status?.snapshot ?? null
  const time = pending ?? snapshot?.time ?? 0
  const frameNow = frameOf(time, fps)
  const crop = status?.crop ?? 'wide'
  const under = stateAt(manifest, time)
  const liveState = status?.shownState ?? 'LOADING'

  /* ---------- transport ---------- */

  const [speed, setSpeed] = useState(1)
  const playing = status?.playing ?? false

  const scrub = useCallback((t: number) => command({ name: 'scrub', time: clamp(t, 0, manifestRef.current.duration - 1 / fps) }), [command, fps])
  const step = useCallback((frames: number) => scrub(frameTime(frameOf(time, fps) + frames, fps)), [scrub, time, fps])
  const togglePlay = useCallback(() => {
    command({ name: 'play', from: time, speed: playing ? null : speed })
  }, [command, time, playing, speed])

  /* ---------- preview actions ---------- */

  const [watch, setWatch] = useState<{ id: RestStateId; since: number; period: number } | null>(null)
  const [, setBeat] = useState(0)
  useEffect(() => {
    if (!watch) return
    const timer = window.setInterval(() => setBeat((n) => n + 1), 250)
    return () => window.clearInterval(timer)
  }, [watch])

  const travelTo = useCallback(
    (id: RestStateId) => {
      setWatch(null)
      command({ name: 'goTo', id })
    },
    [command],
  )

  const selectedState = manifest.states[selected]
  const actOnSelected = useCallback(() => {
    const state = manifestRef.current.states[selected]
    setWatch(null)
    if (state.kind === 'rest') command({ name: 'rest', id: state.id })
    else command({ name: 'playInto', id: state.id })
  }, [command, selected])

  const journeyIndex = (() => {
    const target = snapshot?.target ?? 'LOADING'
    const at = JOURNEY.indexOf(target === 'CONFIRMING' ? 'DETAILS_IDLE' : target)
    return at < 0 ? 0 : at
  })()
  const journeyStep = useCallback(
    (dir: 1 | -1) => {
      const to = JOURNEY[clamp(journeyIndex + dir, 0, JOURNEY.length - 1)]
      travelTo(to)
    },
    [journeyIndex, travelTo],
  )

  const select = useCallback((id: CinematicStateId) => setSelected(id), [])
  const selectBy = useCallback(
    (dir: 1 | -1) => {
      const at = STATE_ORDER.indexOf(selected)
      setSelected(STATE_ORDER[(at + dir + STATE_ORDER.length) % STATE_ORDER.length])
    },
    [selected],
  )

  /* ---------- viewport simulation ---------- */

  const pane = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState({ width: 960, height: 540 })
  useEffect(() => {
    const el = pane.current
    if (!el) return
    const measure = () => setRoom({ width: Math.max(200, el.clientWidth - 24), height: Math.max(160, el.clientHeight - 24) })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const view = useMemo(() => {
    const width = preset.size ? preset.size.width : Math.max(1280, Math.floor(room.width))
    const height = preset.size ? preset.size.height : Math.round((width * 9) / 16)
    const scale = Math.min(1, room.width / width, room.height / height)
    return { width, height, scale }
  }, [preset, room])

  /* ---------- focal crosshair ---------- */

  const [focalEdit, setFocalEdit] = useState(false)
  const focalKey = crop === 'mobile' ? 'mobileFocal' : 'focal'
  const focal = selectedState[focalKey]
  const filmAspect = manifest.aspect
  const viewAspect = view.width / view.height
  const cropAxis = Math.abs(viewAspect - filmAspect) < 0.01 ? 'neither axis (the frame is the film\'s shape)' : viewAspect < filmAspect ? 'x (the sides are cropped)' : 'y (top and bottom are cropped)'

  const setFocalFromPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const x = round(clamp((event.clientX - box.left) / box.width, 0, 1), 2)
    const y = round(clamp((event.clientY - box.top) / box.height, 0, 1), 2)
    edit(patchState(manifestRef.current, selected, (s) => ({ ...s, [focalKey]: { x, y } }) as typeof s))
  }
  const nudgeFocal = (dx: number, dy: number) => {
    edit(
      patchState(manifestRef.current, selected, (s) => {
        const at = s[focalKey]
        return { ...s, [focalKey]: { x: round(clamp(at.x + dx, 0, 1), 2), y: round(clamp(at.y + dy, 0, 1), 2) } } as typeof s
      }),
    )
  }

  /* ---------- persist and export ---------- */

  const currentJson = useMemo(() => exportJson(manifest), [manifest])
  const fileJson = useMemo(() => exportJson(defaultManifest), [])
  const unsaved = currentJson !== (savedJson ?? fileJson)
  const diff = useMemo(() => diffManifest(defaultManifest, manifest), [manifest])
  const [notice, setNotice] = useState('')
  const [output, setOutput] = useState('')
  const [importText, setImportText] = useState('')

  const save = useCallback(() => {
    saveManifest(manifestRef.current)
    setSavedJson(exportJson(manifestRef.current))
    setNotice('Saved to this browser. The page at / now uses it (development only).')
  }, [])

  const resetToFile = useCallback(() => {
    clearSavedManifest()
    setSavedJson(null)
    edit(defaultManifest)
    setNotice('Back to the numbers in timeline.ts. The saved copy is gone.')
  }, [edit])

  const copy = useCallback(async (text: string, what: string) => {
    setOutput(text)
    try {
      await navigator.clipboard.writeText(text)
      setNotice(`${what} copied.`)
    } catch {
      setNotice(`The clipboard is blocked here. ${what} is in the box below: select and copy it.`)
    }
  }, [])

  const download = useCallback(() => {
    const url = URL.createObjectURL(new Blob([exportJson(manifestRef.current)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'kohlol-timeline.json'
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setNotice('Downloaded kohlol-timeline.json.')
  }, [])

  const applyImport = useCallback(() => {
    try {
      edit(importJson(importText, defaultManifest))
      setNotice('Imported. Not saved yet.')
    } catch (error) {
      setNotice(`Import failed: ${error instanceof Error ? error.message : 'unreadable'}`)
    }
  }, [edit, importText])

  /* ---------- keyboard ---------- */

  onKeyRef.current = ({ key, shift, ctrl }: KeyLike): boolean => {
    if (ctrl) {
      if (key === 'z' || key === 'Z') return undo(), true
      if (key === 's' || key === 'S') return save(), true
      return false
    }
    switch (key) {
      case ' ':
        return togglePlay(), true
      case 'ArrowLeft':
        return step(shift ? -10 : -1), true
      case 'ArrowRight':
        return step(shift ? 10 : 1), true
      case '[':
        return selectBy(-1), true
      case ']':
        return selectBy(1), true
      case 'r':
      case 'R':
        return actOnSelected(), true
      case 'n':
      case 'N':
        return journeyStep(1), true
      case 'b':
      case 'B':
        return journeyStep(-1), true
      case 'Escape':
        return command({ name: 'skip' }), true
      case 'i':
      case 'I':
        return edit(moveEdge(manifestRef.current, selected, 'start', snapToFrame(time, fps), linked)), true
      case 'o':
      case 'O':
        return edit(moveEdge(manifestRef.current, selected, 'end', snapToFrame(time, fps), linked)), true
      case 'f':
      case 'F':
        return setFocalEdit((on) => !on), true
      case 'l':
      case 'L':
        return setLinked((on) => !on), true
      case '1':
      case '2':
      case '3':
      case '4':
        return setPresetId(PRESETS[Number(key) - 1].id), true
      default:
        return false
    }
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.metaKey) return
      const target = event.target
      if (isTyping(target, event.key) && !(event.ctrlKey && (event.key === 's' || event.key === 'S'))) return
      // Space and arrows belong to a focused button, slider or edge handle.
      if (target instanceof HTMLElement && target.closest('button, [role="slider"], a') && (event.key === ' ' || event.key === 'Enter')) return
      if (onKeyRef.current({ key: event.key, shift: event.shiftKey, ctrl: event.ctrlKey })) event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /* ---------- render ---------- */

  const watchLine = (() => {
    if (!watch) return null
    const passes = Math.floor((performance.now() - watch.since) / 1000 / watch.period)
    return passes >= 3 ? `${watch.id}: 3 passes watched` : `${watch.id}: pass ${passes + 1} of 3 (one every ${round(watch.period, 2)} s)`
  })()

  const src = `/playground?${PREVIEW_QUERY}=1&w=${view.width}&h=${view.height}`
  const frameSrc = useRef(src)
  // The iframe is re-created per preset (so the engine picks its film file for that
  // viewport); resizing the window only resizes it.
  const frameKey = useRef(presetId)
  if (frameKey.current !== presetId) {
    frameKey.current = presetId
    frameSrc.current = src
  }

  return (
    <div className="flow-playground">
      <header className="pg-top">
        <h1>koh.lol / director</h1>
        <div className="pg-readout" aria-live="off">
          <span className="pg-readout__time">{time.toFixed(3)} s</span>
          <span>
            f <b>{frameNow}</b> / {Math.floor(manifest.duration * fps)}
          </span>
          <span className="pg-readout__state">{under}</span>
        </div>
        <div className="pg-row">
          <button type="button" className="pg-btn" onClick={() => step(-10)} aria-label="Back ten frames">
            «
          </button>
          <button type="button" className="pg-btn" onClick={() => step(-1)} aria-label="Back one frame">
            ‹
          </button>
          <button type="button" className="pg-btn pg-btn--main" onClick={togglePlay} aria-pressed={playing}>
            {playing ? 'Pause' : 'Play'}
          </button>
          <button type="button" className="pg-btn" onClick={() => step(1)} aria-label="Forward one frame">
            ›
          </button>
          <button type="button" className="pg-btn" onClick={() => step(10)} aria-label="Forward ten frames">
            »
          </button>
          <label className="pg-inline">
            speed
            <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
              {SPEEDS.map((s) => (
                <option key={s} value={s}>
                  {s}x
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="pg-row pg-top__right">
          <Segmented label="Viewport" value={presetId} options={PRESETS.map((p) => ({ value: p.id, label: p.label }))} onChange={setPresetId} />
        </div>
      </header>

      <div className="pg-main">
        <section className="pg-stage" aria-label="Preview">
          <div className="pg-stagearea" ref={pane}>
            <div className="pg-viewport" style={{ width: view.width * view.scale, height: view.height * view.scale }}>
              <iframe
                key={presetId}
                ref={frame}
                className="pg-frame"
                title="Preview of the stage"
                src={frameSrc.current}
                style={{ width: view.width, height: view.height, transform: `scale(${view.scale})` }}
              />
              {focalEdit && (
                <div
                  className="pg-focal"
                  onPointerDown={(event) => {
                    event.currentTarget.setPointerCapture(event.pointerId)
                    setFocalFromPointer(event)
                  }}
                  onPointerMove={(event) => {
                    if (event.buttons & 1) setFocalFromPointer(event)
                  }}
                >
                  <button
                    type="button"
                    className="pg-focal__cross"
                    style={{ left: `${focal.x * 100}%`, top: `${focal.y * 100}%` }}
                    aria-label={`${selected} ${focalKey}: x ${focal.x}, y ${focal.y}. Arrow keys move it.`}
                    onKeyDown={(event) => {
                      const d = event.shiftKey ? 0.05 : 0.01
                      const move: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }
                      const by = move[event.key]
                      if (!by) return
                      event.preventDefault()
                      event.stopPropagation()
                      nudgeFocal(by[0], by[1])
                    }}
                  />
                  <span className="pg-focal__tag">
                    {selected}.{focalKey} {focal.x.toFixed(2)}, {focal.y.toFixed(2)}
                    {liveState !== selected ? ` / preview shows ${liveState}` : ''}
                  </span>
                </div>
              )}
            </div>
          </div>
          <p className="pg-status">
            {snapshot ? (
              <>
                <span>
                  state <b>{snapshot.state}</b>
                </span>
                <span>
                  target <b>{snapshot.target}</b>
                </span>
                <span>
                  {snapshot.phase} <b>{Math.round(snapshot.progress * 100)}%</b>
                </span>
                <span data-on={status?.uiShown ? 'true' : 'false'}>
                  interface <b>{status?.uiShown ? 'shown' : 'hidden'}</b>
                </span>
                <span data-media={snapshot.media}>
                  media <b>{snapshot.media}</b> {snapshot.media === 'pending' ? `${Math.round(snapshot.loadProgress * 100)}%` : ''}
                </span>
                <span>
                  crop <b>{crop === 'mobile' ? 'mobileFocal' : 'focal'}</b>
                </span>
                <span>
                  {status?.viewport.width}x{status?.viewport.height} @ {Math.round(view.scale * 100)}%
                </span>
                <span>{status?.videoSrc ? status.videoSrc.split('/').pop()?.split('?')[0] : 'no film file'}</span>
                {status?.scrubbing && <span data-on="true">scrubbing</span>}
                {watchLine && <span data-on="true">{watchLine}</span>}
              </>
            ) : (
              <span>Starting the preview.</span>
            )}
          </p>
        </section>

        <aside className="pg-panel" aria-label="Tools">
          <details open>
            <summary>Preview</summary>
            <div className="pg-row pg-row--wrap" role="group" aria-label="Walk the journey">
              <button type="button" className="pg-btn" onClick={() => journeyStep(-1)} title="B">
                ‹ Back
              </button>
              {JOURNEY.map((id) => (
                <button key={id} type="button" className="pg-btn" aria-pressed={snapshot?.target === id} onClick={() => travelTo(id)}>
                  {id.replace('_IDLE', '')}
                </button>
              ))}
              <button type="button" className="pg-btn" onClick={() => journeyStep(1)} title="N">
                Next ›
              </button>
            </div>
            <div className="pg-row pg-row--wrap">
              {selectedState.kind === 'rest' ? (
                <>
                  <button type="button" className="pg-btn pg-btn--main" onClick={actOnSelected} title="R">
                    Rest here
                  </button>
                  <button
                    type="button"
                    className="pg-btn"
                    disabled={!loopTiming(selectedState).loops}
                    onClick={() => {
                      const timing = loopTiming(selectedState)
                      command({ name: 'rest', id: selectedState.id })
                      setWatch({ id: selectedState.id, since: performance.now(), period: timing.period })
                    }}
                  >
                    Loop x3
                  </button>
                </>
              ) : (
                <button type="button" className="pg-btn pg-btn--main" onClick={actOnSelected} title="R">
                  Play into {selectedState.settlesTo.replace('_IDLE', '')} (from {restBefore(manifest, selectedState.id)?.replace('_IDLE', '')})
                </button>
              )}
              <button type="button" className="pg-btn" onClick={() => command({ name: 'playInto', id: 'FINAL_REVEAL' })}>
                Final reveal
              </button>
              <button type="button" className="pg-btn" onClick={() => command({ name: 'skip' })} disabled={snapshot?.phase !== 'transition'} title="Esc">
                Skip
              </button>
            </div>
            <div className="pg-row pg-row--wrap">
              <Segmented
                label="Pace"
                value={options.pace}
                options={[
                  { value: 'cinematic', label: 'cinematic' },
                  { value: 'fast', label: 'fast' },
                ]}
                onChange={(pace) => option('pace', pace)}
              />
              <label className="pg-check">
                <input type="checkbox" checked={options.reducedMotion} onChange={(event) => option('reducedMotion', event.target.checked)} />
                reduced motion
              </label>
              <label className="pg-check">
                <input type="checkbox" checked={options.effects} onChange={(event) => option('effects', event.target.checked)} />
                effects
              </label>
            </div>
            <Slider id="pg-intensity" label="parallax" min={0} max={2} step={0.05} value={options.intensity} onChange={(v) => option('intensity', v)} />
            <div className="pg-row pg-row--wrap">
              <label className="pg-check">
                <input type="checkbox" checked={focalEdit} onChange={(event) => setFocalEdit(event.target.checked)} />
                focal crosshair
              </label>
              <label className="pg-check" title="While scrubbing, crop, effects and placement come from the state under the playhead">
                <input type="checkbox" checked={options.followPlayhead} onChange={(event) => option('followPlayhead', event.target.checked)} />
                scrub dresses as the state under the playhead
              </label>
            </div>
            {focalEdit && (
              <p className="pg-hint">
                Drag on the preview to set {selected}.{focalKey}. At this shape the crop moves along {cropAxis}.
              </p>
            )}
            <div className="pg-row pg-row--wrap">
              <label className="pg-check">
                <input type="checkbox" checked={options.standIn} onChange={(event) => option('standIn', event.target.checked)} />
                interface stand-in
              </label>
              <label className="pg-check">
                <input type="checkbox" checked={options.realBooking} onChange={(event) => option('realBooking', event.target.checked)} />
                real booking (mock)
              </label>
              <label className="pg-inline">
                fail
                <select
                  value={options.failMode ?? ''}
                  disabled={!options.realBooking}
                  onChange={(event) => option('failMode', (event.target.value || null) as MockFailMode | null)}
                >
                  <option value="">nothing</option>
                  {MOCK_FAIL_MODES.map((mode) => (
                    <option key={mode} value={mode}>
                      {mode}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {options.realBooking && status && status.realBooking !== 'mounted' && (
              <p className="pg-hint">
                {status.realBooking === 'missing' ? 'booking/ui/BookingContainer.tsx is not there or did not load; the stand-in is shown.' : 'Loading the booking interface.'}
              </p>
            )}
            <div className="pg-row pg-row--wrap">
              <span className="pg-field__label">film</span>
              <Segmented<MediaRehearsal>
                label="Film rehearsal"
                value={options.media}
                options={[
                  { value: 'normal', label: 'loads' },
                  { value: 'stalled', label: 'never arrives' },
                  { value: 'broken', label: 'broken file' },
                ]}
                onChange={(media) => option('media', media)}
              />
            </div>
            {options.media !== 'normal' && (
              <p className="pg-hint">
                {options.media === 'stalled'
                  ? 'The film is a source that never sends a byte: media stays pending on posters, and the engine gives up after its 30 s stall limit.'
                  : 'The film URL is not a film: media goes to failed and posters carry the journey.'}{' '}
                A new engine was made for this.
              </p>
            )}
          </details>

          <details open>
            <summary>
              State <b>{selected}</b>
            </summary>
            <Inspector manifest={manifest} selected={selected} time={time} linked={linked} crop={crop} onSelect={select} onChange={edit} />
          </details>

          <details open>
            <summary>Whole film</summary>
            <div className="pg-grid">
              <NumberField
                id="pg-jump"
                label="jumpCrossfade"
                value={manifest.jumpCrossfade}
                step={0.05}
                min={0}
                max={5}
                note="s, going back"
                onChange={(v) => edit({ ...manifestRef.current, jumpCrossfade: v })}
              />
            </div>
          </details>

          <details open>
            <summary>
              Save and export{' '}
              <b className="pg-flag" data-on={unsaved ? 'true' : 'false'}>
                {unsaved ? 'unsaved changes' : savedJson ? 'saved in this browser' : 'same as file'}
              </b>
            </summary>
            <div className="pg-row pg-row--wrap">
              <button type="button" className="pg-btn pg-btn--main" onClick={save} disabled={!unsaved}>
                Save to this browser
              </button>
              <button type="button" className="pg-btn" onClick={resetToFile} disabled={diff.length === 0 && savedJson === null}>
                Reset to file
              </button>
              <button type="button" className="pg-btn" onClick={undo}>
                Undo
              </button>
            </div>
            <div className="pg-row pg-row--wrap">
              <button type="button" className="pg-btn pg-btn--main" onClick={() => void copy(exportFragment(defaultManifest, manifest), 'Timeline configuration')}>
                Copy timeline configuration
              </button>
              <button type="button" className="pg-btn" onClick={() => void copy(currentJson, 'Full JSON')}>
                Copy full JSON
              </button>
              <button type="button" className="pg-btn" onClick={download}>
                Download JSON
              </button>
            </div>
            {notice && (
              <p className="pg-hint" role="status">
                {notice}
              </p>
            )}
            <p className="pg-diff__head">
              {diff.length === 0 ? 'Nothing differs from timeline.ts.' : `${diff.length} ${diff.length === 1 ? 'value differs' : 'values differ'} from timeline.ts:`}
            </p>
            {diff.length > 0 && (
              <ul className="pg-diff">
                {diff.map((entry) => (
                  <li key={entry.path}>
                    <button type="button" className="pg-diff__path" onClick={() => entry.state && setSelected(entry.state)}>
                      {entry.path}
                    </button>
                    <span>
                      {showLeaf(entry.before)} → <b>{showLeaf(entry.after)}</b>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {output && (
              <label className="pg-out">
                <span className="pg-field__label">last export</span>
                <textarea id="pg-output" readOnly value={output} rows={8} onFocus={(event) => event.currentTarget.select()} />
              </label>
            )}
            <label className="pg-out">
              <span className="pg-field__label">import JSON</span>
              <textarea id="pg-import" value={importText} rows={3} placeholder="Paste a full JSON export here" onChange={(event) => setImportText(event.target.value)} />
            </label>
            <div className="pg-row">
              <button type="button" className="pg-btn" onClick={applyImport} disabled={importText.trim() === ''}>
                Apply pasted JSON
              </button>
            </div>
          </details>

          <details>
            <summary>Keys</summary>
            <dl className="pg-keys">
              {SHORTCUTS.map(([keys, what]) => (
                <div key={keys}>
                  <dt>
                    <kbd>{keys}</kbd>
                  </dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </details>
        </aside>
      </div>

      <footer className="pg-bottom">
        <div className="pg-row pg-bottom__bar">
          <span className="pg-legend" data-kind="rest">
            rest
          </span>
          <span className="pg-legend" data-kind="transition">
            transition
          </span>
          <span className="pg-legend" data-kind="reveal">
            interface reveal
          </span>
          <span className="pg-legend" data-kind="hold">
            hold frame
          </span>
          <label className="pg-check">
            <input type="checkbox" checked={linked} onChange={(event) => setLinked(event.target.checked)} />
            link shared edges
          </label>
          <label className="pg-inline">
            zoom
            <select value={zoom} onChange={(event) => setZoom(Number(event.target.value))}>
              {[1, 2, 4, 8].map((z) => (
                <option key={z} value={z}>
                  {z}x
                </option>
              ))}
            </select>
          </label>
          <span className="pg-keysline">
            <kbd>Space</kbd> play <kbd>←</kbd>
            <kbd>→</kbd> frame <kbd>Shift</kbd> x10 / 0.1 s snap <kbd>R</kbd> rest or play into <kbd>N</kbd>
            <kbd>B</kbd> journey <kbd>Esc</kbd> skip <kbd>I</kbd>
            <kbd>O</kbd> in / out <kbd>F</kbd> focal <kbd>L</kbd> link <kbd>[</kbd>
            <kbd>]</kbd> state
          </span>
        </div>
        <Timeline
          manifest={manifest}
          time={time}
          selected={selected}
          live={liveState}
          linked={linked}
          zoom={zoom}
          onSelect={select}
          onScrub={scrub}
          onChange={edit}
        />
      </footer>
    </div>
  )
}
