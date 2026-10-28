import { describe, expect, it } from 'vitest'
import {
  computeRecipeNutrition,
  normalizeUnit,
  type NutritionIngredientInput,
  type NutritionUnitWeightInput,
} from './nutrition'

describe('normalizeUnit', () => {
  it('normalizes common plurals and culinary abbreviations', () => {
    expect(normalizeUnit('cups')).toBe('cup')
    expect(normalizeUnit('c.')).toBe('cup')
    expect(normalizeUnit('tbsps')).toBe('tbsp')
    expect(normalizeUnit('tablespoons')).toBe('tbsp')
    expect(normalizeUnit('teaspoon')).toBe('tsp')
    expect(normalizeUnit('fl oz')).toBe('fl_oz')
    expect(normalizeUnit('cloves')).toBe('clove')
    expect(normalizeUnit('slices')).toBe('slice')
    expect(normalizeUnit('cans')).toBe('can')
    expect(normalizeUnit('leaves')).toBe('leaf')
    expect(normalizeUnit('stalks')).toBe('stalk')
    expect(normalizeUnit('pieces')).toBe('piece')
    expect(normalizeUnit('items')).toBe('each')
    expect(normalizeUnit('each')).toBe('each')
  })

  it('handles null and empty strings gracefully', () => {
    expect(normalizeUnit(null)).toBeNull()
    expect(normalizeUnit('')).toBeNull()
    expect(normalizeUnit('   ')).toBeNull()
  })
})

