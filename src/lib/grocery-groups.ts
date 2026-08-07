/**
 * Client-side mirror of workers/api/src/grocery/routing.ts's STORE_ORDER
 * / AISLE_ORDER — duplicated rather than fetched over the network, since
 * it's a small, stable, display-only ordering and the item response
 * already carries `store`/`aisle` as resolved strings. If the server-side
 * walk order ever changes, update both; not worth a round trip for this.
 */
export const STORE_ORDER = ['Food Lion', 'GMart', 'Aldi', 'Compare Foods', "Sam's Club", 'Online', 'Other']
export const AISLE_ORDER = [
  'Produce', 'Meat', 'Deli', 'Dairy', 'Bread', 'Frozen', 'Canned',
  'Middle Aisles', 'Asian Grocery Middle Aisles', 'Latin', 'Optional', 'Other',
]

function rank(order: string[], value: string | null): number {
  const i = order.indexOf(value ?? 'Other')
  return i === -1 ? order.length : i
}

export interface AisleGroup<T> {
  aisle: string
  items: T[]
}

export interface StoreGroup<T> {
  store: string
  items: T[]
  aisleGroups: Array<AisleGroup<T>>
}

/** Groups items by store (walk order), then by aisle within each store. */
export function groupByStoreAndAisle<T extends { store: string | null; aisle: string | null }>(items: T[]): Array<StoreGroup<T>> {
  const byStore = new Map<string, T[]>()
  for (const item of items) {
    const store = item.store ?? 'Other'
    if (!byStore.has(store)) byStore.set(store, [])
    byStore.get(store)!.push(item)
  }

  const stores = [...byStore.entries()].sort(([a], [b]) => rank(STORE_ORDER, a) - rank(STORE_ORDER, b))

  return stores.map(([store, storeItems]) => {
    const byAisle = new Map<string, T[]>()
    for (const item of storeItems) {
      const aisle = item.aisle ?? 'Other'
      if (!byAisle.has(aisle)) byAisle.set(aisle, [])
      byAisle.get(aisle)!.push(item)
    }
    const aisleGroups = [...byAisle.entries()]
      .sort(([a], [b]) => rank(AISLE_ORDER, a) - rank(AISLE_ORDER, b))
      .map(([aisle, aisleItems]) => ({ aisle, items: aisleItems }))
    return { store, items: storeItems, aisleGroups }
  })
}
