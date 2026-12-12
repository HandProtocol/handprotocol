import { useEffect, useRef, useState } from 'react'

/**
 * Keeps showing what was on screen while it leaves.
 *
 * `shown` only catches up to `current` once the thing has been closed for
 * `leaveMs` (at once if it has been closed that long already), and `open`
 * stays false until it has. So a new step never flashes in the old slab.
 */
export function useHeld(current: string, visible: boolean, leaveMs: number): { shown: string; open: boolean } {
  const [shown, setShown] = useState(current)
  const open = visible && shown === current
  const wasOpen = useRef(false)
  const closedAt = useRef(Number.NEGATIVE_INFINITY)

  useEffect(() => {
    if (wasOpen.current && !open) closedAt.current = performance.now()
    wasOpen.current = open
  }, [open])

  useEffect(() => {
    if (shown === current) return
    const wait = closedAt.current + leaveMs - performance.now()
    if (wait <= 0) {
      setShown(current)
      return
    }
    const timer = window.setTimeout(() => setShown(current), wait)
    return () => window.clearTimeout(timer)
  }, [shown, current, leaveMs])

  return { shown, open }
}
