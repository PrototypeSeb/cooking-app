/**
 * Nutritional intelligence calculation engine (PRD §6.13, Expansion §3.4, D-36, D-39).
 *
 * Rules:
 * 1. Evaluates non-optional ingredients only (optional garnishes/variants are excluded).
 * 2. Precision grams conversion:
 *    - Mass units (g, kg, oz, lb) via `shared/convert.ts`.
 *    - Volume and count units via `ingredient_unit_weights` table (D-39).
 *    - Proportional volume conversion fallback when another volume weight exists for that ingredient.
 * 3. Gap identification:
 *    - `unlinked`: ingredient has no database link (`ingredientId === null`).
 *    - `no_amount`: ingredient has no numeric amount specified.
 *    - `no_nutrition`: ingredient has no macro data in database (`kcal_per_100g === null`).
 *    - `no_weight_for_unit`: unit has no gram weight in `ingredient_unit_weights`.
 *    - `unparsed_unit`: unit string was not recognized as a known culinary unit.
 * 4. Coverage status:
 *    - `complete`: 100% of non-optional lines counted.
 *    - `partial`: ≥50% of non-optional lines counted.
 *    - `insufficient`: <50% of non-optional lines counted ("Not enough data yet", no numbers displayed).
 * 5. Component exclusion (PRD §3.4.4):
 *    - Components are not folded into parent recipe nutrition; titles listed in `excludedComponents`.
 * 6. Per-serving macros:
 *    - `perServing = Math.round(total / servings)`.
 */

import { isMassUnit, toGrams, type MassUnit } from './convert'

export type NutritionGapReason =
  | 'no_amount'
  | 'no_nutrition'
  | 'no_weight_for_unit'
  | 'unlinked'
  | 'unparsed_unit'

export interface NutritionGap {
  name: string
  ingredientId: number | null
  reason: NutritionGapReason
}

export type NutritionCoverageStatus = 'complete' | 'partial' | 'insufficient'

export interface NutritionCoverage {
  counted: number
  eligible: number
  status: NutritionCoverageStatus
  gaps: NutritionGap[]
  excludedComponents: string[]
}

export interface MacroNutrients {
  kcal: number
  proteinG: number
  carbsG: number
  fatG: number
  fiberG: number
}

export interface RecipeNutrition {
  servings: number
  perServing: MacroNutrients
  total: MacroNutrients
  coverage: NutritionCoverage
}

export interface NutritionIngredientInput {
  ingredientId?: number | null
  ingredient_id?: number | null
  name?: string | null
  ingredientName?: string | null
  ingredient_name?: string | null
  displayText?: string | null
  display_text?: string | null
  amount: number | null
  unit: string | null
  isOptional?: boolean | number | null
  is_optional?: boolean | number | null
  // Flat or nested per-100g macros
  kcalPer100g?: number | null
  kcal_per_100g?: number | null
  proteinGPer100g?: number | null
  protein_g_per_100g?: number | null
  carbsGPer100g?: number | null
  carbs_g_per_100g?: number | null
  fatGPer100g?: number | null
  fat_g_per_100g?: number | null
  fiberGPer100g?: number | null
  fiber_g_per_100g?: number | null
  nutrition?: {
    kcalPer100g?: number | null
    proteinGPer100g?: number | null
    carbsGPer100g?: number | null
    fatGPer100g?: number | null
    fiberGPer100g?: number | null
  } | null
}

export interface NutritionUnitWeightInput {
  ingredientId?: number
  ingredient_id?: number
  unit: string
  gramsPerUnit?: number
  grams_per_unit?: number
}

export interface ComputeRecipeInput {
  servings?: number | null
  components?: Array<{ slug?: string; title: string; isRequired?: boolean; inStock?: boolean } | string> | null
}

