import { describe, expect, it } from 'vitest'
import { splitCompoundText, suggestIngredientName } from './cleanupText'

describe('suggestIngredientName', () => {
  it('strips a leading quantity and unit', () => {
    expect(suggestIngredientName('2 cups warm water')).toBe('Warm Water')
    expect(suggestIngredientName('1/2 cup reserved pasta water')).toBe('Reserved Pasta Water')
    expect(suggestIngredientName('1 1/2 tablespoons soy sauce')).toBe('Soy Sauce')
    expect(suggestIngredientName('½ tsp kosher salt')).toBe('Kosher Salt')
    expect(suggestIngredientName('2-3 cloves garlic')).toBe('Garlic')
    expect(suggestIngredientName('about 4 oz cream cheese')).toBe('Cream Cheese')
  })

  it('drops prep notes after the first comma', () => {
    expect(suggestIngredientName('Black pepper, to taste')).toBe('Black Pepper')
    expect(suggestIngredientName('Scallions, finely chopped')).toBe('Scallions')
  })

  it('drops parentheticals', () => {
    expect(suggestIngredientName('Coconut milk (one 14 oz can)')).toBe('Coconut Milk')
  })

  it('strips an adverb+participle prep pair', () => {
    expect(suggestIngredientName('Thinly sliced scallions')).toBe('Scallions')
    expect(suggestIngredientName('freshly grated parmesan cheese')).toBe('Parmesan Cheese')
  })

  /**
   * The single most important case here. Stripping a bare leading
   * participle would rename real ingredients out of existence, and the
   * queue exists to get names RIGHT.
   */
  it('NEVER strips a bare leading participle — those are real ingredient names', () => {
    expect(suggestIngredientName('Ground beef')).toBe('Ground Beef')
    expect(suggestIngredientName('Diced tomatoes')).toBe('Diced Tomatoes')
    expect(suggestIngredientName('Toasted sesame oil')).toBe('Toasted Sesame Oil')
    expect(suggestIngredientName('Crushed red pepper')).toBe('Crushed Red Pepper')
    expect(suggestIngredientName('Shredded mozzarella')).toBe('Shredded Mozzarella')
  })

  it('title-cases to match the ingredients master, keeping minor words lowercase', () => {
    expect(suggestIngredientName('cream of mushroom soup')).toBe('Cream of Mushroom Soup')
    expect(suggestIngredientName('salt and pepper blend')).toBe('Salt and Pepper Blend')
  })

  it('leaves an interior capital alone', () => {
    expect(suggestIngredientName('McCormick chili powder')).toBe('McCormick Chili Powder')
  })

  it('does not eat a one-word name that happens to be a unit', () => {
    expect(suggestIngredientName('Cloves')).toBe('Cloves')
  })

  it('returns empty rather than inventing something', () => {
    expect(suggestIngredientName('')).toBe('')
    expect(suggestIngredientName('   ')).toBe('')
    expect(suggestIngredientName('2 cups')).toBe('')
  })
})

describe('splitCompoundText', () => {
  it("splits the user's own example", () => {
    expect(splitCompoundText('White vinegar and Thai chile flakes')).toEqual(['White Vinegar', 'Thai Chile Flakes'])
  })

  it('splits on commas, ampersands and plus signs', () => {
    expect(splitCompoundText('Salt, pepper')).toEqual(['Salt', 'Pepper'])
    expect(splitCompoundText('Oil & vinegar')).toEqual(['Oil', 'Vinegar'])
    expect(splitCompoundText('Butter + flour')).toEqual(['Butter', 'Flour'])
  })

  it('handles three or more parts', () => {
    expect(splitCompoundText('Carrots, celery and onion')).toEqual(['Carrots', 'Celery', 'Onion'])
  })

  it('drops cook-instruction fragments instead of proposing them as ingredients', () => {
    expect(splitCompoundText('Black pepper, to taste')).toEqual(['Black Pepper'])
    expect(splitCompoundText('Butter, divided')).toEqual(['Butter'])
    expect(splitCompoundText('Cilantro, for garnish')).toEqual(['Cilantro'])
    expect(splitCompoundText('Chickpeas, drained and rinsed')).toEqual(['Chickpeas'])
  })

  it('strips quantities and units from each part independently', () => {
    expect(splitCompoundText('2 tbsp soy sauce and 1 tsp sesame oil')).toEqual(['Soy Sauce', 'Sesame Oil'])
  })

  it('returns one element when there is nothing to split', () => {
    expect(splitCompoundText('Green onion')).toEqual(['Green Onion'])
  })

  it('de-duplicates repeated parts', () => {
    expect(splitCompoundText('Salt and salt')).toEqual(['Salt'])
  })

  it('returns an empty array when nothing usable survives', () => {
    expect(splitCompoundText('to taste')).toEqual([])
  })
})
