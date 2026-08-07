import { describe, expect, it } from 'vitest'
import { groupByStoreAndAisle } from './grocery-groups'

interface Item {
  id: number
  store: string | null
  aisle: string | null
}

describe('groupByStoreAndAisle', () => {
  it('groups by store in walk order, then aisle within store', () => {
    const items: Item[] = [
      { id: 1, store: 'GMart', aisle: 'Asian Grocery Middle Aisles' },
      { id: 2, store: 'Food Lion', aisle: 'Frozen' },
      { id: 3, store: 'Food Lion', aisle: 'Produce' },
    ]
    const groups = groupByStoreAndAisle(items)
    expect(groups.map((g) => g.store)).toEqual(['Food Lion', 'GMart'])
    expect(groups[0].aisleGroups.map((a) => a.aisle)).toEqual(['Produce', 'Frozen'])
    expect(groups[0].aisleGroups[0].items).toEqual([items[2]])
  })

  it('buckets a null store/aisle into Other, never dropping the item', () => {
    const items: Item[] = [{ id: 1, store: null, aisle: null }]
    const groups = groupByStoreAndAisle(items)
    expect(groups).toHaveLength(1)
    expect(groups[0].store).toBe('Other')
    expect(groups[0].aisleGroups[0].aisle).toBe('Other')
  })

  it('sorts an unrecognized store/aisle after all known ones', () => {
    const items: Item[] = [
      { id: 1, store: 'A New Store', aisle: 'Produce' },
      { id: 2, store: 'Food Lion', aisle: 'Produce' },
    ]
    const groups = groupByStoreAndAisle(items)
    expect(groups.map((g) => g.store)).toEqual(['Food Lion', 'A New Store'])
  })
})
