/**
 * §6.4's "hard rules always enforced" — the D6 constraints (§5.1), applied
 * as a FILTER that runs to completion before any candidate is scored.
 *
 * That ordering is the whole design. If a hard rule were expressed as a
 * large negative weight, a sufficiently attractive recipe could out-score
 * it — a peanut recipe with three use-up matches and perfect staleness
 * could surface. CLAUDE.md's "dietary rules are enforced constraints, not
 * tags. No peanuts, ever" is not a ranking preference, so it is not
 * implemented as one. `eligibleCandidates` returns a set; everything
 * downstream can only ever reorder that set, never add to it. "Surprise
 * me" (§6.4's pure randomizer) draws from this same filtered set — §6.4
 * grants the randomizer no exemption, and an unfiltered randomizer would
 * be the single most likely way this rule ever gets violated in practice.
 *
 * Rule matching itself is NOT reimplemented here — it reuses
 * `grocery/rules.ts`'s `matchesRule`, which resolved the long-standing
 * two-mechanism ambiguity (`household_rules.ingredient_id` vs
 * `ingredients.contains_allergens[]`) back in Phase 2A. A rule fires on
 * either axis. That is what lets migration 0004's scope-matched `peanuts`
 * rule protect the library before any peanut ingredient exists in it.
 */
import { matchesRule, type DietaryRule } from '../grocery/rules'
import type { Candidate, Slot } from './types'

/**
 * Which `meal_type` values the recommender will propose for each slot.
 *
 * Stricter than §6.7's manual planning rules on purpose. §6.7 says any
 * recipe can be dragged into any slot ("breakfast for dinner is a feature,
 * not an error") — that is about what a human may deliberately choose.
 * §6.4 says the opposite about what the machine may propose: "each meal
 * type is picked against its own slot, so a breakfast never gets
 * recommended for Thursday dinner." Both are honored; they govern
 * different actors.
 *
 * Side and Dessert USED TO be recommendable for no slot at all — "they are
 * accompaniments, not meals, and 'your four dinners this week: Garlic
 * Bread' is a bug" (the original reasoning, still true for dinner/lunch).
 * Session 9 added migration 0009's `Snack` meal type and a real `snack`
 * slot (the planner's Snacks & Extras section), and Side/Dessert genuinely
 * ARE snack-shaped in a way they are not dinner-shaped — a leftover slice
 * of pie or a bowl of hummus-and-crackers is exactly what that section is
 * for. So they are recommendable for exactly one slot now, not zero:
 * `snack`. They remain manually addable to any slot from the library
 * regardless, same as always — this table only ever governs what the
 * MACHINE proposes.
 */
export const SLOT_MEAL_TYPES: Record<Exclude<Slot, 'batch_prep'>, readonly string[]> = {
  breakfast: ['Breakfast'],
  lunch: ['Sandwich/Wrap', 'Pasta/Noodle', 'Soup', 'Salad', 'Bowl', 'Pizza', 'Main'],
  dinner: ['Sandwich/Wrap', 'Pasta/Noodle', 'Soup', 'Salad', 'Bowl', 'Pizza', 'Main'],
  snack: ['Snack', 'Dessert', 'Side'],
}

export function isSlotEligible(candidate: Candidate, slot: Slot): boolean {
  // batch_prep is the components slot (§6.7's four slots; D1's "a component
  // *is* a recipe that happens to be stockable"). Components are eligible
  // there and nowhere else — a component is an input to a meal, not a meal.
  if (slot === 'batch_prep') return candidate.isComponent
  if (candidate.isComponent) return false

  // One recipe in the library has a null meal_type (a blank-title Notion row
  // flagged for manual cleanup since Phase 1). Unslottable rather than
  // silently swept into dinners.
  if (candidate.mealType === null) return false

  return SLOT_MEAL_TYPES[slot].includes(candidate.mealType)
}

/**
 * D6's absolute rule. Any `never_recommend` rule matching any ingredient of
 * this recipe disqualifies it from every slot, unconditionally.
 */
export function isNeverRecommend(candidate: Candidate, rules: DietaryRule[]): boolean {
  const bans = rules.filter((r) => r.ruleType === 'never_recommend')
  if (bans.length === 0) return false
  return candidate.ingredients.some((ingredient) => bans.some((rule) => matchesRule(rule, ingredient)))
}

