/**
 * The film as a strip: rest states on one row, transitions on the next,
 * CONFIRMING (same water as DETAILS_IDLE) as a thin row between. Click or drag
 * to scrub; drag a block's edge to move a cut; drag the small markers to move
 * a transition's interface reveal or a rest state's hold frame.
 */
import { useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { CinematicState, CinematicStateId, MediaManifest } from '../config/timeline'
import { STATE_ORDER, clamp, fpsOf, frameOf, moveEdge, patchState, round, snapToFrame, snapToTenth, type Edge } from './model'

export interface TimelineProps {
  manifest: MediaManifest
  time: number
  selected: CinematicStateId
  /** The state the preview is dressed as right now. */
  live: CinematicStateId
  linked: boolean
  zoom: number
  onSelect(id: CinematicStateId): void
  onScrub(time: number): void
  onChange(next: MediaManifest): void
}

type DragKind = 'scrub' | 'start' | 'end' | 'reveal' | 'hold'

interface Drag {
  kind: DragKind
  id: CinematicStateId | null
  origin: MediaManifest
}

const SHORT: Record<CinematicStateId, string> = {
  LOADING: 'LOAD',
  AWAKENING: 'AWAKENING',
  SERVICE_IDLE: 'SERVICE',
  SERVICE_TO_DATE: 'SERVICE > DATE',
  DATE_IDLE: 'DATE',
  DATE_TO_TIME: 'DATE > TIME',
  TIME_IDLE: 'TIME',
  TIME_TO_DETAILS: 'TIME > DETAILS',
  DETAILS_IDLE: 'DETAILS',
  CONFIRMING: 'CONFIRMING',
  FINAL_REVEAL: 'FINAL REVEAL',
  COMPLETE_IDLE: 'DONE',
}

export function Timeline({ manifest, time, selected, live, linked, zoom, onSelect, onScrub, onChange }: TimelineProps) {
  const track = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const fps = fpsOf(manifest)
  const duration = manifest.duration
  const pct = (t: number) => `${(clamp(t, 0, duration) / duration) * 100}%`

  const timeAt = (clientX: number, coarse: boolean): number => {
    const box = track.current?.getBoundingClientRect()
    if (!box || box.width === 0) return 0
    const raw = clamp(((clientX - box.left) / box.width) * duration, 0, duration)
    return coarse ? snapToTenth(raw) : snapToFrame(raw, fps)
  }

  const apply = (d: Drag, t: number) => {
    if (d.kind === 'scrub' || d.id === null) {
      onScrub(Math.min(t, duration - 1 / fps))
      return
    }
    const state = d.origin.states[d.id]
    if (d.kind === 'start' || d.kind === 'end') {
      onChange(moveEdge(d.origin, d.id, d.kind, t, linked))
    } else if (d.kind === 'reveal' && state.kind === 'transition') {
      const at = round(clamp((t - state.start) / (state.end - state.start), 0, 1), 2)
      onChange(patchState(d.origin, d.id, (s) => (s.kind === 'transition' ? { ...s, uiRevealAt: at } : s)))
    } else if (d.kind === 'hold' && state.kind === 'rest') {
      const at = clamp(t, state.start, state.end)
      onChange(patchState(d.origin, d.id, (s) => (s.kind === 'rest' ? { ...s, idle: { mode: 'hold', at } } : s)))
    }
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement
    const handle = target.closest<HTMLElement>('[data-drag]')
    const block = target.closest<HTMLElement>('[data-state]')
    const id = (block?.dataset.state as CinematicStateId | undefined) ?? null
    if (id) onSelect(id)
    const kind = (handle?.dataset.drag as DragKind | undefined) ?? 'scrub'
    drag.current = { kind, id: kind === 'scrub' ? null : id, origin: manifest }
    event.currentTarget.setPointerCapture(event.pointerId)
    if (kind === 'scrub') apply(drag.current, timeAt(event.clientX, event.shiftKey))
    else event.preventDefault()
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current) apply(drag.current, timeAt(event.clientX, event.shiftKey))
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  /** Arrow keys on a focused edge: one frame, or 0.1 s with Shift. */
  const onHandleKey = (event: ReactKeyboardEvent<HTMLButtonElement>, id: CinematicStateId, edge: Edge) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    event.stopPropagation()
    const dir = event.key === 'ArrowLeft' ? -1 : 1
    const from = manifest.states[id][edge]
    const to = event.shiftKey ? snapToTenth(from + dir * 0.1) : snapToFrame(from + dir / fps, fps)
    onChange(moveEdge(manifest, id, edge, to, linked))
  }

  const seconds = Math.floor(duration)
  const ticks: number[] = []
  for (let s = 0; s <= seconds; s++) ticks.push(s)

  const block = (state: CinematicState) => {
    const thin = state.id === 'CONFIRMING'
    const marker =
      state.kind === 'transition'
        ? { kind: 'reveal' as const, at: state.start + state.uiRevealAt * (state.end - state.start), title: `interface reveal at ${state.uiRevealAt}` }
        : state.idle.mode === 'hold'
          ? { kind: 'hold' as const, at: state.idle.at, title: `holds on ${state.idle.at} s` }
          : null
    const length = Math.max(1e-6, state.end - state.start)
    return (
      <div
        key={state.id}
        className="pg-block"
        data-state={state.id}
        data-kind={state.kind}
        data-thin={thin ? 'true' : undefined}
        data-selected={selected === state.id ? 'true' : undefined}
        data-live={live === state.id ? 'true' : undefined}
        style={{ left: pct(state.start), width: `${(length / duration) * 100}%` }}
        title={`${state.id}  ${state.start} to ${state.end} s  (frames ${frameOf(state.start, fps)} to ${frameOf(state.end, fps)})`}
      >
        <button
          type="button"
          className="pg-handle pg-handle--start"
          data-drag="start"
          role="slider"
          aria-label={`${state.id} start`}
          aria-valuemin={0}
          aria-valuemax={duration}
          aria-valuenow={state.start}
          onKeyDown={(event) => onHandleKey(event, state.id, 'start')}
          onFocus={() => onSelect(state.id)}
        />
        <span className="pg-block__label">{SHORT[state.id]}</span>
        {marker && (
          <span
            className={`pg-marker pg-marker--${marker.kind}`}
            data-drag={marker.kind}
            title={marker.title}
            style={{ left: `${clamp((marker.at - state.start) / length, 0, 1) * 100}%` }}
          />
        )}
        <button
          type="button"
          className="pg-handle pg-handle--end"
          data-drag="end"
          role="slider"
          aria-label={`${state.id} end`}
          aria-valuemin={0}
          aria-valuemax={duration}
          aria-valuenow={state.end}
          onKeyDown={(event) => onHandleKey(event, state.id, 'end')}
          onFocus={() => onSelect(state.id)}
        />
      </div>
    )
  }

  const states = STATE_ORDER.map((id) => manifest.states[id])

  return (
    <div className="pg-tl">
      <div className="pg-tl__scroll">
        <div
          ref={track}
          className="pg-tl__track"
          style={{ width: `${zoom * 100}%` }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <div className="pg-tl__ruler">
            {ticks.map((s) => (
              <span key={s} className="pg-tick" data-major={s % 5 === 0 ? 'true' : undefined} style={{ left: pct(s) }}>
                <i>{s}</i>
              </span>
            ))}
          </div>
          <div className="pg-tl__row" data-row="rest">
            {states.filter((s) => s.kind === 'rest' && s.id !== 'CONFIRMING').map(block)}
          </div>
          <div className="pg-tl__row" data-row="overlay">
            {block(manifest.states.CONFIRMING)}
          </div>
          <div className="pg-tl__row" data-row="transition">
            {states.filter((s) => s.kind === 'transition').map(block)}
          </div>
          <div className="pg-tl__playhead" style={{ left: pct(time) }} />
        </div>
      </div>
    </div>
  )
}
