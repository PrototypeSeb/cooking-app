import { describe, expect, it } from 'vitest'
import { AISLE_ORDER, clusterByName, groupByAisle, groupByStoreAndAisle, locationTint, STORE_ORDER } from './grocery-groups'

interface TestItem {
  id: number
  name: string
  store: string | null
  aisle: string | null
}

function item(overrides: Partial<TestItem> & { id: number }): TestItem {
  return { name: 'Item', store: 'Food Lion', aisle: 'Produce', ...overrides }
}

describe('groupByAisle', () => {
  it('orders aisles by AISLE_ORDER regardless of insertion order', () => {
    const items = [
      item({ id: 1, aisle: 'Frozen' }),
      item({ id: 2, aisle: 'Produce' }),
      item({ id: 3, aisle: 'Dairy' }),
    ]
    const groups = groupByAisle(items)
    expect(groups.map((g) => g.aisle)).toEqual(['Produce', 'Dairy', 'Frozen'])
    // Sanity: this is genuinely a prefix of the real AISLE_ORDER walk, not
    // a coincidental match on a 3-element list.
    expect(AISLE_ORDER.indexOf('Produce')).toBeLessThan(AISLE_ORDER.indexOf('Dairy'))
    expect(AISLE_ORDER.indexOf('Dairy')).toBeLessThan(AISLE_ORDER.indexOf('Frozen'))
  })

  it('merges items across stores into the same aisle group', () => {
    const items = [
      item({ id: 1, name: 'Butter', store: 'Food Lion', aisle: 'Dairy' }),
      item({ id: 2, name: 'Milk', store: 'Aldi', aisle: 'Dairy' }),
    ]
    const groups = groupByAisle(items)
    expect(groups).toHaveLength(1)
    expect(groups[0].aisle).toBe('Dairy')
    expect(groups[0].items.map((i) => i.id)).toEqual([1, 2])
    // Store survives on each item as data — groupByAisle just doesn't use
    // it as a grouping key. The caller (Grocery.tsx) is what turns this
    // into the quiet secondary "normally from Food Lion" label.
    expect(groups[0].items[0].store).toBe('Food Lion')
    expect(groups[0].items[1].store).toBe('Aldi')
  })

  it('buckets a null aisle into "Other", matching groupByStoreAndAisle', () => {
    const items = [item({ id: 1, aisle: null })]
    const groups = groupByAisle(items)
    expect(groups).toEqual([{ aisle: 'Other', items: [items[0]] }])
  })

  it('places an unrecognized aisle after every known aisle, same as an explicit "Other"', () => {
    const items = [item({ id: 1, aisle: 'Mystery Aisle' }), item({ id: 2, aisle: 'Produce' })]
    const groups = groupByAisle(items)
    expect(groups.map((g) => g.aisle)).toEqual(['Produce', 'Mystery Aisle'])
  })
})

describe('groupByAisle vs. groupByStoreAndAisle — store filtering parity', () => {
  it('groupByStoreAndAisle keeps stores separate for the same aisle', () => {
    const items = [
      item({ id: 1, name: 'Butter', store: 'Food Lion', aisle: 'Dairy' }),
      item({ id: 2, name: 'Milk', store: 'Aldi', aisle: 'Dairy' }),
    ]
    const groups = groupByStoreAndAisle(items)
    expect(groups.map((g) => g.store)).toEqual(
      [...new Set(items.map((i) => i.store!))].sort((a, b) => STORE_ORDER.indexOf(a) - STORE_ORDER.indexOf(b)),
    )
    expect(groups).toHaveLength(2)
  })
})

describe('clusterByName in a cross-store aisle group (By Section mode)', () => {
  it('clusters same-name items together even when they come from different stores', () => {
    const items = [
      item({ id: 1, name: 'Butter', store: 'Food Lion', aisle: 'Dairy' }),
      item({ id: 2, name: 'Butter', store: 'Aldi', aisle: 'Dairy' }),
    ]
    const [aisleGroup] = groupByAisle(items)
    const clusters = clusterByName(aisleGroup.items)
    expect(clusters).toHaveLength(1)
    expect(clusters[0].name).toBe('Butter')
    expect(clusters[0].items.map((i) => i.store)).toEqual(['Food Lion', 'Aldi'])
  })
})

describe('locationTint — 11 Consolidated Pantry Categories', () => {
  it('maps each of the 11 consolidated categories to its approved tint', () => {
    expect(locationTint('Bakery')).toBe('#b2622d')
    expect(locationTint('Beverage')).toBe('#0d9488')
    expect(locationTint('Dairy')).toBe('#0284c7')
    expect(locationTint('Flavors')).toBe('#8c491a')
    expect(locationTint('Fruit')).toBe('#65a30d')
    expect(locationTint('Protein')).toBe('#c67139')
    expect(locationTint('Snack')).toBe('#d97706')
    expect(locationTint('Spices')).toBe('#dc2626')
    expect(locationTint('Starch')).toBe('#b2622d')
    expect(locationTint('Store')).toBe('#8fa073')
    expect(locationTint('Vegetable')).toBe('#7a8a5e')
  })

  it('falls back to neutral tint for null or unknown category/aisle', () => {
    expect(locationTint(null)).toBe('#9b9797')
    expect(locationTint('UnknownThing')).toBe('#9b9797')
  })
})

describe('clusterByName — case-insensitive grouping', () => {
  it('clusters same-name items case-insensitively', () => {
    const items = [
      item({ id: 1, name: 'Minced Garlic' }),
      item({ id: 2, name: ' minced garlic ' }),
    ]
    const clusters = clusterByName(items)
    expect(clusters).toHaveLength(1)
    expect(clusters[0].name).toBe('Minced Garlic')
    expect(clusters[0].items.map((i) => i.id)).toEqual([1, 2])
  })
})