/**
 * D6's conditional rule: "pork only in lunch slots" (§5.1, §6.7). Unlike
 * `never_recommend` this does not disqualify the recipe — it restricts
 * which slot may propose it. Phase 2A's Plan screen surfaces the same rule
 * as a warning when a human assigns one anyway; here it is a real
 * constraint, because here it is the machine choosing.
 */
export function violatesSoloLunchOnly(candidate: Candidate, rules: DietaryRule[], slot: Slot): boolean {
  if (slot === 'lunch') return false
  const lunchOnly = rules.filter((r) => r.ruleType === 'solo_lunch_only')
  if (lunchOnly.length === 0) return false
  return candidate.ingredients.some((ingredient) => lunchOnly.some((rule) => matchesRule(rule, ingredient)))
}

export interface EligibilityContext {
  rules: DietaryRule[]
  slot: Slot
  /** Ingredient ids the household asked to avoid this week (§6.4 input 7). */
  avoid: number[]
  /** Recipe ids already in this week's pool — never propose what is already planned. */
  alreadyPlanned: number[]
  /** Recipe ids excluded by the caller: locked cards, and rerolled-away cards. */
  exclude: number[]
  /**
   * "Nothing longer than this many minutes," or null for no ceiling.
   *
   * Added for the Blend redesign's pick board, whose TIME row ("≤ 30 min",
   * "≤ 45 min", "≤ 90 min") is a filter on what may appear at all, not a
   * preference to be outscored — which is exactly why it belongs in this
   * file rather than in `score.ts`. It sits with `avoid` on the preference
   * side of this module: both are things the household asked for THIS
   * WEEK, distinct from the dietary rules above them, which are safety
   * constraints and can never be lifted by an input. CLAUDE.md's rule that
   * "anything new that must never be recommended goes there, not in
   * score.ts" is about the mechanism (filter, not weight); it doesn't make
   * everything filtered a dietary rule.
   *
   * A NULL cook time is KEPT, never filtered out. §9.3 migrated Notion's
   * four cook-time buckets to their midpoints, so every recipe carries one
   * of {25, 45, 90, 150, null} — an unknown time is missing data about a
   * real recipe, not evidence that it's slow, and silently hiding those
   * would shrink the library behind the user's back. This mirrors
   * `effortTier`'s treatment of the same null (see pick/types.ts), which
   * resolves it to `medium` rather than guessing either extreme.
   */
  maxCookTime: number | null
  /** Optional dish-style filter (`recipes.meal_type`). Empty/omitted = any dish style. */
  mealTypes?: string[]
}

/** Every reason a candidate can be rejected, in the order they are checked. */
export function rejectionReason(candidate: Candidate, ctx: EligibilityContext): string | null {
  if (isNeverRecommend(candidate, ctx.rules)) return 'never_recommend'
  if (!isSlotEligible(candidate, ctx.slot)) return 'slot_ineligible'
  if (violatesSoloLunchOnly(candidate, ctx.rules, ctx.slot)) return 'solo_lunch_only'
  if (ctx.alreadyPlanned.includes(candidate.recipeId)) return 'already_planned'
  if (ctx.exclude.includes(candidate.recipeId)) return 'excluded'
  if (ctx.avoid.length > 0 && candidate.ingredients.some((i) => ctx.avoid.includes(i.id))) return 'avoided'
  if (
    ctx.slot !== 'batch_prep' &&
    ctx.mealTypes &&
    ctx.mealTypes.length > 0 &&
    (candidate.mealType === null || !ctx.mealTypes.includes(candidate.mealType))
  ) {
    return 'meal_type_filtered'
  }
  // Null cook time is deliberately kept — see `maxCookTime`'s docblock.
  if (ctx.maxCookTime !== null && candidate.cookTimeMinutes !== null && candidate.cookTimeMinutes > ctx.maxCookTime) return 'too_long'
  return null
}

/**
 * The only way a candidate reaches scoring. Everything downstream —
 * ranking, reroll, surprise-me — operates on this return value.
 */
export function eligibleCandidates(candidates: Candidate[], ctx: EligibilityContext): Candidate[] {
  return candidates.filter((c) => rejectionReason(c, ctx) === null)
}
