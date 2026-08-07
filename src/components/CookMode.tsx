import { useCallback, useEffect, useState } from 'react'
import type { RecipeStepView } from '../lib/api'

/**
 * §6.3: "Steps, numbered; Cook Mode — screen stays awake, one step at a
 * time, large type." A focused full-screen reading surface for someone
 * standing at a stove with messy hands, not a dashboard — one step, large
 * type, big tap targets, nothing else. Timers/timelines are explicitly
 * Phase 7 (§6.12b) and deliberately absent here.
 */
function stepMeta(step: RecipeStepView): string | null {
  const parts: string[] = []
  // durationMinutes is genuinely absent for most recipes today (§9.2 fills
  // it in later) — show nothing rather than a placeholder for it.
  if (step.durationMinutes !== null) parts.push(`${step.durationMinutes} min`)
  if (step.isPassive) parts.push('hands off')
  return parts.length > 0 ? parts.join(' · ') : null
}

export function CookMode({
  title,
  steps,
  onClose,
}: {
  title: string
  steps: RecipeStepView[]
  onClose: () => void
}) {
  const [index, setIndex] = useState(0)

  // Defensive only — callers are expected to gate on a non-empty step list
  // (RecipeDetail only ever offers Cook Mode when recipe.steps.length > 0),
  // but an empty array must never crash the reading surface itself.
  const clampedIndex = Math.min(index, Math.max(0, steps.length - 1))
  const step = steps[clampedIndex]
  const isLastStep = clampedIndex >= steps.length - 1

  const goNext = useCallback(() => {
    // Last step's forward control reads as "Done" and closes rather than
    // stepping past the end — there's no step N+1 to clamp to.
    if (isLastStep) onClose()
    else setIndex((i) => i + 1)
  }, [isLastStep, onClose])

  const goPrevious = useCallback(() => {
    setIndex((i) => Math.max(0, i - 1))
  }, [])

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'ArrowRight') goNext()
      else if (e.key === 'ArrowLeft') goPrevious()
      else if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [goNext, goPrevious, onClose])

  // While Cook Mode is up, the page behind it shouldn't also scroll — this
  // is a fixed full-screen overlay standing in for the whole app, not a
  // sheet layered on top of a still-scrollable page.
  useEffect(() => {
    const previousOverflow = document.documentElement.style.overflow
    document.documentElement.style.overflow = 'hidden'
    return () => {
      document.documentElement.style.overflow = previousOverflow
    }
  }, [])

  // "Screen stays awake" — the actual wake-lock requirement. Real findings
  // from the Screen Wake Lock API, not assumed:
  // - It's unsupported in some browsers (notably iOS Safari as of this
  //   writing) — `navigator.wakeLock` may not exist at all, so every call
  //   is gated on `'wakeLock' in navigator` rather than assumed present.
  // - `.request('screen')` can still reject even where the API exists —
  //   e.g. a NotAllowedError when the document isn't visible/focused at
  //   request time. Wrapped in try/catch; a missing lock must degrade to
  //   "the screen times out like normal," never a thrown error the cook
  //   sees on their phone.
  // - The lock is released automatically by the browser whenever the page
  //   is hidden (tab switch, phone lock, notification pull-down) and does
  //   NOT come back on its own — without re-requesting on `visibilitychange`
  //   the feature quietly stops working the first time the cook checks a
  //   message mid-recipe, which is exactly the moment they'd notice.
  useEffect(() => {
    let sentinel: WakeLockSentinel | null = null
    let cancelled = false

    async function acquire() {
      if (!('wakeLock' in navigator)) return
      try {
        const lock = await navigator.wakeLock.request('screen')
        if (cancelled) {
          // Unmounted (or the effect re-ran) while the request was in
          // flight — release immediately rather than leaking a lock that
          // nothing else will ever release.
          void lock.release()
          return
        }
        sentinel = lock
      } catch {
        // Degrade silently — see the note above.
      }
    }

    function handleVisibilityChange() {
      if (document.visibilityState === 'visible') void acquire()
    }

    void acquire()
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      void sentinel?.release()
    }
  }, [])

  if (!step) return null

  const meta = stepMeta(step)

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-neutral-0"
      role="dialog"
      aria-modal="true"
      aria-label={`Cook Mode — ${title}`}
    >
      <header className="flex items-start justify-between gap-3 border-b border-neutral-200 px-5 pt-5 pb-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="truncate text-xs font-medium tracking-wide text-neutral-500 uppercase">{title}</p>
          <p className="text-sm font-medium text-neutral-600 tabular-nums">
            Step {clampedIndex + 1} of {steps.length}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Cook Mode"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-2xl text-neutral-400 hover:bg-neutral-100 hover:text-neutral-600"
        >
          ✕
        </button>
      </header>

      <main className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-8 text-center">
        <span className="mb-5 flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-accent-100 text-lg font-semibold text-accent-700">
          {step.stepNumber}
        </span>
        {/* The hero of the screen — genuinely large at arm's length from a
            phone propped against a canister, not `text-lg`. */}
        <p className="max-w-xl text-3xl leading-snug font-medium text-neutral-900 sm:text-4xl">{step.text}</p>
        {(meta || step.station) && (
          <div className="mt-6 flex flex-col items-center gap-1">
            {meta && <p className="text-lg text-neutral-500">{meta}</p>}
            {/* Station is optional per §6.3 — shown subtly, never load-bearing. */}
            {step.station && <p className="text-xs font-medium tracking-wide text-neutral-400 uppercase">{step.station}</p>}
          </div>
        )}
      </main>

      {/* Thumb-first (§7.1 principle 2): the two controls that matter live
          in the bottom third, sized for greasy fingers on a phone that
          isn't being held. */}
      <footer className="flex gap-3 border-t border-neutral-200 px-5 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={goPrevious}
          disabled={clampedIndex === 0}
          className="flex-1 rounded-xl border border-neutral-300 py-4 text-lg font-medium text-neutral-700 hover:border-neutral-400 disabled:opacity-30"
        >
          Back
        </button>
        <button
          type="button"
          onClick={goNext}
          className="flex-1 rounded-xl bg-accent-600 py-4 text-lg font-medium text-white hover:bg-accent-700"
        >
          {isLastStep ? 'Done' : 'Next'}
        </button>
      </footer>
    </div>
  )
}
