import { describe, expect, it } from 'vitest'
import type { DietaryRule } from '../grocery/rules'
import {
  eligibleCandidates,
  isNeverRecommend,
  isSlotEligible,
  rejectionReason,
  violatesSoloLunchOnly,
  type EligibilityContext,
} from './constraints'
import { buildShortlist } from './shortlist'
import { DEFAULT_INPUTS, type Candidate } from './types'

function candidate(over: Partial<Candidate> = {}): Candidate {
  return {
    recipeId: 1,
    slug: 'test-recipe',
    title: 'Test Recipe',
    mealType: 'Main',
    cuisine: 'American',
    cookTimeMinutes: 25,
    attributes: [],
    equipment: [],
    isComponent: false,
    heroImageKey: null,
    lastPlannedAt: null,
    timesCooked: 0,
    ingredients: [{ id: 100, containsAllergens: [] }],
    requiredComponents: [],
    ...over,
  }
}

function ctx(over: Partial<EligibilityContext> = {}): EligibilityContext {
  return { rules: [], slot: 'dinner', avoid: [], alreadyPlanned: [], exclude: [], maxCookTime: null, ...over }
}

// The rule migration 0004 seeds. Scope-matched, no ingredient_id — it fires
// against any ingredient ever tagged with the peanuts allergen, which is
// what lets D6 be enforced before such an ingredient exists in the library.
const PEANUT_BAN: DietaryRule = { ruleType: 'never_recommend', ingredientId: null, scope: 'peanuts' }
const PORK_RULE: DietaryRule = { ruleType: 'solo_lunch_only', ingredientId: 55, scope: null }

describe('D6 — no peanuts, ever', () => {
  const peanutty = candidate({
    recipeId: 9,
    title: 'Satay Noodles',
    ingredients: [
      { id: 100, containsAllergens: [] },
      { id: 101, containsAllergens: ['peanuts'] },
    ],
  })

  it('rejects a recipe carrying a peanut ingredient', () => {
    expect(isNeverRecommend(peanutty, [PEANUT_BAN])).toBe(true)
    expect(rejectionReason(peanutty, ctx({ rules: [PEANUT_BAN] }))).toBe('never_recommend')
  })

  it('rejects it in every slot, not just dinner — snack included', () => {
    for (const slot of ['breakfast', 'lunch', 'dinner', 'batch_prep', 'snack'] as const) {
      expect(rejectionReason(peanutty, ctx({ rules: [PEANUT_BAN], slot }))).toBe('never_recommend')
    }
  })

  it('keeps it out of eligibleCandidates entirely, so nothing downstream can score it', () => {
    const safe = candidate({ recipeId: 1 })
    const eligible = eligibleCandidates([safe, peanutty], ctx({ rules: [PEANUT_BAN] }))
    expect(eligible.map((c) => c.recipeId)).toEqual([1])
  })

  /**
   * The regression test this module exists for. A ban implemented as a
   * large negative weight would be *outvoted* by a candidate strong enough
   * on every other term — so this builds exactly that candidate (perfect
   * cuisine match, maximum use-up overlap, never planned, components in
   * stock) and asserts it still never appears.
   */
  it('cannot be outranked, no matter how strongly the recipe scores otherwise', () => {
    const irresistible = candidate({
      recipeId: 9,
      title: 'Peanut Everything',
      cuisine: 'Thai',
      ingredients: [
        { id: 200, containsAllergens: ['peanuts'] },
        { id: 201, containsAllergens: [] },
        { id: 202, containsAllergens: [] },
        { id: 203, containsAllergens: [] },
      ],
      requiredComponents: [{ recipeId: 77, inStock: true }],
    })
    const dull = candidate({ recipeId: 1, cuisine: 'American', ingredients: [{ id: 999, containsAllergens: [] }] })

    const result = buildShortlist({
      candidates: [irresistible, dull],
      rules: [PEANUT_BAN],
      inputs: { ...DEFAULT_INPUTS, dinners: 2, lunches: 0, batchPrep: 0, cuisines: ['Thai'], useUp: [201, 202, 203] },
      alreadyPlanned: [],
      locked: [],
      exclude: [],
      seed: 1,
      now: new Date('2026-08-07T12:00:00Z'),
    })

    expect(result.cards.map((c) => c.candidate.recipeId)).not.toContain(9)
  })

  /**
   * §6.4's randomizer is the likeliest place a hard rule quietly stops
   * being enforced, since "no inputs" reads like "no constraints".
   */
  it('is still enforced by surprise-me, which takes no inputs', () => {
    const peanutOnly = candidate({ recipeId: 9, ingredients: [{ id: 200, containsAllergens: ['peanuts'] }] })
    for (let seed = 0; seed < 25; seed++) {
      const result = buildShortlist({
        candidates: [peanutOnly],
        rules: [PEANUT_BAN],
        inputs: { ...DEFAULT_INPUTS, dinners: 1, lunches: 0, batchPrep: 0 },
        alreadyPlanned: [],
        locked: [],
        exclude: [],
        seed,
        now: new Date('2026-08-07T12:00:00Z'),
        surprise: true,
      })
      expect(result.cards).toHaveLength(0)
    }
  })

  it('allows a recipe carrying a different allergen — the ban is scoped, not blanket', () => {
    const shellfish = candidate({ ingredients: [{ id: 101, containsAllergens: ['shellfish'] }] })
    expect(isNeverRecommend(shellfish, [PEANUT_BAN])).toBe(false)
  })

  it('also fires on a direct ingredient_id ban, for a future named peanut ingredient', () => {
    const namedBan: DietaryRule = { ruleType: 'never_recommend', ingredientId: 101, scope: null }
    const withNamed = candidate({ ingredients: [{ id: 101, containsAllergens: [] }] })
    expect(isNeverRecommend(withNamed, [namedBan])).toBe(true)
  })
})

