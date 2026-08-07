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

/**
 * Real-device finding: "Ginger" appeared as three separate rows on one
 * real shopping list (1 tsp, a bare "1", and one with no amount at all),
 * and "Lemon" as two — read as duplicates, though each is a genuinely
 * distinct line by design. §5.3/CLAUDE.md forbid merging them for real:
 * "never convert mass↔volume when aggregating quantities... show both
 * lines" — the underlying grocery/generate.ts identity rules (unparsed vs.
 * bare-number vs. a real unit are different *kinds* of line, not the same
 * line disagreeing with itself) are correct and Phase 2A/3 fixed real
 * cross-recipe bugs by keeping them separate. Weakening that here to make
 * the list *look* shorter would resurrect exactly the bug those phases
 * fixed.
 *
 * So this doesn't touch the math — it only changes what's ON SCREEN.
 * Lines already land adjacent in `items` (aggregation naturally groups a
 * shared ingredient's contributions together), so grouping is a plain
 * consecutive-run scan, not a re-sort: each run sharing the same `name`
 * renders as one heading with its variant amounts as sub-lines, instead of
 * repeating the full ingredient name — and repeating it is what actually
 * read as "duplicates," not the existence of more than one line.
 */
export interface NamedCluster<T> {
  name: string
  items: T[]
}

export function clusterByName<T extends { name: string }>(items: T[]): Array<NamedCluster<T>> {
  const clusters: Array<NamedCluster<T>> = []
  for (const item of items) {
    const last = clusters[clusters.length - 1]
    if (last && last.name === item.name) last.items.push(item)
    else clusters.push({ name: item.name, items: [item] })
  }
  return clusters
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
