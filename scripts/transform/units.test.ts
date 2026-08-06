import { describe, expect, it } from 'vitest'
import { matchDescriptorToIngredient, parseIngredientLine } from './units.ts'

describe('parseIngredientLine', () => {
  it('parses a plain integer amount with a canonical unit', () => {
    expect(parseIngredientLine('2 tablespoons fresh lime juice')).toEqual({
      amount: 2,
      unit: 'tbsp',
      descriptor: 'fresh lime juice',
      prepNote: null,
    })
  })

  it('parses a unicode fraction', () => {
    expect(parseIngredientLine('¼ cup dashi')).toEqual({
      amount: 0.25,
      unit: 'cup',
      descriptor: 'dashi',
      prepNote: null,
    })
  })

  it('parses a mixed unicode fraction', () => {
    expect(parseIngredientLine('1½ teaspoons dried Dominican oregano')).toEqual({
      amount: 1.5,
      unit: 'tsp',
      descriptor: 'dried Dominican oregano',
      prepNote: null,
    })
  })

  it('parses a simple ascii fraction with a whole-number prefix', () => {
    const result = parseIngredientLine('1 1/4 cups warm water')
    expect(result.amount).toBeCloseTo(1.25)
    expect(result.unit).toBe('cup')
    expect(result.descriptor).toBe('warm water')
  })

  it('strips parenthetical metric conversions rather than parsing them', () => {
    expect(parseIngredientLine('2 pounds (907 g) bone-in, skinless chicken (legs and thighs)')).toEqual({
      amount: 2,
      unit: 'lb',
      descriptor: 'bone-in',
      prepNote: 'skinless chicken',
    })
  })

  it('treats a range as unparseable rather than guessing a value', () => {
    const result = parseIngredientLine('10-12 servings')
    expect(result.amount).toBeNull()
    expect(result.descriptor).toBe('servings')
  })

  it('leaves amount null and keeps full text when there is no leading number', () => {
    expect(parseIngredientLine('Kosher salt and pepper to taste')).toEqual({
      amount: null,
      unit: null,
      descriptor: 'Kosher salt and pepper to taste',
      prepNote: null,
    })
  })

  it('does not consume a unit word if nothing would be left as descriptor', () => {
    // Guard case: a bare "2 Cups" line has no ingredient name to lose.
    expect(parseIngredientLine('2 Cups')).toEqual({
      amount: 2,
      unit: null,
      descriptor: 'Cups',
      prepNote: null,
    })
  })

  it('passes through a freeform unit not in the canonical §5.3 list', () => {
    expect(parseIngredientLine('2 quarts chicken stock')).toEqual({
      amount: 2,
      unit: 'quart',
      descriptor: 'chicken stock',
      prepNote: null,
    })
  })

  it('infers amount 1 for unit-first "Pinch of X" phrasing', () => {
    expect(parseIngredientLine('Pinch of kosher salt')).toEqual({
      amount: 1,
      unit: 'pinch',
      descriptor: 'kosher salt',
      prepNote: null,
    })
  })

  it('splits a trailing prep note on the first comma', () => {
    expect(parseIngredientLine('1 large yellow onion, chopped')).toEqual({
      amount: 1,
      unit: null,
      descriptor: 'large yellow onion',
      prepNote: 'chopped',
    })
  })
})

describe('matchDescriptorToIngredient', () => {
  const candidates = [
    { id: 1, name: 'Onion' },
    { id: 2, name: 'Red Onion' },
    { id: 3, name: 'Garlic' },
    { id: 4, name: 'Chicken Thigh' },
  ]

  it('matches the most specific candidate', () => {
    expect(matchDescriptorToIngredient('red onion, sliced', candidates)).toEqual({ id: 2, name: 'Red Onion' })
  })

  it('matches a plain candidate when no more specific one applies', () => {
    expect(matchDescriptorToIngredient('large yellow onion', candidates)).toEqual({ id: 1, name: 'Onion' })
  })

  it('matches across pluralization', () => {
    expect(matchDescriptorToIngredient('cloves garlic', candidates)).toEqual({ id: 3, name: 'Garlic' })
  })

  it('returns null when nothing matches', () => {
    expect(matchDescriptorToIngredient('dashi', candidates)).toBeNull()
  })

  it('returns null for an empty descriptor', () => {
    expect(matchDescriptorToIngredient('', candidates)).toBeNull()
  })
})
