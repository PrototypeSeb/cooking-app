/**
 * Pure row → API-shape mappers for the recipe routes. Split out from
 * recipes.ts so the actual mapping logic (snake_case → camelCase, JSON
 * column parsing, 0/1 → boolean) is unit-testable without a live D1 —
 * the D1-wiring layer itself is thin enough to prove by running it
 * against real local data instead (same split backup.ts/restore.ts use:
 * pure logic gets unit tests, D1 IO gets proven against the real thing).
 */

import {
  computeRecipeNutrition,
  type NutritionUnitWeightInput,
  type RecipeNutrition,
} from '../../../../shared/nutrition'

export type { NutritionUnitWeightInput, RecipeNutrition }

export function parseJsonArray(text: string | null): string[] {
  if (!text) return []
  try {
    const parsed = JSON.parse(text)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function parseJsonNumberArray(text: string | null | undefined): number[] {
  if (!text) return []
  try {
    const parsed = JSON.parse(text)
    return Array.isArray(parsed) ? parsed.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)) : []
  } catch {
    return []
  }
}

// ── recipe list row ──────────────────────────────────────────────────

export interface RecipeSummaryRow {
  id: number
  slug: string
  title: string
  meal_type: string | null
  cuisine: string | null
  cook_time_minutes: number | null
  prep_time_minutes: number | null
  servings: number
  attributes: string
  equipment: string
  origin: string | null
  recipe_verified: number
  is_component: number
  created_at: string
  times_cooked: number
  has_recipe: number
  hero_image_key: string | null
  ingredient_search_blob: string | null
}

export interface RecipeSummary {
  id: number
  slug: string
  title: string
  mealType: string | null
  cuisine: string | null
  cookTimeMinutes: number | null
  prepTimeMinutes: number | null
  servings: number
  attributes: string[]
  equipment: string[]
  origin: string | null
  recipeVerified: boolean
  isComponent: boolean
  createdAt: string
  timesCooked: number
  hasRecipe: boolean
  heroImageKey: string | null
  ingredientSearchBlob: string
}

export function mapRecipeSummary(row: RecipeSummaryRow): RecipeSummary {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    mealType: row.meal_type,
    cuisine: row.cuisine,
    cookTimeMinutes: row.cook_time_minutes,
    prepTimeMinutes: row.prep_time_minutes,
    servings: row.servings,
    attributes: parseJsonArray(row.attributes),
    equipment: parseJsonArray(row.equipment),
    origin: row.origin,
    recipeVerified: row.recipe_verified === 1,
    isComponent: row.is_component === 1,
    createdAt: row.created_at,
    timesCooked: row.times_cooked,
    hasRecipe: row.has_recipe === 1,
    heroImageKey: row.hero_image_key,
    ingredientSearchBlob: row.ingredient_search_blob ?? '',
  }
}

// ── recipe ingredient row ────────────────────────────────────────────

export interface RecipeIngredientRow {
  ingredient_id: number | null
  ingredient_name: string | null
  display_text: string | null
  amount: number | null
  unit: string | null
  prep_note: string | null
  ingredient_group: string | null
  is_optional: number
  display_order: number
  kcal_per_100g?: number | null
  protein_g_per_100g?: number | null
  carbs_g_per_100g?: number | null
  fat_g_per_100g?: number | null
  fiber_g_per_100g?: number | null
}

export interface RecipeIngredientView {
  name: string
  amount: number | null
  unit: string | null
  prepNote: string | null
  group: string | null
  isOptional: boolean
  /**
   * §6.9's ingredient detail popup — null for a display-text-only line
   * with no matched master row (the importer's escape hatch). Threaded
   * through so the client can make only genuinely-matched lines tappable,
   * rather than opening a modal for an ingredient that doesn't exist.
   */
  ingredientId: number | null
}

export function mapRecipeIngredient(row: RecipeIngredientRow): RecipeIngredientView {
  return {
    // A matched ingredient's real name always wins over display_text —
    // the CHECK constraint on recipe_ingredients (migration 0002)
    // guarantees at least one of the two is present.
    name: row.ingredient_name ?? row.display_text ?? '',
    amount: row.amount,
    unit: row.unit,
    prepNote: row.prep_note,
    group: row.ingredient_group,
    isOptional: row.is_optional === 1,
    ingredientId: row.ingredient_id,
  }
}

// ── recipe step row ───────────────────────────────────────────────────

