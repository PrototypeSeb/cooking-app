import { describe, expect, it } from 'vitest'
import { aisleRank, groupSortKey, isSpecialtyStore, resolveAisle, resolveStore, storeRank } from './routing'

describe('resolveStore', () => {
  it('passes a real store through unchanged', () => {
    expect(resolveStore('Food Lion')).toBe('Food Lion')
  })

  it('falls back to Other for the 1 ingredient with no default_store (§4.7)', () => {
    expect(resolveStore(null)).toBe('Other')
  })
})

describe('resolveAisle', () => {
  it('picks the earlier-walk-order aisle deterministically for a two-aisle ingredient (§4.6, 18 rows)', () => {
    expect(resolveAisle(['Frozen', 'Produce'])).toBe('Produce')
  })

  it('is deterministic regardless of input order', () => {
    expect(resolveAisle(['Produce', 'Frozen'])).toBe('Produce')
  })

  it('falls back to Other for the 3 ingredients with no aisle set, never dropping the line', () => {
    expect(resolveAisle([])).toBe('Other')
  })

  it('passes a single aisle through unchanged', () => {
    expect(resolveAisle(['Dairy'])).toBe('Dairy')
  })
})

describe('isSpecialtyStore', () => {
  it('flags GMart and Compare Foods as specialty', () => {
    expect(isSpecialtyStore('GMart')).toBe(true)
    expect(isSpecialtyStore('Compare Foods')).toBe(true)
  })

  it('does not flag the catch-all or bulk stores', () => {
    expect(isSpecialtyStore('Food Lion')).toBe(false)
    expect(isSpecialtyStore('Aldi')).toBe(false)
    expect(isSpecialtyStore("Sam's Club")).toBe(false)
  })
})

describe('storeRank / aisleRank', () => {
  it('ranks Food Lion before the specialty stores', () => {
    expect(storeRank('Food Lion')).toBeLessThan(storeRank('GMart'))
    expect(storeRank('Food Lion')).toBeLessThan(storeRank('Compare Foods'))
  })

  it('ranks an unknown store after every known one', () => {
    expect(storeRank('Some New Store')).toBeGreaterThan(storeRank("Sam's Club"))
  })

  it('ranks Produce before Frozen before Middle Aisles', () => {
    expect(aisleRank('Produce')).toBeLessThan(aisleRank('Frozen'))
    expect(aisleRank('Frozen')).toBeLessThan(aisleRank('Middle Aisles'))
  })

  it('ranks Optional and Other last', () => {
    expect(aisleRank('Optional')).toBeGreaterThan(aisleRank('Latin'))
    expect(aisleRank('Other')).toBeGreaterThanOrEqual(aisleRank('Optional'))
  })
})

describe('groupSortKey', () => {
  it('sorts primarily by store, then by aisle within a store', () => {
    const items = [
      { store: 'GMart', aisle: 'Asian Grocery Middle Aisles' },
      { store: 'Food Lion', aisle: 'Frozen' },
      { store: 'Food Lion', aisle: 'Produce' },
    ]
    const sorted = [...items].sort((a, b) => groupSortKey(a) - groupSortKey(b))
    expect(sorted).toEqual([
      { store: 'Food Lion', aisle: 'Produce' },
      { store: 'Food Lion', aisle: 'Frozen' },
      { store: 'GMart', aisle: 'Asian Grocery Middle Aisles' },
    ])
  })

  it('treats null store/aisle as Other', () => {
    expect(groupSortKey({ store: null, aisle: null })).toBe(groupSortKey({ store: 'Other', aisle: 'Other' }))
  })
})
