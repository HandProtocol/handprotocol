/**
 * Which backend the page books against. The only file that reads import.meta.env.
 *
 *   kohsi  when VITE_KOHSI_PUBLISHABLE_KEY is set and VITE_BOOKING_ADAPTER is not 'mock'
 *   mock   otherwise (it says so on screen: adapter.isMock)
 *
 * In development only, the URL can override: ?adapter=mock|kohsi and ?fail=<mode>
 * (mock failure rehearsal, see mock.ts). Production ignores both.
 */
import type { BookingAdapter } from './types.ts'
import { createKohsiAdapter } from './kohsi.ts'
import { MOCK_FAIL_MODES, createMockAdapter } from './mock.ts'
import type { MockFailMode } from './mock.ts'

export const DEFAULT_KOHSI_API = 'https://kohsi.net'

function devParams(): URLSearchParams | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null
  try {
    return new URLSearchParams(window.location.search)
  } catch {
    return null
  }
}

export function resolveAdapter(): BookingAdapter {
  const env = import.meta.env
  const key = env.VITE_KOHSI_PUBLISHABLE_KEY?.trim() ?? ''
  const api = env.VITE_KOHSI_API?.trim() || DEFAULT_KOHSI_API
  let choice: 'kohsi' | 'mock' = key && env.VITE_BOOKING_ADAPTER?.trim() !== 'mock' ? 'kohsi' : 'mock'
  let fail: MockFailMode | null = null

  const params = devParams()
  if (params) {
    const wanted = params.get('adapter')
    if (wanted === 'mock') choice = 'mock'
    else if (wanted === 'kohsi') {
      if (key) choice = 'kohsi'
      else console.warn('[booking] ?adapter=kohsi needs VITE_KOHSI_PUBLISHABLE_KEY; using the mock.')
    }
    const mode = params.get('fail')
    if (mode && (MOCK_FAIL_MODES as readonly string[]).includes(mode)) {
      fail = mode as MockFailMode
      choice = 'mock'
    }
  }

  return choice === 'kohsi' ? createKohsiAdapter({ api, key }) : createMockAdapter({ fail })
}
