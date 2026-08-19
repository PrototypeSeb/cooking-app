import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RecipeStepView } from '../lib/api'

/**
 * §6.3: "Steps, numbered; Cook Mode — screen stays awake, one step at a
 * time, large type." A focused full-screen reading surface for someone
 * standing at a stove with messy hands, not a dashboard — one step, large
 * type, big tap targets, nothing else. Timers/timelines are explicitly
 * Phase 7 (§6.12b) and deliberately absent here.
 *
 * ## Fitting the real step-length distribution (Phase 4 follow-up)
 *
 * The whole point of Cook Mode is that advancing is the only touch that's
 * needed — so a step that needs scrolling defeats it. Measured against the
 * real library (267 steps across 59 recipes with steps), the old fixed
 * `text-3xl`/`text-4xl` sizing overflowed roughly 1 step in 5 on a 15 Pro and
 * closer to 1 in 2 on a smaller phone. Two things fix that:
 *
 * 1. **Measure, don't guess.** `chooseFontSize` binary-walks a size ladder
 *    against the box's *actual* rendered height, so it's correct regardless
 *    of markdown artifacts, font-loading differences, Dynamic Type, or
 *    screen size — including the iPad and desktop this also has to work on,
 *    where a hardcoded phone breakpoint would leave a lot of unused space.
 * 2. **Chunk, don't scroll.** If even the floor size doesn't fit the whole
 *    step, `computeChunks` splits it at sentence boundaries into screens
 *    *within* the step (dot indicator, still just Next/Back). Safe because
 *    every step over 320 chars in the real library has at least two
 *    sentences — there's no single-sentence monster to split mid-thought.
 *
 * Both functions take a measurement callback rather than touching the DOM
 * themselves, so the fit logic is unit-testable in jsdom (see
 * CookMode.test.tsx) without a real canvas or layout engine — the same
 * split used for src/lib/photo.ts's quality-ladder logic.
 */
function stepMeta(step: RecipeStepView): string | null {
  const parts: string[] = []
  // durationMinutes is genuinely absent for most recipes today (§9.2 fills
  // it in later) — show nothing rather than a placeholder for it.
  if (step.durationMinutes !== null) parts.push(`${step.durationMinutes} min`)
  if (step.isPassive) parts.push('hands off')
  return parts.length > 0 ? parts.join(' · ') : null
}

/**
 * A handful of imported steps carry raw `**bold**`/`~~strike~~` markdown
 * (docs/PROGRESS.md's Phase 4 grocery-clustering session flagged this as
 * "worse at large type"). Stripped at render time rather than migrated —
 * safer than touching 232 recipes' worth of step data for a display quirk.
 */
export function stripStepMarkdown(text: string): string {
  return text.replace(/\*\*(.*?)\*\*/g, '$1').replace(/~~(.*?)~~/g, '$1')
}

/** Splits after a `.`/`!`/`?` followed by whitespace. Good enough for recipe prose. */
export function splitSentences(text: string): string[] {
  const parts = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
  return parts.length > 0 ? parts : [text]
}

/**
 * Splits `text` into the fewest chunks that each fit `boxHeight`, per
 * `measureHeight` (rendered pixel height of a candidate string at the floor
 * font size — the caller's job, not this function's, so this stays a pure,
 * DOM-free function to test). Falls back to `[text]` whenever the whole
 * thing already fits, or there's only one sentence to work with (nothing
 * safe to split on).
 */
export function computeChunks(text: string, measureHeight: (candidate: string) => number, boxHeight: number): string[] {
  if (measureHeight(text) <= boxHeight) return [text]

  const sentences = splitSentences(text)
  if (sentences.length <= 1) return [text]

  const chunks: string[] = []
  let current = ''
  for (const sentence of sentences) {
    const candidate = current ? `${current} ${sentence}` : sentence
    // Accept the candidate if it fits, or unconditionally if it's the first
    // sentence of a new chunk — a single sentence is the smallest unit this
    // function will ever split on, so an oversized one is kept whole rather
    // than chopped mid-word.
    if (current === '' || measureHeight(candidate) <= boxHeight) {
      current = candidate
    } else {
      chunks.push(current)
      current = sentence
    }
  }
  if (current) chunks.push(current)
  return chunks
}

