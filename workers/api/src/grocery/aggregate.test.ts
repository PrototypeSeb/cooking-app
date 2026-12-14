import { describe, expect, it } from 'vitest'
import { aggregateContributions, lineIdentityKey, type Contribution } from './aggregate'

function contrib(overrides: Partial<Contribution>): Contribution {
  return {
    recipeId: 1,
    source: 'from_meal',
    ingredientId: 10,
    displayName: null,
    amount: 1,
    unit: null,
    assignedDate: null,
    ...overrides,
  }
}

describe('aggregateContributions', () => {
  it('sums the same exact unit without converting', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 2, unit: 'tbsp' }),
      contrib({ recipeId: 2, amount: 3, unit: 'tbsp' }),
    ])
    expect(lines).toEqual([
      expect.objectContaining({ ingredientId: 10, amountTotal: 5, unit: 'tbsp' }),
    ])
  })

  it('collapses mismatched units with no shared dimension into ONE line with ordered quantities — §5.3\'s Garlic example', () => {
    // "Garlic — 5 cloves + 1 tbsp minced"
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 2, unit: 'clove' }),
      contrib({ recipeId: 2, amount: 3, unit: 'clove' }),
      contrib({ recipeId: 3, amount: 1, unit: 'tbsp' }),
    ])
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({
      ingredientId: 10,
      amountTotal: 5,
      unit: 'clove',
      quantities: [
        { amount: 5, unit: 'clove' },
        { amount: 1, unit: 'tbsp' },
      ],
    })
    expect(lines[0].sources).toHaveLength(3)
  })

  it('regression (Screenshot 1 — Bell Pepper): collapses bare count + NULL amounts into ONE line with trailing unspecified bucket', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, ingredientId: 369, amount: null, unit: null }),
      contrib({ recipeId: 2, ingredientId: 369, amount: null, unit: null }),
      contrib({ recipeId: 3, ingredientId: 369, amount: 1, unit: null }),
    ])
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({
      ingredientId: 369,
      amountTotal: 1,
      unit: null,
      quantities: [
        { amount: 1, unit: null },
        { amount: null, unit: null },
      ],
    })
    expect(lines[0].sources).toHaveLength(3)
  })

  it('unifies null, each, piece, and whole into one bare-count bucket', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 1, unit: null }),
      contrib({ recipeId: 2, amount: 2, unit: 'each' }),
      contrib({ recipeId: 3, amount: 1, unit: 'piece' }),
    ])
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({
      amountTotal: 4,
      unit: null,
      quantities: [{ amount: 4, unit: null }],
    })
  })

  it('canonicalizes unit casing and plural forms during aggregation', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 2, unit: 'Tbsp.' }),
      contrib({ recipeId: 2, amount: 1, unit: 'tablespoon' }),
    ])
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({
      amountTotal: 3,
      unit: 'tbsp',
      quantities: [{ amount: 3, unit: 'tbsp' }],
    })
  })

  it('fixes toSources same-recipe mixed-unit math: converts ¼ cup + 2 tsp instead of naively adding 0.25 + 2', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 0.25, unit: 'cup' }),
      contrib({ recipeId: 1, amount: 2, unit: 'tsp' }),
    ])
    expect(lines).toHaveLength(1)
    expect(lines[0].sources).toHaveLength(1)
    expect(lines[0].sources[0].unit).toBe('tbsp')
    expect(lines[0].sources[0].amount).toBeCloseTo(4.667, 2)
  })

  it('preserves distinct-dimension contributions from the same recipe as separate source entries on one unified line', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 3, unit: 'clove' }),
      contrib({ recipeId: 1, amount: 1, unit: 'tbsp' }),
    ])
    expect(lines).toHaveLength(1)
    expect(lines[0].quantities).toEqual([
      { amount: 3, unit: 'clove' },
      { amount: 1, unit: 'tbsp' },
    ])
    expect(lines[0].sources).toEqual([
      { recipeId: 1, amount: 3, unit: 'clove', assignedDate: null },
      { recipeId: 1, amount: 1, unit: 'tbsp', assignedDate: null },
    ])
  })

  it('converts genuinely mixed units within the same dimension into one combined line, in a shopper-appropriate display unit (volume)', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 2, unit: 'tbsp' }), // 29.5736 ml
      contrib({ recipeId: 2, amount: 1, unit: 'cup' }), // 236.588 ml
    ])
    // 266.161 ml total — over the 1-cup threshold, so displayed in cups
    // rather than the raw ml sum (§ design-critique 2026-08-09).
    expect(lines).toHaveLength(1)
    expect(lines[0].unit).toBe('cup')
    expect(lines[0].amountTotal).toBeCloseTo(1.125, 3)
  })

  it('converts genuinely mixed units within the same dimension into one combined line, in a shopper-appropriate display unit (mass)', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 200, unit: 'g' }),
      contrib({ recipeId: 2, amount: 1, unit: 'lb' }), // 453.59237 g
    ])
    // 653.592 g total — over the 1-lb threshold, so displayed in pounds.
    expect(lines).toHaveLength(1)
    expect(lines[0].unit).toBe('lb')
    expect(lines[0].amountTotal).toBeCloseTo(1.441, 3)
  })

  it('stays in the base unit when a mixed-unit volume total is under one teaspoon', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 1, unit: 'ml' }),
      contrib({ recipeId: 2, amount: 0.001, unit: 'l' }), // 1 ml
    ])
    // 2 ml total stays under the 4.929 ml (1 tsp) floor, so nothing in the
    // display ladder fits and the fallback base unit (ml) is correct.
    expect(lines[0].unit).toBe('ml')
    expect(lines[0].amountTotal).toBeCloseTo(2, 2)
  })

  it('regression: a large mixed-unit volume total no longer renders as raw ml with false fraction precision', () => {
    // Live-confirmed bug: "neutral oil — 1005½ ml" from 1 quart + ~59 ml.
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 1, unit: 'quart' }), // 946.353 ml
      contrib({ recipeId: 2, amount: 4, unit: 'tbsp' }), // 59.1472 ml
    ])
    expect(lines).toHaveLength(1)
    expect(lines[0].unit).toBe('quart')
    expect(lines[0].amountTotal).toBeCloseTo(1.062, 2)
  })

  it('never converts mass to volume — keeps both buckets on one unified line', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 1, unit: 'lb' }),
      contrib({ recipeId: 2, amount: 1, unit: 'cup' }),
    ])
    expect(lines).toHaveLength(1)
    expect(lines[0].quantities).toEqual([
      { amount: 1, unit: 'lb' },
      { amount: 1, unit: 'cup' },
    ])
  })

  it('collapses every unparseable-amount contribution for an ingredient into a single name-only line, never dropped', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: null, unit: null }),
      contrib({ recipeId: 2, amount: null, unit: null }),
      contrib({ recipeId: 3, amount: null, unit: null }),
    ])
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ amountTotal: null, unit: null })
    expect(lines[0].sources).toHaveLength(3)
  })

  it('keeps quantified and unparsed buckets together on ONE line when from different recipes', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 2, unit: 'tsp' }),
      contrib({ recipeId: 2, amount: null, unit: null }),
    ])
    expect(lines).toHaveLength(1)
    expect(lines[0].quantities).toEqual([
      { amount: 2, unit: 'tsp' },
      { amount: null, unit: null },
    ])
    expect(lines[0].sources).toHaveLength(2)
  })

  it('discards an unparsed contribution from a recipe if that same recipe already contributes a parsed amount for the ingredient', () => {
    // Bug fix (e.g. Sichuan-Style Cold Noodles contributing "1/4 cup neutral oil" AND "A little neutral oil")
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 0.25, unit: 'cup' }),
      contrib({ recipeId: 1, amount: null, unit: null }),
    ])
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ amountTotal: 0.25, unit: 'cup' })
    expect(lines[0].sources).toHaveLength(1)
    expect(lines[0].sources[0]).toEqual(expect.objectContaining({ recipeId: 1, amount: 0.25, unit: 'cup' }))
  })

  it('preserves an unparsed contribution from another recipe even when one recipe had both parsed and unparsed', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 0.25, unit: 'cup' }),
      contrib({ recipeId: 1, amount: null, unit: null }),
      contrib({ recipeId: 2, amount: null, unit: null }),
    ])
    expect(lines).toHaveLength(1)
    expect(lines[0].quantities).toEqual([
      { amount: 0.25, unit: 'cup' },
      { amount: null, unit: null },
    ])
    expect(lines[0].sources).toEqual([
      { recipeId: 1, amount: 0.25, unit: 'cup', assignedDate: null },
      { recipeId: 2, amount: null, unit: null, assignedDate: null },
    ])
  })

  it('sums bare no-unit amounts together (e.g. "2 onions" + "1 onion")', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 2, unit: null }),
      contrib({ recipeId: 2, amount: 1, unit: null }),
    ])
    expect(lines).toEqual([expect.objectContaining({ amountTotal: 3, unit: null })])
  })

  it('groups display-text-only lines by normalized name when there is no ingredient master row', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, ingredientId: null, displayName: 'Warm Water', amount: 1, unit: 'cup' }),
      contrib({ recipeId: 2, ingredientId: null, displayName: 'warm water', amount: 1, unit: 'cup' }),
    ])
    expect(lines).toEqual([expect.objectContaining({ ingredientId: null, amountTotal: 2, unit: 'cup' })])
  })

  it('keeps distinct ingredients as distinct lines', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, ingredientId: 10, amount: 1, unit: 'cup' }),
      contrib({ recipeId: 2, ingredientId: 20, amount: 1, unit: 'cup' }),
    ])
    expect(lines).toHaveLength(2)
  })

  it('marks a line from_meal if any contribution is from_meal, even when others are from_component', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, source: 'from_component', amount: 1, unit: 'cup' }),
      contrib({ recipeId: 2, source: 'from_meal', amount: 1, unit: 'cup' }),
    ])
    expect(lines[0].source).toBe('from_meal')
  })

  it('marks a line from_component when every contribution is from_component', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, source: 'from_component', amount: 1, unit: 'cup' }),
    ])
    expect(lines[0].source).toBe('from_component')
  })

  it('preserves per-recipe attribution in sources for the why-sheet', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 0.5, unit: 'clove', assignedDate: '2026-08-11' }),
      contrib({ recipeId: 2, amount: 1, unit: 'clove', assignedDate: '2026-08-13' }),
    ])
    expect(lines[0].sources).toEqual([
      { recipeId: 1, amount: 0.5, unit: 'clove', assignedDate: '2026-08-11' },
      { recipeId: 2, amount: 1, unit: 'clove', assignedDate: '2026-08-13' },
    ])
  })
})

describe('lineIdentityKey', () => {
  it('never collides a meal-driven line with a staple line or pantry line for the same ingredient', () => {
    const mealKey = lineIdentityKey(42, null, 'meal')
    const stapleKey = lineIdentityKey(42, null, 'staple')
    const pantryKey = lineIdentityKey(42, null, 'pantry')
    expect(mealKey).not.toBe(stapleKey)
    expect(mealKey).not.toBe(pantryKey)
    expect(stapleKey).not.toBe(pantryKey)
  })

  it('defaults to the meal namespace when kind is omitted', () => {
    expect(lineIdentityKey(42, null)).toBe(lineIdentityKey(42, null, 'meal'))
  })

  it('normalizes displayName case and whitespace for unlinked lines', () => {
    expect(lineIdentityKey(null, ' Bell Pepper ', 'meal')).toBe(lineIdentityKey(null, 'bell pepper', 'meal'))
  })
})
