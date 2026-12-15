/**
 * Screen tests for the run sheet: what a runner sees with no runs, with a run
 * of several families, while checking families off, once a run is finished,
 * when the board cannot load, and when the database has no run sheet yet.
 */
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../i18n'
import { RouterProvider } from '../router'
import { setRunsStore } from './context'
import { createRunsRepository, type RunsClient } from './repository'
import { RunsApp } from './RunsApp'
import { RunsStore } from './store'
import { fakeServer, memoryStorage } from './testing/fakeServer'
import { RUN, asking, delivering, finishing, pickup, planning } from './testing/oakHill'
import type { Change, Op } from './model'

const auth = vi.hoisted(() => ({
  member: null as null | { id: string; email: string; user_metadata: Record<string, unknown> },
  authReady: true,
}))

vi.mock('../AuthProvider', () => ({
  useAuth: () => ({ member: auth.member, session: null, authReady: auth.authReady }),
  AuthProvider: ({ children }: { children: unknown }) => children,
}))

const MEMBER = { id: 'member-1', email: 'runner@handprotocol.org', user_metadata: {} }
const settle = async (): Promise<void> => { await act(async () => { for (let turn = 0; turn < 12; turn += 1) await Promise.resolve() }) }
const asOps = (changes: Change[]): Op[] => changes.map(({ key, at, ...op }) => { void key; void at; return op as Op })

/** A store on this phone only (signed out), already holding the given changes. */
function guestStore(changes: Change[] = []): RunsStore {
  const server = fakeServer()
  const store = new RunsStore({ repository: server.repository, storage: memoryStorage(), schedule: () => undefined })
  store.start(null)
  for (const change of changes) {
    const { key, at, ...op } = change
    void key
    const result = store.dispatch(op as Op, at)
    if (result.error) throw new Error(`${change.op}: ${result.error}`)
  }
  return store
}

/** A signed-in store whose database answers every call with the given error. */
function failingAccountStore(error: { message: string; code?: string }): { store: RunsStore; calls: string[] } {
  const calls: string[] = []
  const client: RunsClient = { rpc: async (name) => { calls.push(name); return { data: null, error } } }
  const store = new RunsStore({ repository: createRunsRepository(client), storage: memoryStorage(), schedule: () => undefined })
  return { store, calls }
}

function renderAt(href: string) {
  window.history.replaceState({}, '', href)
  return render(<RouterProvider><I18nProvider><RunsApp /></I18nProvider></RouterProvider>)
}

