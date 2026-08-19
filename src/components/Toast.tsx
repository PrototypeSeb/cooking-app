import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Blend's confirmation toast — a dark pill that rises above the tab bar
 * and clears itself after a couple of seconds.
 *
 * WHY THIS EXISTS AT ALL, given the app already has a
 * `PendingChangesIndicator`: those two answer different questions. The
 * indicator answers "is anything still unsynced?" and is a persistent
 * status readout. This answers "did the thing I just tapped register?" for
 * actions whose result is off-screen — adding a recipe to the pool from
 * the library (the pool is two tabs away), skipping a grocery line (the
 * row vanishes into a collapsed drawer), sweeping a pantry category. On
 * screens where the result is visible in place, there is no toast, which
 * is why this is opt-in per page rather than wired into `submitOp`.
 *
 * ACCESSIBILITY. `role="status"` + `aria-live="polite"` rather than
 * `alert`/`assertive`: every message here is a confirmation of something
 * the user just did deliberately, so it should wait for a natural pause
 * rather than interrupt. The element stays mounted with an empty string
 * between messages — a live region that is added to the DOM at the same
 * moment its text appears is unreliably announced across screen readers,
 * whereas one that already exists and has its text changed is announced
 * consistently.
 *
 * The toast is never the only signal for anything. Every action it
 * confirms also changes real state that is reachable without it — this is
 * feedback, not a receipt, and a missed toast costs nothing.
 */
const TOAST_MS = 2400

export function useToast() {
  const [message, setMessage] = useState<string | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const flash = useCallback((text: string) => {
    clearTimeout(timerRef.current)
    setMessage(text)
    timerRef.current = setTimeout(() => setMessage(null), TOAST_MS)
  }, [])

  // Without this, a toast fired by the last tap before a tab switch leaves
  // a timer holding a setState on an unmounted page.
  useEffect(() => () => clearTimeout(timerRef.current), [])

  return { message, flash }
}

export function Toast({ message }: { message: string | null }) {
  return (
    <div
      role="status"
      aria-live="polite"
      // Bottom offset clears the tab bar (fixed, ~72px plus the home
      // indicator) so a toast never lands under the thing the user is
      // about to tap next.
      className="pointer-events-none fixed inset-x-3 z-40 flex justify-center"
      style={{ bottom: 'calc(env(safe-area-inset-bottom) + 88px)' }}
    >
      {message && (
        <span className="blend-rise flex max-w-md items-center gap-2.5 rounded-full bg-neutral-800 px-5 py-3.5 text-sm font-semibold text-white shadow-lg shadow-neutral-900/25">
          {/* sage-400 on neutral-800 measures 7.2:1 — this tick is the one
              bit of color in the toast and shouldn't be the one bit that's
              hard to see. */}
          <span aria-hidden className="shrink-0 text-sage-400">
            ✓
          </span>
          {message}
        </span>
      )}
    </div>
  )
}