const KNOWN_CULINARY_UNITS = new Set<string>([
  // Mass
  'g', 'kg', 'oz', 'lb',
  // Volume
  'ml', 'l', 'fl_oz', 'tsp', 'tbsp', 'cup', 'quart', 'pint', 'gallon',
  // Count / item
  'clove', 'piece', 'bunch', 'can', 'pinch', 'dash', 'splash', 'package', 'packet',
  'sprig', 'stalk', 'rib', 'ear', 'slice', 'sheet', 'envelope', 'jar', 'bottle',
  'bag', 'box', 'strip', 'fillet', 'link', 'wedge', 'knob', 'head', 'leaf', 'scoop',
  'each', 'item', 'whole',
])

/** Volume unit ratios relative to 1 cup (236.588 ml) */
const VOLUME_RATIOS_TO_CUP: Record<string, number> = {
  cup: 1,
  tbsp: 1 / 16,
  tsp: 1 / 48,
  fl_oz: 1 / 8,
  quart: 4,
  pint: 2,
  gallon: 16,
  ml: 1 / 236.5882365,
  l: 1000 / 236.5882365,
  pinch: 1 / 768, // 1/16 tsp
  dash: 1 / 384,  // 1/8 tsp
}

/**
 * Normalizes common unit phrasings and plurals to canonical singular unit names.
 */
export function normalizeUnit(rawUnit: string | null | undefined): string | null {
  if (!rawUnit) return null
  const cleaned = rawUnit.trim().toLowerCase()
  if (!cleaned) return null

  if (cleaned === 'c' || cleaned === 'c.' || cleaned === 'cup' || cleaned === 'cups') return 'cup'
  if (cleaned === 'tbsp' || cleaned === 'tbsps' || cleaned === 'tablespoon' || cleaned === 'tablespoons') return 'tbsp'
  if (cleaned === 'tsp' || cleaned === 'tsps' || cleaned === 'teaspoon' || cleaned === 'teaspoons') return 'tsp'
  if (cleaned === 'fl_oz' || cleaned === 'fl oz' || cleaned === 'fl. oz.' || cleaned === 'fluid ounce' || cleaned === 'fluid ounces') return 'fl_oz'
  if (cleaned === 'oz' || cleaned === 'ounce' || cleaned === 'ounces') return 'oz'
  if (cleaned === 'lb' || cleaned === 'lbs' || cleaned === 'pound' || cleaned === 'pounds') return 'lb'
  if (cleaned === 'g' || cleaned === 'gram' || cleaned === 'grams') return 'g'
  if (cleaned === 'kg' || cleaned === 'kilogram' || cleaned === 'kilograms') return 'kg'
  if (cleaned === 'clove' || cleaned === 'cloves') return 'clove'
  if (cleaned === 'slice' || cleaned === 'slices') return 'slice'
  if (cleaned === 'can' || cleaned === 'cans') return 'can'
  if (cleaned === 'leaf' || cleaned === 'leaves') return 'leaf'
  if (cleaned === 'stalk' || cleaned === 'stalks') return 'stalk'
  if (cleaned === 'sprig' || cleaned === 'sprigs') return 'sprig'
  if (cleaned === 'ear' || cleaned === 'ears') return 'ear'
  if (cleaned === 'package' || cleaned === 'packages' || cleaned === 'pkg' || cleaned === 'pkgs') return 'package'
  if (cleaned === 'packet' || cleaned === 'packets') return 'packet'
  if (cleaned === 'bag' || cleaned === 'bags') return 'bag'
  if (cleaned === 'scoop' || cleaned === 'scoops') return 'scoop'
  if (cleaned === 'piece' || cleaned === 'pieces') return 'piece'
  if (cleaned === 'pinch' || cleaned === 'pinches') return 'pinch'
  if (cleaned === 'dash' || cleaned === 'dashes') return 'dash'
  if (cleaned === 'splash' || cleaned === 'splashes') return 'splash'
  if (cleaned === 'head' || cleaned === 'heads') return 'head'
  if (cleaned === 'quart' || cleaned === 'quarts') return 'quart'
  if (cleaned === 'each' || cleaned === 'item' || cleaned === 'items' || cleaned === 'whole') return 'each'

  return cleaned
}

