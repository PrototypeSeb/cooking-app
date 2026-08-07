import { describe, expect, it } from 'vitest'
import type { DietaryRule } from '../grocery/rules'
import { jitter, rankCandidates, scoreCandidate, stalenessScore, WEIGHTS } from './score'
import { DEFAULT_INPUTS, effortTier, type Candidate } from './types'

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

describe('effortTier — three tiers, because the data only supports three', () => {
  it('treats the `Fast` attribute as low-effort regardless of the bucket midpoint', () => {
    expect(effortTier({ attributes: ['Fast'], cookTimeMinutes: 45 })).toBe('low')
  })

  it('maps the four real bucket midpoints in the library', () => {
    expect(effortTier({ attributes: [], cookTimeMinutes: 25 })).toBe('low')
    expect(effortTier({ attributes: [], cookTimeMinutes: 45 })).toBe('medium')
    expect(effortTier({ attributes: [], cookTimeMinutes: 90 })).toBe('project')
    expect(effortTier({ attributes: [], cookTimeMinutes: 150 })).toBe('project')
  })

  it('does NOT call an unknown cook time low-effort', () => {
    // The §6.4.1 nudge filters on this — an unmeasured recipe must never be
    // recommended as a quick breakfast on the strength of a missing value.
    expect(effortTier({ attributes: [], cookTimeMinutes: null })).toBe('medium')
  })
})

describe('stalenessScore', () => {
  it('scores a never-planned recipe as maximally stale', () => {
    expect(stalenessScore(null, NOW)).toBe(1)
  })

  it('scores a just-planned recipe at zero', () => {
    expect(stalenessScore('2026-08-07T12:00:00Z', NOW)).toBe(0)
  })

  it('scales linearly and saturates at the cap', () => {
    expect(stalenessScore('2026-07-08T12:00:00Z', NOW)).toBeCloseTo(30 / 90, 5)
    expect(stalenessScore('2025-01-01T00:00:00Z', NOW)).toBe(1)
  })

  it('treats an unparseable timestamp as never planned rather than throwing', () => {
    expect(stalenessScore('not a date', NOW)).toBe(1)
  })
})

describe('scoreCandidate', () => {
  it('scores a cuisine match', () => {
    const { breakdown } = scoreCandidate(candidate({ cuisine: 'Korean' }), { ...DEFAULT_INPUTS, cuisines: ['Korean'] }, [], NOW, 1)
    expect(breakdown.cuisine).toBe(WEIGHTS.cuisineMatch)
  })

  it('treats an empty cuisine selection as neutral, not exclusionary', () => {
    // Every §6.4 input is skippable; skipping must never penalize.
    const { breakdown } = scoreCandidate(candidate({ cuisine: 'Korean' }), DEFAULT_INPUTS, [], NOW, 1)
    expect(breakdown.cuisine).toBeUndefined()
  })

  it('caps use-up overlap so an ingredient-heavy recipe cannot win on volume', () => {
    const many = candidate({ ingredients: [1, 2, 3, 4, 5, 6].map((id) => ({ id, containsAllergens: [] })) })
    const { breakdown } = scoreCandidate(many, { ...DEFAULT_INPUTS, useUp: [1, 2, 3, 4, 5, 6] }, [], NOW, 1)
    expect(breakdown.useUp).toBe(WEIGHTS.useUpCap)
  })

  it('scores use-up and on-special ingredients identically', () => {
    const c = candidate({ ingredients: [{ id: 1, containsAllergens: [] }] })
    const a = scoreCandidate(c, { ...DEFAULT_INPUTS, useUp: [1] }, [], NOW, 1)
    const b = scoreCandidate(c, { ...DEFAULT_INPUTS, onSpecial: [1] }, [], NOW, 1)
    expect(a.breakdown.useUp).toBe(b.breakdown.useUp)
  })

  it('awards the D4 component-in-stock bonus only when every required component is stocked', () => {
    const all = candidate({ requiredComponents: [{ recipeId: 7, inStock: true }, { recipeId: 8, inStock: true }] })
    const some = candidate({ requiredComponents: [{ recipeId: 7, inStock: true }, { recipeId: 8, inStock: false }] })
    expect(scoreCandidate(all, DEFAULT_INPUTS, [], NOW, 1).breakdown.componentInStock).toBe(WEIGHTS.componentInStock)
    expect(scoreCandidate(some, DEFAULT_INPUTS, [], NOW, 1).breakdown.componentInStock).toBeUndefined()
  })

  it('de-weights a `minimize` ingredient without banning it', () => {
    const rules: DietaryRule[] = [{ ruleType: 'minimize', ingredientId: 42, scope: null }]
    const shrimpy = candidate({ ingredients: [{ id: 42, containsAllergens: [] }] })
    const { breakdown, score } = scoreCandidate(shrimpy, DEFAULT_INPUTS, rules, NOW, 1)
    expect(breakdown.minimize).toBe(WEIGHTS.minimize)
    // Still a real score, not a rejection — a strong enough candidate can overcome it.
    expect(Number.isFinite(score)).toBe(true)
  })

  it('lets a strong shrimp recipe still outrank a weak non-shrimp one', () => {
    const rules: DietaryRule[] = [{ ruleType: 'minimize', ingredientId: 42, scope: null }]
    const strongShrimp = candidate({
      recipeId: 1,
      cuisine: 'Japanese',
      ingredients: [{ id: 42, containsAllergens: [] }, { id: 43, containsAllergens: [] }, { id: 44, containsAllergens: [] }],
      requiredComponents: [{ recipeId: 9, inStock: true }],
      lastPlannedAt: null,
    })
    const weakOther = candidate({ recipeId: 2, cuisine: 'American', lastPlannedAt: '2026-08-07T12:00:00Z' })
    const ranked = rankCandidates([weakOther, strongShrimp], { ...DEFAULT_INPUTS, cuisines: ['Japanese'], useUp: [43, 44] }, rules, NOW, 1)
    expect(ranked[0].candidate.recipeId).toBe(1)
  })
})

describe('jitter — the cold-start tiebreak', () => {
  it('is deterministic for a given seed', () => {
    expect(jitter(7, 42)).toBe(jitter(7, 42))
  })

  it('differs across seeds for the same recipe', () => {
    expect(jitter(1, 42)).not.toBe(jitter(2, 42))
  })

  it('stays in [0, 1)', () => {
    for (let i = 0; i < 500; i++) {
      const v = jitter(i, i * 13)
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
  })

  /**
   * The reason this exists. Today `last_planned_at` is NULL for all 232
   * recipes, so every candidate scores identically and a plain stable sort
   * would return the same cards forever — making "reroll" a no-op.
   */
  it('produces different orderings across seeds when every candidate ties', () => {
    const tied = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => candidate({ recipeId: id }))
    const orderings = new Set<string>()
    for (let seed = 0; seed < 10; seed++) {
      orderings.add(rankCandidates(tied, DEFAULT_INPUTS, [], NOW, seed).map((s) => s.candidate.recipeId).join(','))
    }
    expect(orderings.size).toBeGreaterThan(1)
  })

  it('produces an identical ordering for a repeated seed', () => {
    const tied = [1, 2, 3, 4, 5].map((id) => candidate({ recipeId: id }))
    const a = rankCandidates(tied, DEFAULT_INPUTS, [], NOW, 3).map((s) => s.candidate.recipeId)
    const b = rankCandidates(tied, DEFAULT_INPUTS, [], NOW, 3).map((s) => s.candidate.recipeId)
    expect(a).toEqual(b)
  })
})