describe('computeRecipeNutrition', () => {
  it('calculates 100% complete coverage for all non-optional ingredients', () => {
    const ingredients: NutritionIngredientInput[] = [
      {
        ingredientId: 1,
        name: 'Chicken Breast',
        amount: 500,
        unit: 'g',
        kcalPer100g: 120,
        proteinGPer100g: 22.5,
        carbsGPer100g: 0,
        fatGPer100g: 2.6,
        fiberGPer100g: 0,
      },
      {
        ingredientId: 2,
        name: 'Olive Oil',
        amount: 2,
        unit: 'tbsp',
        kcalPer100g: 884,
        proteinGPer100g: 0,
        carbsGPer100g: 0,
        fatGPer100g: 100,
        fiberGPer100g: 0,
      },
    ]

    const unitWeights: NutritionUnitWeightInput[] = [
      { ingredientId: 2, unit: 'tbsp', gramsPerUnit: 14 },
    ]

    // 500g Chicken:
    // 5 * 120 = 600 kcal, 5 * 22.5 = 112.5g protein, 5 * 2.6 = 13g fat
    // 2 tbsp (28g) Olive Oil:
    // 0.28 * 884 = 247.52 kcal, 0.28 * 100 = 28g fat
    // Total:
    // kcal = Math.round(600 + 247.52) = 848
    // protein = Math.round(112.5) = 113
    // fat = Math.round(13 + 28) = 41
    const result = computeRecipeNutrition({ servings: 2 }, ingredients, unitWeights)

    expect(result.coverage.status).toBe('complete')
    expect(result.coverage.counted).toBe(2)
    expect(result.coverage.eligible).toBe(2)
    expect(result.coverage.gaps).toHaveLength(0)

    expect(result.total.kcal).toBe(848)
    expect(result.total.proteinG).toBe(113)
    expect(result.total.fatG).toBe(41)
    expect(result.total.carbsG).toBe(0)

    // Per serving (divided by 2):
    expect(result.perServing.kcal).toBe(424)
    expect(result.perServing.proteinG).toBe(57)
    expect(result.perServing.fatG).toBe(21)
  })

  it('calculates partial coverage (≥ 50%) and collects gaps', () => {
    const ingredients: NutritionIngredientInput[] = [
      {
        ingredientId: 1,
        name: 'Pasta',
        amount: 200,
        unit: 'g',
        kcalPer100g: 350,
        proteinGPer100g: 12,
        carbsGPer100g: 70,
        fatGPer100g: 1.5,
        fiberGPer100g: 3,
      },
      {
        ingredientId: 2,
        name: 'Tomato Sauce',
        amount: 1,
        unit: 'cup',
        kcalPer100g: 40,
        proteinGPer100g: 2,
        carbsGPer100g: 8,
        fatGPer100g: 0.5,
        fiberGPer100g: 2,
      },
      {
        ingredientId: 3,
        name: 'Parmesan',
        amount: null, // missing amount
        unit: 'tbsp',
        kcalPer100g: 431,
      },
    ]

    const unitWeights: NutritionUnitWeightInput[] = [
      { ingredientId: 2, unit: 'cup', gramsPerUnit: 240 },
    ]

    const result = computeRecipeNutrition({ servings: 2 }, ingredients, unitWeights)

    expect(result.coverage.status).toBe('partial')
    expect(result.coverage.counted).toBe(2)
    expect(result.coverage.eligible).toBe(3)
    expect(result.coverage.gaps).toEqual([
      { name: 'Parmesan', ingredientId: 3, reason: 'no_amount' },
    ])

    // Total:
    // 200g Pasta: 700 kcal, 24g protein, 140g carbs, 3g fat
    // 240g Sauce: 96 kcal, 4.8g protein, 19.2g carbs, 1.2g fat
    // Total kcal: 796
    expect(result.total.kcal).toBe(796)
    expect(result.perServing.kcal).toBe(398)
  })

  it('marks status as insufficient when counted < 50% of eligible', () => {
    const ingredients: NutritionIngredientInput[] = [
      {
        ingredientId: 1,
        name: 'Beef',
        amount: 1,
        unit: 'lb',
        kcalPer100g: 250,
      },
      {
        ingredientId: 2,
        name: 'Onion',
        amount: null, // no amount
        unit: null,
        kcalPer100g: 40,
      },
      {
        ingredientId: 3,
        name: 'Special Spice',
        amount: 1,
        unit: 'tsp',
        kcalPer100g: null, // no nutrition
      },
    ]

    const result = computeRecipeNutrition({ servings: 4 }, ingredients, [])

    expect(result.coverage.status).toBe('insufficient')
    expect(result.coverage.counted).toBe(1)
    expect(result.coverage.eligible).toBe(3)
    expect(result.coverage.gaps).toEqual([
      { name: 'Onion', ingredientId: 2, reason: 'no_amount' },
      { name: 'Special Spice', ingredientId: 3, reason: 'no_nutrition' },
    ])
  })

  it('identifies unlinked ingredients', () => {
    const ingredients: NutritionIngredientInput[] = [
      {
        ingredientId: null,
        name: 'Mystery herb',
        displayText: '1 bunch fresh mystery herb',
        amount: 1,
        unit: 'bunch',
      },
    ]

    const result = computeRecipeNutrition({ servings: 2 }, ingredients, [])
    expect(result.coverage.status).toBe('insufficient')
    expect(result.coverage.gaps).toEqual([
      { name: 'Mystery herb', ingredientId: null, reason: 'unlinked' },
    ])
  })

  it('identifies no_weight_for_unit for known culinary units without database weights', () => {
    const ingredients: NutritionIngredientInput[] = [
      {
        ingredientId: 10,
        name: 'Flour',
        amount: 2,
        unit: 'cup',
        kcalPer100g: 364,
      },
    ]

    const result = computeRecipeNutrition({ servings: 2 }, ingredients, [])
    expect(result.coverage.gaps).toEqual([
      { name: 'Flour', ingredientId: 10, reason: 'no_weight_for_unit' },
    ])
  })

  it('identifies unparsed_unit for unrecognized unit strings', () => {
    const ingredients: NutritionIngredientInput[] = [
      {
        ingredientId: 10,
        name: 'Flour',
        amount: 2,
        unit: 'globs',
        kcalPer100g: 364,
      },
    ]

    const result = computeRecipeNutrition({ servings: 2 }, ingredients, [])
    expect(result.coverage.gaps).toEqual([
      { name: 'Flour', ingredientId: 10, reason: 'unparsed_unit' },
    ])
  })

  it('excludes optional ingredients from eligible count, gaps, and macros', () => {
    const ingredients: NutritionIngredientInput[] = [
      {
        ingredientId: 1,
        name: 'Rice',
        amount: 100,
        unit: 'g',
        kcalPer100g: 130,
        isOptional: false,
      },
      {
        ingredientId: 2,
        name: 'Cilantro (Garnish)',
        amount: null, // missing amount on optional line
        unit: null,
        kcalPer100g: null, // missing nutrition on optional line
        isOptional: true, // MUST BE EXCLUDED
      },
      {
        ingredientId: null, // unlinked on optional line
        name: 'Extra hot sauce',
        amount: null,
        unit: null,
        is_optional: 1, // snake_case also recognized
      },
    ]

    const result = computeRecipeNutrition({ servings: 1 }, ingredients, [])
    expect(result.coverage.status).toBe('complete')
    expect(result.coverage.counted).toBe(1)
    expect(result.coverage.eligible).toBe(1)
    expect(result.coverage.gaps).toHaveLength(0)
    expect(result.total.kcal).toBe(130)
  })

  it('lists excluded components and does not fold them into parent nutrition', () => {
    const ingredients: NutritionIngredientInput[] = [
      {
        ingredientId: 1,
        name: 'Spaghetti',
        amount: 400,
        unit: 'g',
        kcalPer100g: 350,
      },
    ]

    const result = computeRecipeNutrition(
      {
        servings: 4,
        components: [{ title: 'Ragù Bolognese', slug: 'ragu', isRequired: true }],
      },
      ingredients,
      [],
    )

    expect(result.coverage.excludedComponents).toEqual(['Ragù Bolognese'])
    expect(result.total.kcal).toBe(1400)
    expect(result.perServing.kcal).toBe(350)
  })

  it('accurately calculates real-world Guacamole recipe macros', () => {
    // Exact data from local D1 Guacamole recipe (id: 239)
    const ingredients: NutritionIngredientInput[] = [
      {
        ingredientId: 15,
        name: 'Avocado',
        amount: 3,
        unit: 'each',
        kcalPer100g: 160,
        proteinGPer100g: 2,
        carbsGPer100g: 8.5,
        fatGPer100g: 14.7,
        fiberGPer100g: 6.7,
      },
      {
        ingredientId: 16,
        name: 'Lime',
        amount: 1,
        unit: 'each',
        kcalPer100g: 30,
        proteinGPer100g: 0.7,
        carbsGPer100g: 10.5,
        fatGPer100g: 0.2,
        fiberGPer100g: 2.8,
      },
      {
        ingredientId: 17,
        name: 'Cilantro',
        amount: 2,
        unit: 'tbsp',
        kcalPer100g: 23,
        proteinGPer100g: 2.1,
        carbsGPer100g: 3.7,
        fatGPer100g: 0.5,
        fiberGPer100g: 2.8,
      },
      {
        ingredientId: 18,
        name: 'Red Onion',
        amount: 2,
        unit: 'tbsp',
        kcalPer100g: 40,
        proteinGPer100g: 1.1,
        carbsGPer100g: 9.3,
        fatGPer100g: 0.1,
        fiberGPer100g: 1.7,
      },
      {
        ingredientId: 19,
        name: 'Jalapeño',
        amount: 1,
        unit: 'each',
        kcalPer100g: 29,
        proteinGPer100g: 0.9,
        carbsGPer100g: 6.5,
        fatGPer100g: 0.4,
        fiberGPer100g: 2.8,
      },
      {
        ingredientId: 20,
        name: 'Tomato (Roma)',
        amount: 1,
        unit: 'each',
        kcalPer100g: 18,
        proteinGPer100g: 0.9,
        carbsGPer100g: 3.9,
        fatGPer100g: 0.2,
        fiberGPer100g: 1.2,
      },
      {
        ingredientId: 21,
        name: 'Coarse Kosher Salt',
        amount: 0.5,
        unit: 'tsp',
        kcalPer100g: 0,
        proteinGPer100g: 0,
        carbsGPer100g: 0,
        fatGPer100g: 0,
        fiberGPer100g: 0,
      },
    ]

    const unitWeights: NutritionUnitWeightInput[] = [
      { ingredientId: 15, unit: 'each', gramsPerUnit: 150 },
      { ingredientId: 16, unit: 'each', gramsPerUnit: 67 },
      { ingredientId: 17, unit: 'tbsp', gramsPerUnit: 1 },
      { ingredientId: 18, unit: 'tbsp', gramsPerUnit: 10 },
      { ingredientId: 19, unit: 'each', gramsPerUnit: 14 },
      { ingredientId: 20, unit: 'each', gramsPerUnit: 62 },
      { ingredientId: 21, unit: 'tsp', gramsPerUnit: 4.8 },
    ]

    const result = computeRecipeNutrition({ servings: 4 }, ingredients, unitWeights)

    expect(result.coverage.status).toBe('complete')
    expect(result.coverage.counted).toBe(7)
    expect(result.coverage.eligible).toBe(7)
    expect(result.coverage.gaps).toHaveLength(0)

    // Hand calculation:
    // Avocado: 450g -> 720 kcal, 9g protein, 38.25g carbs, 66.15g fat, 30.15g fiber
    // Lime: 67g -> 20.1 kcal, 0.469g protein, 7.035g carbs, 0.134g fat, 1.876g fiber
    // Cilantro: 2g -> 0.46 kcal, 0.042g protein, 0.074g carbs, 0.01g fat, 0.056g fiber
    // Red Onion: 20g -> 8 kcal, 0.22g protein, 1.86g carbs, 0.02g fat, 0.34g fiber
    // Jalapeno: 14g -> 4.06 kcal, 0.126g protein, 0.91g carbs, 0.056g fat, 0.392g fiber
    // Roma Tomato: 62g -> 11.16 kcal, 0.558g protein, 2.418g carbs, 0.124g fat, 0.744g fiber
    // Salt: 2.4g -> 0 kcal
    // Total kcal: 720 + 20.1 + 0.46 + 8 + 4.06 + 11.16 = 763.78 -> 764 kcal
    // Total fat: 66.15 + 0.134 + 0.01 + 0.02 + 0.056 + 0.124 = 66.494 -> 66g fat
    // Total carbs: 38.25 + 7.035 + 0.074 + 1.86 + 0.91 + 2.418 = 50.547 -> 51g carbs
    // Total protein: 9 + 0.469 + 0.042 + 0.22 + 0.126 + 0.558 = 10.415 -> 10g protein
    // Total fiber: 30.15 + 1.876 + 0.056 + 0.34 + 0.392 + 0.744 = 33.558 -> 34g fiber
    expect(result.total.kcal).toBe(764)
    expect(result.total.fatG).toBe(66)
    expect(result.total.carbsG).toBe(51)
    expect(result.total.proteinG).toBe(10)
    expect(result.total.fiberG).toBe(34)

    // Per serving (divided by 4):
    expect(result.perServing.kcal).toBe(191)
    expect(result.perServing.fatG).toBe(17)
    expect(result.perServing.carbsG).toBe(13)
    expect(result.perServing.proteinG).toBe(3)
    expect(result.perServing.fiberG).toBe(9)
  })

  it('uses proportional volume conversion when compatible volume weight exists', () => {
    const ingredients: NutritionIngredientInput[] = [
      {
        ingredientId: 1,
        name: 'Soy Sauce',
        amount: 2,
        unit: 'tbsp',
        kcalPer100g: 53,
      },
    ]

    // Only 1 cup = 240g is stored
    const unitWeights: NutritionUnitWeightInput[] = [
      { ingredientId: 1, unit: 'cup', gramsPerUnit: 240 },
    ]

    // 1 cup = 16 tbsp -> 1 tbsp = 15g. 2 tbsp = 30g.
    // 30g * 0.53 kcal/g = 15.9 kcal -> 16 kcal
    const result = computeRecipeNutrition({ servings: 2 }, ingredients, unitWeights)
    expect(result.coverage.status).toBe('complete')
    expect(result.total.kcal).toBe(16)
  })
})

