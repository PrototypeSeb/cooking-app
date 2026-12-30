import { describe, expect, it } from 'vitest'
import type { RecipeSummary } from './api'
import {
  DEFAULT_FILTERS,
  applyFilters,
  distinctAttributes,
  distinctCuisines,
  distinctOrigins,
  filterAndSort,
  sortRecipes,
} from './recipe-filters'

function recipe(overrides: Partial<RecipeSummary>): RecipeSummary {
  return {
    id: 1,
    slug: 'test-recipe',
    title: 'Test Recipe',
    mealType: 'Main',
    cuisine: 'American',
    cookTimeMinutes: 30,
    prepTimeMinutes: null,
    servings: 2,
    attributes: [],
    equipment: [],
    origin: 'Original',
    recipeVerified: false,
    isComponent: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    timesCooked: 0,
    hasRecipe: false,
    heroImageKey: null,
    ingredientSearchBlob: '',
    ...overrides,
  }
}

describe('applyFilters', () => {
  it('hides components by default (hide the machinery, PRD §7.1)', () => {
    const recipes = [recipe({ id: 1, isComponent: false }), recipe({ id: 2, isComponent: true })]
    const result = applyFilters(recipes, DEFAULT_FILTERS)
    expect(result.map((r) => r.id)).toEqual([1])
  })

  it('shows components when showComponents is true', () => {
    const recipes = [recipe({ id: 1, isComponent: false }), recipe({ id: 2, isComponent: true })]
    const result = applyFilters(recipes, { ...DEFAULT_FILTERS, showComponents: true })
    expect(result.map((r) => r.id).sort()).toEqual([1, 2])
  })

  it('searches title, cuisine, and the ingredient search blob', () => {
    const recipes = [
      recipe({ id: 1, title: 'Pollo Guisado' }),
      recipe({ id: 2, title: 'Tacos', cuisine: 'Mexican' }),
      recipe({ id: 3, title: 'Soup', ingredientSearchBlob: 'chicken thigh garlic' }),
      recipe({ id: 4, title: 'Salad', ingredientSearchBlob: 'lettuce tomato' }),
    ]
    expect(applyFilters(recipes, { ...DEFAULT_FILTERS, query: 'pollo' }).map((r) => r.id)).toEqual([1])
    expect(applyFilters(recipes, { ...DEFAULT_FILTERS, query: 'mexican' }).map((r) => r.id)).toEqual([2])
    expect(applyFilters(recipes, { ...DEFAULT_FILTERS, query: 'chicken' }).map((r) => r.id)).toEqual([3])
  })

  it('filters by meal types (multi-select OR) and cuisine', () => {
    const recipes = [
      recipe({ id: 1, mealType: 'Breakfast', cuisine: 'American' }),
      recipe({ id: 2, mealType: 'Soup', cuisine: 'Mexican' }),
      recipe({ id: 3, mealType: 'Sandwich/Wrap', cuisine: 'American' }),
      recipe({ id: 4, mealType: 'Main', cuisine: 'Mexican' }),
    ]
    expect(applyFilters(recipes, { ...DEFAULT_FILTERS, mealTypes: ['Breakfast'] }).map((r) => r.id)).toEqual([1])
    expect(applyFilters(recipes, { ...DEFAULT_FILTERS, mealTypes: ['Soup', 'Sandwich/Wrap'] }).map((r) => r.id)).toEqual([2, 3])
    expect(applyFilters(recipes, { ...DEFAULT_FILTERS, cuisine: 'Mexican' }).map((r) => r.id)).toEqual([2, 4])
  })

  it('includes unknown-cook-time recipes by default under a max-time filter', () => {
    const recipes = [recipe({ id: 1, cookTimeMinutes: 20 }), recipe({ id: 2, cookTimeMinutes: null })]
    const result = applyFilters(recipes, { ...DEFAULT_FILTERS, maxCookTime: 30 })
    expect(result.map((r) => r.id).sort()).toEqual([1, 2])
  })

  it('excludes unknown-cook-time recipes when includeUnknownTime is false', () => {
    const recipes = [recipe({ id: 1, cookTimeMinutes: 20 }), recipe({ id: 2, cookTimeMinutes: null })]
    const result = applyFilters(recipes, { ...DEFAULT_FILTERS, maxCookTime: 30, includeUnknownTime: false })
    expect(result.map((r) => r.id)).toEqual([1])
  })

  it('excludes recipes over the cook-time cap', () => {
    const recipes = [recipe({ id: 1, cookTimeMinutes: 20 }), recipe({ id: 2, cookTimeMinutes: 90 })]
    const result = applyFilters(recipes, { ...DEFAULT_FILTERS, maxCookTime: 30 })
    expect(result.map((r) => r.id)).toEqual([1])
  })

  it('matches attributes with OR-within-group semantics', () => {
    const recipes = [
      recipe({ id: 1, attributes: ['Healthy'] }),
      recipe({ id: 2, attributes: ['Fast'] }),
      recipe({ id: 3, attributes: ['Heavy'] }),
    ]
    const result = applyFilters(recipes, { ...DEFAULT_FILTERS, attributes: ['Healthy', 'Fast'] })
    expect(result.map((r) => r.id).sort()).toEqual([1, 2])
  })

  it('filters to recipes with a photo', () => {
    const recipes = [recipe({ id: 1, heroImageKey: 'recipes/abc' }), recipe({ id: 2, heroImageKey: null })]
    expect(applyFilters(recipes, { ...DEFAULT_FILTERS, hasPhotoOnly: true }).map((r) => r.id)).toEqual([1])
  })

  it('filters by origin', () => {
    const recipes = [
      recipe({ id: 1, origin: 'The Wok' }),
      recipe({ id: 2, origin: 'Original' }),
      recipe({ id: 3, origin: 'Generated' }),
    ]
    expect(applyFilters(recipes, { ...DEFAULT_FILTERS, origin: 'The Wok' }).map((r) => r.id)).toEqual([1])
  })
})

