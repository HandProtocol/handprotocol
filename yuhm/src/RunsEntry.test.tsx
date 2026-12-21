/**
 * The doors to the pickup-run sheet. They show only to signed-in people, only
 * once VITE_YUHM_RUNS_OPEN=1 says the database has the run sheet, and never in
 * the food finder. Behind an open door with no database yet, the sheet stays
 * closed instead of saving anything.
 */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const session = vi.hoisted(() => ({ access_token: 'token', user: { id: 'member-1', email: 'runner@handprotocol.org', user_metadata: {} } }))
const authState = vi.hoisted(() => ({ signedIn: false }))

const mockDb = vi.hoisted(() => {
  const channel = { on: vi.fn(() => channel), subscribe: vi.fn(() => channel) }
  return {
    channel: vi.fn(() => channel),
    removeChannel: vi.fn(async () => 'ok'),
    // The live database today: the run-sheet functions of migration 050 do not exist.
    rpc: vi.fn(async (name: string) => ({ data: null, error: { code: 'PGRST202', message: `Could not find the function public.${name} without parameters in the schema cache` } })),
    auth: {
      getSession: vi.fn(async () => ({ data: { session: authState.signedIn ? session : null } })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      signInWithPassword: vi.fn(),
      signUp: vi.fn(),
      signOut: vi.fn(async () => ({ error: null })),
    },
  }
})

vi.mock('./lib/foodRepository', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/foodRepository')>()),
  foodDbConfigured: true,
  foodDb: mockDb,
  loadFoodSpots: vi.fn(async () => ({ data: [], error: null })),
  loadFoodAlerts: vi.fn(async () => ({ data: [], error: null })),
  loadFoodRequests: vi.fn(async () => ({ data: [], error: null })),
  loadFoodDropoffs: vi.fn(async () => ({ data: [], error: null })),
}))

vi.mock('./FoodMap', () => ({
  FoodMap: ({ locations }: { locations: Array<{ id: string }> }) => <div aria-label="Interactive map of public food places in Austin" data-location-count={locations.length} />,
}))

import App from './App'
import { setRunsStore } from './runs/context'

const RUN_LINK = /Open your run sheet|Pickup runs|Hojas de recogida/

function at(href: string, { signedIn = false } = {}) {
  authState.signedIn = signedIn
  window.history.replaceState({}, '', href)
  return render(<App />)
}

async function openAccountMenu() {
  const button = await screen.findByRole('button', { name: 'Open account and display settings' })
  await userEvent.click(button)
  return screen.findByRole('link', { name: /Coordination, routes, inventory/ }).then((link) => link.closest('#simple-account-menu') as HTMLElement)
}

