/**
 * Shared shapes for the §6.4 guided-pick recommender.
 *
 * `Candidate` is deliberately a flat, fully-resolved value — every field
 * the recommender needs is present before scoring starts, so `constraints`
 * / `score` / `shortlist` are pure functions over plain data with no
 * database access. That is what makes the D6 hard-rule tests (the ones
 * that matter most in this module) trivial to write against synthetic
 * ingredients that do not exist in the real library.
 */
import type { RuleIngredient } from '../grocery/rules'

export type Slot = 'breakfast' | 'lunch' | 'dinner' | 'batch_prep' | 'snack'

export type EffortTier = 'low' | 'medium' | 'project'

export interface Candidate {
  recipeId: number
  slug: string
  title: string
  mealType: string | null
  cuisine: string | null
  cookTimeMinutes: number | null
  attributes: string[]
  equipment: string[]
  isComponent: boolean
  heroImageKey: string | null

  /** §6.4's staleness weight. NULL = never planned, which ranks as maximally stale. */
  lastPlannedAt: string | null
  timesCooked: number

  /** Every ingredient this recipe uses, with allergen facts — the D6 matching surface. */
  ingredients: RuleIngredient[]

  /** Required components (recipe_components.is_required = 1) and whether each is stocked. */
  requiredComponents: { recipeId: number; inStock: boolean }[]
}

/** The §6.4 wizard's inputs. Every one is skippable — an omitted field is neutral, never a filter. */
export interface PickInputs {
  dinners: number
  lunches: number
  batchPrep: number
  /**
   * Session 9's two new buckets.
   *
   * `breakfasts` departs from §6.4.1, which said breakfasts are never asked
   * about because the household runs a standing rotation. The rotation is
   * still auto-filled and still shown first — but §6.4.1's own worry was
   * that a rotation nobody revisits calcifies, and one nudge a week was a
   * thin answer to that. Suggestions now sit under the rotation. Default 0,
   * so nothing changes for a caller that doesn't ask.
   *
   * `snacks` fills the Snacks & Extras section, which is also the first
   * slot Side and Dessert recipes can ever be proposed for.
   */
  breakfasts: number
  snacks: number
  /** Multi-select chips. Empty = no cuisine preference at all, NOT "exclude everything". */
  cuisines: string[]
  /** Multi-select dish-style filter (`recipes.meal_type`: Soup, Sandwich/Wrap, Pasta/Noodle, etc.). Empty = any dish style. */
  mealTypes: string[]
  /** §6.4 input 3 — a composition target for the shortlist, not a per-recipe preference. */
  effortMix: { low: number; project: number } | null
  /** Ingredient ids to use up (leftovers) and on special — scored identically, sourced differently. */
  useUp: number[]
  onSpecial: number[]
  /** Equipment the household wants to cook on. A bonus, never a filter — see scoreCandidate. */
  equipment: string[]
  /** Ingredient ids to avoid this week. A hard exclusion, unlike the two lists above. */
  avoid: number[]
  /** "Nothing longer than this", in minutes, or null for no ceiling. A hard
   * filter applied in constraints.ts — see EligibilityContext.maxCookTime. */
  maxCookTime: number | null
}

export const DEFAULT_INPUTS: PickInputs = {
  dinners: 4,
  lunches: 2,
  batchPrep: 1,
  breakfasts: 0,
  snacks: 0,
  cuisines: [],
  mealTypes: [],
  effortMix: null,
  useUp: [],
  onSpecial: [],
  equipment: [],
  avoid: [],
  maxCookTime: null,
}

/**
 * §6.4's effort tiers.
 *
 * A deliberate honesty note, because this is thinner than the PRD assumes:
 * `cook_time_minutes` is not a measured number anywhere in the library. §9.3
 * migrated Notion's four cook-time BUCKETS to their midpoints, so all 232
 * recipes carry exactly one of {25, 45, 90, 150, null}. D3 promised integer
 * minutes would "unlock real effort filtering, which the guided pick flow
 * depends on" — that payoff is still owed by §9.2's enrichment pass, which
 * D-24 deferred. Until it runs, three tiers is the honest resolution of the
 * data, and §6.4.1's literal `cook_time_minutes <= 20` filter would match
 * zero recipes in the entire library, which is why `Fast` leads here.
 *
 * A null cook time resolves to `medium`, never `low` — an unknown time is
 * not evidence of a quick meal, and the §6.4.1 breakfast nudge specifically
 * must not recommend an unmeasured recipe as low-effort.
 */
export function effortTier(candidate: Pick<Candidate, 'attributes' | 'cookTimeMinutes'>): EffortTier {
  if (candidate.attributes.includes('Fast')) return 'low'
  if (candidate.cookTimeMinutes === null) return 'medium'
  if (candidate.cookTimeMinutes <= 25) return 'low'
  if (candidate.cookTimeMinutes <= 45) return 'medium'
  return 'project'
}
