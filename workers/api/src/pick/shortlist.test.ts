import { describe, expect, it } from 'vitest'
import { buildShortlist, type ShortlistRequest } from './shortlist'
import { DEFAULT_INPUTS, type Candidate } from './types'

const NOW = new Date('2026-08-07T12:00:00Z')

function candidate(over: Partial<Candidate> = {}): Candidate {
  return {
    recipeId: 1,
    slug: 'r',
    title: 'R',
    mealType: 'Main',
    cuisine: 'American',
    cookTimeMinutes: 25,
    attributes: [],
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

function request(over: Partial<ShortlistRequest> = {}): ShortlistRequest {
  return {
    candidates: [],
    rules: [],
    inputs: { ...DEFAULT_INPUTS, dinners: 4, lunches: 0, batchPrep: 0 },
    alreadyPlanned: [],
    locked: [],
    exclude: [],
    seed: 1,
    now: NOW,
    ...over,
  }
}

/** 20 dinner-eligible mains, alternating effort tiers. */
function library(): Candidate[] {
  return Array.from({ length: 20 }, (_, i) =>
    candidate({
      recipeId: i + 1,
      slug: `r-${i + 1}`,
      title: `Recipe ${i + 1}`,
      cookTimeMinutes: i % 3 === 0 ? 25 : i % 3 === 1 ? 45 : 90,
    }),
  )
}

describe('buildShortlist — the basics', () => {
  it('returns exactly the requested number of cards per slot', () => {
    const result = buildShortlist(request({ candidates: library() }))
    expect(result.cards).toHaveLength(4)
    expect(result.cards.every((c) => c.slot === 'dinner')).toBe(true)
    expect(result.shortfalls).toEqual([])
  })

  it('never returns the same recipe twice', () => {
    const result = buildShortlist(
      request({ candidates: library(), inputs: { ...DEFAULT_INPUTS, dinners: 6, lunches: 0, batchPrep: 0 } }),
    )
    const ids = result.cards.map((c) => c.candidate.recipeId)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('fills each slot from its own eligible pool', () => {
    const candidates = [
      ...library(),
      candidate({ recipeId: 101, isComponent: true, title: 'Barbacoa' }),
      candidate({ recipeId: 102, isComponent: true, title: 'Pickled Onions' }),
    ]
    const result = buildShortlist(
      request({ candidates, inputs: { ...DEFAULT_INPUTS, dinners: 2, lunches: 2, batchPrep: 1 } }),
    )
    expect(result.cards.filter((c) => c.slot === 'dinner')).toHaveLength(2)
    expect(result.cards.filter((c) => c.slot === 'lunch')).toHaveLength(2)
    const batch = result.cards.filter((c) => c.slot === 'batch_prep')
    expect(batch).toHaveLength(1)
    expect(batch[0].candidate.isComponent).toBe(true)
  })

  it('reports a shortfall rather than silently returning fewer cards with no explanation', () => {
    const result = buildShortlist({
      ...request({ candidates: [candidate({ recipeId: 1 })] }),
      inputs: { ...DEFAULT_INPUTS, dinners: 4, lunches: 0, batchPrep: 0 },
    })
    expect(result.cards).toHaveLength(1)
    expect(result.shortfalls).toEqual([{ slot: 'dinner', requested: 4, filled: 1, reason: 'pool_exhausted' }])
  })

  it('does not propose a recipe already in this week\'s pool', () => {
    const result = buildShortlist(request({ candidates: library(), alreadyPlanned: [1, 2, 3, 4, 5] }))
    for (const id of [1, 2, 3, 4, 5]) {
      expect(result.cards.map((c) => c.candidate.recipeId)).not.toContain(id)
    }
  })
})

describe('lock and reroll', () => {
  it('carries a locked card through unchanged and fills only the remainder', () => {
    const result = buildShortlist(request({ candidates: library(), locked: [{ slot: 'dinner', recipeId: 7 }] }))
    expect(result.cards).toHaveLength(4)
    const locked = result.cards.filter((c) => c.locked)
    expect(locked).toHaveLength(1)
    expect(locked[0].candidate.recipeId).toBe(7)
  })

  it('never re-picks a locked recipe into another position', () => {
    const result = buildShortlist(request({ candidates: library(), locked: [{ slot: 'dinner', recipeId: 7 }] }))
    expect(result.cards.filter((c) => c.candidate.recipeId === 7)).toHaveLength(1)
  })

  it('reroll — a new seed with the rejected card excluded returns something different, keeping the rest', () => {
    const first = buildShortlist(request({ candidates: library() }))
    const rejected = first.cards[1].candidate.recipeId
    const keep = first.cards.filter((_, i) => i !== 1).map((c) => ({ slot: 'dinner' as const, recipeId: c.candidate.recipeId }))

    const second = buildShortlist(request({ candidates: library(), seed: 2, locked: keep, exclude: [rejected] }))

    expect(second.cards).toHaveLength(4)
    expect(second.cards.map((c) => c.candidate.recipeId)).not.toContain(rejected)
    for (const k of keep) {
      expect(second.cards.map((c) => c.candidate.recipeId)).toContain(k.recipeId)
    }
  })

  it('is reproducible — the same request twice gives the same shortlist', () => {
    const a = buildShortlist(request({ candidates: library(), seed: 42 }))
    const b = buildShortlist(request({ candidates: library(), seed: 42 }))
    expect(a.cards.map((c) => c.candidate.recipeId)).toEqual(b.cards.map((c) => c.candidate.recipeId))
  })
})

describe('effort mix (§6.4 input 3)', () => {
  it('honors the requested low/project composition', () => {
    const result = buildShortlist(
      request({
        candidates: library(),
        inputs: { ...DEFAULT_INPUTS, dinners: 4, lunches: 0, batchPrep: 0, effortMix: { low: 2, project: 1 } },
      }),
    )
    expect(result.cards.filter((c) => c.effort === 'low')).toHaveLength(2)
    expect(result.cards.filter((c) => c.effort === 'project').length).toBeGreaterThanOrEqual(1)
    expect(result.cards).toHaveLength(4)
  })

  it('backfills from the general pool when a tier is too thin, rather than returning fewer cards', () => {
    // Only one project-tier recipe exists — close to the real library, which
    // has just 6 across all 232 recipes.
    const candidates = [
      ...Array.from({ length: 10 }, (_, i) => candidate({ recipeId: i + 1, cookTimeMinutes: 25 })),
      candidate({ recipeId: 99, cookTimeMinutes: 150 }),
    ]
    const result = buildShortlist(
      request({
        candidates,
        inputs: { ...DEFAULT_INPUTS, dinners: 4, lunches: 0, batchPrep: 0, effortMix: { low: 1, project: 3 } },
      }),
    )
    expect(result.cards).toHaveLength(4)
    expect(result.shortfalls).toEqual([])
    expect(result.cards.filter((c) => c.effort === 'project')).toHaveLength(1)
  })

  it('applies the mix to dinners only, leaving lunches ranked normally', () => {
    const result = buildShortlist(
      request({
        candidates: library(),
        inputs: { ...DEFAULT_INPUTS, dinners: 2, lunches: 2, batchPrep: 0, effortMix: { low: 2, project: 0 } },
      }),
    )
    expect(result.cards.filter((c) => c.slot === 'dinner').every((c) => c.effort === 'low')).toBe(true)
    expect(result.cards.filter((c) => c.slot === 'lunch')).toHaveLength(2)
  })
})

describe('surprise me (§6.4 — "pure randomizer, no inputs")', () => {
  it('ignores cuisine preferences that would otherwise dominate', () => {
    const candidates = [
      ...Array.from({ length: 12 }, (_, i) => candidate({ recipeId: i + 1, cuisine: 'American' })),
      candidate({ recipeId: 99, cuisine: 'Korean' }),
    ]
    const base = { candidates, inputs: { ...DEFAULT_INPUTS, dinners: 1, lunches: 0, batchPrep: 0, cuisines: ['Korean'] } }

    // Ranked, the single Korean recipe wins every time on the cuisine weight.
    expect(buildShortlist(request(base)).cards[0].candidate.recipeId).toBe(99)

    // Surprised, it is just one of thirteen.
    const seen = new Set<number>()
    for (let seed = 0; seed < 30; seed++) {
      seen.add(buildShortlist(request({ ...base, seed, surprise: true })).cards[0].candidate.recipeId)
    }
    expect(seen.size).toBeGreaterThan(1)
  })

  it('still honors how many cards were asked for', () => {
    const result = buildShortlist(
      request({ candidates: library(), inputs: { ...DEFAULT_INPUTS, dinners: 3, lunches: 0, batchPrep: 0 }, surprise: true }),
    )
    expect(result.cards).toHaveLength(3)
  })

  it('still honors slot eligibility', () => {
    const candidates = [candidate({ recipeId: 1, mealType: 'Breakfast' }), candidate({ recipeId: 2, mealType: 'Main' })]
    const result = buildShortlist(
      request({ candidates, inputs: { ...DEFAULT_INPUTS, dinners: 2, lunches: 0, batchPrep: 0 }, surprise: true }),
    )
    expect(result.cards.map((c) => c.candidate.recipeId)).toEqual([2])
  })
})
