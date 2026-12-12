/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "1" shows the doors to the pickup-run sheet. Set only once its migration is applied. */
  readonly VITE_YUHM_RUNS_OPEN?: string
}

declare const __YUHM_BUILD_ID__: string