export function isKnownCulinaryUnit(unit: string | null | undefined): boolean {
  if (!unit) return false
  const norm = normalizeUnit(unit)
  return norm !== null && KNOWN_CULINARY_UNITS.has(norm)
}

/**
 * Resolves the weight in grams for a given ingredient amount and unit.
 * Returns null if the unit cannot be converted or looked up.
 */
function resolveIngredientGrams(
  ingredientId: number,
  amount: number,
  unit: string | null,
  unitWeightsMap: Map<string, number>,
): { grams: number | null; unparsed: boolean } {
  const norm = normalizeUnit(unit)

  // 1. Direct mass unit
  if (norm && isMassUnit(norm)) {
    return { grams: toGrams(amount, norm as MassUnit), unparsed: false }
  }

  // 2. Unit weight lookup in database
  // If unit is null or empty, check count units ('each', 'piece', 'item', '')
  if (norm === null || norm === 'each' || norm === 'piece' || norm === 'item') {
    const candidates = ['each', 'piece', 'item', '']
    if (norm) candidates.unshift(norm)
    for (const c of candidates) {
      const w = unitWeightsMap.get(`${ingredientId}:${c}`)
      if (w !== undefined && w > 0) {
        return { grams: amount * w, unparsed: false }
      }
    }
    return { grams: null, unparsed: false }
  }

  // Check direct unit weight lookup
  const exact = unitWeightsMap.get(`${ingredientId}:${norm}`)
  if (exact !== undefined && exact > 0) {
    return { grams: amount * exact, unparsed: false }
  }

  // 3. Proportional volume conversion fallback
  if (norm in VOLUME_RATIOS_TO_CUP) {
    const targetRatio = VOLUME_RATIOS_TO_CUP[norm]
    for (const [volUnit, volRatio] of Object.entries(VOLUME_RATIOS_TO_CUP)) {
      const knownGrams = unitWeightsMap.get(`${ingredientId}:${volUnit}`)
      if (knownGrams !== undefined && knownGrams > 0) {
        // grams per 1 cup = knownGrams / volRatio
        // target grams = amount * (targetRatio / volRatio) * knownGrams
        const gramsPerTargetUnit = (targetRatio / volRatio) * knownGrams
        return { grams: amount * gramsPerTargetUnit, unparsed: false }
      }
    }
  }

  // 4. Not found — determine if unit is unparsed or known
  const isKnown = KNOWN_CULINARY_UNITS.has(norm)
  return { grams: null, unparsed: !isKnown }
}

/**
 * Computes recipe macro totals, per-serving macros, coverage status, and missing gaps.
 */