describe('sortRecipes', () => {
  const recipes = [
    recipe({ id: 1, title: 'Zucchini', createdAt: '2026-01-01T00:00:00.000Z', timesCooked: 5 }),
    recipe({ id: 2, title: 'Apple Pie', createdAt: '2026-03-01T00:00:00.000Z', timesCooked: 1 }),
  ]

  it('sorts A-Z by title', () => {
    expect(sortRecipes(recipes, 'az').map((r) => r.id)).toEqual([2, 1])
  })

  it('sorts most-recently-added first', () => {
    expect(sortRecipes(recipes, 'recent').map((r) => r.id)).toEqual([2, 1])
  })

  it('sorts least-cooked first', () => {
    expect(sortRecipes(recipes, 'leastCooked').map((r) => r.id)).toEqual([2, 1])
  })

  it('sorts most-cooked first', () => {
    expect(sortRecipes(recipes, 'mostCooked').map((r) => r.id)).toEqual([1, 2])
  })

  it('does not mutate the input array', () => {
    const original = [...recipes]
    sortRecipes(recipes, 'az')
    expect(recipes).toEqual(original)
  })
})

describe('filterAndSort', () => {
  it('composes filtering and sorting', () => {
    const recipes = [
      recipe({ id: 1, title: 'Zucchini Bread', isComponent: true }),
      recipe({ id: 2, title: 'Apple Pie' }),
      recipe({ id: 3, title: 'Banana Bread' }),
    ]
    const result = filterAndSort(recipes, DEFAULT_FILTERS, 'az')
    expect(result.map((r) => r.id)).toEqual([2, 3]) // component excluded, rest A-Z
  })
})

describe('distinct value helpers', () => {
  it('returns sorted unique cuisines, dropping nulls', () => {
    const recipes = [recipe({ cuisine: 'Mexican' }), recipe({ cuisine: 'American' }), recipe({ cuisine: null }), recipe({ cuisine: 'American' })]
    expect(distinctCuisines(recipes)).toEqual(['American', 'Mexican'])
  })

  it('flattens and dedupes attribute arrays', () => {
    const recipes = [recipe({ attributes: ['Healthy', 'Fast'] }), recipe({ attributes: ['Fast', 'Heavy'] })]
    expect(distinctAttributes(recipes)).toEqual(['Fast', 'Healthy', 'Heavy'])
  })

  it('returns sorted unique origins, dropping nulls', () => {
    const recipes = [recipe({ origin: 'The Wok' }), recipe({ origin: 'Original' }), recipe({ origin: null }), recipe({ origin: 'Original' })]
    expect(distinctOrigins(recipes)).toEqual(['Original', 'The Wok'])
  })
})
