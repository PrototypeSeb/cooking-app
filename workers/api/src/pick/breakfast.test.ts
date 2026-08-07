import { describe, expect, it } from 'vitest'
import {
  autoFillBreakfasts,
  isNudgeDue,
  NUDGE_INTERVAL_DAYS,
  selectNudge,
  shouldPromoteToRotation,
  type NudgeContext,
  type SuggestionRecord,
} from './breakfast'
import type { Candidate } from './types'

const NOW = new Date('2026-08-07T12:00:00Z')

function breakfast(over: Partial<Candidate> = {}): Candidate {
  return {
    recipeId: 1,
    slug: 'b',
    title: 'B',
    mealType: 'Breakfast',
    cuisine: 'American',
    cookTimeMinutes: null,
    attributes: ['Fast'],
    equipment: [],
    isComponent: false,
    heroImageKey: null,
    lastPlannedAt: null,
    timesCooked: 0,
    ingredients: [],
    requiredComponents: [],
    ...over,
  }
}

function ctx(over: Partial<NudgeContext> = {}): NudgeContext {
  return { candidates: [], rotation: [], suggestions: [], alreadyPlanned: [], enabled: true, now: NOW, ...over }
}

describe('autoFillBreakfasts', () => {
  it('fills in rotation order', () => {
    const rotation = [
      { recipeId: 30, position: 2 },
      { recipeId: 10, position: 0 },
      { recipeId: 20, position: 1 },
    ]
    expect(autoFillBreakfasts(rotation, 3)).toEqual([10, 20, 30])
  })

  it('wraps when more breakfasts are needed than the rotation holds', () => {
    const rotation = [{ recipeId: 10, position: 0 }, { recipeId: 20, position: 1 }]
    expect(autoFillBreakfasts(rotation, 5)).toEqual([10, 20, 10, 20, 10])
  })

  it('advances by offset so consecutive weeks do not start on the same breakfast', () => {
    const rotation = [{ recipeId: 10, position: 0 }, { recipeId: 20, position: 1 }, { recipeId: 30, position: 2 }]
    expect(autoFillBreakfasts(rotation, 3, 1)).toEqual([20, 30, 10])
  })

  it('returns nothing for an empty rotation — a valid state, not an error', () => {
    expect(autoFillBreakfasts([], 3)).toEqual([])
  })
})

describe('nudge cadence — monthly, per the measured pool (see breakfast.ts header)', () => {
  it('is due when nothing has ever been suggested', () => {
    expect(isNudgeDue([], NOW)).toBe(true)
  })

  it('is not due a week after the last suggestion', () => {
    const suggestions: SuggestionRecord[] = [{ recipeId: 1, suggestedAt: '2026-07-31T12:00:00Z', outcome: 'dismissed' }]
    expect(isNudgeDue(suggestions, NOW)).toBe(false)
  })

  it('is due once the interval has elapsed', () => {
    const past = new Date(NOW.getTime() - NUDGE_INTERVAL_DAYS * 86_400_000).toISOString()
    expect(isNudgeDue([{ recipeId: 1, suggestedAt: past, outcome: 'dismissed' }], NOW)).toBe(true)
  })

  it('measures from the most recent suggestion, not the first', () => {
    const suggestions: SuggestionRecord[] = [
      { recipeId: 1, suggestedAt: '2026-01-01T12:00:00Z', outcome: 'dismissed' },
      { recipeId: 2, suggestedAt: '2026-08-01T12:00:00Z', outcome: 'dismissed' },
    ]
    expect(isNudgeDue(suggestions, NOW)).toBe(false)
  })
})

