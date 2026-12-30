import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { MassDisplaySystem } from '../../shared/convert'
import { detectTimerSpans, formatTimerChipLabel, type TimerSpan } from '../../shared/durations'
import { formatScaledIngredient, formatScaleFactor, SCALE_PRESETS } from '../../shared/scale'
import type { RecipeComponentView, RecipeIngredientView, RecipeNutrition, RecipeStepView } from '../lib/api'
import {
  formatServingsCount,
  hasAnyMassIngredient,
  loadStoredMassDisplay,
  MeasurementsDrawer,
  saveStoredMassDisplay,
} from './MeasurementsDrawer'
import {
  CHIME_MAX_DURATION_MS,
  CHIME_REPEAT_MS,
  playChimePulse,
  unlockTimerAudio,
} from '../lib/cook/chime'
import {
  buildCookParts,
  formatPartDurationSummary,
  formatWhileYouWaitVerb,
  getStockedComponentTitles,
} from '../lib/cook/parts'
import {
  clearCookSession,
  hasResumableProgress,
  loadCookSession,
  saveCookSession,
  SINGLE_PART_ID,
  type CookCursor,
  type CookSession,
  type CookTimer,
} from '../lib/cook/session'
import {
  addOneMinute,
  createTimerFromSpan,
  dismissTimer,
  formatCountdown,
  formatOverdueLabel,
  formatRangeRingingNote,
  getRemainingSeconds,
  pauseTimer,
  restartTimer,
  resumeTimer,
  tickTimers,
} from '../lib/cook/timers'
import { useWakeLock } from '../lib/useWakeLock'

/**
 * §6.3 & Expansion §3.1: "Steps, numbered; Cook Mode — screen stays awake,
 * one step at a time, large type."
 *
 * Phase E1 additions (Expansion §3.1.1–§3.1.7):
 * - Shared wake-lock lifecycle via `useWakeLock(true)` (§2.3.3, §3.1.6).
 * - Knuckle tap zones on the step body: left 30% = Back, right 70% = Next,
 *   with 350ms debounce and 10px drag rejection (§3.1.3).
 * - Smart in-step timer chips via `detectTimerSpans`, wall-clock countdown
 *   dock, Web Audio synthesized chime, and leave-confirmation guard (§3.1.4).
 * - Device-local session persistence in `localStorage` with 12h expiry and
 *   resume prompt (§2.3.2, §3.1.7).
 *
 * Phase E2 additions (Expansion §2.3.1, §3.1.2, §3.1.5, §4.2):
 * - Multi-part switcher strip unifying required unstocked components and
 *   inline `partLabel` step sections (`buildCookParts`).
 * - Per-part `{stepIndex, chunkIndex, done}` cursor persistence and part
 *   completion handoff (`"<Part> done. Next: <NextPart> →"`).
 * - F13-lite `"While this <verb> → <Part>, step N"` prompt on passive steps
 *   with a running timer, plus the multi-part `Overview` bottom sheet.
 * - Single-part recipes (`parts.length === 1`) render identically to E1.
 */

export const KNUCKLE_BACK_FRACTION = 0.3
export const KNUCKLE_DEBOUNCE_MS = 350
export const KNUCKLE_MAX_MOVE_PX = 10
const KNUCKLE_HINT_STORAGE_KEY = 'cook-knuckle-hint-shown'
const PART_SWIPE_MIN_PX = 40

export interface MiseSection {
  title: string | null
  ingredients: RecipeIngredientView[]
}

export function buildMiseEnPlaceSections({
  ingredients,
  components,
}: {
  ingredients?: RecipeIngredientView[]
  components?: RecipeComponentView[]
}): MiseSection[] {
  const sections: MiseSection[] = []
  const mainIngredients = ingredients ?? []

  // Component ingredients
  const compSections: MiseSection[] = []
  for (const comp of components ?? []) {
    if (comp.ingredients && comp.ingredients.length > 0) {
      compSections.push({ title: comp.title, ingredients: comp.ingredients })
    }
  }

  // Check if main ingredients have group names
  const hasGroups = mainIngredients.some((ing) => ing.group != null && ing.group.trim().length > 0)
  if (hasGroups) {
    const groupsMap = new Map<string, RecipeIngredientView[]>()
    for (const ing of mainIngredients) {
      const g = ing.group?.trim() || 'Main'
      if (!groupsMap.has(g)) groupsMap.set(g, [])
      groupsMap.get(g)!.push(ing)
    }
    for (const [groupName, groupIngs] of groupsMap.entries()) {
      sections.push({ title: groupName, ingredients: groupIngs })
    }
  } else if (mainIngredients.length > 0) {
    sections.push({
      title: compSections.length > 0 ? 'Main Dish' : null,
      ingredients: mainIngredients,
    })
  }

  for (const cs of compSections) {
    sections.push(cs)
  }

  return sections
}

function stepMeta(step: RecipeStepView): string | null {
  const parts: string[] = []
  if (step.durationMinutes !== null) parts.push(`${step.durationMinutes} min`)
  if (step.isPassive) parts.push('hands off')
  return parts.length > 0 ? parts.join(' · ') : null
}

/**
 * A handful of imported steps carry raw `**bold**`/`~~strike~~` markdown.
 * Stripped at render time rather than migrated.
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
 * `measureHeight`. Falls back to `[text]` whenever the whole thing already
 * fits, or there's only one sentence to work with.
 */
