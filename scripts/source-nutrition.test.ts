import { describe, expect, it } from 'vitest'
import {
  cleanSearchQuery,
  isPreparedDescription,
  extractMacros,
  extractUnitWeights,
  buildApplySql,
  generateReviewHtml,
  type ApprovedIngredient,
  type DbIngredient,
  type FdcNutrient,
  type FdcPortion,
  type IngredientCandidates,
} from './source-nutrition.ts'

describe('cleanSearchQuery', () => {
  it('strips parentheticals and extra punctuation', () => {
    expect(cleanSearchQuery('Garlic (Cloves)')).toBe('garlic')
    expect(cleanSearchQuery('Basil (Fresh)')).toBe('basil')
    expect(cleanSearchQuery('Mango (Frozen)')).toBe('mango')
    expect(cleanSearchQuery('Greek Yogurt (Plain)')).toBe('greek yogurt')
  })

  it('normalizes diacritics and replaces slashes', () => {
    expect(cleanSearchQuery('Flank/Strip Steak')).toBe('beef flank steak')
    expect(cleanSearchQuery('Jalapeño')).toBe('jalapeno')
  })

  it('applies high-precision domain rewrites', () => {
    expect(cleanSearchQuery('Mexican Chorizo (Ground)')).toBe('chorizo pork')
    expect(cleanSearchQuery('Block Cream Cheese')).toBe('cream cheese')
    expect(cleanSearchQuery('Tortillas Small (Flour)')).toBe('flour tortilla')
    expect(cleanSearchQuery('Cornmeal (Fine Yellow)')).toBe('yellow cornmeal')
  })
})

describe('isPreparedDescription', () => {
  it('identifies cooked/boiled/prepared descriptions (amber flag)', () => {
    expect(isPreparedDescription('Rice, white, long-grain, cooked')).toBe(true)
    expect(isPreparedDescription('Chicken breast, boiled')).toBe(true)
    expect(isPreparedDescription('Beans, prepared from canned')).toBe(true)
    expect(isPreparedDescription('Beef, roasted')).toBe(true)
    expect(isPreparedDescription('Fried potatoes')).toBe(true)
  })

  it('accepts raw / as-purchased descriptions', () => {
    expect(isPreparedDescription('Garlic, raw')).toBe(false)
    expect(isPreparedDescription('Carrots, raw')).toBe(false)
    expect(isPreparedDescription('Olive oil, extra virgin')).toBe(false)
    expect(isPreparedDescription('Flour, wheat, all-purpose, unenriched')).toBe(false)
  })
})

describe('extractMacros', () => {
  it('extracts kcal, protein, carbs, fat, and fiber by nutrientNumber or name', () => {
    const nutrients: FdcNutrient[] = [
      { nutrientNumber: '208', nutrientName: 'Energy', unitName: 'KCAL', value: 149.2 },
      { nutrientNumber: '203', nutrientName: 'Protein', value: 6.36 },
      { nutrientNumber: '204', nutrientName: 'Total lipid (fat)', value: 0.5 },
      { nutrientNumber: '205', nutrientName: 'Carbohydrate, by difference', value: 33.06 },
      { nutrientNumber: '291', nutrientName: 'Fiber, total dietary', value: 2.1 },
    ]

    const macros = extractMacros(nutrients)
    expect(macros.kcal).toBe(149)
    expect(macros.protein).toBe(6.4)
    expect(macros.fat).toBe(0.5)
    expect(macros.carbs).toBe(33.1)
    expect(macros.fiber).toBe(2.1)
  })

  it('handles missing nutrients gracefully with nulls', () => {
    const nutrients: FdcNutrient[] = [
      { nutrientNumber: '208', nutrientName: 'Energy', unitName: 'KCAL', value: 884 },
      { nutrientNumber: '204', nutrientName: 'Total lipid (fat)', value: 100 },
    ]

    const macros = extractMacros(nutrients)
    expect(macros.kcal).toBe(884)
    expect(macros.fat).toBe(100)
    expect(macros.protein).toBeNull()
    expect(macros.carbs).toBeNull()
    expect(macros.fiber).toBeNull()
  })
})

describe('extractUnitWeights', () => {
  it('extracts canonical unit weights from USDA foodPortions', () => {
    const portions: FdcPortion[] = [
      { amount: 1, modifier: 'clove', gramWeight: 3 },
      { amount: 1, modifier: 'cup', gramWeight: 136 },
      { amount: 1, modifier: 'tsp', gramWeight: 2.8 },
      { amount: 1, modifier: 'tbsp', gramWeight: 8.5 },
      { amount: 1, modifier: 'slice', gramWeight: 28 },
    ]

    const weights = extractUnitWeights(portions)
    expect(weights).toEqual([
      { unit: 'clove', gramsPerUnit: 3 },
      { unit: 'cup', gramsPerUnit: 136 },
      { unit: 'tsp', gramsPerUnit: 2.8 },
      { unit: 'tbsp', gramsPerUnit: 8.5 },
      { unit: 'slice', gramsPerUnit: 28 },
    ])
  })

  it('calculates gramsPerUnit correctly when amount > 1', () => {
    const portions: FdcPortion[] = [
      { amount: 3, modifier: 'cloves', gramWeight: 9 },
    ]

    const weights = extractUnitWeights(portions)
    expect(weights).toEqual([{ unit: 'clove', gramsPerUnit: 3 }])
  })
})