describe('selectNudge', () => {
  it('returns exactly one candidate, never a list (§6.4.1: "one suggestion, never a list")', () => {
    const result = selectNudge(ctx({ candidates: [breakfast({ recipeId: 1 }), breakfast({ recipeId: 2 })] }))
    expect(result?.recipeId).toBe(1)
  })

  it('respects the off switch', () => {
    expect(selectNudge(ctx({ candidates: [breakfast()], enabled: false }))).toBeNull()
  })

  it('stays silent between intervals', () => {
    const recent: SuggestionRecord[] = [{ recipeId: 9, suggestedAt: '2026-08-01T12:00:00Z', outcome: 'dismissed' }]
    expect(selectNudge(ctx({ candidates: [breakfast()], suggestions: recent }))).toBeNull()
  })

  it('only suggests low-effort breakfasts', () => {
    const slow = breakfast({ recipeId: 1, attributes: [], cookTimeMinutes: 45 })
    const fast = breakfast({ recipeId: 2, attributes: ['Fast'] })
    expect(selectNudge(ctx({ candidates: [slow, fast] }))?.recipeId).toBe(2)
  })

  it('never suggests an unmeasured recipe as low-effort', () => {
    const unmeasured = breakfast({ recipeId: 1, attributes: [], cookTimeMinutes: null })
    expect(selectNudge(ctx({ candidates: [unmeasured] }))).toBeNull()
  })

  it('only suggests breakfasts the household has never cooked', () => {
    const cooked = breakfast({ recipeId: 1, timesCooked: 3 })
    const never = breakfast({ recipeId: 2, timesCooked: 0 })
    expect(selectNudge(ctx({ candidates: [cooked, never] }))?.recipeId).toBe(2)
  })

  it('never suggests something already in the standing rotation', () => {
    const inRotation = breakfast({ recipeId: 1 })
    const outside = breakfast({ recipeId: 2 })
    const result = selectNudge(ctx({ candidates: [inRotation, outside], rotation: [{ recipeId: 1, position: 0 }] }))
    expect(result?.recipeId).toBe(2)
  })

  it('never suggests something already planned this week', () => {
    const result = selectNudge(ctx({ candidates: [breakfast({ recipeId: 1 }), breakfast({ recipeId: 2 })], alreadyPlanned: [1] }))
    expect(result?.recipeId).toBe(2)
  })

  it('never re-surfaces the same option twice in a row', () => {
    const old = new Date(NOW.getTime() - 60 * 86_400_000).toISOString()
    const result = selectNudge(
      ctx({
        candidates: [breakfast({ recipeId: 1 }), breakfast({ recipeId: 2 })],
        suggestions: [{ recipeId: 1, suggestedAt: old, outcome: 'dismissed' }],
      }),
    )
    expect(result?.recipeId).toBe(2)
  })

  it('prefers never-suggested recipes, then the least recently suggested', () => {
    const older = new Date(NOW.getTime() - 200 * 86_400_000).toISOString()
    const newer = new Date(NOW.getTime() - 100 * 86_400_000).toISOString()
    const result = selectNudge(
      ctx({
        candidates: [breakfast({ recipeId: 1 }), breakfast({ recipeId: 2 })],
        suggestions: [
          { recipeId: 2, suggestedAt: older, outcome: 'dismissed' },
          { recipeId: 1, suggestedAt: newer, outcome: 'dismissed' },
        ],
      }),
    )
    expect(result?.recipeId).toBe(2)
  })

  it('returns null when the pool is exhausted rather than repeating or relaxing a filter', () => {
    expect(selectNudge(ctx({ candidates: [] }))).toBeNull()
  })

  it('ignores non-breakfast recipes even when they are low-effort', () => {
    expect(selectNudge(ctx({ candidates: [breakfast({ recipeId: 1, mealType: 'Main' })] }))).toBeNull()
  })

  it('dismissing carries no penalty — the next interval still produces a suggestion', () => {
    const old = new Date(NOW.getTime() - 60 * 86_400_000).toISOString()
    const result = selectNudge(
      ctx({
        candidates: [breakfast({ recipeId: 1 })],
        suggestions: [{ recipeId: 2, suggestedAt: old, outcome: 'dismissed' }],
      }),
    )
    expect(result?.recipeId).toBe(1)
  })
})

describe('shouldPromoteToRotation (§6.4.1 — "the rotation grows by use, not by administration")', () => {
  const accepted: SuggestionRecord[] = [{ recipeId: 5, suggestedAt: '2026-06-01T12:00:00Z', outcome: 'accepted' }]

  it('promotes an accepted suggestion once it has been cooked twice', () => {
    expect(shouldPromoteToRotation(5, accepted, 2, [])).toBe(true)
  })

  it('does not promote after only one cook', () => {
    expect(shouldPromoteToRotation(5, accepted, 1, [])).toBe(false)
  })

  it('does not promote a recipe that was suggested but dismissed', () => {
    const dismissed: SuggestionRecord[] = [{ recipeId: 5, suggestedAt: '2026-06-01T12:00:00Z', outcome: 'dismissed' }]
    expect(shouldPromoteToRotation(5, dismissed, 5, [])).toBe(false)
  })

  it('does not promote a well-cooked recipe that was never suggested', () => {
    expect(shouldPromoteToRotation(99, accepted, 10, [])).toBe(false)
  })

  it('does not re-promote something already in the rotation', () => {
    expect(shouldPromoteToRotation(5, accepted, 4, [{ recipeId: 5, position: 0 }])).toBe(false)
  })
})