export function computeChunks(text: string, measureHeight: (candidate: string) => number, boxHeight: number): string[] {
  if (measureHeight(text) <= boxHeight) return [text]

  const sentences = splitSentences(text)
  if (sentences.length <= 1) return [text]

  const chunks: string[] = []
  let current = ''
  for (const sentence of sentences) {
    const candidate = current ? `${current} ${sentence}` : sentence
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
const FONT_SIZES: number[] = []
for (let size = FONT_SIZE_CEILING; size >= FONT_SIZE_FLOOR; size -= 2) FONT_SIZES.push(size)

/** The largest size in `sizes` for which `heightAt(size) <= boxHeight`, or the smallest if none fit. */
export function chooseFontSize(heightAt: (fontSizePx: number) => number, boxHeight: number, sizes: readonly number[] = FONT_SIZES): number {
  for (const size of sizes) {
    if (heightAt(size) <= boxHeight) return size
  }
  return sizes[sizes.length - 1]
}

function defaultSlugFromTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'recipe'
}

function buildInitialCursors(partIds: readonly string[]): Record<string, CookCursor> {
  const cursors: Record<string, CookCursor> = {}
  for (const id of partIds) {
    cursors[id] = { stepIndex: 0, chunkIndex: 0, done: false }
  }
  return cursors
}

export function CookMode({
  slug,
  title,
  servings = 2,
  ingredients,
  steps,
  components,
  nutrition,
  onClose,
}: {
  slug?: string
  title: string
  servings?: number
  ingredients?: RecipeIngredientView[]
  steps: RecipeStepView[]
  components?: RecipeComponentView[]
  nutrition?: RecipeNutrition | null
  onClose: () => void
}) {
  const sessionSlug = slug ?? defaultSlugFromTitle(title)
  const wakeLock = useWakeLock(true)

  const parts = useMemo(() => buildCookParts({ title, steps, components }), [title, steps, components])
  const stockedComponentTitles = useMemo(() => getStockedComponentTitles(components), [components])
  const isMultiPart = parts.length >= 2

  // Synchronously check for a fresh (<12h) resumable session on mount (§2.3.2, §3.1.7)
  const [resumePromptSession, setResumePromptSession] = useState<CookSession | null>(() => {
    const saved = loadCookSession(sessionSlug)
    if (!saved) return null
    const updatedTimers = tickTimers(saved.timers, Date.now())
    const normalized: CookSession =
      updatedTimers === saved.timers ? saved : { ...saved, timers: updatedTimers }
    return hasResumableProgress(normalized) ? normalized : null
  })

  const [activePartId, setActivePartId] = useState<string>(() => parts[0]?.id ?? SINGLE_PART_ID)
  const [cursors, setCursors] = useState<Record<string, CookCursor>>(() =>
    buildInitialCursors(parts.map((p) => p.id)),
  )
  const [chunks, setChunks] = useState<string[]>([''])
  const [fontSize, setFontSize] = useState(FONT_SIZE_CEILING)
  const [timers, setTimers] = useState<CookTimer[]>([])
  const [scale, setScale] = useState<number>(1)
  const [massDisplay, setMassDisplay] = useState<MassDisplaySystem>(() => loadStoredMassDisplay())
  const [rowOverrides, setRowOverrides] = useState<Record<string, 'g' | 'oz'>>({})
  const [now, setNow] = useState(() => Date.now())
  const [confirmingLeave, setConfirmingLeave] = useState(false)
  const [dockExpanded, setDockExpanded] = useState(false)
  const [showKnuckleHint, setShowKnuckleHint] = useState(false)
  const [overviewOpen, setOverviewOpen] = useState(false)
  const [amountsOpen, setAmountsOpen] = useState(false)

  const boxRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLParagraphElement>(null)
  const landOnLastChunkRef = useRef(false)
  const lastNavAtRef = useRef(0)
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null)
  const switcherTouchStartRef = useRef<{ x: number; y: number } | null>(null)
  const lastChimeAtRef = useRef(0)
  const sessionClearedRef = useRef(false)

  const activePart = useMemo(
    () => parts.find((p) => p.id === activePartId) ?? parts[0],
    [parts, activePartId],
  )
  const activeDrawerIngredients = useMemo(() => {
    if (activePart?.source === 'component' && activePart.id.startsWith('c:')) {
      const compSlug = activePart.id.slice(2)
      const compIngs = components?.find((c) => c.slug === compSlug)?.ingredients
      if (compIngs && compIngs.length > 0) return compIngs
    }
    return ingredients
  }, [activePart, components, ingredients])

  const allMiseIngredients = useMemo(() => {
    const list: RecipeIngredientView[] = [...(ingredients ?? [])]
    for (const comp of components ?? []) {
      if (comp.ingredients) list.push(...comp.ingredients)
    }
    return list
  }, [ingredients, components])

  const showMassToggle = useMemo(() => hasAnyMassIngredient(allMiseIngredients), [allMiseIngredients])
  const miseSections = useMemo(() => buildMiseEnPlaceSections({ ingredients, components }), [ingredients, components])

  const hasIngredients = Boolean(
    (activeDrawerIngredients && activeDrawerIngredients.length > 0) ||
      allMiseIngredients.length > 0,
  )
  const activePartSteps = activePart?.steps ?? []
  const rawActiveCursor = cursors[activePart?.id ?? SINGLE_PART_ID] ?? {
    stepIndex: 0,
    chunkIndex: 0,
    done: false,
  }
  const isStep0 = rawActiveCursor.stepIndex === 0
  const clampedIndex = isStep0
    ? 0
    : Math.min(rawActiveCursor.stepIndex - 1, Math.max(0, activePartSteps.length - 1))
  const chunkIndex = Math.min(rawActiveCursor.chunkIndex, Math.max(0, chunks.length - 1))
  const step = isStep0 ? null : activePartSteps[clampedIndex]
  const isLastStep = !isStep0 && clampedIndex >= activePartSteps.length - 1
  const strippedText = step ? stripStepMarkdown(step.text) : ''

  const safeBaseServings = servings > 0 ? servings : 2
  const targetServings = safeBaseServings * scale
  const formattedTargetServings = formatServingsCount(targetServings)

  const setActiveCursor = useCallback(
    (updater: (prev: CookCursor) => CookCursor) => {
      const partId = activePart?.id ?? SINGLE_PART_ID
      setCursors((prev) => {
        const current = prev[partId] ?? { stepIndex: 0, chunkIndex: 0, done: false }
        return { ...prev, [partId]: updater(current) }
      })
    },
    [activePart],
  )

  // Next unfinished part in rotation order (excluding the active part)
  const nextUnfinishedPart = useMemo(() => {
    if (!isMultiPart || !activePart) return null
    const currentIdx = parts.findIndex((p) => p.id === activePart.id)
    if (currentIdx === -1) return null
    for (let offset = 1; offset < parts.length; offset++) {
      const candidate = parts[(currentIdx + offset) % parts.length]
      if (!cursors[candidate.id]?.done && candidate.steps.length > 0) {
        return candidate
      }
    }
    return null
  }, [isMultiPart, activePart, parts, cursors])

  const allOtherPartsDone = nextUnfinishedPart === null

  // Detect timer spans in the current step's prose (§3.1.4)
  const stepSpans = useMemo<TimerSpan[]>(() => {
    return step ? detectTimerSpans(strippedText) : []
  }, [step, strippedText])

  const runningOrPausedTimers = useMemo(
    () => timers.filter((t) => t.state === 'running' || t.state === 'paused'),
    [timers],
  )
  const activeDockTimers = useMemo(
    () => timers.filter((t) => t.state !== 'done'),
    [timers],
  )
  const ringingTimers = useMemo(
    () => timers.filter((t) => t.state === 'ringing'),
    [timers],
  )

  // Active running timer on the currently visible passive step (drives F13-lite "While this..." prompt)
  const runningCurrentStepTimer = useMemo(() => {
    if (!isMultiPart || !step?.isPassive || !activePart) return null
    return (
      timers.find(
        (t) =>
          t.partId === activePart.id &&
          t.stepNumber === step.stepNumber &&
          t.state === 'running',
      ) ?? null
    )
  }, [isMultiPart, step, activePart, timers])

  // First-use knuckle chevron hint (§3.1.3): fades in for 2s on first ever visit, then never again
  useEffect(() => {
    if (typeof localStorage === 'undefined') return
    try {
      if (!localStorage.getItem(KNUCKLE_HINT_STORAGE_KEY)) {
        localStorage.setItem(KNUCKLE_HINT_STORAGE_KEY, '1')
        setShowKnuckleHint(true)
        const timer = window.setTimeout(() => setShowKnuckleHint(false), 2000)
        return () => window.clearTimeout(timer)
      }
    } catch {
      // Ignore storage errors
    }
  }, [])

  // Build normalized cursors object for session persistence
  const normalizedCursors = useMemo(() => {
    const partId = activePart?.id ?? SINGLE_PART_ID
    return {
      ...cursors,
      [partId]: {
        stepIndex: rawActiveCursor.stepIndex,
        chunkIndex,
        done: rawActiveCursor.done,
      },
    }
  }, [cursors, activePart, rawActiveCursor.stepIndex, chunkIndex, rawActiveCursor.done])

  // Persist session to localStorage (debounced 250ms, §2.3.2) whenever progress changes
  useEffect(() => {
    if (resumePromptSession !== null || sessionClearedRef.current) return
    const candidate: CookSession = {
      v: 1,
      slug: sessionSlug,
      startedAt: Date.now(),
      lastInteractionAt: Date.now(),
      activePartId: activePart?.id ?? SINGLE_PART_ID,
      cursors: normalizedCursors,
      timers,
      scale,
      massDisplay,
    }
    if (!hasResumableProgress(candidate)) {
      clearCookSession(sessionSlug)
      return
    }
    const handle = window.setTimeout(() => {
      if (!sessionClearedRef.current) {
        saveCookSession(candidate)
      }
    }, 250)
    return () => window.clearTimeout(handle)
  }, [sessionSlug, activePart, normalizedCursors, timers, scale, massDisplay, resumePromptSession])

  // Wall-clock 250ms timer interval (§2.3.4): runs ONLY while at least one timer is running or ringing
  const hasRunningOrRinging = timers.some((t) => t.state === 'running' || t.state === 'ringing')
  useEffect(() => {
    if (!hasRunningOrRinging) return

    function checkAndChime() {
      const currentNow = Date.now()
      setNow(currentNow)
      setTimers((prev) => {
        const next = tickTimers(prev, currentNow)
        const newlyRinging = next !== prev && next.some((t, i) => t.state === 'ringing' && prev[i]?.state === 'running')
        if (newlyRinging) {
          lastChimeAtRef.current = currentNow
          playChimePulse()
        } else {
          // Repeat chime every 4s for up to 60s while any timer is ringing (§2.3.4)
          const activeRinging = next.some(
            (t) =>
              t.state === 'ringing' &&
              currentNow - (t.finishedAt ?? currentNow) < CHIME_MAX_DURATION_MS,
          )
          if (activeRinging && currentNow - lastChimeAtRef.current >= CHIME_REPEAT_MS) {
            lastChimeAtRef.current = currentNow
            playChimePulse()
          }
        }
        return next
      })
    }

    const interval = window.setInterval(checkAndChime, 250)

    function handleVisibilityChange() {
      if (document.visibilityState === 'visible') {
        checkAndChime()
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [hasRunningOrRinging])

  const finishAndClose = useCallback(() => {
    sessionClearedRef.current = true
    clearCookSession(sessionSlug)
    onClose()
  }, [sessionSlug, onClose])

  const requestClose = useCallback(() => {
    if (runningOrPausedTimers.length > 0) {
      setConfirmingLeave(true)
      return
    }
    onClose()
  }, [runningOrPausedTimers.length, onClose])

  const confirmLeaveWithTimers = useCallback(() => {
    // Save immediately so resuming shows the running timers (§3.1.4)
    saveCookSession({
      v: 1,
      slug: sessionSlug,
      startedAt: Date.now(),
      lastInteractionAt: Date.now(),
      activePartId: activePart?.id ?? SINGLE_PART_ID,
      cursors: normalizedCursors,
      timers,
      scale,
      massDisplay,
    })
    onClose()
  }, [sessionSlug, activePart, normalizedCursors, timers, scale, massDisplay, onClose])

  const switchPart = useCallback((targetPartId: string) => {
    landOnLastChunkRef.current = false
    setActivePartId(targetPartId)
    setCursors((prev) => {
      const cur = prev[targetPartId] ?? { stepIndex: 0, chunkIndex: 0, done: false }
      return {
        ...prev,
        [targetPartId]: {
          ...cur,
          stepIndex: cur.stepIndex === 0 ? 1 : cur.stepIndex,
        },
      }
    })
  }, [])

  const goNext = useCallback(() => {
    lastNavAtRef.current = Date.now()
    if (isStep0) {
      setActiveCursor(() => ({
        stepIndex: 1,
        chunkIndex: 0,
        done: false,
      }))
      return
    }
    if (chunkIndex < chunks.length - 1) {
      setActiveCursor((c) => ({ ...c, chunkIndex: chunkIndex + 1 }))
      return
    }
    if (isLastStep) {
      if (!isMultiPart || allOtherPartsDone) {
        finishAndClose()
      } else if (!rawActiveCursor.done) {
        setActiveCursor((c) => ({ ...c, done: true }))
      } else if (nextUnfinishedPart) {
        switchPart(nextUnfinishedPart.id)
      }
      return
    }
    setActiveCursor((c) => ({
      stepIndex: c.stepIndex + 1,
      chunkIndex: 0,
      done: false,
    }))
  }, [
    isStep0,
    chunkIndex,
    chunks.length,
    isLastStep,
    isMultiPart,
    allOtherPartsDone,
    rawActiveCursor.done,
    nextUnfinishedPart,
    finishAndClose,
    setActiveCursor,
    switchPart,
  ])

  const goPrevious = useCallback(() => {
    lastNavAtRef.current = Date.now()
    if (isStep0) {
      return
    }
    if (rawActiveCursor.done) {
      setActiveCursor((c) => ({ ...c, done: false }))
      return
    }
    if (chunkIndex > 0) {
      setActiveCursor((c) => ({ ...c, chunkIndex: chunkIndex - 1 }))
      return
    }
    if (rawActiveCursor.stepIndex <= 1) {
      setActiveCursor(() => ({
        stepIndex: 0,
        chunkIndex: 0,
        done: false,
      }))
      return
    }
    landOnLastChunkRef.current = true
    setActiveCursor((c) => ({
      stepIndex: c.stepIndex - 1,
      chunkIndex: 0,
      done: false,
    }))
  }, [isStep0, rawActiveCursor.done, rawActiveCursor.stepIndex, chunkIndex, setActiveCursor])

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'ArrowRight') goNext()
      else if (e.key === 'ArrowLeft') goPrevious()
      else if (e.key === 'Escape') {
        if (e.defaultPrevented) return
        if (amountsOpen) setAmountsOpen(false)
        else if (overviewOpen) setOverviewOpen(false)
        else requestClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [goNext, goPrevious, requestClose, overviewOpen, amountsOpen])

  const recomputeChunks = useCallback(() => {
    if (isStep0) return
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
      setActiveCursor((c) => ({ ...c, chunkIndex: next.length - 1 }))
    } else {
      setActiveCursor((c) => {
        const clamped = Math.min(c.chunkIndex, Math.max(0, next.length - 1))
        return clamped === c.chunkIndex ? c : { ...c, chunkIndex: clamped }
      })
    }
  }, [isStep0, strippedText, setActiveCursor])

  useLayoutEffect(() => {
    recomputeChunks()
  }, [recomputeChunks])

  useEffect(() => {
    window.addEventListener('resize', recomputeChunks)
    return () => window.removeEventListener('resize', recomputeChunks)
  }, [recomputeChunks])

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

  useEffect(() => {
    const previousOverflow = document.documentElement.style.overflow
    document.documentElement.style.overflow = 'hidden'
    return () => {
      document.documentElement.style.overflow = previousOverflow
    }
  }, [])

  // Knuckle tap handlers on the step body (§3.1.3)
  function handleBodyPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    pointerDownPosRef.current = { x: e.clientX, y: e.clientY }
  }

  function handleBodyClick(e: React.MouseEvent<HTMLDivElement>) {
    const currentNow = Date.now()
    if (currentNow - lastNavAtRef.current < KNUCKLE_DEBOUNCE_MS) return

    if (pointerDownPosRef.current) {
      const dx = e.clientX - pointerDownPosRef.current.x
      const dy = e.clientY - pointerDownPosRef.current.y
      pointerDownPosRef.current = null
      if (Math.hypot(dx, dy) > KNUCKLE_MAX_MOVE_PX) return
    }

    const rect = e.currentTarget.getBoundingClientRect()
    const width = rect.width > 0 ? rect.width : window.innerWidth || 375
    const relX = (e.clientX - rect.left) / width
    if (relX < KNUCKLE_BACK_FRACTION) {
      goPrevious()
    } else {
      goNext()
    }
  }

  // Horizontal swipe on the multi-part switcher strip (§3.1.2)
  function handleSwitcherTouchStart(e: React.TouchEvent<HTMLElement>) {
    const touch = e.touches[0]
    if (!touch) return
    switcherTouchStartRef.current = { x: touch.clientX, y: touch.clientY }
  }

  function handleSwitcherTouchEnd(e: React.TouchEvent<HTMLElement>) {
    const start = switcherTouchStartRef.current
    switcherTouchStartRef.current = null
    const touch = e.changedTouches[0]
    if (!start || !touch || !activePart) return
    const dx = touch.clientX - start.x
    const dy = touch.clientY - start.y
    if (Math.abs(dx) < PART_SWIPE_MIN_PX || Math.abs(dx) <= Math.abs(dy)) return
    const currentIdx = parts.findIndex((p) => p.id === activePart.id)
    if (currentIdx === -1) return
    const nextIdx = dx < 0 ? Math.min(parts.length - 1, currentIdx + 1) : Math.max(0, currentIdx - 1)
    if (nextIdx !== currentIdx) {
      switchPart(parts[nextIdx].id)
    }
  }

  // Timer actions (§3.1.4)
  function handleChipClick(e: React.MouseEvent, span: TimerSpan, spanIndex: number) {
    e.stopPropagation()
    if (!step || !activePart) return
    unlockTimerAudio()
    const clickNow = Date.now()
    setNow(clickNow)

    setTimers((prev) => {
      const existingIdx = prev.findIndex(
        (t) => t.partId === activePart.id && t.stepNumber === step.stepNumber && t.spanIndex === spanIndex,
      )
      if (existingIdx === -1) {
        return [
          ...prev,
          createTimerFromSpan(span, {
            partId: activePart.id,
            stepNumber: step.stepNumber,
            spanIndex,
            now: clickNow,
          }),
        ]
      }
      const existing = prev[existingIdx]
      let updated: CookTimer
      if (existing.state === 'running') {
        updated = pauseTimer(existing, clickNow)
      } else if (existing.state === 'paused') {
        updated = resumeTimer(existing, clickNow)
      } else if (existing.state === 'ringing') {
        updated = span.perSide ? restartTimer(existing, clickNow) : dismissTimer(existing)
      } else {
        updated = restartTimer(existing, clickNow)
      }
      const copy = [...prev]
      copy[existingIdx] = updated
      return copy
    })
  }

  function handleDismissTimer(timerId: string) {
    setTimers((prev) => prev.map((t) => (t.id === timerId ? dismissTimer(t) : t)))
  }

  function handleAddOneMinute(timerId: string) {
    unlockTimerAudio()
    const clickNow = Date.now()
    setNow(clickNow)
    setTimers((prev) => prev.map((t) => (t.id === timerId ? addOneMinute(t, clickNow) : t)))
  }

  function handleRestartTimer(timerId: string) {
    unlockTimerAudio()
    const clickNow = Date.now()
    setNow(clickNow)
    setTimers((prev) => prev.map((t) => (t.id === timerId ? restartTimer(t, clickNow) : t)))
  }

  function handleJumpToTimerStep(timer: CookTimer) {
    const targetPart = parts.find((p) => p.id === timer.partId) ?? activePart
    if (!targetPart) return
    const targetIdx = targetPart.steps.findIndex((s) => s.stepNumber === timer.stepNumber)
    if (targetIdx === -1) return
    landOnLastChunkRef.current = false
    setActivePartId(targetPart.id)
    setCursors((prev) => ({
      ...prev,
      [targetPart.id]: {
        stepIndex: targetIdx + 1,
        chunkIndex: 0,
        done: false,
      },
    }))
  }

  function handleJumpFromOverview(partId: string, stepIdx: number) {
    landOnLastChunkRef.current = false
    setActivePartId(partId)
    setCursors((prev) => ({
      ...prev,
      [partId]: {
        stepIndex: stepIdx + 1,
        chunkIndex: 0,
        done: false,
      },
    }))
    setOverviewOpen(false)
  }

  function handleResumeSession() {
    if (!resumePromptSession) return
    unlockTimerAudio()
    const validPart = parts.find((p) => p.id === resumePromptSession.activePartId) ?? parts[0]
    const nextCursors = buildInitialCursors(parts.map((p) => p.id))
    for (const part of parts) {
      const savedCursor = resumePromptSession.cursors[part.id]
      if (savedCursor) {
        nextCursors[part.id] = {
          stepIndex: Math.min(savedCursor.stepIndex, part.steps.length),
          chunkIndex: savedCursor.chunkIndex,
          done: savedCursor.done,
        }
      }
    }
    setActivePartId(validPart?.id ?? SINGLE_PART_ID)
    setCursors(nextCursors)
    setTimers(tickTimers(resumePromptSession.timers, Date.now()))
    setScale(typeof resumePromptSession.scale === 'number' && resumePromptSession.scale > 0 ? resumePromptSession.scale : 1)
    if (
      resumePromptSession.massDisplay === 'g' ||
      resumePromptSession.massDisplay === 'oz' ||
      resumePromptSession.massDisplay === 'as_written'
    ) {
      setMassDisplay(resumePromptSession.massDisplay)
    }
    setResumePromptSession(null)
  }

  function handleStartOverSession() {
    clearCookSession(sessionSlug)
    setActivePartId(parts[0]?.id ?? SINGLE_PART_ID)
    setCursors(buildInitialCursors(parts.map((p) => p.id)))
    setTimers([])
    setScale(1)
    setResumePromptSession(null)
  }

  if (!activePart) return null
  if (!isStep0 && !step) return null

  const meta = step ? stepMeta(step) : null
  const currentChunk = chunks[chunkIndex] ?? ''
  const isChunked = chunks.length > 1
  const isLastScreen = isLastStep && chunkIndex >= chunks.length - 1
  const showDoneButton = isLastScreen && (!isMultiPart || allOtherPartsDone)

  const visibleDockTimers = dockExpanded ? activeDockTimers : activeDockTimers.slice(0, 3)
  const hiddenDockCount = Math.max(0, activeDockTimers.length - visibleDockTimers.length)

  const content = (
    <div
      data-cook-mode="true"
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
          <p className="truncate text-xs font-medium tracking-wide text-neutral-600 uppercase">{title}</p>
          <p className="text-sm font-medium text-neutral-600 tabular-nums">
            {isStep0 ? 'Prep · Mise en place' : `Step ${clampedIndex + 1} of ${activePartSteps.length}`}
            {!isStep0 && meta && <span className="text-neutral-600"> · {meta}</span>}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {!isStep0 && step?.station && (
              <p className="text-[11px] font-medium tracking-wide text-neutral-600 uppercase">{step.station}</p>
            )}
            {wakeLock.status === 'held' && (
              <p className="text-[11px] font-medium text-neutral-600">Screen stays on</p>
            )}
          </div>
        </div>
        {isMultiPart ? (
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setOverviewOpen(true)}
              className="min-h-11 rounded-lg border border-neutral-300 bg-neutral-0 px-3 py-2 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
            >
              Overview
            </button>
            <button
              type="button"
              onClick={requestClose}
              aria-label="Close Cook Mode"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-2xl text-neutral-600 hover:bg-neutral-100 hover:text-neutral-600"
            >
              ✕
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={requestClose}
            aria-label="Close Cook Mode"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-2xl text-neutral-600 hover:bg-neutral-100 hover:text-neutral-600"
          >
            ✕
          </button>
        )}
      </header>

      {/* Multi-part segmented pill switcher (§3.1.2, §4.2) — rendered only when parts.length >= 2 and past Step 0 */}
      {isMultiPart && !isStep0 && (
        <nav
          aria-label="Recipe parts"
          onTouchStart={handleSwitcherTouchStart}
          onTouchEnd={handleSwitcherTouchEnd}
          className="flex items-center gap-2 overflow-x-auto border-b border-neutral-200 px-5 py-2"
        >
          {parts.map((part) => {
            const isActive = part.id === activePart.id
            const partCursor = cursors[part.id]
            const isDone = partCursor?.done ?? false
            const stepProgress = Math.max(1, Math.min(partCursor?.stepIndex ?? 1, part.steps.length))
            const pillClass = isActive
              ? 'bg-accent-700 text-white'
              : isDone
                ? 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'

            return (
              <button
                key={part.id}
                type="button"
                aria-current={isActive ? 'step' : undefined}
                onClick={() => switchPart(part.id)}
                className={`inline-flex min-h-11 shrink-0 items-center rounded-full px-3.5 py-2 text-sm font-medium tabular-nums transition-colors ${pillClass}`}
              >
                {isDone ? `${part.label} ✓` : `${part.label} · ${stepProgress}/${part.steps.length}`}
              </button>
            )
          })}
        </nav>
      )}

      {/* Session resume prompt (§3.1.7) when a fresh (<12h) session exists */}
      {resumePromptSession && (() => {
        const resumedPart = parts.find((p) => p.id === resumePromptSession.activePartId) ?? parts[0]
        const savedCursor = resumePromptSession.cursors[resumedPart?.id ?? SINGLE_PART_ID]
        const savedStepIdx = savedCursor?.stepIndex ?? 0
        const isSavedStep0 = savedStepIdx === 0
        const savedStepNum = isSavedStep0 ? 0 : Math.min(savedStepIdx, resumedPart?.steps.length ?? steps.length)
        const runningCount = resumePromptSession.timers.filter(
          (t) => t.state === 'running' || t.state === 'ringing' || t.state === 'paused',
        ).length
        const timerText =
          runningCount === 1
            ? ' · 1 timer running'
            : runningCount > 1
              ? ` · ${runningCount} timers running`
              : ''
        const promptStepText = isSavedStep0
          ? 'Mise en place'
          : isMultiPart
            ? `${resumedPart.label}, step ${savedStepNum}`
            : `Step ${savedStepNum}`
        return (
          <div
            role="region"
            aria-label="Resume cook session"
            className="flex flex-wrap items-center justify-between gap-3 border-b border-accent-300 bg-accent-50 px-5 py-3 text-sm text-accent-900"
          >
            <p className="font-medium tabular-nums">
              Pick up where you left off? {promptStepText}{timerText}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleStartOverSession}
                className="min-h-11 rounded-lg border border-neutral-300 bg-neutral-0 px-3.5 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
              >
                Start over
              </button>
              <button
                type="button"
                onClick={handleResumeSession}
                className="min-h-11 rounded-lg bg-accent-700 px-4 py-2 text-sm font-medium text-white hover:bg-accent-800"
              >
                Resume
              </button>
            </div>
          </div>
        )
      })()}

      {/* Leave confirmation when timers are still running (§3.1.4) */}
      {confirmingLeave && (
        <div
          role="alertdialog"
          aria-label="Timers still running"
          className="flex flex-wrap items-center justify-between gap-3 border-b border-accent-300 bg-accent-50 px-5 py-3 text-sm text-accent-900"
        >
          <p className="font-medium tabular-nums">
            {runningOrPausedTimers.length === 1
              ? '1 timer still running. Leave anyway?'
              : `${runningOrPausedTimers.length} timers still running. Leave anyway?`}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmingLeave(false)}
              className="min-h-11 rounded-lg border border-neutral-300 bg-neutral-0 px-3.5 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50"
            >
              Stay
            </button>
            <button
              type="button"
              onClick={confirmLeaveWithTimers}
              className="min-h-11 rounded-lg bg-accent-700 px-4 py-2 text-sm font-medium text-white hover:bg-accent-800"
            >
              Leave anyway
            </button>
          </div>
        </div>
      )}

      {/* Full-width ringing banner (§3.1.4) */}
      {ringingTimers.map((rt) => {
        const rangeNote = formatRangeRingingNote(rt)
        const overdueNote = formatOverdueLabel(rt, now)
        return (
          <div
            key={rt.id}
            role="status"
            aria-live="assertive"
            className="flex flex-wrap items-center justify-between gap-3 border-b border-accent-300 bg-accent-100 px-5 py-3 text-sm text-accent-900"
          >
            <div className="flex flex-col gap-0.5">
              <p className="font-bold tabular-nums">
                {rt.label}: time's up
                {overdueNote && <span className="ml-2 font-medium">({overdueNote})</span>}
              </p>
              {rangeNote && <p className="text-xs font-medium text-accent-800">{rangeNote}</p>}
            </div>
            <div className="flex items-center gap-2">
              {rt.perSide && (
                <button
                  type="button"
                  onClick={() => handleRestartTimer(rt.id)}
                  className="min-h-11 rounded-lg border border-accent-400 bg-neutral-0 px-3.5 py-2 text-sm font-semibold text-accent-800 hover:bg-accent-50"
                >
                  Restart
                </button>
              )}
              <button
                type="button"
                onClick={() => handleAddOneMinute(rt.id)}
                className="min-h-11 rounded-lg border border-accent-400 bg-neutral-0 px-3.5 py-2 text-sm font-semibold text-accent-800 hover:bg-accent-50"
              >
                +1 min
              </button>
              <button
                type="button"
                onClick={() => handleDismissTimer(rt.id)}
                className="min-h-11 rounded-lg bg-accent-700 px-4 py-2 text-sm font-semibold text-white hover:bg-accent-800"
              >
                Dismiss
              </button>
            </div>
          </div>
        )
      })}

      {/* Step 0: Mise En Place Intro Screen (§5.1) vs Steps 1..N Step Execution */}
      {isStep0 ? (
        <main
          onPointerDown={handleBodyPointerDown}
          onClick={handleBodyClick}
          className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pt-3 pb-6 select-none"
        >
          {showKnuckleHint && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 inset-x-3 flex items-center justify-between text-2xl text-neutral-600/40 transition-opacity duration-300"
            >
              <span>‹</span>
              <span>›</span>
            </div>
          )}

          <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
            <div className="flex flex-col gap-1 border-b border-neutral-200 pb-3">
              <h1 className="text-2xl font-bold text-neutral-900">Gather Ingredients</h1>
              <p className="text-sm text-neutral-600">Mise en place · Get everything prepped and measured</p>
            </div>

            {/* Servings scaler & mass unit controls (§5.1, §3.3.1, §3.3.3) */}
            <div className="flex flex-col gap-3 rounded-2xl border border-neutral-200 bg-neutral-50 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5" role="group" aria-label="Scale multiplier">
                  <span className="mr-1 text-xs font-medium text-neutral-600">For</span>
                  {SCALE_PRESETS.map((preset) => {
                    const active = Math.abs(scale - preset) < 0.01
                    const label = preset === 0.5 ? '½×' : `${preset}×`
                    return (
                      <button
                        key={preset}
                        type="button"
                        aria-pressed={active}
                        onClick={(e) => {
                          e.stopPropagation()
                          setScale(preset)
                        }}
                        className={`min-h-11 min-w-11 rounded-lg border px-2.5 py-1.5 text-sm font-semibold tabular-nums transition-colors ${
                          active
                            ? 'border-accent-700 bg-accent-700 text-white'
                            : 'border-neutral-300 bg-neutral-0 text-neutral-700 hover:bg-neutral-100'
                        }`}
                      >
                        {label}
                      </button>
                    )
                  })}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Decrease servings"
                    disabled={targetServings <= 1}
                    onClick={(e) => {
                      e.stopPropagation()
                      const nextServings = Math.max(1, Math.ceil(targetServings - 0.01) - 1)
                      setScale(nextServings / safeBaseServings)
                    }}
                    className="flex h-11 w-11 items-center justify-center rounded-lg border border-neutral-300 bg-neutral-0 text-base font-semibold text-neutral-700 hover:bg-neutral-100 disabled:opacity-40"
                  >
                    –
                  </button>
                  <span className="min-w-22 text-center text-sm font-medium text-neutral-800 tabular-nums">
                    {formattedTargetServings} {Math.abs(targetServings - 1) < 0.01 ? 'serving' : 'servings'}
                  </span>
                  <button
                    type="button"
                    aria-label="Increase servings"
                    onClick={(e) => {
                      e.stopPropagation()
                      const nextServings = Math.floor(targetServings + 0.01) + 1
                      setScale(nextServings / safeBaseServings)
                    }}
                    className="flex h-11 w-11 items-center justify-center rounded-lg border border-neutral-300 bg-neutral-0 text-base font-semibold text-neutral-700 hover:bg-neutral-100"
                  >
                    +
                  </button>
                </div>
              </div>

              {showMassToggle && (
                <div className="flex items-center justify-between gap-2 border-t border-neutral-200 pt-2.5">
                  <span className="text-xs font-medium text-neutral-600">Weights</span>
                  <div
                    role="group"
                    aria-label="Weight unit system"
                    className="inline-flex rounded-lg border border-neutral-300 bg-neutral-100 p-0.5"
                  >
                    {(['oz', 'g'] as const).map((sys) => {
                      const active = massDisplay === sys
                      return (
                        <button
                          key={sys}
                          type="button"
                          aria-pressed={active}
                          onClick={(e) => {
                            e.stopPropagation()
                            setRowOverrides({})
                            const next: MassDisplaySystem = massDisplay === sys ? 'as_written' : sys
                            saveStoredMassDisplay(next)
                            setMassDisplay(next)
                          }}
                          className={`min-h-11 min-w-12 rounded-md px-3 py-1.5 text-sm font-semibold tabular-nums transition-colors ${
                            active ? 'bg-accent-700 text-white' : 'text-neutral-700 hover:bg-neutral-200'
                          }`}
                        >
                          {sys}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {Math.abs(scale - 1) > 0.005 && (
                <p role="note" className="text-xs text-accent-800">
                  ⓘ Steps still show amounts for {safeBaseServings} servings. Use these for {formattedTargetServings}.
                </p>
              )}
            </div>

            {/* Ingredients list grouped by component/part (§5.1) */}
            {miseSections.length === 0 ? (
              <p className="py-4 text-center text-sm text-neutral-600">No ingredients listed for this recipe.</p>
            ) : (
              <div className="flex flex-col gap-4">
                {miseSections.map((section, sIdx) => (
                  <div key={sIdx} className="flex flex-col gap-1.5">
                    {section.title && (
                      <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-700">
                        {section.title}
                      </h2>
                    )}
                    <ul className="divide-y divide-neutral-100 rounded-2xl border border-neutral-200 bg-neutral-0 px-3 py-1 shadow-xs">
                      {section.ingredients.map((ing, iIdx) => {
                        const rowKey = `${sIdx}-${iIdx}`
                        const override = rowOverrides[rowKey] ?? null
                        const scaled = formatScaledIngredient(
                          { amount: ing.amount, unit: ing.unit },
                          scale,
                          massDisplay,
                          override,
                        )

                        return (
                          <li
                            key={iIdx}
                            className="flex min-h-12 items-baseline justify-between gap-4 py-2.5 text-sm"
                          >
                            <div className="min-w-0 flex-1">
                              <span className="font-medium text-neutral-900">{ing.name}</span>
                              {ing.prepNote && (
                                <span className="ml-1.5 text-xs text-neutral-600">({ing.prepNote})</span>
                              )}
                              {ing.isOptional && (
                                <span className="ml-1.5 text-xs text-neutral-600">optional</span>
                              )}
                            </div>

                            {scaled.isMass && scaled.effectiveMassSystem ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  const currentEff = scaled.effectiveMassSystem!
                                  const flipped: 'g' | 'oz' = currentEff === 'g' ? 'oz' : 'g'
                                  setRowOverrides((prev) => ({ ...prev, [rowKey]: flipped }))
                                }}
                                aria-label={`Convert ${ing.name} weight (${scaled.text})`}
                                className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1 font-semibold text-accent-800 tabular-nums hover:border-accent-400 hover:bg-accent-50"
                              >
                                {scaled.text}
                              </button>
                            ) : (
                              <span className="shrink-0 font-semibold text-neutral-800 tabular-nums">
                                {scaled.text}
                              </span>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>
        </main>
      ) : (
        /* Steps 1..N Step Execution surface (§3.1.3): left 30% = Back, right 70% = Next */
        <main
          onPointerDown={handleBodyPointerDown}
          onClick={handleBodyClick}
          className="relative flex min-h-0 flex-1 flex-col overflow-hidden px-6 pt-2 pb-4 select-none"
        >
          {showKnuckleHint && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 inset-x-3 flex items-center justify-between text-2xl text-neutral-600/40 transition-opacity duration-300"
            >
              <span>‹</span>
              <span>›</span>
            </div>
          )}

          <div ref={boxRef} className="flex min-h-0 flex-1 flex-col items-center justify-center text-center">
            <p
              ref={textRef}
              className="max-w-xl leading-snug font-medium text-neutral-900 sm:max-w-2xl lg:max-w-3xl"
              style={{ fontSize: `${fontSize}px` }}
            >
              {currentChunk}
            </p>
            {/* Fixed height whether or not chunking is active */}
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

          {/* Fixed-height timer chips row outside the measured text box (§3.1.1, §3.1.4) */}
          {stepSpans.length > 0 && (
            <div className="mt-2 flex min-h-12 flex-wrap items-center justify-center gap-2">
              {stepSpans.map((span, spanIdx) => {
                const existing = timers.find(
                  (t) =>
                    t.partId === activePart.id &&
                    t.stepNumber === step?.stepNumber &&
                    t.spanIndex === spanIdx,
                )
                const chipBaseLabel = formatTimerChipLabel(span)
                let chipContent: string
                let activeStyle = 'border-neutral-300 bg-neutral-50 text-neutral-800 hover:border-accent-400'

                if (!existing) {
                  chipContent = `▶ ${chipBaseLabel}`
                } else if (existing.state === 'running') {
                  chipContent = `⏸ ${existing.label} ${formatCountdown(getRemainingSeconds(existing, now))}`
                  activeStyle = 'border-accent-600 bg-accent-50 text-accent-800'
                } else if (existing.state === 'paused') {
                  chipContent = `▶ ${existing.label} ${formatCountdown(getRemainingSeconds(existing, now))}`
                  activeStyle = 'border-neutral-400 bg-neutral-100 text-neutral-800'
                } else if (existing.state === 'ringing') {
                  chipContent = span.perSide ? `↻ Restart ${span.durationText}` : `🔔 ${existing.label} · Done`
                  activeStyle = 'border-accent-700 bg-accent-100 text-accent-900 motion-safe:animate-pulse'
                } else {
                  // done
                  chipContent = span.perSide ? `↻ Restart ${span.durationText}` : `▶ ${chipBaseLabel}`
                }

                return (
                  <button
                    key={spanIdx}
                    type="button"
                    onClick={(e) => handleChipClick(e, span, spanIdx)}
                    className={`inline-flex min-h-11 items-center rounded-full border px-4 py-2 text-sm font-semibold tabular-nums transition-colors ${activeStyle}`}
                  >
                    {chipContent}
                  </button>
                )
              })}
            </div>
          )}

          {/* F13-lite "While this <verb> → <Part>, step N" prompt (§3.1.5) */}
          {isMultiPart && runningCurrentStepTimer && nextUnfinishedPart && (() => {
            const verb = formatWhileYouWaitVerb(runningCurrentStepTimer.label, strippedText)
            const nextCursor = cursors[nextUnfinishedPart.id]
            const targetIdx = Math.min(nextCursor?.stepIndex ?? 0, Math.max(0, nextUnfinishedPart.steps.length - 1))
            const targetStep = nextUnfinishedPart.steps[targetIdx]
            if (!targetStep) return null
            const firstSentence = splitSentences(stripStepMarkdown(targetStep.text))[0] ?? ''
            const snippet = firstSentence.length > 60 ? `${firstSentence.slice(0, 57).trimEnd()}…` : firstSentence
            return (
              <div className="mt-2 flex justify-center">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    switchPart(nextUnfinishedPart.id)
                  }}
                  className="inline-flex min-h-11 max-w-full items-center rounded-xl border border-accent-300 bg-accent-50 px-4 py-2 text-left text-sm font-medium text-accent-900 hover:bg-accent-100"
                >
                  <span className="truncate">
                    While this {verb} → {nextUnfinishedPart.label}, step {targetIdx + 1}: {snippet}
                  </span>
                </button>
              </div>
            )
          })()}

          {/* Part completion handoff prompt (§3.1.2) when active part is marked ✓ and another part awaits */}
          {isMultiPart && rawActiveCursor.done && nextUnfinishedPart && (
            <div className="mt-2 flex justify-center">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  switchPart(nextUnfinishedPart.id)
                }}
                className="inline-flex min-h-11 items-center rounded-xl bg-accent-700 px-4 py-2 text-sm font-semibold text-white hover:bg-accent-800"
              >
                {activePart.label} done. Next: {nextUnfinishedPart.label} →
              </button>
            </div>
          )}
        </main>
      )}

      {/* Timer dock above the footer (§3.1.4, §4.2): lists active/ringing timers across the session */}
      {activeDockTimers.length > 0 && (
        <div
          role="region"
          aria-label="Active timers"
          className="flex flex-wrap items-center gap-2 border-t border-neutral-200 bg-neutral-50 px-5 py-2.5"
        >
          {visibleDockTimers.map((t) => {
            const isRinging = t.state === 'ringing'
            const overdue = formatOverdueLabel(t, now)
            const timeDisplay = isRinging
              ? overdue ?? "Time's up"
              : formatCountdown(getRemainingSeconds(t, now))
            const timerPart = isMultiPart ? parts.find((p) => p.id === t.partId) : undefined
            const partPrefix = timerPart ? `${timerPart.label} · ` : ''
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => handleJumpToTimerStep(t)}
                className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-semibold tabular-nums ${
                  isRinging
                    ? 'bg-accent-700 text-white motion-safe:animate-pulse'
                    : t.state === 'paused'
                      ? 'border border-neutral-300 bg-neutral-0 text-neutral-700'
                      : 'bg-accent-50 text-accent-800'
                }`}
              >
                <span aria-hidden="true">⏱</span>
                <span>
                  {partPrefix}
                  {t.label} · {timeDisplay}
                </span>
              </button>
            )
          })}
          {hiddenDockCount > 0 && (
            <button
              type="button"
              onClick={() => setDockExpanded(true)}
              aria-label={`Show ${hiddenDockCount} more timers`}
              className="inline-flex min-h-11 items-center rounded-full border border-neutral-300 bg-neutral-0 px-3.5 py-1.5 text-sm font-semibold text-neutral-700 tabular-nums hover:bg-neutral-100"
            >
              +{hiddenDockCount}
            </button>
          )}
        </div>
      )}

      {/* Measurements drawer handle (§3.1.8, §4.2): opens the Amounts drawer from Step 1 onward */}
      {!isStep0 && hasIngredients && (
        <div className="flex justify-center border-t border-neutral-200 bg-neutral-50 px-5 py-1.5">
          <button
            type="button"
            onClick={() => setAmountsOpen(true)}
            className="inline-flex min-h-11 items-center gap-2 rounded-full px-4 py-1.5 text-sm font-semibold text-neutral-700 tabular-nums hover:bg-neutral-100"
          >
            <span className="h-1 w-6 rounded-full bg-neutral-400" aria-hidden="true" />
            <span>
              {Math.abs(scale - 1) > 0.005 ? `Amounts · ${formatScaleFactor(scale)}` : 'Amounts'}
            </span>
          </button>
        </div>
      )}

      {/* Thumb-first (§7.1 principle 2): the two controls that matter live
          in the bottom third, sized for greasy fingers on a phone that
          isn't being held. */}
      <footer className="flex gap-3 border-t border-neutral-200 px-5 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={goPrevious}
          disabled={isStep0}
          className="flex-1 rounded-xl border border-neutral-300 py-4 text-lg font-medium text-neutral-700 hover:border-neutral-400 disabled:opacity-30"
        >
          Back
        </button>
        <button
          type="button"
          onClick={goNext}
          className="flex-1 rounded-xl bg-accent-700 py-4 text-lg font-medium text-white hover:bg-accent-800"
        >
          {isStep0 ? 'Start Cooking →' : showDoneButton ? 'Done' : 'Next'}
        </button>
      </footer>

      {hasIngredients && amountsOpen && activeDrawerIngredients && (
        <MeasurementsDrawer
          ingredients={activeDrawerIngredients}
          baseServings={servings}
          scale={scale}
          onScaleChange={setScale}
          massDisplay={massDisplay}
          onMassDisplayChange={setMassDisplay}
          nutrition={activePart?.source === 'component' ? null : nutrition}
          onClose={() => setAmountsOpen(false)}
        />
      )}

      {/* F13-lite Overview bottom sheet (§2.3.1, §3.1.5) — only reachable on multi-part recipes */}
      {isMultiPart && overviewOpen && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end bg-neutral-900/40"
          onClick={() => setOverviewOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Cook overview"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[80vh] flex-col rounded-t-2xl bg-neutral-0 p-5 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-neutral-200 pb-3">
              <h2 className="text-base font-semibold text-neutral-900">Overview</h2>
              <button
                type="button"
                onClick={() => setOverviewOpen(false)}
                aria-label="Close overview"
                className="min-h-11 rounded-lg px-3 py-2 text-sm font-medium text-neutral-600 hover:bg-neutral-100"
              >
                Close
              </button>
            </div>

            <div className="mt-4 flex flex-col gap-5 overflow-y-auto pb-4">
              <button
                type="button"
                onClick={() => {
                  setActivePartId(parts[0]?.id ?? SINGLE_PART_ID)
                  setCursors((prev) => ({
                    ...prev,
                    [parts[0]?.id ?? SINGLE_PART_ID]: {
                      stepIndex: 0,
                      chunkIndex: 0,
                      done: false,
                    },
                  }))
                  setOverviewOpen(false)
                }}
                className="flex min-h-11 w-full items-center justify-between rounded-lg border border-neutral-200 bg-neutral-50 px-3.5 py-2.5 text-left text-sm font-semibold text-neutral-800 hover:bg-neutral-100"
              >
                <span>Mise en place (Gather Ingredients)</span>
                <span className="text-xs font-normal text-neutral-600">Step 0</span>
              </button>

              {stockedComponentTitles.map((stockedTitle) => (
                <p
                  key={stockedTitle}
                  className="rounded-lg border border-accent-200 bg-accent-50 px-3.5 py-2.5 text-sm font-medium text-accent-900"
                >
                  Using your {stockedTitle} from the fridge
                </p>
              ))}

              {parts.map((part) => (
                <section key={part.id} className="flex flex-col gap-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold text-neutral-800">{part.label}</h3>
                    <span className="text-xs font-medium text-neutral-600 tabular-nums">
                      {formatPartDurationSummary(part)}
                    </span>
                  </div>
                  <ol className="flex flex-col gap-1.5">
                    {part.steps.map((partStep, stepIdx) => (
                      <li key={partStep.stepNumber}>
                        <button
                          type="button"
                          onClick={() => handleJumpFromOverview(part.id, stepIdx)}
                          className="flex min-h-11 w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-neutral-700 hover:bg-neutral-100"
                        >
                          <span className="shrink-0 font-semibold text-accent-700 tabular-nums">
                            {partStep.stepNumber}.
                          </span>
                          <span>{stripStepMarkdown(partStep.text)}</span>
                        </button>
                      </li>
                    ))}
                  </ol>
                </section>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content
}