describe('doors to the pickup-run sheet', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    mockDb.rpc.mockClear()
    Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 200 })))
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    setRunsStore(null)
  })

  describe('while the run sheet is not open (the default)', () => {
    it('shows no door to a signed-in member: Contribute, account menu, dashboard', async () => {
      at('/app/?mode=anonymous&intent=contribute', { signedIn: true })
      const menu = await openAccountMenu()
      expect(within(menu).queryByRole('link', { name: /Pickup runs/ })).not.toBeInTheDocument()
      await userEvent.click(screen.getByRole('tab', { name: /I can deliver/i }))
      expect(screen.queryByRole('link', { name: RUN_LINK })).not.toBeInTheDocument()
    })

    it('keeps the dashboard item hidden and sends a workspace=runs link to the overview', async () => {
      at('/app/?mode=advanced&workspace=runs', { signedIn: true })
      expect(await screen.findByRole('heading', { name: 'Local food, coordinated.' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Pickup runs' })).not.toBeInTheDocument()
    })
  })

  describe('once the run sheet is open', () => {
    beforeEach(() => { vi.stubEnv('VITE_YUHM_RUNS_OPEN', '1') })

    it('puts a door on the Contribute delivery side and in the account menu for a signed-in member', async () => {
      at('/app/?mode=anonymous&intent=contribute', { signedIn: true })
      const menu = await openAccountMenu()
      expect(within(menu).getByRole('link', { name: /Pickup runs/ })).toHaveAttribute('href', '/app/?mode=run')
      await userEvent.click(screen.getByRole('button', { name: 'Open account and display settings' }))

      await userEvent.click(screen.getByRole('tab', { name: /I can deliver/i }))
      expect(screen.getByText('Picking up for several families?')).toBeInTheDocument()
      const door = screen.getByRole('link', { name: /Open your run sheet/ })
      expect(door).toHaveAttribute('href', '/app/?mode=run')
    })

    it('leads through the door to a closed run sheet while the database has none, and saves nothing', async () => {
      at('/app/?mode=anonymous&intent=contribute', { signedIn: true })
      await screen.findByRole('button', { name: 'Open account and display settings' })
      await userEvent.click(screen.getByRole('tab', { name: /I can deliver/i }))
      await userEvent.click(screen.getByRole('link', { name: /Open your run sheet/ }))

      expect(window.location.search).toBe('?mode=run')
      // The run sheet is loaded on demand, so the first visit can take a moment.
      expect(await screen.findByRole('heading', { level: 1, name: 'Pickup runs are not open yet' }, { timeout: 8000 })).toBeInTheDocument()
      expect(mockDb.rpc.mock.calls.map(([name]) => name)).toEqual(['get_food_run_board'])
      expect(screen.queryByRole('button', { name: 'Try a practice run' })).not.toBeInTheDocument()
    })

    it('shows no door to a guest on the Contribute delivery side', async () => {
      at('/app/?mode=anonymous&intent=contribute')
      await userEvent.click(await screen.findByRole('tab', { name: /I can deliver/i }))
      expect(screen.getByRole('button', { name: /Set up Contributor profile/i })).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: RUN_LINK })).not.toBeInTheDocument()
    })

    it('adds Pickup runs to the dashboard for a signed-in member, with a workspace=runs board', async () => {
      at('/app/?mode=advanced', { signedIn: true })
      await userEvent.click(await screen.findByRole('button', { name: 'Pickup runs' }))
      expect(window.location.search).toContain('workspace=runs')
      expect(screen.getByRole('heading', { level: 1, name: 'Pickup runs' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /Open my run sheet/ })).toHaveAttribute('href', '/app/?mode=run')
      expect(screen.getByRole('link', { name: /Advanced controls/ })).toHaveAttribute('href', '/app/?mode=run&tab=advanced')
    })

    it('keeps the dashboard item from guests', async () => {
      at('/app/?mode=advanced')
      expect(await screen.findByRole('heading', { name: 'Local food, coordinated.' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Pickup runs' })).not.toBeInTheDocument()
    })

    it('puts a door in the world account menu for a signed-in member', async () => {
      localStorage.setItem('yuhm:world-intro', JSON.stringify({ role: 'move' }))
      at('/app/?mode=world', { signedIn: true })
      await userEvent.click(await screen.findByRole('button', { name: 'Your account' }))
      const menu = document.getElementById('world-account-menu') as HTMLElement
      expect(within(menu).getByRole('link', { name: 'Pickup runs' })).toHaveAttribute('href', '/app/?mode=run')
    })

    it('shows nothing from the run sheet or its game in the food finder, even with a run sheet on the phone', async () => {
      // A run sheet saved on this phone, with a family and a run at Oak Hill.
      localStorage.setItem('yuhm:runs:guest', JSON.stringify({ v: 1, outputs: {}, state: { households: { h: { id: 'h', label: 'Rosa M.' } }, runs: { r: { id: 'r', source_name: 'Oak Hill Baptist' } }, items: {}, stops: {}, portions: {}, settings: {}, rules: {}, progress: {}, circle: null } }))
      sessionStorage.setItem('yuhm:location-choice', 'complete')
      at('/app/?mode=anonymous&intent=food', { signedIn: true })

      expect(await screen.findByRole('heading', { name: /What can we help you find/i })).toBeInTheDocument()
      await waitFor(() => expect(screen.getByRole('button', { name: 'Open account and display settings' })).toBeInTheDocument())
      const page = document.body.textContent ?? ''
      for (const word of ['Run sheet', 'run sheet', 'Pickup runs', 'Rosa M.', 'Oak Hill Baptist', 'seeds', 'Seeds', 'stamp']) {
        expect(page).not.toContain(word)
      }
      expect(document.querySelector('a[href*="mode=run"]')).toBeNull()
      expect(mockDb.rpc).not.toHaveBeenCalled()
    })
  })
})