describe('run sheet screens', () => {
  beforeEach(() => {
    // Only the clock is faked, so the Oak Hill window (Saturday 2026-10-03, 7:30 am in Austin) reads the same on every run.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-03T13:30:00Z'))
    auth.member = null
    auth.authReady = true
    localStorage.clear()
    sessionStorage.clear()
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true })
  })

  afterEach(() => {
    setRunsStore(null)
    vi.useRealTimers()
  })

  it('with no runs, says what the run sheet is for and offers a plan and a practice run', async () => {
    setRunsStore(guestStore())
    renderAt('/app/?mode=run')

    expect(await screen.findByRole('heading', { level: 1, name: 'Pick up once. Share it out right.' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Plan a run/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try a practice run' })).toBeInTheDocument()
    expect(screen.getByText('On this phone only')).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: /run sheet|tabs/i })).toBeInTheDocument()
    expect(screen.queryByText('Your run sheet could not be loaded.')).not.toBeInTheDocument()
  })

  it('starts the practice run from the empty screen and lands on its ticket', async () => {
    setRunsStore(guestStore())
    renderAt('/app/?mode=run')

    await userEvent.click(await screen.findByRole('button', { name: 'Try a practice run' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Oak Hill Baptist' })).toBeInTheDocument()
    expect(window.location.search).toContain('run=')
    expect(screen.getAllByText('Practice').length).toBeGreaterThan(0)
    expect(screen.getByRole('tab', { name: /Ask/ })).toHaveAttribute('aria-selected', 'true')
  })

  it('shows a run with several families: the run on the list, then each family on the Ask step', async () => {
    setRunsStore(guestStore(planning()))
    renderAt('/app/?mode=run')

    const card = await screen.findByRole('link', { name: /Oak Hill Baptist/ })
    expect(card).toHaveAttribute('href', `/app/?mode=run&run=${RUN}`)
    expect(within(card).getByText('0 of 5 answered', { exact: false })).toBeInTheDocument()

    await userEvent.click(card)
    expect(await screen.findByRole('heading', { level: 1, name: 'Oak Hill Baptist' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Who wants a share?' })).toBeInTheDocument()
    for (const name of ['Rosa M.', 'The Nguyens', 'Darnell', 'Abuela Carmen', 'Kim family']) {
      expect(screen.getAllByText(name).length).toBeGreaterThan(0)
    }
  })

  it('checks a family off on the Deliver step, counts it, and offers an undo', async () => {
    const store = guestStore([...planning(), ...asking(), ...pickup(), ...delivering().slice(0, 1)])
    setRunsStore(store)
    renderAt(`/app/?mode=run&run=${RUN}&stage=deliver`)

    expect(await screen.findByRole('heading', { name: 'Deliveries' })).toBeInTheDocument()
    expect(screen.getByText('0 of 4 delivered')).toBeInTheDocument()

    // The route starts with the Nguyens (bag 2), moved first during pickup.
    await userEvent.click(screen.getAllByRole('button', { name: 'Delivered' })[0])
    expect(screen.getByText('1 of 4 delivered')).toBeInTheDocument()
    const toast = screen.getByText('Bag 2 delivered').closest('.run-toast') as HTMLElement
    expect(toast).toBeInTheDocument()
    expect(Object.values(store.getSnapshot().state.stops).filter((stop) => stop.delivery_state === 'delivered')).toHaveLength(1)

    await userEvent.click(within(toast).getByRole('button', { name: 'Undo' }))
    expect(screen.getByText('0 of 4 delivered')).toBeInTheDocument()
    expect(Object.values(store.getSnapshot().state.stops).some((stop) => stop.delivery_state === 'delivered')).toBe(false)
  })

  it('shows a finished run: the thanks, who was fed, what it would plant, and a way to reopen', async () => {
    setRunsStore(guestStore([...planning(), ...asking(), ...pickup(), ...delivering(), finishing()]))
    renderAt(`/app/?mode=run&run=${RUN}`)

    expect(await screen.findByRole('heading', { name: 'Run done' })).toBeInTheDocument()
    expect(screen.getByText(/^4 families fed, \d+ people at the table\.$/)).toBeInTheDocument()
    expect(screen.getByText(/^This run would plant \d+ seeds\.$/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sign in to save this run' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reopen this run' })).toBeInTheDocument()
    // A finished run has no Next up card.
    expect(screen.queryByRole('button', { name: 'Finish run' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Back to runs' }))
    const card = await screen.findByRole('link', { name: /Oak Hill Baptist/ })
    expect(within(card).getByText('Finished')).toBeInTheDocument()
  })

  it('reports a board that cannot load, keeps the tools, and lets the runner close the notice', async () => {
    auth.member = MEMBER
    const { store, calls } = failingAccountStore({ code: '42501', message: 'permission denied for function get_food_run_board' })
    setRunsStore(store)
    renderAt('/app/?mode=run')
    await settle()

    expect(await screen.findByText('Your run sheet could not be loaded.')).toBeInTheDocument()
    expect(screen.getByText(/Check your signal and try again/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Try again|Retry/i })).toBeInTheDocument()
    expect(calls).toEqual(['get_food_run_board'])

    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByText('Your run sheet could not be loaded.')).not.toBeInTheDocument()
  })

  it('stays closed for a signed-in person while the database has no run sheet yet', async () => {
    auth.member = MEMBER
    const { store, calls } = failingAccountStore({ code: 'PGRST202', message: 'Could not find the function public.get_food_run_board without parameters in the schema cache' })
    setRunsStore(store)
    renderAt('/app/?mode=run')
    await settle()

    expect(await screen.findByRole('heading', { level: 1, name: 'Pickup runs are not open yet' })).toBeInTheDocument()
    expect(screen.getByText(/Nothing was saved and nothing was sent/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to yuhm' })).toHaveAttribute('href', '/app/')
    // No tools, no tabs, no error banner, no saving state.
    expect(screen.queryByRole('button', { name: 'Try a practice run' })).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: /run sheet|tabs/i })).not.toBeInTheDocument()
    expect(screen.queryByText('Your run sheet could not be loaded.')).not.toBeInTheDocument()
    expect(store.getSnapshot()).toMatchObject({ closed: true, status: 'idle', pending: 0 })
    // Nothing can be queued while closed.
    expect(store.dispatch(asOps(planning()).slice(0, 1)).error).toBe('Pickup runs are not open yet')
    expect(calls).toEqual(['get_food_run_board'])
  })

  it('speaks Spanish: the empty screen and a family checked off', async () => {
    localStorage.setItem('yuhm:lang', 'es')
    setRunsStore(guestStore([...planning(), ...asking(), ...pickup(), ...delivering().slice(0, 1)]))
    renderAt(`/app/?mode=run&run=${RUN}&stage=deliver`)

    expect(await screen.findByRole('heading', { name: 'Entregas' })).toBeInTheDocument()
    expect(screen.getByText('0 de 4 entregadas')).toBeInTheDocument()
    await userEvent.click(screen.getAllByRole('button', { name: 'Entregada' })[0])
    expect(screen.getByText('1 de 4 entregadas')).toBeInTheDocument()
    expect(screen.getByText('Bolsa 2 entregada')).toBeInTheDocument()
    expect(screen.getByText('Solo en este teléfono')).toBeInTheDocument()
  })

  it('speaks Spanish on the empty screen', async () => {
    localStorage.setItem('yuhm:lang', 'es')
    setRunsStore(guestStore())
    renderAt('/app/?mode=run')

    expect(await screen.findByRole('heading', { level: 1, name: 'Recoge una vez. Reparte bien.' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Probar con una de práctica' })).toBeInTheDocument()
  })
})