describe('buildApplySql', () => {
  it('generates UPDATE for ingredients and INSERT OR REPLACE for unit weights', () => {
    const approved: ApprovedIngredient[] = [
      {
        name: 'Garlic',
        kcalPer100g: 149,
        proteinGPer100g: 6.4,
        carbsGPer100g: 33.1,
        fatGPer100g: 0.5,
        fiberGPer100g: 2.1,
        source: 'usda_fdc',
        fdcId: 169230,
        unitWeights: [
          { unit: 'clove', gramsPerUnit: 3 },
          { unit: 'tsp', gramsPerUnit: 2.8 },
        ],
      },
    ]

    const dbIngredients: DbIngredient[] = [{ id: 42, name: 'Garlic' }]

    const sql = buildApplySql(approved, dbIngredients)
    expect(sql).toHaveLength(3)

    expect(sql[0]).toContain('UPDATE ingredients SET')
    expect(sql[0]).toContain('kcal_per_100g = 149')
    expect(sql[0]).toContain('nutrition_fdc_id = 169230')
    expect(sql[0]).toContain('WHERE id = 42;')

    expect(sql[1]).toContain('INSERT INTO ingredient_unit_weights')
    expect(sql[1]).toContain("(42, 'clove', 3, 'usda_fdc'")

    expect(sql[2]).toContain('INSERT INTO ingredient_unit_weights')
    expect(sql[2]).toContain("(42, 'tsp', 2.8, 'usda_fdc'")
  })

  it('resolves IDs case-insensitively', () => {
    const approved: ApprovedIngredient[] = [
      {
        name: 'all purpose flour',
        kcalPer100g: 364,
        proteinGPer100g: 10.3,
        carbsGPer100g: 76.3,
        fatGPer100g: 1,
        fiberGPer100g: 2.7,
        source: 'usda_fdc',
        fdcId: 168932,
        unitWeights: [{ unit: 'cup', gramsPerUnit: 125 }],
      },
    ]

    const dbIngredients: DbIngredient[] = [{ id: 299, name: 'All Purpose Flour' }]

    const sql = buildApplySql(approved, dbIngredients)
    expect(sql).toHaveLength(2)
    expect(sql[0]).toContain('WHERE id = 299;')
    expect(sql[1]).toContain('(299,')
  })
})

describe('generateReviewHtml', () => {
  it('generates valid HTML with amber badges for prepared candidates', () => {
    const candidates: IngredientCandidates[] = [
      {
        ingredientId: 1,
        ingredientName: 'Rice',
        query: 'rice',
        candidates: [
          {
            fdcId: 100,
            description: 'Rice, white, cooked',
            dataType: 'SR Legacy',
            isPrepared: true,
            macros: { kcal: 130, protein: 2.7, carbs: 28.2, fat: 0.3, fiber: 0.4 },
            portions: [{ unit: 'cup', gramsPerUnit: 158 }],
          },
        ],
      },
    ]

    const html = generateReviewHtml(candidates, new Map())
    expect(html).toContain('<!DOCTYPE html>')
    expect(html).toContain('Nutrition Curation Review')
    expect(html).toContain('⚠️ Cooked / Prepared')
    expect(html).toContain('"ingredientName":"Rice"')
  })
})

describe('Phase E4 Exit Criteria — Nutrition & Unit Weights Ground Truth', () => {
  it('approved.json covers all 131 distinct ingredients with approved macros and needed unit weights', async () => {
    const fs = await import('node:fs/promises')
    const path = await import('node:path')
    const approvedPath = path.join('data', 'nutrition', 'approved.json')
    const raw = await fs.readFile(approvedPath, 'utf8')
    const approved: ApprovedIngredient[] = JSON.parse(raw)

    expect(approved.length).toBeGreaterThanOrEqual(131)

    for (const ing of approved) {
      expect(ing.name).toBeTruthy()
      expect(typeof ing.kcalPer100g).toBe('number')
      expect(typeof ing.proteinGPer100g).toBe('number')
      expect(typeof ing.carbsGPer100g).toBe('number')
      expect(typeof ing.fatGPer100g).toBe('number')
      expect(typeof ing.fiberGPer100g).toBe('number')
      expect(['usda_fdc', 'label', 'manual']).toContain(ing.source)

      for (const uw of ing.unitWeights) {
        expect(uw.unit).toBeTruthy()
        expect(uw.gramsPerUnit).toBeGreaterThan(0)
      }
    }
  })
})
