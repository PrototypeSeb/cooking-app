import { describe, expect, it } from 'vitest'
import {
  classifyCuisine,
  classifyMealType,
  extractAttributes,
  extractRecipeFromHtml,
  inferIngredientCategory,
  isPeanutRecipe,
  isPorkIngredient,
  normalizeMpmDescriptor,
  splitCompoundIngredientLines,
  stripInvisibleUnicode,
  stripLeadingQualifiers,
} from './import-mealprepmanual.ts'

describe('import-mealprepmanual — classification & safety', () => {
  it('detects peanut recipes strictly (D6)', () => {
    expect(
      isPeanutRecipe({
        title: 'Thai Chicken Bowls',
        keywords: [],
        articleKeywords: [],
        ingredients: [{ raw: '2 tbsp PB2 powdered peanut butter', group: 'Sauce' }],
      }),
    ).toBe(true)
    expect(
      isPeanutRecipe({
        title: 'Buffalo Chicken Biscuits',
        keywords: ['Chicken', 'Meal Prep'],
        articleKeywords: ['freezer friendly'],
        ingredients: [{ raw: '1/2 cup buffalo sauce', group: null }],
      }),
    ).toBe(false)
  })

  it('flags real pork ingredients while sparing turkey/chicken substitutes', () => {
    expect(isPorkIngredient('Bacon')).toBe(true)
    expect(isPorkIngredient('Italian Sausage')).toBe(true)
    expect(isPorkIngredient('Pork Shoulder')).toBe(true)
    expect(isPorkIngredient('Turkey Bacon')).toBe(false)
    expect(isPorkIngredient('Chicken Sausage')).toBe(false)
    expect(isPorkIngredient('Turkey Kielbasa Sausage')).toBe(false)
  })

  it('maps recipes cleanly into the 11-value meal_type taxonomy', () => {
    expect(classifyMealType({ title: 'Creamy Sausage White Bean Pasta', categories: ['Entrée'], articleSections: [], keywords: ['pasta'], articleKeywords: [] })).toBe('Pasta/Noodle')
    expect(classifyMealType({ title: 'Chicken Tortilla Soup', categories: ['Entrée'], articleSections: [], keywords: [], articleKeywords: [] })).toBe('Soup')
    expect(classifyMealType({ title: 'Breakfast Burritos', categories: ['Breakfast'], articleSections: [], keywords: [], articleKeywords: [] })).toBe('Breakfast')
    expect(classifyMealType({ title: 'Buffalo Chicken Biscuits', categories: ['Snack'], articleSections: ['Meal Prep', 'Snack'], keywords: ['freezer friendly'], articleKeywords: [] })).toBe('Snack')
    expect(classifyMealType({ title: 'Chipotle Black Beans', categories: ['Buffet Prep'], articleSections: ['Buffet Prep'], keywords: [], articleKeywords: [] })).toBe('Side')
  })

  it('classifies cuisines into the live taxonomy', () => {
    expect(classifyCuisine({ title: 'Big Boy Korean BBQ Beef Bowls', cuisines: ['meal prep'], keywords: [], articleKeywords: [] })).toBe('Korean')
    expect(classifyCuisine({ title: 'Chicken Fajita Fried Rice', cuisines: ['Mexican'], keywords: [], articleKeywords: [] })).toBe('Mexican')
  })

  it('extracts Freezer Friendly, Batch Prep, and Fast attributes', () => {
    const attrs = extractAttributes({
      url: 'https://mealprepmanual.com/buffalo-chicken-biscuits/',
      slug: 'buffalo-chicken-biscuits',
      title: 'Buffalo Chicken Biscuits',
      description: 'Freeze them in Snack City!',
      imageUrl: null,
      imageFile: null,
      servings: 80,
      yieldLabel: '80 biscuits',
      prepTimeMinutes: 30,
      cookTimeMinutes: 45,
      totalTimeMinutes: 75,
      categories: ['Snack'],
      articleSections: ['Meal Prep', 'Snack'],
      articleKeywords: ['Gluten Free', 'Under 500 Calories'],
      cuisines: ['American'],
      keywords: ['freezer friendly'],
      equipment: ['Air Fryer'],
      ingredients: [],
      stepTexts: [],
      notes: null,
      storageNotes: null,
      nutritionText: null,
    })
    expect(attrs).toEqual(expect.arrayContaining(['Meal Prep', 'Freezer Friendly', 'Batch Prep', 'Gluten Free', 'Healthy']))
  })

  it('parses JSON-LD Recipe + HowToSection headers from HTML', () => {
    const html = `
      <html><head>
        <script type="application/ld+json">${JSON.stringify({
          '@context': 'https://schema.org',
          '@graph': [
            {
              '@type': 'Article',
              articleSection: ['Meal Prep', 'Snack'],
              keywords: ['Freezer Friendly', 'Under 500 Calories'],
            },
            {
              '@type': 'Recipe',
              name: 'Buffalo Chicken Biscuits',
              image: ['https://mealprepmanual.com/img.png'],
              recipeYield: ['80', '80 biscuits'],
              prepTime: 'PT30M',
              cookTime: 'PT45M',
              totalTime: 'PT75M',
              recipeCategory: ['Snack'],
              recipeCuisine: ['American'],
              recipeIngredient: ['1¼ lb chicken breast', '2 cups cheddar'],
              recipeInstructions: [
                {
                  '@type': 'HowToSection',
                  name: 'For the Chicken',
                  itemListElement: [{ '@type': 'HowToStep', text: 'Boil chicken 20 minutes.' }],
                },
                {
                  '@type': 'HowToSection',
                  name: 'Bake',
                  itemListElement: [{ '@type': 'HowToStep', text: 'Bake at 375F for 25 minutes.' }],
                },
              ],
            },
          ],
        })}</script>
      </head><body><p>Store these in the freezer for up to 3 months and reheat in the air fryer.</p></body></html>
    `
    const parsed = extractRecipeFromHtml(html, 'https://mealprepmanual.com/buffalo-chicken-biscuits/')
    expect(parsed).not.toBeNull()
    expect(parsed?.title).toBe('Buffalo Chicken Biscuits')
    expect(parsed?.servings).toBe(80)
    expect(parsed?.yieldLabel).toBe('80 biscuits')
    expect(parsed?.stepTexts).toEqual([
      '## For the Chicken',
      'Boil chicken 20 minutes.',
      '## Bake',
      'Bake at 375F for 25 minutes.',
    ])
    expect(parsed?.storageNotes).toMatch(/freezer/i)
  })

  it('strips invisible Unicode artifacts (WPRM \\u2063), trailing phrases, and leading qualifiers', () => {
    expect(stripInvisibleUnicode('Liquid Egg Whites\u2063\u2063')).toBe('Liquid Egg Whites')
    expect(normalizeMpmDescriptor('Olive Oil to taste\u2063 (optional)')).toBe('Olive Oil')
    expect(stripLeadingQualifiers('Boneless Skinless Chicken Breast')).toBe('Chicken Breast')
    expect(stripLeadingQualifiers('Plain Nonfat Greek Yogurt')).toBe('Greek Yogurt')
  })

  it('splits compound "salt and pepper" lines so neither becomes a bogus ingredient', () => {
    const out = splitCompoundIngredientLines([{ raw: 'Salt and pepper to taste\u2063', group: null }])
    expect(out).toEqual([
      { raw: 'salt', group: null },
      { raw: 'black pepper', group: null },
    ])
  })

  it('categorizes Onion Powder and Salt as Spices, and Mushrooms/Carrots as Vegetable', () => {
    expect(inferIngredientCategory('Onion Powder').ingredientType).toBe('Spices')
    expect(inferIngredientCategory('Salt').ingredientType).toBe('Spices')
    expect(inferIngredientCategory('Mushrooms').ingredientType).toBe('Vegetable')
    expect(inferIngredientCategory('Carrots').ingredientType).toBe('Vegetable')
    expect(inferIngredientCategory('Red Bell Pepper').ingredientType).toBe('Vegetable')
  })

  it('classifies Buffet Prep components as Main or Side before Bowl/Sandwich heuristics', () => {
    expect(
      classifyMealType({
        title: 'Chipotle Chicken for Burrito Bowls',
        categories: ['Buffet Prep'],
        articleSections: ['Buffet Prep'],
        keywords: [],
        articleKeywords: [],
      }),
    ).toBe('Main')
    expect(
      classifyMealType({
        title: 'Chipotle Cilantro Lime Rice',
        categories: ['Buffet Prep'],
        articleSections: ['Buffet Prep'],
        keywords: [],
        articleKeywords: [],
      }),
    ).toBe('Side')
  })
})
