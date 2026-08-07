import { describe, expect, it } from 'vitest'
import { ALLERGENS, PEANUTS, containsPeanuts, detectAllergens } from './allergens'
import { matchesRule, type DietaryRule } from '../grocery/rules'

/**
 * The tests that actually matter are in the first block. Everything after it
 * is ordinary coverage; that block is the difference between D6 being
 * structural and being decorative.
 */
describe('D6 — a detected peanut ingredient really does fire the seeded rule', () => {
  // The shape migration 0004 seeded, transcribed from the migration rather
  // than imagined: rule_type 'never_recommend', ingredient_id NULL, scope
  // 'peanuts'. It matches by scope alone, which is what lets it fire without
  // any specific "Peanuts" ingredient existing first.
  const seededPeanutRule: DietaryRule = { ruleType: 'never_recommend', ingredientId: null, scope: 'peanuts' }

  it('routes detection through the real matchesRule, not a copy of the string', () => {
    const ingredient = { id: 500, containsAllergens: detectAllergens('Crunchy Peanut Butter') as string[] }
    expect(matchesRule(seededPeanutRule, ingredient)).toBe(true)
  })

  /**
   * `matchesRule` does `containsAllergens.includes(rule.scope)` — an exact
   * string comparison. 'Peanuts', 'peanut' or 'PEANUTS' would all silently
   * match nothing while looking entirely correct at a glance. This asserts
   * the literal contract, so renaming the constant without updating
   * migration 0004 fails here instead of in production.
   */
  it('emits exactly the token the migration seeded', () => {
    expect(PEANUTS).toBe('peanuts')
    expect(detectAllergens('Peanut Butter')).toContain('peanuts')
  })

  it('an ingredient with no peanut tag does NOT fire the rule', () => {
    const ingredient = { id: 501, containsAllergens: detectAllergens('White Onion') as string[] }
    expect(matchesRule(seededPeanutRule, ingredient)).toBe(false)
  })

  it.each([
    'Peanuts',
    'peanut butter',
    'Roasted Peanut',
    'Peanut Oil',
    'Groundnut Oil',
    'groundnuts',
    'arachis oil',
    'Spicy Peanut Sauce',
    'Chopped Peanuts, Roasted',
  ])('catches %s', (name) => {
    expect(containsPeanuts(name)).toBe(true)
  })

  it.each(['Peanut-Free Granola', 'peanut free chocolate', 'Nut-Free Spread'])(
    'does not fire on the explicitly-free product %s',
    (name) => {
      expect(containsPeanuts(name)).toBe(false)
    },
  )
})

describe('detectAllergens — ordinary tagging', () => {
  it('tags multiple allergens on one name', () => {
    expect(detectAllergens('Buttermilk Pancake Flour')).toEqual(expect.arrayContaining(['milk', 'wheat']))
  })

  it('returns an empty array for a plain ingredient', () => {
    expect(detectAllergens('White Onion')).toEqual([])
    expect(detectAllergens('Carrot')).toEqual([])
  })

  it('returns tokens in a stable order regardless of name order', () => {
    expect(detectAllergens('Flour and Milk')).toEqual(detectAllergens('Milk and Flour'))
  })

  it('only ever returns known allergen tokens', () => {
    for (const name of ['Shrimp Paste', 'Sesame Oil', 'Soy Sauce', 'Almond Flour', 'Anchovy Fillet']) {
      for (const tag of detectAllergens(name)) expect(ALLERGENS).toContain(tag)
    }
  })

  it.each([
    ['Almond Flour', 'tree_nuts'],
    ['Shrimp', 'shellfish'],
    ['Sesame Oil', 'sesame'],
    ['Soy Sauce', 'soy'],
    ['Anchovy Paste', 'fish'],
    ['Mozzarella', 'milk'],
    ['Mayonnaise', 'eggs'],
    ['Panko Breadcrumbs', 'wheat'],
  ])('tags %s as %s', (name, allergen) => {
    expect(detectAllergens(name)).toContain(allergen)
  })

  /**
   * Phase 1's pork regex matched "Graham Crackers" as pork, which is why
   * every pattern here is word-boundary anchored. These are the equivalent
   * traps for this file — each one is a real ingredient name that a naive
   * substring match gets wrong.
   */
  it.each([
    ['Eggplant', 'eggs'],
    ['Butternut Squash', 'milk'],
    ['Butter Lettuce', 'milk'],
    ['Coconut Milk', 'tree_nuts'],
    ['Nutmeg', 'tree_nuts'],
    ['Water Chestnuts', 'tree_nuts'],
  ])('does not tag %s as %s', (name, allergen) => {
    expect(detectAllergens(name)).not.toContain(allergen)
  })

  it('still tags coconut milk as milk — the false-positive list is per-allergen, not per-name', () => {
    expect(detectAllergens('Coconut Milk')).toContain('milk')
  })
})
