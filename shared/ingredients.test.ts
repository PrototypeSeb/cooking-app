import { describe, expect, it } from 'vitest'
import {
  canonicalIngredientKey,
  canonicalizeUnit,
  formatDisplayUnit,
  isBareCountUnit,
  matchesIngredientSearch,
  singularize,
  singularizeWord,
  titleCaseIngredientName,
} from './ingredients'

describe('singularizeWord & singularize', () => {
  it('handles -oes, -ches/-shes/-xes/-zes, -ies, and irregulars while preserving -ss/-us/-is', () => {
    expect(singularizeWord('tomatoes')).toBe('tomato')
    expect(singularizeWord('potatoes')).toBe('potato')
    expect(singularizeWord('peaches')).toBe('peach')
    expect(singularizeWord('radishes')).toBe('radish')
    expect(singularizeWord('boxes')).toBe('box')
    expect(singularizeWord('berries')).toBe('berry')
    expect(singularizeWord('chiles')).toBe('chili')
    expect(singularizeWord('chilies')).toBe('chili')
    expect(singularizeWord('chillies')).toBe('chili')
    expect(singularizeWord('leaves')).toBe('leaf')
    expect(singularizeWord('halves')).toBe('half')
    expect(singularizeWord('cloves')).toBe('clove')
    expect(singularizeWord('olives')).toBe('olive')
    expect(singularizeWord('molasses')).toBe('molasses')
    expect(singularizeWord('hummus')).toBe('hummus')
    expect(singularizeWord('lemongrass')).toBe('lemongrass')
    expect(singularizeWord('asparagus')).toBe('asparagus')
    expect(singularizeWord('watercress')).toBe('watercress')
    expect(singularize('Bell Peppers')).toBe('bell pepper')
    expect(singularize('Green Chiles')).toBe('green chili')
  })
})

describe('canonicalIngredientKey', () => {
  it('strips diacritics, punctuation, and singularizes tokens', () => {
    expect(canonicalIngredientKey('Bell Pepper')).toBe('bell pepper')
    expect(canonicalIngredientKey('bell peppers')).toBe('bell pepper')
    expect(canonicalIngredientKey('  Extra-Virgin Olive Oil! ')).toBe('extra virgin olive oil')
    expect(canonicalIngredientKey('Ajíes Gustosos (Sweet Peppers)')).toBe('ajy gustoso sweet pepper')
    expect(canonicalIngredientKey('Tajín Seasoning')).toBe('tajin seasoning')
    expect(canonicalIngredientKey('Bay Leaves')).toBe('bay leaf')
  })
})

describe('canonicalizeUnit & isBareCountUnit', () => {
  it('normalizes casing, trailing periods, plurals, fluid ounces, and freeform fallbacks', () => {
    expect(canonicalizeUnit('Tbsp.')).toBe('tbsp')
    expect(canonicalizeUnit('tablespoons')).toBe('tbsp')
    expect(canonicalizeUnit('cloves')).toBe('clove')
    expect(canonicalizeUnit('fl. oz.')).toBe('fl_oz')
    expect(canonicalizeUnit('fluid ounces')).toBe('fl_oz')
    expect(canonicalizeUnit('ea.')).toBe('each')
    expect(canonicalizeUnit('pcs')).toBe('piece')
    expect(canonicalizeUnit('  ')).toBeNull()
    expect(canonicalizeUnit(null)).toBeNull()
  })

  it('unifies null, each, piece, and whole as bare count units while keeping clove/can distinct', () => {
    expect(isBareCountUnit(null)).toBe(true)
    expect(isBareCountUnit('each')).toBe(true)
    expect(isBareCountUnit('piece')).toBe(true)
    expect(isBareCountUnit('pieces')).toBe(true)
    expect(isBareCountUnit('whole')).toBe(true)
    expect(isBareCountUnit('clove')).toBe(false)
    expect(isBareCountUnit('can')).toBe(false)
    expect(isBareCountUnit('tbsp')).toBe(false)
  })
})

describe('formatDisplayUnit', () => {
  it('pluralizes count units when amount !== 1 and formats fl_oz cleanly', () => {
    expect(formatDisplayUnit('clove', 1)).toBe('clove')
    expect(formatDisplayUnit('clove', 5)).toBe('cloves')
    expect(formatDisplayUnit('can', 2)).toBe('cans')
    expect(formatDisplayUnit('bunch', 2)).toBe('bunches')
    expect(formatDisplayUnit('leaf', 3)).toBe('leaves')
    expect(formatDisplayUnit('fl_oz', 8)).toBe('fl oz')
    expect(formatDisplayUnit('tbsp', 3)).toBe('tbsp')
    expect(formatDisplayUnit('lb', 2)).toBe('lb')
  })
})

describe('titleCaseIngredientName', () => {
  it('formats ingredient names cleanly while preserving acronyms and minor words', () => {
    expect(titleCaseIngredientName('olive oil')).toBe('Olive Oil')
    expect(titleCaseIngredientName('cream of mushroom soup')).toBe('Cream of Mushroom Soup')
    expect(titleCaseIngredientName('bbq sauce')).toBe('BBQ Sauce')
    expect(titleCaseIngredientName('basil (fresh)')).toBe('Basil (Fresh)')
    expect(titleCaseIngredientName('sun-dried tomatoes')).toBe('Sun-Dried Tomatoes')
  })
})

describe('matchesIngredientSearch', () => {
  const greenOnion = { name: 'Green Onion', aliases: ['scallion', 'spring onion'] }
  const bellPepper = { name: 'Bell Pepper', aliases: [] }
  const basilFresh = { name: 'Basil (Fresh)', aliases: [] }
  const yogurt = { name: 'Greek Yogurt', aliases: [] }

  it('matches aliases, plurals, reordered parentheticals, and 2-char queries', () => {
    expect(matchesIngredientSearch(greenOnion, 'scallion').matched).toBe(true)
    expect(matchesIngredientSearch(greenOnion, 'Scallions').matched).toBe(true)
    expect(matchesIngredientSearch(bellPepper, 'bell peppers').matched).toBe(true)
    expect(matchesIngredientSearch(basilFresh, 'fresh basil').matched).toBe(true)
    expect(matchesIngredientSearch(yogurt, 'yo').matched).toBe(true)
    expect(matchesIngredientSearch(yogurt, 'y').matched).toBe(false)
  })

  it('ranks primary name matches above alias matches', () => {
    const scallionsExact = { name: 'Scallion', aliases: [] }
    const s1 = matchesIngredientSearch(scallionsExact, 'scallion').score
    const s2 = matchesIngredientSearch(greenOnion, 'scallion').score
    expect(s1).toBeGreaterThan(s2)
  })
})
