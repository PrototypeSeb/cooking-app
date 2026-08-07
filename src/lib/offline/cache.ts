/**
 * Phase 2B (§8.4) — the read-through cache. `src/lib/api.ts`'s
 * `fetchPlan`/`fetchGroceryList`/`fetchIngredientMaster` write here on every
 * successful network response and fall back to here on any network failure.
 * `src/lib/offline/queue.ts` also patches these same documents optimistically
 * when an op is queued offline — see that file's header for why that's not
 * just cosmetic.
 *
 * Type-only imports from `../api` (no runtime import) to avoid a cycle:
 * api.ts imports these *functions* at runtime; this file only needs api.ts's
 * *shapes*.
 *
 * `subscribeCacheChanged` exists because of a real race found live during
 * this phase's own Browser-pane verification (see docs/PROGRESS.md): a
 * component calls `submitOp` → (queued, cache optimistically patched) →
 * `onChanged()` → its own `fetchGroceryList()`. When online, that refetch
 * can race the still-in-flight `POST /api/ops` and land first, overwriting
 * the just-applied optimistic patch with pre-write server state — and
 * nothing then told the mounted component to re-render once
 * `reconcileAfterFlush` later wrote the *correct* state back into the
 * cache. `setCachedPlan`/`setCachedGroceryList` now notify subscribers on
 * every write (optimistic or network) so a page can re-run its own
 * `load()` when the cache changes for a reason it didn't directly cause.
 */
import { idbDelete, idbGet, idbGetAll, idbPut, idbReplaceAll, STORE_CACHE, STORE_RECIPE_CACHE } from './idb'
import type { GroceryList, IngredientMasterItem, Plan, RecipeDetail } from '../api'

interface CacheEnvelope<T> {
  key: string
  data: T
  cachedAt: string
}

async function getCached<T>(key: string): Promise<T | undefined> {
  const row = await idbGet<CacheEnvelope<T>>(STORE_CACHE, key)
  return row?.data
}

async function setCached<T>(key: string, data: T): Promise<void> {
  await idbPut(STORE_CACHE, { key, data, cachedAt: new Date().toISOString() } satisfies CacheEnvelope<T>)
}

export type CacheKey = 'plan' | 'grocery-list'
type CacheChangeListener = (key: CacheKey) => void
const cacheChangeListeners = new Set<CacheChangeListener>()

export function subscribeCacheChanged(cb: CacheChangeListener): () => void {
  cacheChangeListeners.add(cb)
  return () => {
    cacheChangeListeners.delete(cb)
  }
}

/**
 * §8.4's own scenario, taken literally — "days after the last sync,"
 * meaning a full page reload while offline, not just a still-open tab.
 * The session cookie is HttpOnly (workers/api/src/auth.ts) by design, so
 * the client can never inspect it directly; the only way to know "am I
 * logged in" is asking the server, which is exactly what's unavailable
 * offline. Used by `checkSession` in ../api.ts to decide whether a network
 * failure there means "let them into their own previously-synced offline
 * data" rather than stranding them on the passcode gate with no way to
 * reach it either.
 */
export async function hasCachedSessionData(): Promise<boolean> {
  const plan = await getCachedPlan()
  return plan !== undefined
}

export const getCachedPlan = () => getCached<Plan>('plan')
export async function setCachedPlan(plan: Plan): Promise<void> {
  await setCached('plan', plan)
  cacheChangeListeners.forEach((cb) => cb('plan'))
}

export const getCachedGroceryList = () => getCached<GroceryList>('grocery-list')
export async function setCachedGroceryList(list: GroceryList): Promise<void> {
  await setCached('grocery-list', list)
  cacheChangeListeners.forEach((cb) => cb('grocery-list'))
}

export const getCachedIngredientMaster = () => getCached<IngredientMasterItem[]>('ingredients-master')
export const setCachedIngredientMaster = (items: IngredientMasterItem[]) => setCached('ingredients-master', items)

interface RecipeCacheEnvelope {
  slug: string
  data: RecipeDetail
  cachedAt: string
}

export async function getCachedRecipe(slug: string): Promise<RecipeDetail | undefined> {
  const row = await idbGet<RecipeCacheEnvelope>(STORE_RECIPE_CACHE, slug)
  return row?.data
}

export async function setCachedRecipe(detail: RecipeDetail): Promise<void> {
  await idbPut(STORE_RECIPE_CACHE, { slug: detail.slug, data: detail, cachedAt: new Date().toISOString() } satisfies RecipeCacheEnvelope)
}

/**
 * §8.4: "not cached: the full 193-recipe library" — every time the plan is
 * refreshed, drop any cached recipe detail that isn't for one of this
 * week's planned slugs, rather than letting the store grow unbounded as
 * recipes get viewed over time.
 */
export async function pruneRecipeCache(keepSlugs: readonly string[]): Promise<void> {
  const keep = new Set(keepSlugs)
  const all = await idbGetAll<RecipeCacheEnvelope>(STORE_RECIPE_CACHE)
  const kept = all.filter((row) => keep.has(row.slug))
  if (kept.length === all.length) return
  await idbReplaceAll(STORE_RECIPE_CACHE, kept)
}

export async function clearCachedRecipe(slug: string): Promise<void> {
  await idbDelete(STORE_RECIPE_CACHE, slug)
}