describe('D6 — pork only in lunch slots', () => {
  const porky = candidate({ recipeId: 5, title: 'Pork Bowl', ingredients: [{ id: 55, containsAllergens: [] }] })

  it('is recommendable for lunch', () => {
    expect(violatesSoloLunchOnly(porky, [PORK_RULE], 'lunch')).toBe(false)
    expect(rejectionReason(porky, ctx({ rules: [PORK_RULE], slot: 'lunch' }))).toBeNull()
  })

  it('is not recommendable for dinner', () => {
    expect(violatesSoloLunchOnly(porky, [PORK_RULE], 'dinner')).toBe(true)
    expect(rejectionReason(porky, ctx({ rules: [PORK_RULE], slot: 'dinner' }))).toBe('solo_lunch_only')
  })

  it('never reaches a dinner shortlist even when it is the only candidate', () => {
    const result = buildShortlist({
      candidates: [porky],
      rules: [PORK_RULE],
      inputs: { ...DEFAULT_INPUTS, dinners: 3, lunches: 0, batchPrep: 0 },
      alreadyPlanned: [],
      locked: [],
      exclude: [],
      seed: 1,
      now: new Date('2026-08-07T12:00:00Z'),
    })
    expect(result.cards).toHaveLength(0)
    expect(result.shortfalls).toEqual([{ slot: 'dinner', requested: 3, filled: 0, reason: 'pool_exhausted' }])
  })

  it('does reach a lunch shortlist', () => {
    const result = buildShortlist({
      candidates: [porky],
      rules: [PORK_RULE],
      inputs: { ...DEFAULT_INPUTS, dinners: 0, lunches: 1, batchPrep: 0 },
      alreadyPlanned: [],
      locked: [],
      exclude: [],
      seed: 1,
      now: new Date('2026-08-07T12:00:00Z'),
    })
    expect(result.cards.map((c) => c.candidate.recipeId)).toEqual([5])
  })
})

