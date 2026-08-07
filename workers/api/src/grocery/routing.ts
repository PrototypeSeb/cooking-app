/**
 * §6.5 step 7 ("group by store, then aisle") + §4.7 — deterministic
 * grouping and ordering, not a learned route. The route-optimization
 * piece (§6.11 F11 — trip history informing routing patterns) is
 * explicitly P2/deferred; this file is the hand-authored walk order that
 * stands in for it until then. Both orders are plain arrays specifically
 * so they're cheap to correct after a real trip proves one wrong — not a
 * schema, not a learned model.
 */

// §3's own order — Food Lion (catch-all/quality) first since it's the
// default weekly stop; the two "deliberate lane" specialty stores (GMart,
// Compare Foods) come after Aldi (cost) since a household doesn't default
// into a 40-minute GMart run. 'Other' catches the one ingredient with no
// default_store (§4.7).
export const STORE_ORDER = ['Food Lion', 'GMart', 'Aldi', 'Compare Foods', "Sam's Club", 'Online', 'Other'] as const

// GMart (Asian, ~40 min away) and Compare Foods (Latin) are the two
// stores §3/§6.5 call out as deliberate detours — badge them so that trip
// is obviously on purpose, not an accident of grouping.
const SPECIALTY_STORES = new Set<string>(['GMart', 'Compare Foods'])
export function isSpecialtyStore(store: string): boolean {
  return SPECIALTY_STORES.has(store)
}

// Hand-authored physical walk order: perimeter aisles (produce, meat,
// deli, dairy) first, frozen held until near the end so it doesn't thaw
// in the cart, the generic middle aisles before the two specialty aisle
// clusters (Asian, Latin) since those tend to be a separate part of the
// store. 'Optional' and 'Other' (3 ingredients with no aisle set, §4.6)
// sort last on purpose — never dropped, never guessed at a real aisle.
export const AISLE_ORDER = [
  'Produce', 'Meat', 'Deli', 'Dairy', 'Bread', 'Frozen', 'Canned',
  'Middle Aisles', 'Asian Grocery Middle Aisles', 'Latin', 'Optional', 'Other',
] as const

function rank(order: readonly string[], value: string): number {
  const i = order.indexOf(value)
  return i === -1 ? order.length : i
}

export function storeRank(store: string): number {
  return rank(STORE_ORDER, store)
}

export function aisleRank(aisle: string): number {
  return rank(AISLE_ORDER, aisle)
}

/** No `default_store` (1/389, §4.7) resolves to the 'Other' bucket, never dropped. */
export function resolveStore(defaultStore: string | null): string {
  return defaultStore ?? 'Other'
}

/**
 * §4.6: 18 of 389 ingredients carry two `grocery_location` values. Picks
 * the first by canonical walk order, deterministically — never
 * duplicates a grocery line across two aisle sections. No aisle set at
 * all (3 ingredients) resolves to 'Other', never dropped.
 */
export function resolveAisle(groceryLocations: string[]): string {
  if (groceryLocations.length === 0) return 'Other'
  return [...groceryLocations].sort((a, b) => aisleRank(a) - aisleRank(b))[0]
}

export interface StoreAisleGroupable {
  store: string | null
  aisle: string | null
}

/** Sort key for rendering: store walk order, then aisle walk order within it. */
export function groupSortKey(item: StoreAisleGroupable): number {
  return storeRank(item.store ?? 'Other') * 1000 + aisleRank(item.aisle ?? 'Other')
}
