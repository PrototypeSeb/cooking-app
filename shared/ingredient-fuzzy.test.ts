import { describe, expect, it } from 'vitest'
import {
  classifyIngredientPair,
  damerauLevenshtein,
  findSimilarMasterMatch,
  isBoundedTypoMatch,
} from './ingredient-fuzzy'

describe('damerauLevenshtein', () => {
  it('computes insert, delete, substitute, and adjacent transposition distances', () => {
    expect(damerauLevenshtein('yogurt', 'yoghurt')).toBe(1)
    expect(damerauLevenshtein('avocado', 'avacado')).toBe(1)
    expect(damerauLevenshtein('onoin', 'onion')).toBe(1) // transposition
    expect(damerauLevenshtein('worcestershire', 'worcesteshire')).toBe(1)
    expect(damerauLevenshtein('', 'abc')).toBe(3)
    expect(damerauLevenshtein('abc', 'abc')).toBe(0)
  })
})

describe('isBoundedTypoMatch — positive typo/near-duplicate pairs', () => {
  it.each([
    ['Greek Yogurt', 'Greek Yoghurt'],
    ['Monterey Jack', 'Monterrey Jack'],
    ['Avocado', 'Avacado'],
    ['Jalapeno', 'Jalpeno'],
    ['Mozzarella', 'Mozarella'],
    ['Bread Crumbs', 'Breadcrumbs'],
    ['Worcestershire Sauce', 'Worcesteshire Sauce'],
  ])('detects typo pair %s ↔ %s', (a, b) => {
    expect(isBoundedTypoMatch(a, b)).toBe(true)
    expect(isBoundedTypoMatch(b, a)).toBe(true)
  })
})

describe('isBoundedTypoMatch — precision guards (negative invariants)', () => {
  it.each([
    ['Cilantro', 'Culantro'],
    ['Cilantro', 'Culantro (Recao)'],
    ['Rice Vinegar', 'White Vinegar'],
    ['Red Onion', 'Green Onion'],
    ['Black Pepper', 'Bell Pepper'],
    ['Chicken Breast', 'Chicken Thigh'],
    ['Heavy Cream', 'Sour Cream'],
    ['Dried Thyme', 'Fresh Thyme'],
    ['Ground Cumin', 'Whole Cumin'],
    ['Sweet Potato', 'Hot Potato'],
    ['Tomato (Big)', 'Tomato (Roma)'],
    ['Plantains (Green)', 'Plantains (Ripe/Yellow)'],
    ['Salami', 'Salmon'],
    ['Ramen', 'Ramune'],
    ['Radish', 'Relish'],
    ['Pita', 'Pizza'],
    ['Pork', 'Corn'],
    ['Mango', 'Panko'],
    ['Hoisin', 'Raisin'],
  ])('never flags distinct ingredients %s ↔ %s as typos', (a, b) => {
    expect(isBoundedTypoMatch(a, b)).toBe(false)
    expect(isBoundedTypoMatch(b, a)).toBe(false)
  })
})

describe('classifyIngredientPair', () => {
  it('prioritizes identical > contained > synonym > typo', () => {
    expect(classifyIngredientPair('Scallions', 'Scallion')).toBe('identical')
    expect(classifyIngredientPair('Olive Oil', 'Extra Virgin Olive Oil')).toBe('contained')
    expect(classifyIngredientPair('Green Onion', 'Scallion')).toBe('synonym')
    expect(classifyIngredientPair('Greek Yogurt', 'Greek Yoghurt')).toBe('typo')
    expect(classifyIngredientPair('Black Pepper', 'Bell Pepper')).toBeNull()
  })
})

describe('findSimilarMasterMatch', () => {
  const master = [
    { id: 1, name: 'Green Onion', aliases: [] },
    { id: 2, name: 'Greek Yogurt', aliases: [] },
    { id: 3, name: 'Bell Pepper', aliases: ['Sweet Pepper'] },
  ]

  it('finds exact matches first, then synonyms, then bounded typos', () => {
    expect(findSimilarMasterMatch('bell peppers', master)).toMatchObject({ kind: 'exact', item: { id: 3 } })
    expect(findSimilarMasterMatch('sweet peppers', master)).toMatchObject({ kind: 'exact', item: { id: 3 } })
    expect(findSimilarMasterMatch('Scallions', master)).toMatchObject({ kind: 'synonym', item: { id: 1 } })
    expect(findSimilarMasterMatch('Greek Yoghurt', master)).toMatchObject({ kind: 'typo', item: { id: 2 } })
    expect(findSimilarMasterMatch('Black Pepper', master)).toBeNull()
  })

  it('respects excludeId', () => {
    expect(findSimilarMasterMatch('Green Onion', master, 1)).toBeNull()
  })
})
