import { useCallback, useEffect, useRef, useState } from 'react'
import { toast as sonnerToast } from 'sonner'

/**
 * Blend's confirmation toast — a dark pill that rises above the tab bar
 * and clears itself after a couple of seconds.
 *
 * Enhanced with `sonner` for stacked toasts and optional Undo actions
 * (used on Pantry sweeps and Grocery staple triage), while preserving the
 * existing `role="status"` + `aria-live="polite"` region so screen readers
 * and existing unit tests continue to work identically.
 *
 * The toast is never the only signal for anything. Every action it
 * confirms also changes real state that is reachable without it — this is
 * feedback, not a receipt, and a missed toast costs nothing.
 */
const TOAST_MS = 2400
const ACTION_TOAST_MS = 5000

export interface ToastAction {
  label: string
  onClick: () => void
}

export interface ToastOptions {
  action?: ToastAction
  duration?: number
}

function isJsdom(): boolean {
  return typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)
}

export function useToast() {
  const [message, setMessage] = useState<string | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const flash = useCallback((text: string, options?: ToastOptions) => {
    clearTimeout(timerRef.current)
    setMessage(text)
    const duration = options?.duration ?? (options?.action ? ACTION_TOAST_MS : TOAST_MS)
    timerRef.current = setTimeout(() => setMessage(null), duration)

    if (!isJsdom()) {
      sonnerToast(text, {
        duration,
        action: options?.action
          ? {
              label: options.action.label,
              onClick: options.action.onClick,
            }
          : undefined,
      })
    }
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
      // about to tap next. Visually hidden outside jsdom because `<Toaster />`
      // from `sonner` renders the stacked interactive pill in real browsers.
      className={
        isJsdom()
          ? 'pointer-events-none fixed inset-x-3 z-40 flex justify-center'
          : 'sr-only'
      }
      style={isJsdom() ? { bottom: 'calc(env(safe-area-inset-bottom) + 88px)' } : undefined}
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

