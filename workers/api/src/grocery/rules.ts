/**
 * D6 dietary hard rules — resolves the two-mechanism ambiguity §5.2's
 * schema comment (and docs/PROGRESS.md, flagged since Phase 0) left open.
 * The two mechanisms are different axes, not rivals:
 *
 *   - `household_rules` ties a rule to one specific ingredient (today: 6
 *     pork rows tagged solo_lunch_only, 1 shrimp row tagged minimize).
 *   - `ingredients.contains_allergens[]` is a broad fact about an
 *     ingredient — any ingredient ever tagged with an allergen.
 *
 * A rule matches an ingredient on EITHER axis: a direct `ingredient_id`
 * match, OR the rule's `scope` naming an allergen the ingredient carries.
 * That second branch is what dissolves the standing "no Peanuts
 * ingredient exists in the 389-row master" problem — a `never_recommend`
 * rule with `scope: 'peanuts'` fires against ANY ingredient tagged
 * `contains_allergens: ['peanuts']`, with no dependency on a specific
 * Notion row existing first.
 *
 * Status, kept current because the wrong answer here is load-bearing:
 *   - The `never_recommend` / `peanuts` rule **is seeded** — migration 0004
 *     (Phase 3). This paragraph previously said it wasn't.
 *   - `contains_allergens[]` was `[]` for all 389 ingredients as of Phase 3,
 *     so the rule matched nothing and the library was peanut-free by
 *     accident. Phase 4's importer (`import/allergens.ts`) is the first
 *     thing that populates it — and `import/allergens.test.ts` asserts a
 *     detected peanut fires this exact function, so the two can't drift
 *     apart silently.
 */

export type RuleType = 'never_recommend' | 'solo_lunch_only' | 'minimize'

export interface DietaryRule {
  ruleType: RuleType
  ingredientId: number | null
  scope: string | null
}

export interface RuleIngredient {
  id: number
  containsAllergens: string[]
}

export function matchesRule(rule: DietaryRule, ingredient: RuleIngredient): boolean {
  if (rule.ingredientId !== null && rule.ingredientId === ingredient.id) return true
  if (rule.scope !== null && ingredient.containsAllergens.includes(rule.scope)) return true
  return false
}

/** Every rule that applies to a given ingredient, across both axes. */
export function rulesForIngredient(rules: DietaryRule[], ingredient: RuleIngredient): DietaryRule[] {
  return rules.filter((rule) => matchesRule(rule, ingredient))
}

/**
 * §6.7: "the pork rule becomes enforceable here ... pork recipes surface
 * for lunch, never for shared dinners." Phase 2A's Plan screen is a hint
 * surface, not a constraint solver (that's Phase 3's guided pick) — so
 * this returns a warning, not a block, matching §6.7's own "breakfast for
 * dinner is a feature, not an error" spirit cutting both ways. Returns
 * the solo_lunch_only rules that fire for a recipe's ingredient set when
 * it's being planned into any slot other than lunch.
 */
export function soloLunchOnlyWarnings(
  slot: string,
  recipeIngredients: RuleIngredient[],
  rules: DietaryRule[],
): DietaryRule[] {
  if (slot === 'lunch') return []
  const lunchOnlyRules = rules.filter((r) => r.ruleType === 'solo_lunch_only')
  const fired: DietaryRule[] = []
  for (const ingredient of recipeIngredients) {
    for (const rule of lunchOnlyRules) {
      if (matchesRule(rule, ingredient) && !fired.includes(rule)) fired.push(rule)
    }
  }
  return fired
}
