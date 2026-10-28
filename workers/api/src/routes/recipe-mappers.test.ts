import { describe, expect, it } from 'vitest'
import {
  mapRecipeComponent,
  mapRecipeDetail,
  mapRecipeIngredient,
  mapRecipeStep,
  mapRecipeSummary,
  type RecipeDetailRow,
} from './recipe-mappers'

describe('mapRecipeSummary', () => {
  const baseRow = {
    id: 44,
    slug: 'pollo-guisado-braised-chicken',
    title: 'Pollo Guisado (Braised Chicken)',
    meal_type: 'Main',
    cuisine: 'Dominican',
    cook_time_minutes: 45,
    prep_time_minutes: 15,
    servings: 6,
    attributes: '["Healthy","Protein"]',
    equipment: '[]',
    origin: 'Dominican Kitchen',
    recipe_verified: 1,
    is_component: 0,
    created_at: '2026-08-03T13:41:00.000Z',
    times_cooked: 0,
    has_recipe: 1,
    hero_image_key: 'recipes/abc123',
    ingredient_search_blob: 'Garlic Lime Chicken Thigh',
  }

  it('maps snake_case columns to camelCase', () => {
    const result = mapRecipeSummary(baseRow)
    expect(result.cookTimeMinutes).toBe(45)
    expect(result.mealType).toBe('Main')
    expect(result.heroImageKey).toBe('recipes/abc123')
  })

  it('parses JSON array columns', () => {
    expect(mapRecipeSummary(baseRow).attributes).toEqual(['Healthy', 'Protein'])
    expect(mapRecipeSummary(baseRow).equipment).toEqual([])
  })

  it('coerces 0/1 integer columns to real booleans', () => {
    const result = mapRecipeSummary(baseRow)
    expect(result.recipeVerified).toBe(true)
    expect(result.isComponent).toBe(false)
    expect(result.hasRecipe).toBe(true)
  })

  it('degrades gracefully on invalid JSON rather than throwing', () => {
    const result = mapRecipeSummary({ ...baseRow, attributes: 'not json' })
    expect(result.attributes).toEqual([])
  })

  it('defaults a null search blob to an empty string, never null', () => {
    const result = mapRecipeSummary({ ...baseRow, ingredient_search_blob: null })
    expect(result.ingredientSearchBlob).toBe('')
  })
})

describe('mapRecipeIngredient', () => {
  it('prefers the matched ingredient name over display_text', () => {
    const result = mapRecipeIngredient({
      ingredient_id: 1,
      ingredient_name: 'Garlic',
      display_text: null,
      amount: 2,
      unit: 'clove',
      prep_note: null,
      ingredient_group: null,
      is_optional: 0,
      display_order: 0,
    })
    expect(result.name).toBe('Garlic')
    expect(result.ingredientId).toBe(1) // §6.9: what makes this line tappable in the ingredient detail popup
  })

  it('falls back to display_text when there is no matched ingredient', () => {
    const result = mapRecipeIngredient({
      ingredient_id: null,
      ingredient_name: null,
      display_text: 'Toasted sesame seeds, for garnish',
      amount: null,
      unit: null,
      prep_note: 'for garnish',
      ingredient_group: null,
      is_optional: 0,
      display_order: 5,
    })
    expect(result.name).toBe('Toasted sesame seeds, for garnish')
    expect(result.amount).toBeNull()
    // No matched master row — must stay untappable rather than opening a
    // detail popup for an ingredient that doesn't exist.
    expect(result.ingredientId).toBeNull()
  })
})

describe('mapRecipeStep', () => {
  it('coerces is_passive to a boolean and maps partLabel and dependsOnSteps', () => {
    const result = mapRecipeStep({
      step_number: 2,
      text: 'Simmer.',
      duration_minutes: 20,
      is_passive: 1,
      station: 'stove',
      part_label: 'Sauce',
      depends_on_steps: '[1]',
    })
    expect(result.isPassive).toBe(true)
    expect(result.durationMinutes).toBe(20)
    expect(result.partLabel).toBe('Sauce')
    expect(result.dependsOnSteps).toEqual([1])
  })

  it('defaults partLabel to null and dependsOnSteps to [] when omitted', () => {
    const result = mapRecipeStep({ step_number: 1, text: 'Simmer.', duration_minutes: 20, is_passive: 1, station: 'stove' })
    expect(result.partLabel).toBeNull()
    expect(result.dependsOnSteps).toEqual([])
  })
})

