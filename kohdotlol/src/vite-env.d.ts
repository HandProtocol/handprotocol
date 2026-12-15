/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 'kohsi' or 'mock'. Defaults to kohsi when a key is set, else mock. */
  readonly VITE_BOOKING_ADAPTER?: string
  /** Kohsi's address. Defaults to https://kohsi.net */
  readonly VITE_KOHSI_API?: string
  /** The business's publishable key (kohsi_pk_...). Public by design. */
  readonly VITE_KOHSI_PUBLISHABLE_KEY?: string
  /** '1' shows the work cube prototype (deploy previews). Always on in development. */
  readonly VITE_WORK_CUBE?: string
}
