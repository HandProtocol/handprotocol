/**
 * Whether the doors to the run sheet are shown. They stay hidden until the
 * database has the run sheet (migration 050, renumbered at apply time) and the
 * build is made with VITE_YUHM_RUNS_OPEN=1. The run sheet itself also checks
 * the database and stays closed for accounts when it is not there.
 *
 * Read at call time, so tests can switch it with vi.stubEnv.
 */
export function runsDoorsOpen(): boolean {
  return import.meta.env.VITE_YUHM_RUNS_OPEN === '1'
}

/** Where every door leads: the run sheet's home. */
export const RUNS_HREF = '/app/?mode=run'
