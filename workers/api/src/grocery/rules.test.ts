import { describe, expect, it } from 'vitest'
import { matchesRule, rulesForIngredient, soloLunchOnlyWarnings, type DietaryRule, type RuleIngredient } from './rules'

describe('matchesRule', () => {
  it('matches on a direct ingredient_id (today\'s pork/shrimp rows)', () => {
    const rule: DietaryRule = { ruleType: 'solo_lunch_only', ingredientId: 42, scope: null }
    const ingredient: RuleIngredient = { id: 42, containsAllergens: [] }
    expect(matchesRule(rule, ingredient)).toBe(true)
  })

  it('does not match a different ingredient_id', () => {
    const rule: DietaryRule = { ruleType: 'solo_lunch_only', ingredientId: 42, scope: null }
    const ingredient: RuleIngredient = { id: 99, containsAllergens: [] }
    expect(matchesRule(rule, ingredient)).toBe(false)
  })

  it('matches on an allergen scope even with no ingredient_id set — dissolves the "no Peanuts row" blocker', () => {
    const rule: DietaryRule = { ruleType: 'never_recommend', ingredientId: null, scope: 'peanuts' }
    const ingredient: RuleIngredient = { id: 7, containsAllergens: ['peanuts'] }
    expect(matchesRule(rule, ingredient)).toBe(true)
  })

  it('does not match when the ingredient does not carry the scoped allergen', () => {
    const rule: DietaryRule = { ruleType: 'never_recommend', ingredientId: null, scope: 'peanuts' }
    const ingredient: RuleIngredient = { id: 7, containsAllergens: ['tree nuts'] }
    expect(matchesRule(rule, ingredient)).toBe(false)
  })

  it('matches when either axis matches, even if the other does not', () => {
    const rule: DietaryRule = { ruleType: 'never_recommend', ingredientId: 1, scope: 'peanuts' }
    const ingredient: RuleIngredient = { id: 1, containsAllergens: [] } // id matches, allergen doesn't
    expect(matchesRule(rule, ingredient)).toBe(true)
  })

  it('does not match when neither axis matches', () => {
    const rule: DietaryRule = { ruleType: 'never_recommend', ingredientId: 1, scope: 'peanuts' }
    const ingredient: RuleIngredient = { id: 2, containsAllergens: ['shellfish'] }
    expect(matchesRule(rule, ingredient)).toBe(false)
  })
})

describe('rulesForIngredient', () => {
  it('returns every rule that applies across both axes', () => {
    const rules: DietaryRule[] = [
      { ruleType: 'solo_lunch_only', ingredientId: 1, scope: null },
      { ruleType: 'minimize', ingredientId: 2, scope: null },
      { ruleType: 'never_recommend', ingredientId: null, scope: 'peanuts' },
    ]
    const ingredient: RuleIngredient = { id: 1, containsAllergens: ['peanuts'] }
    expect(rulesForIngredient(rules, ingredient)).toEqual([rules[0], rules[2]])
  })
})

describe('soloLunchOnlyWarnings', () => {
  const rules: DietaryRule[] = [
    { ruleType: 'solo_lunch_only', ingredientId: 1, scope: null }, // "Bacon"
    { ruleType: 'minimize', ingredientId: 2, scope: null }, // "Shrimp" — not lunch-only, must not fire here
  ]

  it('fires for a pork ingredient planned outside lunch', () => {
    const warnings = soloLunchOnlyWarnings('dinner', [{ id: 1, containsAllergens: [] }], rules)
    expect(warnings).toEqual([rules[0]])
  })

  it('never fires for the lunch slot itself — that is exactly where pork belongs', () => {
    const warnings = soloLunchOnlyWarnings('lunch', [{ id: 1, containsAllergens: [] }], rules)
    expect(warnings).toEqual([])
  })

  it('does not fire for an unrelated ingredient', () => {
    const warnings = soloLunchOnlyWarnings('dinner', [{ id: 99, containsAllergens: [] }], rules)
    expect(warnings).toEqual([])
  })

  it('does not fire minimize-type rules — only solo_lunch_only', () => {
    const warnings = soloLunchOnlyWarnings('dinner', [{ id: 2, containsAllergens: [] }], rules)
    expect(warnings).toEqual([])
  })

  it('de-duplicates a rule that matches multiple ingredients in the same recipe', () => {
    const warnings = soloLunchOnlyWarnings(
      'dinner',
      [{ id: 1, containsAllergens: [] }, { id: 1, containsAllergens: [] }],
      rules,
    )
    expect(warnings).toEqual([rules[0]])
  })
})
