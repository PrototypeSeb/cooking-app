/**
 * Wall-clock timer state transitions and formatting (Expansion §2.3.2, §2.3.4, §3.1.4).
 *
 * Remaining time is ALWAYS computed from `endsAt - Date.now()` and never from a
 * decrementing counter, so backgrounded iOS tabs recover exact time on return.
 */

import type { TimerSpan } from '../../../shared/durations'
import { SINGLE_PART_ID, type CookTimer } from './session'

function makeTimerId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `timer-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

export function createTimerFromSpan(
  span: TimerSpan,
  opts: {
    partId?: string
    stepNumber: number
    spanIndex: number
    now?: number
  },
): CookTimer {
  const now = opts.now ?? Date.now()
  const partId = opts.partId ?? SINGLE_PART_ID
  const label = span.verb ?? `Step ${opts.stepNumber}`
  return {
    id: makeTimerId(),
    partId,
    stepNumber: opts.stepNumber,
    spanIndex: opts.spanIndex,
    perSide: span.perSide,
    label,
    minSec: span.minSec,
    maxSec: span.maxSec,
    state: 'running',
    endsAt: now + span.minSec * 1000,
    pausedRemainingMs: null,
    finishedAt: null,
  }
}

/** Remaining whole seconds for display; 0 when ringing or done. */
export function getRemainingSeconds(timer: CookTimer, now: number = Date.now()): number {
  if (timer.state === 'running' && timer.endsAt !== null) {
    return Math.max(0, Math.ceil((timer.endsAt - now) / 1000))
  }
  if (timer.state === 'paused' && timer.pausedRemainingMs !== null) {
    return Math.max(0, Math.ceil(timer.pausedRemainingMs / 1000))
  }
  return 0
}

/**
 * Transitions any running timer whose `endsAt <= now` to `ringing`.
 * Preserves the original `endsAt` in `finishedAt` so overdue timers recovered
 * on `visibilitychange` can report "Done N min ago" (§2.3.4) and the chime
 * stops after 60 s (§2.3.4).
 *
 * Returns the original array reference when no timer changed state.
 */
export function tickTimers(timers: CookTimer[], now: number = Date.now()): CookTimer[] {
  let changed = false
  const next = timers.map((t) => {
    if (t.state === 'running' && t.endsAt !== null && now >= t.endsAt) {
      changed = true
      return {
        ...t,
        state: 'ringing' as const,
        finishedAt: t.endsAt,
        endsAt: null,
        pausedRemainingMs: null,
      }
    }
    return t
  })
  return changed ? next : timers
}

export function pauseTimer(timer: CookTimer, now: number = Date.now()): CookTimer {
  if (timer.state !== 'running' || timer.endsAt === null) return timer
  return {
    ...timer,
    state: 'paused',
    pausedRemainingMs: Math.max(0, timer.endsAt - now),
    endsAt: null,
  }
}

export function resumeTimer(timer: CookTimer, now: number = Date.now()): CookTimer {
  if (timer.state !== 'paused' || timer.pausedRemainingMs === null) return timer
  return {
    ...timer,
    state: 'running',
    endsAt: now + timer.pausedRemainingMs,
    pausedRemainingMs: null,
  }
}

export function addOneMinute(timer: CookTimer, now: number = Date.now()): CookTimer {
  if (timer.state === 'running' && timer.endsAt !== null) {
    return { ...timer, endsAt: timer.endsAt + 60_000 }
  }
  if (timer.state === 'paused' && timer.pausedRemainingMs !== null) {
    return { ...timer, pausedRemainingMs: timer.pausedRemainingMs + 60_000 }
  }
  // Ringing or done: +1 min starts it running for 60s from now (§3.1.4)
  return {
    ...timer,
    state: 'running',
    endsAt: now + 60_000,
    pausedRemainingMs: null,
    finishedAt: null,
  }
}

export function dismissTimer(timer: CookTimer): CookTimer {
  return {
    ...timer,
    state: 'done',
    endsAt: null,
    pausedRemainingMs: null,
  }
}

export function restartTimer(timer: CookTimer, now: number = Date.now()): CookTimer {
  return {
    ...timer,
    state: 'running',
    endsAt: now + timer.minSec * 1000,
    pausedRemainingMs: null,
    finishedAt: null,
  }
}

/** Formats seconds as `M:SS` (or `H:MM:SS` when >= 1 hour). */
export function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(clamped / 3600)
  const minutes = Math.floor((clamped % 3600) / 60)
  const seconds = clamped % 60
  const ss = String(seconds).padStart(2, '0')
  if (hours > 0) {
    const mm = String(minutes).padStart(2, '0')
    return `${hours}:${mm}:${ss}`
  }
  return `${minutes}:${ss}`
}

/**
 * Formats the extra range note shown when a range timer rings at its lower
 * bound (§3.1.4): "Check now · up to 2 more min." Returns `null` when
 * `maxSec <= minSec`.
 */
export function formatRangeRingingNote(timer: CookTimer): string | null {
  const diffSec = timer.maxSec - timer.minSec
  if (diffSec <= 0) return null
  if (diffSec >= 60 && diffSec % 60 === 0) {
    const mins = Math.round(diffSec / 60)
    return `Check now · up to ${mins} more min.`
  }
  return `Check now · up to ${diffSec} more sec.`
}

/**
 * When a timer's `endsAt` passed while the tab was hidden/backgrounded, formats
 * "Done 3 min ago" (§2.3.4) if at least 1 minute has elapsed since `finishedAt`.
 */
export function formatOverdueLabel(timer: CookTimer, now: number = Date.now()): string | null {
  if (timer.state !== 'ringing' || !timer.finishedAt) return null
  const elapsedMs = now - timer.finishedAt
  const elapsedMin = Math.floor(elapsedMs / 60_000)
  if (elapsedMin < 1) return null
  return `Done ${elapsedMin} min ago`
}

