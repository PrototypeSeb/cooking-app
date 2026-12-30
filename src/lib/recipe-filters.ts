/**
 * Pure filter/sort/search logic for the recipe library (§6.2). Kept
 * separate from RecipeLibrary.tsx so it's testable without rendering —
 * this is the one place a filtering mistake would actually hide a real
 * recipe from Sebastian or Maizah, so it earns direct tests.
 *
 * All 232 recipes ship in one API payload and filtering happens
 * client-side (see workers/api/src/routes/recipes.ts's header comment
 * for why) — these functions are the client half of that decision.
 */
import type { RecipeSummary } from './api'

export interface RecipeFilters {
  query: string
  /** Multi-select dish styles (`recipes.meal_type`). Empty = any meal type. */
  mealTypes: string[]
  cuisine: string | null
  /** null = no cap. In minutes. */
  maxCookTime: number | null
  /** Recipes with no cook-time bucket (§4.5's 11 unset) are shown by
   * default rather than silently excluded by a time filter — an "unknown"
   * recipe is not the same as a "slow" one. */
  includeUnknownTime: boolean
  /** OR-within-group: a recipe matches if it has ANY selected attribute. */
  attributes: string[]
  /** OR-within-group, same convention as attributes. */
  equipment: string[]
  hasPhotoOnly: boolean
  /** Components are real recipes (D1/D8) but are hidden from casual
   * browsing by default — PRD §7.1 principle 3, "hide the machinery." */
  showComponents: boolean
  /** Where the recipe came from: a cookbook citation ("The Wok",
   * "Dominican Kitchen", "Nutri Ninja"), a household original, or
   * AI-generated (§4.1). Replaces the removed `verifiedOnly` filter —
   * Sebastian's call: origin is the more useful cut day to day. */
  origin: string | null
}

export const DEFAULT_FILTERS: RecipeFilters = {
  query: '',
  mealTypes: [],
  cuisine: null,
  maxCookTime: null,
  includeUnknownTime: true,
  attributes: [],
  equipment: [],
  hasPhotoOnly: false,
  showComponents: false,
  origin: null,
}

export type SortOption = 'recent' | 'leastCooked' | 'mostCooked' | 'az'

function normalize(s: string): string {
  return s.toLowerCase().trim()
}

function matchesSearch(recipe: RecipeSummary, query: string): boolean {
  const q = normalize(query)
  if (q.length === 0) return true
  return (
    normalize(recipe.title).includes(q) ||
    (recipe.cuisine ? normalize(recipe.cuisine).includes(q) : false) ||
    normalize(recipe.ingredientSearchBlob).includes(q)
  )
}

function intersects(a: string[], b: string[]): boolean {
  return a.some((x) => b.includes(x))
}

export function applyFilters(recipes: RecipeSummary[], filters: RecipeFilters): RecipeSummary[] {
  return recipes.filter((r) => {
    if (!filters.showComponents && r.isComponent) return false
    if (!matchesSearch(r, filters.query)) return false
    if (filters.mealTypes.length > 0 && (!r.mealType || !filters.mealTypes.includes(r.mealType))) return false
    if (filters.cuisine && r.cuisine !== filters.cuisine) return false
    if (filters.maxCookTime !== null) {
      if (r.cookTimeMinutes === null) {
        if (!filters.includeUnknownTime) return false
      } else if (r.cookTimeMinutes > filters.maxCookTime) {
        return false
      }
    }
    if (filters.attributes.length > 0 && !intersects(filters.attributes, r.attributes)) return false
    if (filters.equipment.length > 0 && !intersects(filters.equipment, r.equipment)) return false
    if (filters.hasPhotoOnly && !r.heroImageKey) return false
    if (filters.origin && r.origin !== filters.origin) return false
    return true
  })
}

export function sortRecipes(recipes: RecipeSummary[], sortBy: SortOption): RecipeSummary[] {
  const copy = [...recipes]
  switch (sortBy) {
    case 'recent':
      return copy.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    case 'leastCooked':
      return copy.sort((a, b) => a.timesCooked - b.timesCooked)
    case 'mostCooked':
      return copy.sort((a, b) => b.timesCooked - a.timesCooked)
    case 'az':
      return copy.sort((a, b) => a.title.localeCompare(b.title))
  }
}

export function filterAndSort(recipes: RecipeSummary[], filters: RecipeFilters, sortBy: SortOption): RecipeSummary[] {
  return sortRecipes(applyFilters(recipes, filters), sortBy)
}

function distinctSorted(values: (string | null)[]): string[] {
  return [...new Set(values.filter((v): v is string => v !== null))].sort((a, b) => a.localeCompare(b))
}

export function distinctMealTypes(recipes: RecipeSummary[]): string[] {
  return distinctSorted(recipes.map((r) => r.mealType))
}

export function distinctCuisines(recipes: RecipeSummary[]): string[] {
  return distinctSorted(recipes.map((r) => r.cuisine))
}

export function distinctAttributes(recipes: RecipeSummary[]): string[] {
  return distinctSorted(recipes.flatMap((r) => r.attributes))
}

export function distinctEquipment(recipes: RecipeSummary[]): string[] {
  return distinctSorted(recipes.flatMap((r) => r.equipment))
}

export function distinctOrigins(recipes: RecipeSummary[]): string[] {
  return distinctSorted(recipes.map((r) => r.origin))
}