export interface RecipeStepRow {
  step_number: number
  text: string
  duration_minutes: number | null
  is_passive: number
  station: string | null
  part_label?: string | null
  depends_on_steps?: string | null
}

export interface RecipeStepView {
  stepNumber: number
  text: string
  durationMinutes: number | null
  isPassive: boolean
  station: string | null
  partLabel: string | null
  dependsOnSteps: number[]
}

export function mapRecipeStep(row: RecipeStepRow): RecipeStepView {
  return {
    stepNumber: row.step_number,
    text: row.text,
    durationMinutes: row.duration_minutes,
    isPassive: row.is_passive === 1,
    station: row.station,
    partLabel: row.part_label ?? null,
    dependsOnSteps: parseJsonNumberArray(row.depends_on_steps),
  }
}

// ── linked component row ─────────────────────────────────────────────

export interface RecipeComponentRow {
  slug: string
  title: string
  is_required: number
  hero_image_key: string | null
  in_stock: number
}

export interface RecipeComponentStepRow extends RecipeStepRow {
  component_slug: string
}

export interface RecipeComponentIngredientRow extends RecipeIngredientRow {
  component_slug: string
}

export interface RecipeComponentView {
  slug: string
  title: string
  isRequired: boolean
  heroImageKey: string | null
  inStock: boolean
  /**
   * Expansion §2.3.5 / §2.4.1: embedding component steps and ingredients in
   * the parent detail payload makes multi-part Cook Mode and its Amounts
   * drawer work offline without needing separate cache entries for unplanned
   * components.
   */
  steps: RecipeStepView[]
  ingredients: RecipeIngredientView[]
}

export function mapRecipeComponent(
  row: RecipeComponentRow,
  steps: RecipeStepView[] = [],
  ingredients: RecipeIngredientView[] = [],
): RecipeComponentView {
  return {
    slug: row.slug,
    title: row.title,
    isRequired: row.is_required === 1,
    heroImageKey: row.hero_image_key,
    inStock: row.in_stock === 1,
    steps,
    ingredients,
  }
}

// ── full detail ───────────────────────────────────────────────────────

export interface RecipeDetailRow extends RecipeSummaryRow {
  notes: string | null
  source_citation: string | null
  source_url: string | null
}

export interface RecipeDetail extends RecipeSummary {
  notes: string | null
  sourceCitation: string | null
  sourceUrl: string | null
  ingredients: RecipeIngredientView[]
  steps: RecipeStepView[]
  components: RecipeComponentView[]
  nutrition: RecipeNutrition | null
}

export function mapRecipeDetail(
  row: RecipeDetailRow,
  ingredientRows: RecipeIngredientRow[],
  stepRows: RecipeStepRow[],
  componentRows: RecipeComponentRow[],
  componentStepRows: RecipeComponentStepRow[] = [],
  unitWeightRows: NutritionUnitWeightInput[] = [],
  componentIngredientRows: RecipeComponentIngredientRow[] = [],
): RecipeDetail {
  const stepsByComponentSlug = new Map<string, RecipeStepView[]>()
  for (const csRow of componentStepRows) {
    const list = stepsByComponentSlug.get(csRow.component_slug) ?? []
    list.push(mapRecipeStep(csRow))
    stepsByComponentSlug.set(csRow.component_slug, list)
  }

  const ingredientsByComponentSlug = new Map<string, RecipeIngredientView[]>()
  for (const ciRow of componentIngredientRows) {
    const list = ingredientsByComponentSlug.get(ciRow.component_slug) ?? []
    list.push(mapRecipeIngredient(ciRow))
    ingredientsByComponentSlug.set(ciRow.component_slug, list)
  }

  const components = componentRows.map((c) =>
    mapRecipeComponent(c, stepsByComponentSlug.get(c.slug) ?? [], ingredientsByComponentSlug.get(c.slug) ?? []),
  )

  const nutrition =
    ingredientRows.length > 0
      ? computeRecipeNutrition(
          { servings: row.servings, components },
          ingredientRows,
          unitWeightRows,
        )
      : null

  return {
    ...mapRecipeSummary(row),
    notes: row.notes,
    sourceCitation: row.source_citation,
    sourceUrl: row.source_url,
    ingredients: ingredientRows.map(mapRecipeIngredient),
    steps: stepRows.map(mapRecipeStep),
    components,
    nutrition,
  }
}