export function computeRecipeNutrition(
  recipe: ComputeRecipeInput,
  ingredientRows: readonly NutritionIngredientInput[],
  unitWeightRows: readonly NutritionUnitWeightInput[] = [],
): RecipeNutrition {
  const servings = recipe.servings && recipe.servings > 0 ? recipe.servings : 2

  // Build unit weights lookup map: `${ingredientId}:${normalizedUnit}` -> gramsPerUnit
  const unitWeightsMap = new Map<string, number>()
  for (const uw of unitWeightRows) {
    const id = uw.ingredientId ?? uw.ingredient_id
    const grams = uw.gramsPerUnit ?? uw.grams_per_unit
    if (id !== undefined && grams !== undefined && grams > 0) {
      const norm = normalizeUnit(uw.unit) ?? ''
      unitWeightsMap.set(`${id}:${norm}`, grams)
    }
  }

  // Filter non-optional ingredients
  const eligibleRows = ingredientRows.filter((row) => {
    const optional = row.isOptional === true || row.is_optional === 1
    return !optional
  })

  const eligible = eligibleRows.length
  const gaps: NutritionGap[] = []

  let unroundedTotalKcal = 0
  let unroundedTotalProtein = 0
  let unroundedTotalCarbs = 0
  let unroundedTotalFat = 0
  let unroundedTotalFiber = 0
  let counted = 0

  for (const row of eligibleRows) {
    const ingredientId = row.ingredientId ?? row.ingredient_id ?? null
    const name =
      row.name ??
      row.ingredientName ??
      row.ingredient_name ??
      row.displayText ??
      row.display_text ??
      'Unknown ingredient'

    // Gap check 1: unlinked
    if (ingredientId === null) {
      gaps.push({ name, ingredientId: null, reason: 'unlinked' })
      continue
    }

    // Gap check 2: no_amount
    const amount = row.amount
    if (amount === null || amount <= 0 || !Number.isFinite(amount)) {
      gaps.push({ name, ingredientId, reason: 'no_amount' })
      continue
    }

    // Gap check 3: no_nutrition
    const kcalPer100g =
      row.nutrition?.kcalPer100g ?? row.kcalPer100g ?? row.kcal_per_100g ?? null
    if (kcalPer100g === null || !Number.isFinite(kcalPer100g)) {
      gaps.push({ name, ingredientId, reason: 'no_nutrition' })
      continue
    }

    // Unit weight resolution
    const { grams, unparsed } = resolveIngredientGrams(ingredientId, amount, row.unit, unitWeightsMap)

    if (grams === null) {
      gaps.push({
        name,
        ingredientId,
        reason: unparsed ? 'unparsed_unit' : 'no_weight_for_unit',
      })
      continue
    }

    // Counted line: accumulate macros
    const proteinPer100g =
      row.nutrition?.proteinGPer100g ?? row.proteinGPer100g ?? row.protein_g_per_100g ?? 0
    const carbsPer100g =
      row.nutrition?.carbsGPer100g ?? row.carbsGPer100g ?? row.carbs_g_per_100g ?? 0
    const fatPer100g =
      row.nutrition?.fatGPer100g ?? row.fatGPer100g ?? row.fat_g_per_100g ?? 0
    const fiberPer100g =
      row.nutrition?.fiberGPer100g ?? row.fiberGPer100g ?? row.fiber_g_per_100g ?? 0

    const factor = grams / 100
    unroundedTotalKcal += factor * kcalPer100g
    unroundedTotalProtein += factor * proteinPer100g
    unroundedTotalCarbs += factor * carbsPer100g
    unroundedTotalFat += factor * fatPer100g
    unroundedTotalFiber += factor * fiberPer100g
    counted++
  }

  // Coverage status determination (§3.4.2)
  let status: NutritionCoverageStatus
  if (eligible === 0 || counted === 0) {
    status = 'insufficient'
  } else if (counted === eligible) {
    status = 'complete'
  } else if (counted >= eligible * 0.5) {
    status = 'partial'
  } else {
    status = 'insufficient'
  }

  // Excluded components (PRD §3.4.4)
  const excludedComponents: string[] = []
  if (recipe.components && Array.isArray(recipe.components)) {
    for (const c of recipe.components) {
      if (typeof c === 'string') {
        excludedComponents.push(c)
      } else if (c && typeof c.title === 'string') {
        excludedComponents.push(c.title)
      }
    }
  }

  const total: MacroNutrients = {
    kcal: Math.round(unroundedTotalKcal),
    proteinG: Math.round(unroundedTotalProtein),
    carbsG: Math.round(unroundedTotalCarbs),
    fatG: Math.round(unroundedTotalFat),
    fiberG: Math.round(unroundedTotalFiber),
  }

  const perServing: MacroNutrients = {
    kcal: Math.round(total.kcal / servings),
    proteinG: Math.round(total.proteinG / servings),
    carbsG: Math.round(total.carbsG / servings),
    fatG: Math.round(total.fatG / servings),
    fiberG: Math.round(total.fiberG / servings),
  }

  return {
    servings,
    perServing,
    total,
    coverage: {
      counted,
      eligible,
      status,
      gaps,
      excludedComponents,
    },
  }
}