describe('slot eligibility', () => {
  it('keeps breakfast recipes out of dinner and lunch (§6.4: "a breakfast never gets recommended for Thursday dinner")', () => {
    const breakfast = candidate({ mealType: 'Breakfast' })
    expect(isSlotEligible(breakfast, 'breakfast')).toBe(true)
    expect(isSlotEligible(breakfast, 'dinner')).toBe(false)
    expect(isSlotEligible(breakfast, 'lunch')).toBe(false)
  })

  it('routes components to batch_prep and nowhere else', () => {
    const component = candidate({ isComponent: true, mealType: 'Main' })
    expect(isSlotEligible(component, 'batch_prep')).toBe(true)
    expect(isSlotEligible(component, 'dinner')).toBe(false)
  })

  it('does not recommend a non-component into batch_prep', () => {
    expect(isSlotEligible(candidate({ mealType: 'Main' }), 'batch_prep')).toBe(false)
  })

  it('never recommends Sides or Desserts as meals — but they ARE recommendable for snack', () => {
    for (const mealType of ['Side', 'Dessert']) {
      const c = candidate({ mealType })
      expect(isSlotEligible(c, 'dinner')).toBe(false)
      expect(isSlotEligible(c, 'lunch')).toBe(false)
      expect(isSlotEligible(c, 'snack')).toBe(true)
    }
  })

  it('routes a real Snack meal_type to the snack slot and nowhere else', () => {
    const snack = candidate({ mealType: 'Snack' })
    expect(isSlotEligible(snack, 'snack')).toBe(true)
    expect(isSlotEligible(snack, 'dinner')).toBe(false)
    expect(isSlotEligible(snack, 'lunch')).toBe(false)
    expect(isSlotEligible(snack, 'breakfast')).toBe(false)
  })

  it('never recommends the one null-meal_type row', () => {
    const unslottable = candidate({ mealType: null })
    for (const slot of ['breakfast', 'lunch', 'dinner', 'snack'] as const) {
      expect(isSlotEligible(unslottable, slot)).toBe(false)
    }
  })
})

describe('the remaining exclusions', () => {
  it('never proposes what is already in this week\'s pool', () => {
    expect(rejectionReason(candidate({ recipeId: 3 }), ctx({ alreadyPlanned: [3] }))).toBe('already_planned')
  })

  it('honors an explicit exclude (a rerolled-away card)', () => {
    expect(rejectionReason(candidate({ recipeId: 3 }), ctx({ exclude: [3] }))).toBe('excluded')
  })

  it('excludes recipes containing an avoided ingredient', () => {
    const c = candidate({ ingredients: [{ id: 7, containsAllergens: [] }] })
    expect(rejectionReason(c, ctx({ avoid: [7] }))).toBe('avoided')
  })

  it('checks never_recommend before anything else, so the reason is never masked', () => {
    const both = candidate({ recipeId: 3, ingredients: [{ id: 101, containsAllergens: ['peanuts'] }] })
    expect(rejectionReason(both, ctx({ rules: [PEANUT_BAN], alreadyPlanned: [3], avoid: [101] }))).toBe('never_recommend')
  })
})

/**
 * The cook-time ceiling behind the Blend pick board's TIME chips. It lives
 * in this file because it is a FILTER — something that must not appear at
 * all — rather than a scoring preference a strong enough candidate could
 * outvote. It is emphatically NOT a dietary rule, and the tests below pin
 * that distinction down from both sides.
 */
