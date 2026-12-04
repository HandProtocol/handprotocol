/** The selected state's numbers, and what they come to on screen. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { loopTiming } from '../cinematic/engineLogic'
import type { CinematicState, CinematicStateId, FocalPoint, MediaManifest, UiPosition } from '../config/timeline'
import { STATE_ORDER, clamp, fpsOf, frameOf, moveEdge, patchState, round, snapToFrame } from './model'

/* ---------- small controls ---------- */

export function NumberField({
  label,
  value,
  onChange,
  step = 0.01,
  min,
  max,
  note,
  id,
}: {
  label: string
  value: number
  onChange(value: number): void
  step?: number
  min?: number
  max?: number
  note?: ReactNode
  id: string
}) {
  const [text, setText] = useState(String(round(value, 4)))
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setText(String(round(value, 4)))
  }, [value])
  return (
    <label className="pg-field" htmlFor={id}>
      <span className="pg-field__label">{label}</span>
      <input
        id={id}
        className="pg-num"
        type="number"
        inputMode="decimal"
        step={step}
        min={min}
        max={max}
        value={text}
        onFocus={() => {
          focused.current = true
        }}
        onBlur={() => {
          focused.current = false
          setText(String(round(value, 4)))
        }}
        onChange={(event) => {
          setText(event.target.value)
          const next = Number(event.target.value)
          if (event.target.value.trim() === '' || !Number.isFinite(next)) return
          onChange(clamp(next, min ?? -Infinity, max ?? Infinity))
        }}
      />
      {note !== undefined && <span className="pg-field__note">{note}</span>}
    </label>
  )
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: ReadonlyArray<{ value: T; label: string }>
  onChange(value: T): void
}) {
  return (
    <div className="pg-seg" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="pg-seg__btn"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function Slider({
  label,
  value,
  onChange,
  min = 0,
  max = 1,
  step = 0.05,
  id,
}: {
  label: string
  value: number
  onChange(value: number): void
  min?: number
  max?: number
  step?: number
  id: string
}) {
  return (
    <label className="pg-field pg-field--slider" htmlFor={id}>
      <span className="pg-field__label">{label}</span>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} />
      <output className="pg-field__note">{round(value, 2).toFixed(2)}</output>
    </label>
  )
}

/* ---------- the inspector ---------- */

export interface InspectorProps {
  manifest: MediaManifest
  selected: CinematicStateId
  time: number
  linked: boolean
  /** Which focal the preview's stage is using right now. */
  crop: 'mobile' | 'wide'
  onSelect(id: CinematicStateId): void
  onChange(next: MediaManifest): void
}

const POSITIONS: ReadonlyArray<{ value: UiPosition; label: string }> = [
  { value: 'left', label: 'left' },
  { value: 'center', label: 'center' },
  { value: 'right', label: 'right' },
]

function secs(value: number): string {
  return `${round(value, 2).toFixed(2)} s`
}

export function Inspector({ manifest, selected, time, linked, crop, onSelect, onChange }: InspectorProps) {
  const state = manifest.states[selected]
  const fps = fpsOf(manifest)
  const playhead = snapToFrame(time, fps)
  const set = (change: (s: CinematicState) => CinematicState) => onChange(patchState(manifest, selected, change))
  const setFocal = (key: 'focal' | 'mobileFocal', patch: Partial<FocalPoint>) =>
    set((s) => ({ ...s, [key]: { ...s[key], ...patch } }) as CinematicState)

  const length = state.end - state.start
  const loop = state.kind === 'rest' ? loopTiming(state) : null
  const inside = time >= state.start && time <= state.end

  return (
    <div className="pg-inspector">
      <div className="pg-chips" role="group" aria-label="Select a state">
        {STATE_ORDER.map((id) => (
          <button
            key={id}
            type="button"
            className="pg-chip"
            data-kind={manifest.states[id].kind}
            aria-pressed={selected === id}
            onClick={() => onSelect(id)}
          >
            {id}
          </button>
        ))}
      </div>

      <p className="pg-inspector__title">
        <strong>{state.id}</strong> <span>{state.kind}</span> <em>{state.label}</em>
      </p>

      <div className="pg-grid">
        <NumberField
          id="pg-start"
          label="start"
          value={state.start}
          step={0.01}
          min={0}
          max={manifest.duration}
          note={`f ${frameOf(state.start, fps)}`}
          onChange={(v) => onChange(moveEdge(manifest, selected, 'start', v, linked))}
        />
        <NumberField
          id="pg-end"
          label="end"
          value={state.end}
          step={0.01}
          min={0}
          max={manifest.duration}
          note={`f ${frameOf(state.end, fps)}`}
          onChange={(v) => onChange(moveEdge(manifest, selected, 'end', v, linked))}
        />
        <div className="pg-row">
          <button type="button" className="pg-btn" title="I" onClick={() => onChange(moveEdge(manifest, selected, 'start', playhead, linked))}>
            start = playhead
          </button>
          <button type="button" className="pg-btn" title="O" onClick={() => onChange(moveEdge(manifest, selected, 'end', playhead, linked))}>
            end = playhead
          </button>
        </div>
        <NumberField id="pg-rate" label="rate" value={state.rate} step={0.05} min={0.1} max={8} onChange={(v) => set((s) => ({ ...s, rate: v }))} />
        {state.kind === 'transition' && (
          <>
            <NumberField
              id="pg-fast"
              label="fastRate"
              value={state.fastRate}
              step={0.1}
              min={0.1}
              max={8}
              onChange={(v) => set((s) => (s.kind === 'transition' ? { ...s, fastRate: v } : s))}
            />
            <NumberField
              id="pg-reveal"
              label="uiRevealAt"
              value={state.uiRevealAt}
              step={0.01}
              min={0}
              max={1}
              note={`at ${round(state.start + state.uiRevealAt * length, 2)} s`}
              onChange={(v) => set((s) => (s.kind === 'transition' ? { ...s, uiRevealAt: v } : s))}
            />
            <div className="pg-row">
              <button
                type="button"
                className="pg-btn"
                disabled={!inside}
                onClick={() => set((s) => (s.kind === 'transition' ? { ...s, uiRevealAt: round(clamp((time - s.start) / (s.end - s.start), 0, 1), 2) } : s))}
              >
                reveal = playhead
              </button>
            </div>
          </>
        )}
      </div>

      {state.kind === 'rest' && (
        <fieldset className="pg-set">
          <legend>idle</legend>
          <Segmented
            label="idle mode"
            value={state.idle.mode}
            options={[
              { value: 'loop', label: 'loop' },
              { value: 'hold', label: 'hold' },
            ]}
            onChange={(mode) =>
              set((s) => {
                if (s.kind !== 'rest' || s.idle.mode === mode) return s
                return mode === 'loop'
                  ? { ...s, idle: { mode: 'loop', crossfade: 0.8 } }
                  : { ...s, idle: { mode: 'hold', at: inside ? playhead : s.start } }
              })
            }
          />
          <div className="pg-grid">
            {state.idle.mode === 'loop' ? (
              <NumberField
                id="pg-crossfade"
                label="crossfade"
                value={state.idle.crossfade}
                step={0.05}
                min={0}
                max={5}
                note={loop && loop.loops && loop.crossfade < state.idle.crossfade - 1e-6 ? `engine uses ${round(loop.crossfade, 2)}` : 's on screen'}
                onChange={(v) => set((s) => (s.kind === 'rest' ? { ...s, idle: { mode: 'loop', crossfade: v } } : s))}
              />
            ) : (
              <>
                <NumberField
                  id="pg-hold"
                  label="hold at"
                  value={state.idle.at}
                  step={0.01}
                  min={state.start}
                  max={state.end}
                  note={`f ${frameOf(state.idle.at, fps)}`}
                  onChange={(v) => set((s) => (s.kind === 'rest' ? { ...s, idle: { mode: 'hold', at: v } } : s))}
                />
                <div className="pg-row">
                  <button
                    type="button"
                    className="pg-btn"
                    disabled={!inside}
                    title={inside ? undefined : 'The playhead is outside this state'}
                    onClick={() => set((s) => (s.kind === 'rest' ? { ...s, idle: { mode: 'hold', at: clamp(playhead, s.start, s.end) } } : s))}
                  >
                    hold = playhead
                  </button>
                </div>
              </>
            )}
          </div>
        </fieldset>
      )}

      <fieldset className="pg-set">
        <legend>
          focal <small>{crop === 'wide' ? '(in use)' : ''}</small>
        </legend>
        <div className="pg-grid">
          <NumberField id="pg-fx" label="x" value={state.focal.x} min={0} max={1} onChange={(v) => setFocal('focal', { x: v })} />
          <NumberField id="pg-fy" label="y" value={state.focal.y} min={0} max={1} onChange={(v) => setFocal('focal', { y: v })} />
        </div>
      </fieldset>
      <fieldset className="pg-set">
        <legend>
          mobileFocal <small>{crop === 'mobile' ? '(in use)' : ''}</small>
        </legend>
        <div className="pg-grid">
          <NumberField id="pg-mx" label="x" value={state.mobileFocal.x} min={0} max={1} onChange={(v) => setFocal('mobileFocal', { x: v })} />
          <NumberField id="pg-my" label="y" value={state.mobileFocal.y} min={0} max={1} onChange={(v) => setFocal('mobileFocal', { y: v })} />
        </div>
      </fieldset>

      <fieldset className="pg-set">
        <legend>interface</legend>
        <div className="pg-row">
          <Segmented label="ui.position" value={state.ui.position} options={POSITIONS} onChange={(position) => set((s) => ({ ...s, ui: { ...s.ui, position } }))} />
          <label className="pg-check">
            <input type="checkbox" checked={state.ui.visible} onChange={(event) => set((s) => ({ ...s, ui: { ...s.ui, visible: event.target.checked } }))} />
            ui.visible
          </label>
        </div>
      </fieldset>

      <fieldset className="pg-set">
        <legend>effects</legend>
        <Slider id="pg-mist" label="mist" value={state.effects.mist} onChange={(v) => set((s) => ({ ...s, effects: { ...s.effects, mist: v } }))} />
        <Slider id="pg-light" label="light" value={state.effects.light} onChange={(v) => set((s) => ({ ...s, effects: { ...s.effects, light: v } }))} />
        <Slider id="pg-scrim" label="scrim" value={state.effects.scrim} onChange={(v) => set((s) => ({ ...s, effects: { ...s.effects, scrim: v } }))} />
        <label className="pg-check">
          <input
            type="checkbox"
            checked={state.effects.ripples}
            onChange={(event) => set((s) => ({ ...s, effects: { ...s.effects, ripples: event.target.checked } }))}
          />
          ripples
        </label>
      </fieldset>

      <dl className="pg-facts">
        <dt>range</dt>
        <dd>
          {secs(length)} / {Math.round(length * fps)} frames
        </dd>
        <dt>on screen, cinematic</dt>
        <dd>{secs(length / Math.max(0.1, state.rate))}</dd>
        {state.kind === 'transition' && (
          <>
            <dt>on screen, fast</dt>
            <dd>{secs(length / Math.max(0.1, state.fastRate))}</dd>
            <dt>interface appears after</dt>
            <dd>
              {secs((state.uiRevealAt * length) / Math.max(0.1, state.rate))} / fast {secs((state.uiRevealAt * length) / Math.max(0.1, state.fastRate))}
            </dd>
          </>
        )}
        {state.kind === 'rest' && loop && (
          <>
            <dt>loop on screen</dt>
            <dd>
              {state.idle.mode === 'hold'
                ? 'holds one frame'
                : loop.loops
                  ? `every ${secs(loop.period)}, ${secs(loop.crossfade)} of it dissolving`
                  : 'too short to loop: the engine holds it'}
            </dd>
          </>
        )}
      </dl>
    </div>
  )
}
