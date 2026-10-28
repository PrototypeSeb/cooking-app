import { describe, expect, it } from 'vitest'
import { detectTimerSpans } from '../../../shared/durations'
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
} from './timers'

describe('timers engine', () => {
  const [simmerSpan] = detectTimerSpans('Simmer for 5 to 7 minutes.')

  it('creates a timer that fires at the lower bound (minSec) and computes wall-clock remaining seconds', () => {
    const now = 1_000_000
    const timer = createTimerFromSpan(simmerSpan, { stepNumber: 2, spanIndex: 0, now })
    expect(timer.label).toBe('Simmer')
    expect(timer.minSec).toBe(300)
    expect(timer.maxSec).toBe(420)
    expect(timer.endsAt).toBe(now + 300_000)

    // 100s later: 200s left, computed strictly from Date.now()
    expect(getRemainingSeconds(timer, now + 100_000)).toBe(200)
  })

  it('transitions to ringing when now >= endsAt and formats range & overdue notes', () => {
    const now = 1_000_000
    const timer = createTimerFromSpan(simmerSpan, { stepNumber: 2, spanIndex: 0, now })

    // Still running before endsAt: returns the exact same array reference
    const before = [timer]
    expect(tickTimers(before, now + 299_000)).toBe(before)

    // At endsAt: transitions to ringing
    const after = tickTimers(before, now + 300_000)
    expect(after[0].state).toBe('ringing')
    expect(after[0].endsAt).toBeNull()
    expect(after[0].finishedAt).toBe(now + 300_000)
    expect(formatRangeRingingNote(after[0])).toBe('Check now · up to 2 more min.')

    // If tab was backgrounded and returned 3 minutes after endsAt: "Done 3 min ago"
    expect(formatOverdueLabel(after[0], now + 300_000 + 3 * 60_000)).toBe('Done 3 min ago')
  })

  it('supports pause, resume, +1 min, dismiss, and restart', () => {
    const now = 1_000_000
    const timer = createTimerFromSpan(simmerSpan, { stepNumber: 2, spanIndex: 0, now })

    const paused = pauseTimer(timer, now + 120_000)
    expect(paused.state).toBe('paused')
    expect(getRemainingSeconds(paused, now + 500_000)).toBe(180)

    const resumed = resumeTimer(paused, now + 500_000)
    expect(resumed.state).toBe('running')
    expect(resumed.endsAt).toBe(now + 500_000 + 180_000)

    // Ringing +1 min starts it running for 60s
    const [ringing] = tickTimers([resumed], now + 700_000)
    const plusOne = addOneMinute(ringing, now + 700_000)
    expect(plusOne.state).toBe('running')
    expect(getRemainingSeconds(plusOne, now + 700_000)).toBe(60)

    const dismissed = dismissTimer(plusOne)
    expect(dismissed.state).toBe('done')

    const restarted = restartTimer(dismissed, now + 800_000)
    expect(restarted.state).toBe('running')
    expect(getRemainingSeconds(restarted, now + 800_000)).toBe(300)
  })

  it('formats countdowns as M:SS and H:MM:SS', () => {
    expect(formatCountdown(45)).toBe('0:45')
    expect(formatCountdown(1122)).toBe('18:42')
    expect(formatCountdown(3665)).toBe('1:01:05')
  })
})