describe('maxCookTime — the cook-time ceiling', () => {
  it('keeps a candidate at exactly the ceiling', () => {
    expect(rejectionReason(candidate({ cookTimeMinutes: 45 }), ctx({ maxCookTime: 45 }))).toBeNull()
  })

  it('rejects a candidate over the ceiling', () => {
    expect(rejectionReason(candidate({ cookTimeMinutes: 90 }), ctx({ maxCookTime: 45 }))).toBe('too_long')
  })

  it('KEEPS a candidate with no recorded cook time, rather than guessing it is slow', () => {
    // §9.3 left cook times as four migrated buckets plus null. A null is
    // missing data about a real recipe, not evidence that it takes hours —
    // hiding those would silently shrink the library behind the user's
    // back. Mirrors `effortTier`'s treatment of the same null.
    expect(rejectionReason(candidate({ cookTimeMinutes: null }), ctx({ maxCookTime: 30 }))).toBeNull()
  })

  it('filters nothing when no ceiling is set', () => {
    expect(rejectionReason(candidate({ cookTimeMinutes: 150 }), ctx({ maxCookTime: null }))).toBeNull()
  })

  it('narrows a candidate set rather than reordering it', () => {
    const quick = candidate({ recipeId: 1, cookTimeMinutes: 25 })
    const slow = candidate({ recipeId: 2, cookTimeMinutes: 150 })
    const unknown = candidate({ recipeId: 3, cookTimeMinutes: null })

    const eligible = eligibleCandidates([quick, slow, unknown], ctx({ maxCookTime: 30 }))

    expect(eligible.map((c) => c.recipeId)).toEqual([1, 3])
  })

  it('never overrides a dietary rule — a quick peanut recipe is still refused', () => {
    // The ceiling is a preference; the peanut ban is a constraint. A
    // candidate that satisfies the preference must not thereby escape the
    // constraint, and `never_recommend` is still the reported reason.
    const quickAndPeanutty = candidate({ cookTimeMinutes: 10, ingredients: [{ id: 101, containsAllergens: ['peanuts'] }] })
    expect(rejectionReason(quickAndPeanutty, ctx({ rules: [PEANUT_BAN], maxCookTime: 30 }))).toBe('never_recommend')
  })
})

describe('mealTypes — dish-style filter', () => {
  it('filters non-component slots to selected dish styles', () => {
    const soup = candidate({ recipeId: 1, mealType: 'Soup' })
    const pasta = candidate({ recipeId: 2, mealType: 'Pasta/Noodle' })
    const sandwich = candidate({ recipeId: 3, mealType: 'Sandwich/Wrap' })
    const eligible = eligibleCandidates([soup, pasta, sandwich], ctx({ slot: 'dinner', mealTypes: ['Soup', 'Pasta/Noodle'] }))
    expect(eligible.map((c) => c.recipeId)).toEqual([1, 2])
  })

  it('does not filter batch_prep components by dish style', () => {
    const comp = candidate({ recipeId: 10, isComponent: true, mealType: 'Side' })
    expect(rejectionReason(comp, ctx({ slot: 'batch_prep', mealTypes: ['Soup'] }))).toBeNull()
  })

  it('keeps dietary hard rules higher priority than mealTypes', () => {
    const peanutSoup = candidate({ recipeId: 9, mealType: 'Soup', ingredients: [{ id: 101, containsAllergens: ['peanuts'] }] })
    expect(rejectionReason(peanutSoup, ctx({ rules: [PEANUT_BAN], mealTypes: ['Soup'] }))).toBe('never_recommend')
  })

  it('drops mealTypes under surprise-me while keeping hard rules enforced', () => {
    const main = candidate({ recipeId: 1, mealType: 'Main' })
    const peanutSoup = candidate({ recipeId: 9, mealType: 'Soup', ingredients: [{ id: 101, containsAllergens: ['peanuts'] }] })
    const result = buildShortlist({
      candidates: [main, peanutSoup],
      rules: [PEANUT_BAN],
      inputs: { ...DEFAULT_INPUTS, dinners: 1, lunches: 0, batchPrep: 0, mealTypes: ['Soup'] },
      alreadyPlanned: [],
      locked: [],
      exclude: [],
      seed: 1,
      now: new Date('2026-08-07T12:00:00Z'),
      surprise: true,
    })
    expect(result.cards.map((c) => c.candidate.recipeId)).toEqual([1])
  })
})
