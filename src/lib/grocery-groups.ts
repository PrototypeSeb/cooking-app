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
 *
 * Design-critique finding (2026-08-09, `.impeccable/critique/`): the first
 * version of this function only merged a *consecutive* run sharing a name,
 * on the premise that aggregation naturally lands a shared ingredient's
 * lines next to each other. Live-confirmed false — the server's grocery
 * query carries no `ORDER BY`, so two lines for the same ingredient (e.g.
 * a real-amount line and a separately-generated "amount not specified"
 * line — see `lineIdentityKey`'s own `hasAmount` bucketing) can land
 * anywhere in the array relative to each other. Intermittent clustering
 * read as *worse* than none: "Bell Pepper" showed as two disconnected full
 * rows on a real list, resurrecting the exact "duplicate Ginger" problem
 * this function exists to fix. So this is a full re-group by name (stable,
 * first-occurrence order), not a consecutive-run scan — correct regardless
 * of what order the caller's rows happen to arrive in.
 *
 * Phase 7 addendum (By Section view): this function was never store-aware —
 * `groupByStoreAndAisle` was what kept a cluster's items within one store,
 * by only ever handing `clusterByName` the items of a single store/aisle
 * cell. `groupByAisle` removes that boundary on purpose, so a same-name
 * cluster in By Section mode can now legitimately span stores (e.g. a
 * "Butter" needed for one recipe sourced from Food Lion and another from
 * Aldi). Left clustering together rather than splitting by store: the
 * cluster's whole reason to exist is "same ingredient, multiple quantity
 * lines" — store was never part of that identity, and a shopper standing
 * in one aisle wants "Butter: 1 cup, 2 tbsp" read as one ingredient
 * regardless of which store each line defaults to. Each line still shows
 * its own store as a secondary label (see Grocery.tsx's `showStore` prop)
 * so the information isn't lost, just demoted from grouping key to caption.
 */
export interface NamedCluster<T> {
  name: string
  items: T[]
}

export function clusterByName<T extends { name: string }>(items: T[]): Array<NamedCluster<T>> {
  const clusters: Array<NamedCluster<T>> = []
  const byName = new Map<string, NamedCluster<T>>()
  for (const item of items) {
    const existing = byName.get(item.name)
    if (existing) {
      existing.items.push(item)
    } else {
      const cluster: NamedCluster<T> = { name: item.name, items: [item] }
      byName.set(item.name, cluster)
      clusters.push(cluster)
    }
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

/**
 * "By Section" view (Phase 7 quick win, direct user feedback): groups by
 * aisle in `AISLE_ORDER` walk order ACROSS all stores, ignoring store
 * boundaries entirely. This is the companion to `groupByStoreAndAisle`
 * for shoppers who are physically at a store other than an item's usual
 * one ("I may get an item I typically like to get from Food Lion at Aldi
 * because I happen to be there") — store becomes informational rather than
 * structural. The caller is responsible for surfacing each item's own
 * `store` field as a secondary label since this function intentionally
 * throws away store as a grouping key, not as data.
 */
export function groupByAisle<T extends { aisle: string | null }>(items: T[]): Array<AisleGroup<T>> {
  const byAisle = new Map<string, T[]>()
  for (const item of items) {
    const aisle = item.aisle ?? 'Other'
    if (!byAisle.has(aisle)) byAisle.set(aisle, [])
    byAisle.get(aisle)!.push(item)
  }
  return [...byAisle.entries()]
    .sort(([a], [b]) => rank(AISLE_ORDER, a) - rank(AISLE_ORDER, b))
    .map(([aisle, aisleItems]) => ({ aisle, items: aisleItems }))
}
