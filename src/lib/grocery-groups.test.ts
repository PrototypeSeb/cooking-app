import { describe, expect, it } from 'vitest'
import { clusterByName, groupByStoreAndAisle } from './grocery-groups'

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

/**
 * Real-device finding: "Ginger" rendered as three separate rows, "Lemon"
 * as two — each a genuinely distinct line (different unit, or no unit
 * parsed at all) per §5.3's "never convert units, show both lines" rule,
 * but reading as duplicates because the full name repeated on every row.
 */
describe('clusterByName', () => {
  it('groups a consecutive run sharing a name into one cluster', () => {
    const items = [{ id: 1, name: 'Ginger' }, { id: 2, name: 'Ginger' }, { id: 3, name: 'Ginger' }]
    const clusters = clusterByName(items)
    expect(clusters).toHaveLength(1)
    expect(clusters[0]).toEqual({ name: 'Ginger', items })
  })

  it('never merges the underlying items — every original row survives', () => {
    const items = [{ id: 1, name: 'Ginger' }, { id: 2, name: 'Ginger' }]
    const clusters = clusterByName(items)
    expect(clusters[0].items.map((i) => i.id)).toEqual([1, 2])
  })

  it('keeps distinct names as separate clusters, in order', () => {
    const items = [{ id: 1, name: 'Lemon' }, { id: 2, name: 'Lemon' }, { id: 3, name: 'Arugula' }]
    const clusters = clusterByName(items)
    expect(clusters.map((c) => c.name)).toEqual(['Lemon', 'Arugula'])
    expect(clusters[0].items).toHaveLength(2)
    expect(clusters[1].items).toHaveLength(1)
  })

  /**
   * Design-critique finding (2026-08-09): the server's grocery query has no
   * `ORDER BY`, so two lines for the same ingredient (a real-amount line
   * and a separately-bucketed "amount not specified" line, say) can land
   * anywhere relative to each other — live-confirmed as "Bell Pepper"
   * showing as two disconnected rows. Merging across a gap, not just a
   * consecutive run, is what actually fixes that.
   */
  it('merges the same name across a non-adjacent gap, at the first-seen position', () => {
    const items = [{ id: 1, name: 'Onion' }, { id: 2, name: 'Carrot' }, { id: 3, name: 'Onion' }]
    const clusters = clusterByName(items)
    expect(clusters.map((c) => c.name)).toEqual(['Onion', 'Carrot'])
    expect(clusters[0].items.map((i) => i.id)).toEqual([1, 3])
    expect(clusters[1].items.map((i) => i.id)).toEqual([2])
  })

  it('handles an empty list', () => {
    expect(clusterByName([])).toEqual([])
  })
})
