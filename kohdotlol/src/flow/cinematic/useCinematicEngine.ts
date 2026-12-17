import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { MediaManifest } from '../config/timeline'
import { createCinematicEngine, type StageEngine } from './engine'
import type { CinematicSnapshot, Pace } from './types'

export interface UseCinematicEngineOptions {
  pace?: Pace
  reducedMotion?: boolean
  /** See CinematicEngineOptions. Read once, when the engine is made. */
  enterScreen?: boolean
}

export interface UseCinematicEngine {
  engine: StageEngine
  snapshot: CinematicSnapshot
}

/**
 * One engine for the life of the component. The snapshot keeps its identity
 * between changes; time/progress-only changes arrive at about 10 Hz.
 */
export function useCinematicEngine(manifest: MediaManifest, options: UseCinematicEngineOptions = {}): UseCinematicEngine {
  const { pace = 'cinematic', reducedMotion = false, enterScreen = false } = options
  const [engine] = useState(() => createCinematicEngine(manifest, { pace, reducedMotion, enterScreen }))
  const snapshot = useSyncExternalStore(engine.subscribe, engine.getSnapshot, engine.getSnapshot)

  useEffect(() => engine.setPace(pace), [engine, pace])
  useEffect(() => engine.setReducedMotion(reducedMotion), [engine, reducedMotion])
  useEffect(() => engine.setManifest(manifest), [engine, manifest])

  // React's development double-run of effects cleans up and sets up again in the
  // same task. Destroying on a timer that the second set-up cancels keeps the
  // one engine alive through that, and still destroys it on a real unmount.
  const doomed = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (doomed.current !== null) {
      clearTimeout(doomed.current)
      doomed.current = null
    }
    return () => {
      doomed.current = setTimeout(() => engine.destroy(), 0)
    }
  }, [engine])

  return { engine, snapshot }
}