const FONT_SIZE_FLOOR = 22
const FONT_SIZE_CEILING = 48
/** Ceiling → floor: `chooseFontSize` returns the first (largest) that fits. */
const FONT_SIZES: number[] = []
for (let size = FONT_SIZE_CEILING; size >= FONT_SIZE_FLOOR; size -= 2) FONT_SIZES.push(size)

/** The largest size in `sizes` for which `heightAt(size) <= boxHeight`, or the smallest if none fit. */
export function chooseFontSize(heightAt: (fontSizePx: number) => number, boxHeight: number, sizes: readonly number[] = FONT_SIZES): number {
  for (const size of sizes) {
    if (heightAt(size) <= boxHeight) return size
  }
  return sizes[sizes.length - 1]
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
  const [chunks, setChunks] = useState<string[]>([''])
  const [chunkIndex, setChunkIndex] = useState(0)
  const [fontSize, setFontSize] = useState(FONT_SIZE_CEILING)
  const boxRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLParagraphElement>(null)
  // Set by goPrevious when backing out of a step's first chunk, so Back
  // lands on the *last* chunk of the previous step — symmetric with how
  // Next walked forward through it — rather than always resetting to its
  // first chunk.
  const landOnLastChunkRef = useRef(false)

  // Defensive only — callers are expected to gate on a non-empty step list
  // (RecipeDetail only ever offers Cook Mode when recipe.steps.length > 0),
  // but an empty array must never crash the reading surface itself.
  const clampedIndex = Math.min(index, Math.max(0, steps.length - 1))
  const step = steps[clampedIndex]
  const isLastStep = clampedIndex >= steps.length - 1
  const strippedText = step ? stripStepMarkdown(step.text) : ''

  const goNext = useCallback(() => {
    if (chunkIndex < chunks.length - 1) {
      setChunkIndex((i) => i + 1)
      return
    }
    // Last step's forward control reads as "Done" and closes rather than
    // stepping past the end — there's no step N+1 to clamp to.
    if (isLastStep) onClose()
    else setIndex((i) => i + 1)
  }, [chunkIndex, chunks.length, isLastStep, onClose])

  const goPrevious = useCallback(() => {
    if (chunkIndex > 0) {
      setChunkIndex((i) => i - 1)
      return
    }
    if (clampedIndex === 0) return
    landOnLastChunkRef.current = true
    setIndex((i) => Math.max(0, i - 1))
  }, [chunkIndex, clampedIndex])

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'ArrowRight') goNext()
      else if (e.key === 'ArrowLeft') goPrevious()
      else if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [goNext, goPrevious, onClose])

  // Recomputes this step's chunk split whenever the step's text changes (or
  // the viewport does — an iPad/phone rotation, or a desktop window resize,
  // changes how much actually fits). Runs before paint so there's no flash
  // of oversized or overflowing text.
  const recomputeChunks = useCallback(() => {
    const box = boxRef.current
    const el = textRef.current
    if (!box || !el) return
    const boxHeight = box.clientHeight
    el.style.fontSize = `${FONT_SIZE_FLOOR}px`
    const measure = (candidate: string) => {
      el.textContent = candidate
      return el.scrollHeight
    }
    const next = computeChunks(strippedText, measure, boxHeight)
    setChunks(next)
    if (landOnLastChunkRef.current) {
      landOnLastChunkRef.current = false
      setChunkIndex(next.length - 1)
    } else {
      setChunkIndex(0)
    }
  }, [strippedText])

  useLayoutEffect(() => {
    recomputeChunks()
  }, [recomputeChunks])

  useEffect(() => {
    window.addEventListener('resize', recomputeChunks)
    return () => window.removeEventListener('resize', recomputeChunks)
  }, [recomputeChunks])

  // Fits the font size for whichever chunk is now current. Separate from
  // recomputeChunks because chunk *navigation* (no text change) still needs
  // a re-fit — a short chunk should render bigger than a long one.
  useLayoutEffect(() => {
    const box = boxRef.current
    const el = textRef.current
    if (!box || !el) return
    const boxHeight = box.clientHeight
    const heightAt = (size: number) => {
      el.style.fontSize = `${size}px`
      return el.scrollHeight
    }
    setFontSize(chooseFontSize(heightAt, boxHeight))
  }, [chunks, chunkIndex])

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
  const currentChunk = chunks[chunkIndex] ?? ''
  const isChunked = chunks.length > 1
  const isLastScreen = isLastStep && chunkIndex >= chunks.length - 1

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-neutral-0"
      role="dialog"
      aria-modal="true"
      aria-label={`Cook Mode — ${title}`}
    >
      <header
        className="flex items-start justify-between gap-3 border-b border-neutral-200 px-5 pb-3"
        style={{ paddingTop: 'calc(1.25rem + env(safe-area-inset-top))' }}
      >
        <div className="flex min-w-0 flex-col gap-0.5">
          {/* neutral-600, not -500: -500 measured ~3.7:1 against this
              near-white dialog background, under WCAG AA's 4.5:1. */}
          <p className="truncate text-xs font-medium tracking-wide text-neutral-600 uppercase">{title}</p>
          <p className="text-sm font-medium text-neutral-600 tabular-nums">
            Step {clampedIndex + 1} of {steps.length}
            {meta && <span className="text-neutral-600"> · {meta}</span>}
          </p>
          {step.station && <p className="text-[11px] font-medium tracking-wide text-neutral-600 uppercase">{step.station}</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Cook Mode"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-2xl text-neutral-600 hover:bg-neutral-100 hover:text-neutral-600"
        >
          ✕
        </button>
      </header>

      {/* `overflow-hidden`, deliberately — the whole point of the fitting
          logic above is that this never needs to scroll. If it ever does,
          that's a bug in the sizing math, not a state to design around. */}
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden px-6 pt-2 pb-4">
        <div ref={boxRef} className="flex min-h-0 flex-1 flex-col items-center justify-center text-center">
          {/* The hero of the screen — genuinely large at arm's length from a
              phone propped against a canister, not a fixed text size. */}
          <p ref={textRef} className="max-w-xl leading-snug font-medium text-neutral-900 sm:max-w-2xl lg:max-w-3xl" style={{ fontSize: `${fontSize}px` }}>
            {currentChunk}
          </p>
          {/* Fixed height whether or not chunking is active, so the space it
              reserves is already accounted for by the measurement above —
              it doesn't quietly eat into an unchunked step's fit margin. */}
          <div className="mt-3 flex h-4 items-center justify-center gap-1.5">
            {isChunked && (
              <>
                <span className="sr-only">
                  Part {chunkIndex + 1} of {chunks.length}
                </span>
                <div aria-hidden="true" className="flex items-center gap-1.5">
                  {chunks.map((_, i) => (
                    <span key={i} className={`h-1.5 w-1.5 rounded-full ${i === chunkIndex ? 'bg-accent-700' : 'bg-neutral-300'}`} />
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </main>

      {/* Thumb-first (§7.1 principle 2): the two controls that matter live
          in the bottom third, sized for greasy fingers on a phone that
          isn't being held. */}
      <footer className="flex gap-3 border-t border-neutral-200 px-5 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={goPrevious}
          disabled={clampedIndex === 0 && chunkIndex === 0}
          className="flex-1 rounded-xl border border-neutral-300 py-4 text-lg font-medium text-neutral-700 hover:border-neutral-400 disabled:opacity-30"
        >
          Back
        </button>
        <button
          type="button"
          onClick={goNext}
          className="flex-1 rounded-xl bg-accent-700 py-4 text-lg font-medium text-white hover:bg-accent-800"
        >
          {isLastScreen ? 'Done' : 'Next'}
        </button>
      </footer>
    </div>
  )
}
