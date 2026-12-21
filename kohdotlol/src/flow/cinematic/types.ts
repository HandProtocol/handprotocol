import type { CinematicStateId, MediaManifest, RestStateId } from '../config/timeline'

/**
 * pending  the film is still loading; posters stand in
 * ready    the film plays
 * static   posters only, by choice (the visitor turned the video off, or has yet to be asked)
 * blocked  the browser would not start the film by itself (autoplay refused, or the load never began
 *          before any tap); posters stand in until start() or, past the Enter screen, the first tap anywhere
 * failed   the film could not load or play; posters only, booking carries on
 */
export type MediaStatus = 'pending' | 'ready' | 'static' | 'blocked' | 'failed'

export type Pace = 'cinematic' | 'fast'

export interface CinematicSnapshot {
  /** The state the picture is in right now (a rest state or a transition). */
  state: CinematicStateId
  /** The rest state the engine is in or heading for. */
  target: RestStateId
  phase: 'rest' | 'transition'
  /** 0..1 through the current transition; 1 at rest. */
  progress: number
  /**
   * True when the interface for `target` may be on screen: at rest in a state
   * whose ui.visible is true, or past a transition's uiRevealAt.
   */
  uiVisible: boolean
  media: MediaStatus
  /** 0..1 of the film buffered far enough to begin. 1 once playable, or when posters stand in for good. */
  loadProgress: number
  /** The browser has been seen to play the film ('playing' fired), so no button is needed to start it. */
  proven: boolean
  /** Current time in the film, seconds. Posters report the state's start. */
  time: number
}

export interface GoToOptions {
  /** Skip the film: dissolve straight to the target. */
  instant?: boolean
}

export interface CinematicEngine {
  getSnapshot(): CinematicSnapshot
  subscribe(listener: () => void): () => void
  /**
   * Travel to a rest state. If the target is ahead in the film and reachable
   * through `next`, the transitions between are played (chained if several).
   * Otherwise (going back, or instant) the picture dissolves to the target
   * over manifest.jumpCrossfade. Resolves when settled at the target. A newer
   * goTo supersedes an older one, whose promise then resolves without settling.
   */
  goTo(target: RestStateId, options?: GoToOptions): Promise<void>
  /** Cut the current transition short: dissolve to its settled state now. */
  skip(): void
  setPace(pace: Pace): void
  /**
   * The visitor asked for the film. Call it inside their click: that is what lets a browser
   * that refuses to play by itself (Low Power Mode, an autoplay setting) play it. Also tries
   * again after a failure. No effect once the film has been seen to play.
   */
  start(): void
  /** True swaps film for posters and gentle fades. */
  setReducedMotion(reduced: boolean): void
  /** Swap the manifest live (the playground does this on every edit). */
  setManifest(manifest: MediaManifest): void
  /** Playground only: stop the state machine and show one frame. */
  scrub(time: number): void
  destroy(): void
}
