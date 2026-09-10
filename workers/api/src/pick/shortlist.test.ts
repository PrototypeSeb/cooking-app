import { describe, expect, it } from 'vitest'
import type { DietaryRule, RuleIngredient } from '../grocery/rules'
import { buildShortlist, MAX_DINNERS_PER_CUISINE, type ShortlistRequest } from './shortlist'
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

function ingredient(id: number, containsAllergens: string[] = []): RuleIngredient {
  return { id, containsAllergens }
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

describe('Session 9 — breakfast and snack slots', () => {
  it('fills a breakfast slot from Breakfast-typed candidates', () => {
    const candidates = [
      ...library(),
      candidate({ recipeId: 201, mealType: 'Breakfast', title: 'Oatmeal' }),
      candidate({ recipeId: 202, mealType: 'Breakfast', title: 'Pancakes' }),
    ]
    const result = buildShortlist(
      request({ candidates, inputs: { ...DEFAULT_INPUTS, dinners: 0, lunches: 0, batchPrep: 0, breakfasts: 2 } }),
    )
    const breakfastCards = result.cards.filter((c) => c.slot === 'breakfast')
    expect(breakfastCards).toHaveLength(2)
    expect(breakfastCards.every((c) => c.candidate.mealType === 'Breakfast')).toBe(true)
  })

  it('fills a snack slot from Snack/Dessert/Side-typed candidates', () => {
    const candidates = [
      ...library(),
      candidate({ recipeId: 301, mealType: 'Snack', title: 'Hummus and Crackers' }),
      candidate({ recipeId: 302, mealType: 'Dessert', title: 'Leftover Pie' }),
      candidate({ recipeId: 303, mealType: 'Side', title: 'Garlic Bread' }),
    ]
    const result = buildShortlist(
      request({ candidates, inputs: { ...DEFAULT_INPUTS, dinners: 0, lunches: 0, batchPrep: 0, snacks: 3 } }),
    )
    const snackCards = result.cards.filter((c) => c.slot === 'snack')
    expect(snackCards.map((c) => c.candidate.recipeId).sort()).toEqual([301, 302, 303])
  })

  it('defaults to zero for both — an ordinary dinner-only request produces no breakfast/snack cards', () => {
    const result = buildShortlist(request({ candidates: library() }))
    expect(result.cards.some((c) => c.slot === 'breakfast' || c.slot === 'snack')).toBe(false)
  })

  it('excluding the standing rotation keeps breakfast suggestions from repeating it (routes/pick.ts composes this via `exclude`)', () => {
    const candidates = [
      candidate({ recipeId: 401, mealType: 'Breakfast', title: 'Rotation Regular' }),
      candidate({ recipeId: 402, mealType: 'Breakfast', title: 'Something New' }),
    ]
    const result = buildShortlist(
      request({
        candidates,
        inputs: { ...DEFAULT_INPUTS, dinners: 0, lunches: 0, batchPrep: 0, breakfasts: 2 },
        exclude: [401],
      }),
    )
    const ids = result.cards.filter((c) => c.slot === 'breakfast').map((c) => c.candidate.recipeId)
    expect(ids).not.toContain(401)
    expect(ids).toEqual([402])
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

  it('ignores a cook-time ceiling, which is an input like any other', () => {
    // §6.4 calls surprise-me a "pure randomizer, NO INPUTS". `maxCookTime`
    // is a preference the household expressed, so it goes with `avoid` and
    // the cuisine list rather than with the dietary rules, which stay.
    const candidates = [candidate({ recipeId: 1, cookTimeMinutes: 150 }), candidate({ recipeId: 2, cookTimeMinutes: 150 })]
    const inputs = { ...DEFAULT_INPUTS, dinners: 2, lunches: 0, batchPrep: 0, maxCookTime: 30 }

    // Ranked, the ceiling empties the board.
    expect(buildShortlist(request({ candidates, inputs })).cards).toHaveLength(0)

    // Surprised, the ceiling is not consulted at all.
    expect(buildShortlist(request({ candidates, inputs, surprise: true })).cards).toHaveLength(2)
  })
})

describe('cook-time ceiling (the Blend pick board\'s TIME chips)', () => {
  it('drops candidates over the ceiling before any scoring runs', () => {
    const candidates = [
      candidate({ recipeId: 1, cookTimeMinutes: 25 }),
      candidate({ recipeId: 2, cookTimeMinutes: 45 }),
      candidate({ recipeId: 3, cookTimeMinutes: 150 }),
    ]
    const result = buildShortlist(
      request({ candidates, inputs: { ...DEFAULT_INPUTS, dinners: 3, lunches: 0, batchPrep: 0, maxCookTime: 45 } }),
    )
    expect(result.cards.map((c) => c.candidate.recipeId).sort()).toEqual([1, 2])
  })

  it('reports a shortfall rather than quietly topping up with over-length recipes', () => {
    // The honest failure mode: a ceiling that can't be filled says so, so
    // the screen can tell the user to loosen a filter. Silently ignoring
    // the ceiling to hit the requested count would be the bad version.
    const candidates = [candidate({ recipeId: 1, cookTimeMinutes: 25 }), candidate({ recipeId: 2, cookTimeMinutes: 150 })]
    const result = buildShortlist(
      request({ candidates, inputs: { ...DEFAULT_INPUTS, dinners: 2, lunches: 0, batchPrep: 0, maxCookTime: 30 } }),
    )
    expect(result.cards).toHaveLength(1)
    expect(result.shortfalls).toEqual([expect.objectContaining({ slot: 'dinner', requested: 2, filled: 1 })])
  })
})

describe('cuisine cap (Change 1 — max dinners per cuisine)', () => {
  /**
   * 12 Greek dinners + 20 more spread across 4 other cuisines (5 each), all
   * otherwise identical. The cap (3) applies per cuisine, so with only 2
   * cuisines in the pool a 9-dinner request could never be filled without
   * relaxing it (max 3+3=6) — that's a different scenario, covered by its
   * own test below. This library has enough cuisine diversity that a
   * 9-dinner ask can be filled while respecting the cap for every cuisine,
   * which is what most of these tests want to isolate.
   */
  function cuisineLibrary(): Candidate[] {
    const fillerCuisines = ['American', 'Mexican', 'Italian', 'Thai']
    return [
      ...Array.from({ length: 12 }, (_, i) => candidate({ recipeId: i + 1, cuisine: 'Greek' })),
      ...fillerCuisines.flatMap((cuisine, ci) =>
        Array.from({ length: 5 }, (_, i) => candidate({ recipeId: 100 + ci * 10 + i, cuisine })),
      ),
    ]
  }

  it('caps a single-cuisine chip at MAX_DINNERS_PER_CUISINE instead of returning nine of one cuisine (the reported bug)', () => {
    const result = buildShortlist(
      request({
        candidates: cuisineLibrary(),
        inputs: { ...DEFAULT_INPUTS, dinners: 9, lunches: 0, batchPrep: 0, cuisines: ['Greek'] },
      }),
    )
    expect(result.cards).toHaveLength(9)
    expect(result.shortfalls).toEqual([])
    const greek = result.cards.filter((c) => c.candidate.cuisine === 'Greek')
    expect(greek.length).toBeLessThanOrEqual(MAX_DINNERS_PER_CUISINE)
  })

  it('applies even with no cuisine chip selected at all', () => {
    const result = buildShortlist(request({ candidates: cuisineLibrary(), inputs: { ...DEFAULT_INPUTS, dinners: 9, lunches: 0, batchPrep: 0 } }))
    const greek = result.cards.filter((c) => c.candidate.cuisine === 'Greek')
    expect(greek.length).toBeLessThanOrEqual(MAX_DINNERS_PER_CUISINE)
  })

  it('does not apply to lunches', () => {
    const candidates = Array.from({ length: 6 }, (_, i) => candidate({ recipeId: i + 1, cuisine: 'Greek', mealType: 'Main' }))
    const result = buildShortlist(
      request({ candidates, inputs: { ...DEFAULT_INPUTS, dinners: 0, lunches: 5, batchPrep: 0 } }),
    )
    expect(result.cards.filter((c) => c.slot === 'lunch')).toHaveLength(5)
    expect(result.cards.every((c) => c.candidate.cuisine === 'Greek')).toBe(true)
  })

  it('does not apply to batch prep', () => {
    const candidates = Array.from({ length: 6 }, (_, i) =>
      candidate({ recipeId: i + 1, cuisine: 'Greek', isComponent: true }),
    )
    const result = buildShortlist(
      request({ candidates, inputs: { ...DEFAULT_INPUTS, dinners: 0, lunches: 0, batchPrep: 5 } }),
    )
    expect(result.cards.filter((c) => c.slot === 'batch_prep')).toHaveLength(5)
    expect(result.cards.every((c) => c.candidate.cuisine === 'Greek')).toBe(true)
  })

  it('exempts cuisine: null candidates from the cap', () => {
    const candidates = Array.from({ length: 10 }, (_, i) => candidate({ recipeId: i + 1, cuisine: null }))
    const result = buildShortlist(
      request({ candidates, inputs: { ...DEFAULT_INPUTS, dinners: 5, lunches: 0, batchPrep: 0 } }),
    )
    expect(result.cards).toHaveLength(5)
    expect(result.shortfalls).toEqual([])
  })

  it('preserves every locked card even when locks alone exceed the cap', () => {
    const candidates = cuisineLibrary()
    const locked = [1, 2, 3, 4].map((recipeId) => ({ slot: 'dinner' as const, recipeId }))
    const result = buildShortlist(
      request({ candidates, inputs: { ...DEFAULT_INPUTS, dinners: 4, lunches: 0, batchPrep: 0 }, locked }),
    )
    const lockedCards = result.cards.filter((c) => c.locked)
    expect(lockedCards).toHaveLength(4)
    expect(lockedCards.map((c) => c.candidate.recipeId).sort()).toEqual([1, 2, 3, 4])
    expect(lockedCards.every((c) => c.candidate.cuisine === 'Greek')).toBe(true)
  })

  it('relaxes the cap as a last resort rather than reporting a shortfall when the pool cannot fill the slot otherwise', () => {
    // Only one cuisine exists in the whole pool — the cap alone would allow
    // just 3 of 5 requested dinners; relaxation must still fill all 5.
    const candidates = Array.from({ length: 5 }, (_, i) => candidate({ recipeId: i + 1, cuisine: 'Greek' }))
    const result = buildShortlist(
      request({ candidates, inputs: { ...DEFAULT_INPUTS, dinners: 5, lunches: 0, batchPrep: 0 } }),
    )
    expect(result.cards).toHaveLength(5)
    expect(result.shortfalls).toEqual([])
  })

  it('caps within the effort-mix tiered path too, not only the backfill path', () => {
    // 12 Greek + 20 more spread across 4 other cuisines, alternating effort
    // tiers so both `low` and `project` tiers are cuisine-mixed and there's
    // enough non-Greek headroom under the cap to fill 9 dinners.
    const fillerCuisines = ['American', 'Mexican', 'Italian', 'Thai']
    const candidates = [
      ...Array.from({ length: 12 }, (_, i) =>
        candidate({ recipeId: i + 1, cuisine: 'Greek', cookTimeMinutes: i % 2 === 0 ? 25 : 150 }),
      ),
      ...fillerCuisines.flatMap((cuisine, ci) =>
        Array.from({ length: 5 }, (_, i) =>
          candidate({ recipeId: 100 + ci * 10 + i, cuisine, cookTimeMinutes: i % 2 === 0 ? 25 : 150 }),
        ),
      ),
    ]
    const result = buildShortlist(
      request({
        candidates,
        inputs: { ...DEFAULT_INPUTS, dinners: 9, lunches: 0, batchPrep: 0, cuisines: ['Greek'], effortMix: { low: 3, project: 3 } },
      }),
    )
    expect(result.cards).toHaveLength(9)
    const greek = result.cards.filter((c) => c.candidate.cuisine === 'Greek')
    expect(greek.length).toBeLessThanOrEqual(MAX_DINNERS_PER_CUISINE)
  })
})

describe('ingredient crossover (Change 2)', () => {
  it('prefers the candidate sharing more ingredients with an already-picked card, all else equal', () => {
    const anchor = candidate({
      recipeId: 1,
      cuisine: 'French', // guarantees this is picked first (cuisineMatch dwarfs staleness ties)
      ingredients: [ingredient(1), ingredient(2)],
    })
    const overlapping = candidate({
      recipeId: 2,
      cuisine: null,
      ingredients: [ingredient(1), ingredient(2)], // shares both with anchor
    })
    const disjoint = candidate({
      recipeId: 3,
      cuisine: null,
      ingredients: [ingredient(3)], // shares nothing with anchor
    })

    const result = buildShortlist(
      request({
        candidates: [anchor, overlapping, disjoint],
        inputs: { ...DEFAULT_INPUTS, dinners: 2, lunches: 0, batchPrep: 0, cuisines: ['French'] },
      }),
    )

    const ids = result.cards.map((c) => c.candidate.recipeId)
    expect(ids).toContain(1)
    expect(ids).toContain(2)
    expect(ids).not.toContain(3)
  })

  it('seeds the basket from locked cards, and carries it across slots', () => {
    // Locked dinner establishes the basket; two lunch candidates tie on
    // everything else, but only one overlaps the locked dinner's ingredients.
    const lockedDinner = candidate({ recipeId: 1, ingredients: [ingredient(10), ingredient(11)] })
    const overlappingLunch = candidate({
      recipeId: 2,
      mealType: 'Main',
      cuisine: null,
      ingredients: [ingredient(10), ingredient(11)],
    })
    const disjointLunch = candidate({ recipeId: 3, mealType: 'Main', cuisine: null, ingredients: [ingredient(99)] })

    const result = buildShortlist(
      request({
        candidates: [lockedDinner, overlappingLunch, disjointLunch],
        inputs: { ...DEFAULT_INPUTS, dinners: 1, lunches: 1, batchPrep: 0 },
        locked: [{ slot: 'dinner', recipeId: 1 }],
      }),
    )

    const lunchCard = result.cards.find((c) => c.slot === 'lunch')
    expect(lunchCard?.candidate.recipeId).toBe(2)
  })

  it('is skipped entirely in surprise mode', () => {
    // With crossover active this would be heavily skewed toward whichever
    // candidate is picked first; surprise-me must stay a uniform draw.
    const anchor = candidate({ recipeId: 1, ingredients: [ingredient(1), ingredient(2)] })
    const overlapping = candidate({ recipeId: 2, ingredients: [ingredient(1), ingredient(2)] })
    const disjoint = candidate({ recipeId: 3, ingredients: [ingredient(9)] })

    const seen = new Set<number>()
    for (let seed = 0; seed < 30; seed++) {
      const result = buildShortlist(
        request({
          candidates: [anchor, overlapping, disjoint],
          inputs: { ...DEFAULT_INPUTS, dinners: 1, lunches: 0, batchPrep: 0 },
          seed,
          surprise: true,
        }),
      )
      seen.add(result.cards[0].candidate.recipeId)
    }
    // A uniform draw over 3 candidates across 30 seeds should surface more
    // than just the anchor + its one overlapping twin.
    expect(seen.size).toBeGreaterThan(1)
  })
})

describe('determinism (same seed → same shortlist)', () => {
  it('produces an identical shortlist across two calls with cap and crossover both active', () => {
    const candidates = [
      ...Array.from({ length: 12 }, (_, i) =>
        candidate({ recipeId: i + 1, cuisine: 'Greek', ingredients: [ingredient(i), ingredient(i + 1)] }),
      ),
      ...Array.from({ length: 8 }, (_, i) => candidate({ recipeId: 100 + i, cuisine: 'American' })),
    ]
    const req = request({
      candidates,
      inputs: { ...DEFAULT_INPUTS, dinners: 9, lunches: 0, batchPrep: 0, cuisines: ['Greek'] },
      seed: 42,
    })

    const a = buildShortlist(req)
    const b = buildShortlist(req)
    expect(a.cards.map((c) => ({ recipeId: c.candidate.recipeId, score: c.score }))).toEqual(
      b.cards.map((c) => ({ recipeId: c.candidate.recipeId, score: c.score })),
    )
  })
})

describe('D6 hard rules still filter before scoring (regression)', () => {
  it('never lets the cuisine cap relaxation or the crossover bonus promote a never_recommend candidate', () => {
    const rules: DietaryRule[] = [{ ruleType: 'never_recommend', ingredientId: null, scope: 'peanuts' }]

    // `banned` has every incentive to win: it matches the selected cuisine
    // chip (the largest weight) AND shares ingredients with the locked
    // card (the crossover bonus) — and it is peanut-tagged.
    const banned = candidate({
      recipeId: 1,
      cuisine: 'Thai',
      ingredients: [ingredient(1), ingredient(2), ingredient(50, ['peanuts'])],
    })
    const lockedDinner = candidate({ recipeId: 2, cuisine: 'Thai', ingredients: [ingredient(1), ingredient(2)] })
    const fallback = candidate({ recipeId: 3, cuisine: null, ingredients: [] })

    const result = buildShortlist(
      request({
        candidates: [banned, lockedDinner, fallback],
        inputs: { ...DEFAULT_INPUTS, dinners: 2, lunches: 0, batchPrep: 0, cuisines: ['Thai'] },
        locked: [{ slot: 'dinner', recipeId: 2 }],
        rules,
      }),
    )

    expect(result.cards.map((c) => c.candidate.recipeId)).not.toContain(1)
    expect(result.cards.map((c) => c.candidate.recipeId)).toEqual(expect.arrayContaining([2, 3]))
  })

  it('still restricts a solo_lunch_only ingredient to lunch even with the cap and crossover active', () => {
    const rules: DietaryRule[] = [{ ruleType: 'solo_lunch_only', ingredientId: 42, scope: null }]
    const porkDinner = candidate({ recipeId: 1, cuisine: null, ingredients: [ingredient(42)] })
    const fallback = candidate({ recipeId: 2, cuisine: null, ingredients: [] })

    const result = buildShortlist(
      request({
        candidates: [porkDinner, fallback],
        inputs: { ...DEFAULT_INPUTS, dinners: 1, lunches: 0, batchPrep: 0 },
        rules,
      }),
    )

    expect(result.cards.map((c) => c.candidate.recipeId)).toEqual([2])
  })
})