describe('mapRecipeComponent', () => {
  it('coerces is_required to a boolean', () => {
    const required = mapRecipeComponent({ slug: 'chimichurri', title: 'Chimichurri', is_required: 1, hero_image_key: null, in_stock: 0 })
    const optional = mapRecipeComponent({ slug: 'chimichurri', title: 'Chimichurri', is_required: 0, hero_image_key: null, in_stock: 0 })
    expect(required.isRequired).toBe(true)
    expect(optional.isRequired).toBe(false)
    expect(required.steps).toEqual([])
  })

  it('coerces in_stock to a boolean — drives §6.7\'s "add to batch prep" prompt', () => {
    const stocked = mapRecipeComponent({ slug: 'chimichurri', title: 'Chimichurri', is_required: 1, hero_image_key: null, in_stock: 1 })
    const notStocked = mapRecipeComponent({ slug: 'chimichurri', title: 'Chimichurri', is_required: 1, hero_image_key: null, in_stock: 0 })
    expect(stocked.inStock).toBe(true)
    expect(notStocked.inStock).toBe(false)
  })
})

describe('mapRecipeDetail', () => {
  const detailRow: RecipeDetailRow = {
    id: 44,
    slug: 'pollo-guisado',
    title: 'Pollo Guisado',
    meal_type: 'Main',
    cuisine: 'Dominican',
    cook_time_minutes: 45,
    prep_time_minutes: 15,
    servings: 6,
    attributes: '[]',
    equipment: '[]',
    origin: 'Dominican Kitchen',
    recipe_verified: 1,
    is_component: 0,
    created_at: '2026-08-03T13:41:00.000Z',
    times_cooked: 0,
    has_recipe: 1,
    hero_image_key: null,
    ingredient_search_blob: '',
    notes: null,
    source_citation: 'The Dominican Kitchen, p. 118',
    source_url: null,
  }

  it('combines the recipe row with its ingredients, steps, and components (including component steps)', () => {
    const result = mapRecipeDetail(
      detailRow,
      [
        {
          ingredient_id: 1,
          ingredient_name: 'Garlic',
          display_text: null,
          amount: 6,
          unit: 'clove',
          prep_note: null,
          ingredient_group: null,
          is_optional: 0,
          display_order: 0,
        },
      ],
      [{ step_number: 1, text: 'Marinate the chicken.', duration_minutes: null, is_passive: 0, station: null, part_label: 'Chicken', depends_on_steps: '[]' }],
      [{ slug: 'ragu', title: 'Ragù', is_required: 1, hero_image_key: null, in_stock: 0 }],
      [
        {
          component_slug: 'ragu',
          step_number: 1,
          text: 'Simmer the ragù for 45 minutes.',
          duration_minutes: 45,
          is_passive: 1,
          station: 'stove',
          part_label: null,
          depends_on_steps: '[]',
        },
      ],
    )
    expect(result.sourceCitation).toBe('The Dominican Kitchen, p. 118')
    expect(result.ingredients).toHaveLength(1)
    expect(result.ingredients[0].name).toBe('Garlic')
    expect(result.steps).toHaveLength(1)
    expect(result.steps[0].partLabel).toBe('Chicken')
    expect(result.components).toHaveLength(1)
    expect(result.components[0].steps).toHaveLength(1)
    expect(result.components[0].steps[0].text).toBe('Simmer the ragù for 45 minutes.')
    expect(result.components[0].ingredients).toEqual([])
  })

  it('computes nutrition payload and reflects unit weights and excluded components', () => {
    const result = mapRecipeDetail(
      detailRow,
      [
        {
          ingredient_id: 1,
          ingredient_name: 'Chicken Breast',
          display_text: null,
          amount: 600,
          unit: 'g',
          prep_note: null,
          ingredient_group: null,
          is_optional: 0,
          display_order: 0,
          kcal_per_100g: 120,
          protein_g_per_100g: 22.5,
          carbs_g_per_100g: 0,
          fat_g_per_100g: 2.6,
          fiber_g_per_100g: 0,
        },
      ],
      [{ step_number: 1, text: 'Cook.', duration_minutes: null, is_passive: 0, station: null }],
      [{ slug: 'rice', title: 'White Rice', is_required: 1, hero_image_key: null, in_stock: 0 }],
      [],
      [],
    )

    expect(result.nutrition).not.toBeNull()
    expect(result.nutrition?.coverage.status).toBe('complete')
    expect(result.nutrition?.coverage.counted).toBe(1)
    expect(result.nutrition?.coverage.eligible).toBe(1)
    expect(result.nutrition?.coverage.excludedComponents).toEqual(['White Rice'])
    // 600g * 1.20 = 720 kcal total. Servings = 6 -> 120 kcal per serving
    expect(result.nutrition?.total.kcal).toBe(720)
    expect(result.nutrition?.perServing.kcal).toBe(120)
  })

  it('sets nutrition to null when there are no ingredient rows', () => {
    const result = mapRecipeDetail(detailRow, [], [], [])
    expect(result.nutrition).toBeNull()
  })
})
