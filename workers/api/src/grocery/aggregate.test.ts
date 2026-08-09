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

  it('splits mismatched units with no shared dimension into separate lines — §5.3\'s own example', () => {
    // "Garlic — 5 cloves + 1 tbsp minced"
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 2, unit: 'clove' }),
      contrib({ recipeId: 2, amount: 3, unit: 'clove' }),
      contrib({ recipeId: 3, amount: 1, unit: 'tbsp' }),
    ])
    expect(lines).toHaveLength(2)
    expect(lines).toContainEqual(expect.objectContaining({ amountTotal: 5, unit: 'clove' }))
    expect(lines).toContainEqual(expect.objectContaining({ amountTotal: 1, unit: 'tbsp' }))
  })

  it('converts genuinely mixed units within the same dimension into the largest contributing unit, not always ml (volume)', () => {
    // Was always ml before the §8.4a fix — the shopper-facing regression
    // this guards is displaying a total in a unit nobody shops in.
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 2, unit: 'tbsp' }), // 29.5736 ml
      contrib({ recipeId: 2, amount: 1, unit: 'cup' }), // 236.588 ml — the larger of the two contributing units
    ])
    expect(lines).toHaveLength(1)
    expect(lines[0].unit).toBe('cup')
    expect(lines[0].amountTotal).toBeCloseTo(1.125, 3) // 266.1616 ml / 236.588 ml-per-cup
  })

  it('converts genuinely mixed units within the same dimension into the largest contributing unit, not always g (mass)', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 200, unit: 'g' }),
      contrib({ recipeId: 2, amount: 1, unit: 'lb' }), // 453.59237 g — the larger of the two contributing units
    ])
    expect(lines).toHaveLength(1)
    expect(lines[0].unit).toBe('lb')
    expect(lines[0].amountTotal).toBeCloseTo(1.441, 3) // 653.59237 g / 453.59237 g-per-lb
  })

  it('regression: "1 quart + ¼ cup" of oil displays in quart, not the 1005½ ml the live household list showed', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 1, unit: 'quart' }),
      contrib({ recipeId: 2, amount: 0.25, unit: 'cup' }),
    ])
    expect(lines).toHaveLength(1)
    expect(lines[0].unit).toBe('quart')
    expect(lines[0].amountTotal).toBeCloseTo(1.0625, 2)
  })

  it('picks the largest present unit even when it did not contribute the most volume', () => {
    // 1 tsp is a trivial contribution next to 2 quarts, but quart is still
    // the unit a shopper would want the total expressed in.
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 2, unit: 'quart' }),
      contrib({ recipeId: 2, amount: 1, unit: 'tsp' }),
    ])
    expect(lines[0].unit).toBe('quart')
  })

  it('never merges a mass unit with a volume unit', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 1, unit: 'lb' }),
      contrib({ recipeId: 2, amount: 1, unit: 'cup' }),
    ])
    expect(lines).toHaveLength(2)
    expect(lines).toContainEqual(expect.objectContaining({ unit: 'lb' }))
    expect(lines).toContainEqual(expect.objectContaining({ unit: 'cup' }))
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

  it('keeps a name-only line separate from a parsed-amount line on the same ingredient', () => {
    const lines = aggregateContributions([
      contrib({ recipeId: 1, amount: 2, unit: 'tsp' }),
      contrib({ recipeId: 2, amount: null, unit: null }),
    ])
    expect(lines).toHaveLength(2)
    expect(lines).toContainEqual(expect.objectContaining({ amountTotal: 2, unit: 'tsp' }))
    expect(lines).toContainEqual(expect.objectContaining({ amountTotal: null, unit: null }))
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
      contrib({ recipeId: 1, amount: 0.5, unit: 'piece', assignedDate: '2026-08-11' }),
      contrib({ recipeId: 2, amount: 1, unit: 'piece', assignedDate: '2026-08-13' }),
    ])
    expect(lines[0].sources).toEqual([
      { recipeId: 1, amount: 0.5, unit: 'piece', assignedDate: '2026-08-11' },
      { recipeId: 2, amount: 1, unit: 'piece', assignedDate: '2026-08-13' },
    ])
  })

  describe('fragmentary unmatched-ingredient names', () => {
    // Live-confirmed in the household's real "Other" bucket: extraction
    // match failures left "boneless" and "Reserved flour"/"Reserved water"
    // as full-width grocery-item names — internal leftovers, not things
    // anyone can buy. §8.4a review, Priority Issue #2.
    it('drops a bare single-word prep-adjective fragment with no ingredient match', () => {
      const lines = aggregateContributions([
        contrib({ recipeId: 1, ingredientId: null, displayName: 'boneless', amount: 1, unit: null }),
      ])
      expect(lines).toHaveLength(0)
    })

    it('drops a "Reserved X" fragment regardless of case', () => {
      const lines = aggregateContributions([
        contrib({ recipeId: 1, ingredientId: null, displayName: 'Reserved flour', amount: null, unit: null }),
        contrib({ recipeId: 2, ingredientId: null, displayName: 'Reserved water', amount: null, unit: null }),
      ])
      expect(lines).toHaveLength(0)
    })

    it('does not drop a multi-word unmatched descriptor — only bare single-word fragments are filtered', () => {
      const lines = aggregateContributions([
        contrib({ recipeId: 1, ingredientId: null, displayName: 'boneless chicken thighs', amount: 1, unit: 'lb' }),
      ])
      expect(lines).toHaveLength(1)
      expect(lines[0].displayName).toBe('boneless chicken thighs')
    })

    it('does not drop a fragment-word name when it resolved to a real ingredient master row', () => {
      // ingredientId set means the client renders the ingredients-table
      // name, not displayName — this contribution was never the leak.
      const lines = aggregateContributions([
        contrib({ recipeId: 1, ingredientId: 10, displayName: 'boneless', amount: 1, unit: null }),
      ])
      expect(lines).toHaveLength(1)
    })

    it('still ships a genuinely unparsed-amount line for a real (non-fragment) name — §5.3 is not weakened', () => {
      const lines = aggregateContributions([
        contrib({ recipeId: 1, ingredientId: null, displayName: 'Red Onion', amount: null, unit: null }),
      ])
      expect(lines).toHaveLength(1)
      expect(lines[0]).toMatchObject({ displayName: 'Red Onion', amountTotal: null, unit: null })
    })
  })
})

describe('lineIdentityKey', () => {
  // Regression: an ingredient that is simultaneously plan-needed
  // (unparsed, no unit) AND an Auto-Trigger staple (also no unit)
  // produced colliding keys before `kind` was added — reconcile then
  // silently merged the two, orphaning and deleting a real 'needed' row
  // on the very next rebuild. Caught during Phase 2A's browser
  // verification (docs/PROGRESS.md).
  it('never collides a meal-driven line with a staple line for the same ingredient and unit', () => {
    const mealKey = lineIdentityKey(42, null, null, 'meal')
    const stapleKey = lineIdentityKey(42, null, null, 'staple')
    expect(mealKey).not.toBe(stapleKey)
  })

  it('defaults to the meal namespace when kind is omitted', () => {
    expect(lineIdentityKey(42, null, null)).toBe(lineIdentityKey(42, null, null, 'meal'))
  })

  it('still matches identically for the same ingredient/unit/kind', () => {
    expect(lineIdentityKey(42, null, 'cup', 'meal')).toBe(lineIdentityKey(42, null, 'cup', 'meal'))
  })
})
