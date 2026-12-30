/**
 * Typed fetch wrappers for the Worker API (workers/api/src/routes/*).
 * Same-origin, cookie-based session — no base URL, no auth header
 * plumbing (see workers/api/src/auth.ts for why).
 *
 * Phase 2B (§8.4): `fetchPlan`/`fetchGroceryList`/`fetchIngredientMaster`/
 * `fetchRecipeDetail` are read-through caches — network first, write-through
 * to IndexedDB (src/lib/offline/cache.ts) on success, fall back to whatever
 * was last cached on any network failure. `submitOp` delegates to
 * src/lib/offline/queue.ts's `enqueueOp` (same `Promise<boolean>` contract
 * as before — no call-site changes anywhere in src/).
 */
import { getCachedGroceryList, getCachedIngredientMaster, getCachedPlan, getCachedRecipe, hasCachedSessionData, pruneRecipeCache, setCachedGroceryList, setCachedIngredientMaster, setCachedPlan, setCachedRecipe } from './offline/cache'
import { pruneThumbCache, warmThumbCache } from './offline/images'
import { enqueueOp, setDemoOpPatcher, setReconciler, setUnauthorizedHandler } from './offline/queue'
import { fetchWithTimeout, isOnline } from './offline/network-status'
import { isDemoMode, registerDemoResetHook, setDemoMode } from './demo'
import { recordTiming } from './timing'
import { matchesIngredientSearchWithSynonyms } from '../../shared/culinary-synonyms'
import type { QuantityBucket } from '../../shared/ingredients'
import type { RecipeNutrition } from '../../shared/nutrition'

export type { QuantityBucket }
export type {
  MacroNutrients,
  NutritionCoverage,
  NutritionCoverageStatus,
  NutritionGap,
  NutritionGapReason,
  RecipeNutrition,
} from '../../shared/nutrition'

export interface RecipeSummary {
  id: number
  slug: string
  title: string
  mealType: string | null
  cuisine: string | null
  cookTimeMinutes: number | null
  prepTimeMinutes: number | null
  servings: number
  attributes: string[]
  equipment: string[]
  origin: string | null
  recipeVerified: boolean
  isComponent: boolean
  createdAt: string
  timesCooked: number
  hasRecipe: boolean
  heroImageKey: string | null
  ingredientSearchBlob: string
}

export interface RecipeIngredientView {
  name: string
  amount: number | null
  unit: string | null
  prepNote: string | null
  group: string | null
  isOptional: boolean
  /** §6.9: null for a display-text-only line with no matched master row — stays untappable. */
  ingredientId: number | null
}

export interface RecipeStepView {
  dependsOnSteps?: number[]
  stepNumber: number
  text: string
  durationMinutes: number | null
  isPassive: boolean
  station: string | null
  partLabel?: string | null
}

export interface RecipeComponentView {
  steps?: RecipeStepView[]
  ingredients?: RecipeIngredientView[]
  slug: string
  title: string
  isRequired: boolean
  heroImageKey: string | null
  inStock: boolean
}

export interface RecipeDetail extends RecipeSummary {
  notes: string | null
  sourceCitation: string | null
  sourceUrl: string | null
  ingredients: RecipeIngredientView[]
  steps: RecipeStepView[]
  components: RecipeComponentView[]
  nutrition?: RecipeNutrition | null
}

export class UnauthorizedError extends Error {
  constructor() {
    super('Unauthorized')
    this.name = 'UnauthorizedError'
  }
}

/**
 * §8.4a follow-up: `fetchPlan`/`fetchGroceryList` below return a cached copy
 * immediately and refresh over the network in the background (see
 * `staleWhileRevalidate`) — nobody's awaiting that background call, so a
 * session that expired mid-background-refresh can't reject its way to the
 * caller the way a foreground 401 always could. This is the one channel
 * that still forces a re-login instead of the app quietly going stale
 * forever. App.tsx subscribes once, globally.
 */
type UnauthorizedListener = () => void
const unauthorizedListeners = new Set<UnauthorizedListener>()
export function subscribeUnauthorized(cb: UnauthorizedListener): () => void {
  unauthorizedListeners.add(cb)
  return () => unauthorizedListeners.delete(cb)
}
function notifyUnauthorized(): void {
  unauthorizedListeners.forEach((cb) => cb())
}

/**
 * §8.4a: the store-relevant reads (plan, grocery list) are stale-while-
 * revalidate, not network-first — network-first meant the store screen
 * waited on the network's full round trip even when a perfect copy already
 * sat in IndexedDB, which is the leading suspect behind "still feels slow,
 * the whole trip" surviving Phase 2B's timeout-bounding fix. When a cached
 * copy exists, it's returned immediately and `refresh` runs in the
 * background; `setCachedPlan`/`setCachedGroceryList` already notify
 * `subscribeCacheChanged` on success (Phase 2B, built for the optimistic-
 * patch race), which is what makes an already-mounted screen pick up the
 * fresher data a beat later with no new plumbing. A background failure
 * leaves the cache exactly as stale as network-first's own cache-fallback
 * left it — the only new case handled specially is `UnauthorizedError`,
 * routed to `notifyUnauthorized` since nothing here is awaiting it directly.
 */
async function staleWhileRevalidate<T>(getCached: () => Promise<T | undefined>, refresh: () => Promise<T>, label: string): Promise<T> {
  const start = typeof performance === 'undefined' ? Date.now() : performance.now()
  const cached = await getCached()
  if (cached !== undefined) {
    // §8.4a's timing readout (Settings.tsx): this is the number that should
    // be near-zero if the cache-first change above is actually doing its
    // job — see timing.ts's header.
    recordTiming({
      label,
      kind: 'cache',
      durationMs: Math.round((typeof performance === 'undefined' ? Date.now() : performance.now()) - start),
      ok: true,
      at: new Date().toISOString(),
    })
    // In Option B2 Demo Mode, the server Demo D1 is strictly read-only and
    // local edits live in IndexedDB — skip background revalidation so server
    // reads never clobber the visitor's local check-offs or meal-pool edits.
    if (!isDemoMode()) {
      refresh().catch((err) => {
        if (err instanceof UnauthorizedError) notifyUnauthorized()
      })
    }
    return cached
  }
  return refresh()
}

/**
 * Real-device finding (see docs/PROGRESS.md's Phase 2B addenda): tapping
 * into the Recipes tab in real airplane mode left it stuck on a barely-
 * visible "Loading recipes…" for a long time — read as "blank" — because
 * `fetch()`'s actual rejection latency under real airplane-mode network-
 * stack conditions is nothing like the near-instant "connection refused"
 * this project's local verification used as its offline stand-in.
 * `fetchRecipes` has no offline fallback at all, by design (§8.4: "not
 * cached: the full 193-recipe library") — but it still needs to fail
 * *fast* and *clearly* rather than hang indefinitely.
 *
 * Every call through `apiFetch` checks `navigator.onLine` first and bails
 * immediately without attempting the network at all *when that's
 * accurate* — but a second real-device round found `navigator.onLine`
 * itself unreliable (a documented iOS Safari quirk: it can report `true`
 * regardless of actual connectivity), which meant every single action felt
 * slow for the whole trip, not just once. `fetchWithTimeout`
 * (offline/network-status.ts) is the actual safety net — every attempt
 * that does go out is bounded, so a lying `navigator.onLine` costs at most
 * one timeout, never an indefinite hang. Callers with a cache fallback
 * (fetchPlan/fetchGroceryList/fetchIngredientMaster/fetchRecipeDetail)
 * benefit the same way — they now fail into their cache fallback faster,
 * not just ones (like fetchRecipes) that have none.
 */
export class OfflineError extends Error {
  constructor() {
    super('Offline')
    this.name = 'OfflineError'
  }
}

async function apiFetch(input: string, init?: RequestInit, timeoutMs?: number): Promise<Response> {
  if (!isOnline()) throw new OfflineError()
  const res = await fetchWithTimeout(input, init, timeoutMs)
  if (res.status === 401) throw new UnauthorizedError()
  return res
}

/**
 * §8.4a: the default 4s bound (network-status.ts's `NETWORK_TIMEOUT_MS`) is
 * right for a *cache-backed* read — its whole point is failing fast into
 * the fallback. But a handful of reads have no cache to fall back to at all
 * (§8.4 deliberately excludes them: the full recipe library, the pantry,
 * guided-pick options, settings) — for those, the same 4s bound doesn't
 * "fail fast into a fallback," it just fails, on a connection that was
 * genuinely working and would have come back with an answer a few seconds
 * later. `fetchRecipes`/`fetchPantry`/`fetchPickOptions`/`requestPick`/
 * `fetchSettings` use this longer bound instead — slow is still better than
 * wrong-shaped-fast-fail when there's nothing behind it to fall back to.
 */
export const SLOW_READ_TIMEOUT_MS = 12_000

/**
 * Phase 2B finding, live (see docs/PROGRESS.md): this had no offline
 * fallback at all — a network failure rejected uncaught, App.tsx's
 * `authState` never left 'checking', and a fully offline reload hung on a
 * blank screen forever. That's the opposite of §8.4's point: the whole
 * reason to install the app is to survive exactly that reload. The session
 * cookie is HttpOnly, so there's no way to check it locally — offline, this
 * now trusts a previously-synced cache instead of demanding a passcode the
 * server isn't reachable to verify anyway.
 */
export async function checkSession(): Promise<boolean> {
  if (!isOnline()) return hasCachedSessionData()
  try {
    const res = await fetchWithTimeout('/api/session')
    if (!res.ok) return false
    const body = (await res.json()) as { authenticated: boolean; demoMode?: boolean }
    setDemoMode(Boolean(body.demoMode))
    return body.authenticated
  } catch {
    return hasCachedSessionData()
  }
}

/**
 * Rendered before RouterProvider/the error boundary in App.tsx even
 * exists, so this can't rely on anything catching an uncaught rejection —
 * a genuine network failure here is treated the same as a wrong passcode
 * (returns false) rather than crashing the one screen with no boundary
 * behind it. Entering a passcode has no meaningful offline path either
 * way (issuing a session needs the server), so this is purely about not
 * hanging or crashing, not about an offline fallback.
 */
export type PasscodeResult = 'ok' | 'invalid' | 'error'

export async function submitPasscodeResult(passcode: string): Promise<PasscodeResult> {
  try {
    const res = await fetchWithTimeout('/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode }),
    })
    if (res.ok) return 'ok'
    if (res.status === 401) return 'invalid'
    return 'error'
  } catch {
    return 'error'
  }
}

export async function submitPasscode(passcode: string): Promise<boolean> {
  return (await submitPasscodeResult(passcode)) === 'ok'
}

export async function logout(): Promise<void> {
  try {
    await fetchWithTimeout('/api/session', { method: 'DELETE' })
  } catch {
    // Still transition client state to unauthenticated even if offline/errored.
  }
  notifyUnauthorized()
}

// §8.4a follow-up: `fetchRecipes` has no offline cache (see the class
// comment above), so every visit to Recipes is a real network round trip
// even when the library hasn't changed since the last one. Module-level,
// not React state — RecipeLibrary unmounts/remounts across navigation, but
// the point of this cache is to survive exactly that. In-memory only (not
// IndexedDB): losing it on a full reload just costs one full fetch, same
// as today, never staleness.
let lastRecipesETag: string | null = null
let lastRecipesBody: RecipeSummary[] | null = null

export async function fetchRecipes(): Promise<RecipeSummary[]> {
  const headers = lastRecipesETag ? { 'If-None-Match': lastRecipesETag } : undefined
  const res = await apiFetch('/api/recipes', { headers }, SLOW_READ_TIMEOUT_MS)
  if (res.status === 304 && lastRecipesBody) return lastRecipesBody
  if (!res.ok) throw new Error(`Failed to load recipes: ${res.status}`)
  const body = (await res.json()) as RecipeSummary[]
  lastRecipesETag = res.headers.get('ETag')
  lastRecipesBody = body
  return body
}

export async function fetchRecipeDetail(slug: string): Promise<RecipeDetail | null> {
  try {
    const res = await apiFetch(`/api/recipes/${encodeURIComponent(slug)}`)
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`Failed to load recipe: ${res.status}`)
    const detail: RecipeDetail = await res.json()
    void setCachedRecipe(detail)
    return detail
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err
    // §8.4 only requires THIS WEEK'S planned recipes offline, but caching
    // whatever was last viewed (any recipe, not just planned ones) costs
    // nothing extra here — warmPlanRelatedCache's pruneRecipeCache call
    // below is what actually enforces "not cached: the full library" by
    // dropping anything not in the current plan on every plan refresh.
    const cached = await getCachedRecipe(slug)
    if (cached) return cached
    throw err
  }
}

export function imageUrl(heroImageKey: string, variant: 'thumb' | 'card' | 'full'): string {
  const pageId = heroImageKey.replace(/^recipes\//, '')
  return `/images/${pageId}/${variant}`
}

// ── Phase 2A: plan, grocery list, ops ──────────────────────────────────

export type Slot = 'breakfast' | 'lunch' | 'dinner' | 'batch_prep' | 'snack'
export type EntryStatus = 'planned' | 'cooked' | 'skipped'

export interface PlanEntry {
  id: number
  recipeId: number
  recipeSlug: string
  recipeTitle: string
  heroImageKey: string | null
  mealType: string | null
  /** Added with the Blend redesign: the pool's tiles overprint the cuisine
   * on the artwork, so it has to travel with the entry rather than being
   * looked up per-card against a recipe library that §8.4 deliberately
   * doesn't cache offline. */
  cuisine: string | null
  cookTimeMinutes: number | null
  isComponent: boolean
  /**
   * Retained in the schema and the payload but no longer set or read by
   * any screen — the Blend redesign dropped day assignment entirely (the
   * pool is the whole model now). Kept rather than removed because the
   * column holds real historical data and because dropping a field from a
   * cached payload shape is a migration this redesign doesn't need.
   */
  assignedDate: string | null
  slot: Slot
  status: EntryStatus
  autoAdded: boolean
  warnings: string[]
}

export interface FreezerItem {
  recipeId: number
  slug: string
  title: string
  expiresAt: string | null
  heroImageKey: string | null
}

/**
 * A component that a meal already in the pool requires and that isn't
 * currently in stock — D4's condition, computed server-side so the planner
 * and the grocery generator can never disagree about what's needed.
 *
 * `alreadyPlanned` is a state, not a filter: seeing that the one component
 * this week needs is already in batch prep is the reassurance the list
 * exists to give, and is what tells you whether to prep anything else.
 */
export interface RequiredComponent {
  recipeId: number
  slug: string
  title: string
  keepsDays: number | null
  heroImageKey: string | null
  /** Titles of the planned meals asking for it. */
  forMeals: string[]
  alreadyPlanned: boolean
}

export interface Plan {
  planId: number
  startDate: string
  entries: PlanEntry[]
  freezer: FreezerItem[]
  /** Optional so a plan cached by an older build still parses — `?? []`. */
  requiredComponents?: RequiredComponent[]
}

/**
 * Runs `tasks` with at most `limit` in flight at once, rather than firing
 * every task at the same instant (`Promise.all`'s default). §8.4a follow-up:
 * `warmPlanRelatedCache` below used to fan out one request per planned
 * entry (up to 10) plus the ingredient master, all simultaneously — on a
 * weak connection that can starve the *foreground* request (the screen the
 * cook is actually looking at) of the browser's shared per-origin
 * connection pool. Bounded concurrency keeps the prefetch from crowding
 * out the thing it's supposed to be invisible in service of.
 */
export async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  async function worker() {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

/**
 * Defers `fn` past the current paint rather than running it inline —
 * `requestIdleCallback` where available (every real target browser except
 * Safari, which has never shipped it), a short `setTimeout` otherwise. The
 * point is only "not competing with what just rendered," not genuine OS-
 * level idle scheduling, so the fallback doesn't need to be clever.
 */
function runWhenIdle(fn: () => void): void {
  const ric = (globalThis as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback
  if (ric) ric(fn)
  else setTimeout(fn, 200)
}

/**
 * The Network Information API (`navigator.connection`) is Chrome-family
 * only — Safari has never implemented it — so this is a best-effort
 * narrowing, not something offline/cache logic may depend on (unlike
 * `isOnline`/`fetchWithTimeout`, which must work everywhere). Used only to
 * decide whether the plan-related prefetch below fetches every planned
 * recipe or just this week's next couple — never to gate anything §8.4
 * requires to work offline.
 */
function isSlowConnection(): boolean {
  const conn = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection
  if (!conn) return false
  return conn.saveData === true || conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g'
}

/**
 * §8.4's cached set beyond the plan JSON itself: this week's planned
 * recipes complete with steps, and thumbnail heroes for them. Fired
 * fire-and-forget after a successful plan fetch — never blocks the caller,
 * never surfaces its own errors (a failed prefetch just means that recipe/
 * thumb won't be available offline, not a reason to fail the plan load).
 * `pruneRecipeCache`/`pruneThumbCache` are what actually enforce "not
 * cached: the full library" — anything not in THIS plan gets dropped here,
 * every time the plan refreshes.
 *
 * §8.4a follow-up: deferred to idle (so it never competes with the
 * foreground fetch that triggered it) and throttled to 2 concurrent recipe
 * fetches — see `mapWithConcurrency`'s header for why unbounded fan-out is
 * a weak-network problem, not just a "more requests" one. On a connection
 * that self-reports as slow/data-saving, this also caps how much of the
 * week it bothers *newly fetching* this pass — but pruning always targets
 * the full plan regardless, never just the throttled subset. Narrowing
 * both would silently evict an already-cached recipe for a later-in-the-
 * week entry that a previous, faster session had already warmed — turning
 * a "fetch less this time" heuristic into a real offline-correctness
 * regression for §8.4's "this week's planned recipes."
 */
function warmPlanRelatedCache(plan: Plan): void {
  runWhenIdle(() => {
    void (async () => {
      const allSlugs = plan.entries.map((e) => e.recipeSlug)
      const allThumbUrls = plan.entries.filter((e) => e.heroImageKey).map((e) => imageUrl(e.heroImageKey!, 'thumb'))
      await Promise.all([pruneRecipeCache(allSlugs), pruneThumbCache(allThumbUrls)])

      const toFetch = isSlowConnection() ? plan.entries.slice(0, 3) : plan.entries
      const fetchThumbUrls = toFetch.filter((e) => e.heroImageKey).map((e) => imageUrl(e.heroImageKey!, 'thumb'))
      await Promise.all([
        mapWithConcurrency(
          toFetch.map((e) => e.recipeSlug),
          2,
          (slug) => fetchRecipeDetail(slug).catch(() => null),
        ),
        warmThumbCache(fetchThumbUrls),
        fetchIngredientMaster().catch(() => {}),
      ])
    })()
  })
}

async function refreshPlan(): Promise<Plan> {
  const res = await apiFetch('/api/plan')
  if (!res.ok) throw new Error(`Failed to load plan: ${res.status}`)
  const plan: Plan = await res.json()
  void setCachedPlan(plan)
  warmPlanRelatedCache(plan)
  return plan
}

export async function fetchPlan(): Promise<Plan> {
  return staleWhileRevalidate(getCachedPlan, refreshPlan, '/api/plan')
}

export interface GrocerySourceView {
  recipeId: number
  recipeTitle: string
  recipeSlug: string
  amount: number | null
  unit: string | null
  assignedDate: string | null
}

export type GroceryItemStatus = 'needed' | 'bought' | 'skipped'
export type SkipReason = 'have_it' | 'substituting' | 'not_needed'

export type PantryStatus = 'in_stock' | 'out_of_stock' | 'low'

export interface GroceryItem {
  id: number
  ingredientId: number | null
  name: string
  amountTotal: number | null
  unit: string | null
  quantities?: QuantityBucket[]
  source: 'from_meal' | 'from_component' | 'manual' | 'staple'
  /**
   * True when a planned meal asked for this line but the pantry says we
   * already have it. Such items arrive in `GroceryList.pantryCovered`,
   * never in `items` — see that field. Re-evaluated server-side on every
   * read against current pantry state, so it self-corrects the moment
   * something is marked out, without waiting for a rebuild.
   *
   * Optional for the same reason `GroceryList.pantryCovered` is: a list
   * cached by an older build has no such field. Nothing on the client
   * actually branches on it — the partition is already done server-side
   * into `GroceryList.pantryCovered` — so it is carried for completeness
   * and for anything that inspects a single item in isolation.
   */
  pantryCovered?: boolean
  store: string | null
  aisle: string | null
  isSpecialtyStore: boolean
  status: GroceryItemStatus
  skipReason: SkipReason | null
  substitutedIngredientName: string | null
  /** Session 9: `ingredients.preferred_brand`, resolved through the join.
   * Null for a free-text line, which has no ingredient to carry one. */
  preferredBrand: string | null
  /** Canonical pantry category (`ingredients.ingredient_type`), used to
   * group staples in Grocery's companion CategoryGrid + StaplesDrawer. */
  ingredientType?: string | null
  // §8.4: "pantry state for anything on the list" — Phase 2B addition.
  pantryStatus: PantryStatus | null
  sources: GrocerySourceView[]
}

export interface GroceryList {
  listId: number
  planId: number
  completedAt: string | null
  items: GroceryItem[]
  staples: GroceryItem[]
  /**
   * §6.5 step 3 made visible (2026-09-14). Lines a planned meal genuinely
   * asked for that the pantry says are already in stock. These used to be
   * DELETED during generation and never reached the client at all, which
   * is how four of the shawarma component's ingredients went missing with
   * no way to tell "we have it" from "the app lost it".
   *
   * Excluded from `items` on purpose, and therefore from the header
   * counter, the cart and `allDone` — they are not shopping. Shown in
   * their own collapsed section with a one-tap way to say otherwise.
   *
   * Optional on the type so a grocery list cached by an older build
   * (IndexedDB survives a deploy) still parses — read it as `?? []`.
   */
  pantryCovered?: GroceryItem[]
  /**
   * Planned meals this list has never been built against. Non-empty means
   * the pool has moved on since the last rebuild — no op regenerates the
   * list, so this is ordinary rather than exceptional. Optional for the
   * same older-cache reason as above.
   */
  unbuiltMeals?: string[]
}

let groceryRefreshInFlight: Promise<GroceryList> | null = null

async function refreshGroceryList(): Promise<GroceryList> {
  if (groceryRefreshInFlight) return groceryRefreshInFlight
  groceryRefreshInFlight = (async () => {
    const res = await apiFetch('/api/grocery-list')
    if (!res.ok) throw new Error(`Failed to load grocery list: ${res.status}`)
    const list: GroceryList = await res.json()
    void setCachedGroceryList(list)
    return list
  })().finally(() => {
    groceryRefreshInFlight = null
  })
  return groceryRefreshInFlight
}

/** §8.4a: cache-first, background-revalidated — see `staleWhileRevalidate`'s header. */
export async function fetchGroceryList(): Promise<GroceryList> {
  return staleWhileRevalidate(getCachedGroceryList, refreshGroceryList, '/api/grocery-list')
}

// Deliberately NOT read-through-cached and NOT queueable offline — §8.4
// requires offline *reading and checking off*, not offline *generation*
// (see workers/api/src/routes/grocery.ts's header). Online-only; if it
// fails there's no meaningful offline fallback for "regenerate the list."

/**
 * `NETWORK_TIMEOUT_MS` (network-status.ts) is tuned for offline-path
 * *reads* during a shopping trip — a bulk generation write is a different
 * shape of call and needs its own bound, not a smaller share of that one.
 * On remote D1 this write reliably takes well over 4s, and because
 * Cloudflare cancels a Worker invocation the moment the client disconnects,
 * hitting the 4s bound doesn't just fail the request — it kills the
 * rebuild mid-write server-side, leaving a half-built list. This call is
 * online-only (see above) with no offline fallback either way, so there's
 * no reason to bound it as tightly as a call with a cache to fall back to.
 */
export const REBUILD_TIMEOUT_MS = 30_000

export async function rebuildGroceryList(): Promise<GroceryList> {
  const res = await apiFetch('/api/grocery-list/rebuild', { method: 'POST' }, REBUILD_TIMEOUT_MS)
  if (!res.ok) throw new Error(`Failed to rebuild grocery list: ${res.status}`)
  const list: GroceryList = await res.json()
  void setCachedGroceryList(list)
  return list
}

export interface IngredientSearchResult {
  id: number
  name: string
  defaultStore: string | null
  groceryLocation: string[]
  // Phase 8: surfaced so the cleanup screen's/modal's search results can be
  // told apart from a normal ingredient at a glance if ever needed — not
  // currently rendered differently, but part of the real row shape now.
  neverPurchase: boolean
}

export async function searchIngredients(query: string): Promise<IngredientSearchResult[]> {
  const trimmed = query.trim()
  if (trimmed.length < 2) return []
  try {
    const res = await apiFetch(`/api/ingredients?q=${encodeURIComponent(trimmed)}`)
    if (!res.ok) throw new Error(`Failed to search ingredients: ${res.status}`)
    return res.json()
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err
    const cached = await getCachedIngredientMaster()
    if (cached) {
      return cached
        .map((item) => {
          const { matched, score } = matchesIngredientSearchWithSynonyms({ name: item.name, aliases: item.aliases }, trimmed)
          return { item, matched, score }
        })
        .filter((x) => x.matched)
        .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name))
        .slice(0, 20)
        .map(({ item }) => ({
          id: item.id,
          name: item.name,
          defaultStore: item.defaultStore,
          groceryLocation: item.groceryLocation,
          neverPurchase: item.neverPurchase,
        }))
    }
    if (err instanceof OfflineError) return []
    throw err
  }
}

// ── Phase 4 follow-up: ingredient detail popup (§6.9) ──────────────────

export interface IngredientSubstituteView {
  id: number
  name: string
  pantryStatus: PantryStatus | null
}

export interface IngredientUsedInRecipe {
  slug: string
  title: string
  isComponent: boolean
  timesCooked: number
}

export interface IngredientNutrition {
  kcalPer100g: number | null
  proteinGPer100g: number | null
  carbsGPer100g: number | null
  fatGPer100g: number | null
  fiberGPer100g: number | null
  source: string | null
  fdcId: number | null
  updatedAt: string | null
}

export interface IngredientUnitWeight {
  id: number
  unit: string
  gramsPerUnit: number
  source: string
  note: string | null
  updatedAt: string
}

export interface IngredientDetail {
  id: number
  name: string
  ingredientType: string | null
  defaultStore: string | null
  isSpecialtyStore: boolean
  groceryLocation: string[]
  usageFrequency: string | null
  // Session 9: the ingredient editor writes these three, so the detail read
  // has to return them or an edit round-trip would silently blank them.
  sourcingType: string | null
  preferredBrand: string | null
  aliases: string[]
  cookingRoles: string[]
  containsAllergens: string[]
  pantry: { status: PantryStatus | null; lastPurchasedAt: string | null }
  substitutes: IngredientSubstituteView[]
  usedIn: { count: number; recipes: IngredientUsedInRecipe[] }
  // Phase 8: drives the "never buy" checkbox in the modal's new edit mode
  // (IngredientDetailModal.tsx) — when true, this ingredient is dropped
  // from grocery lists and hidden from the Pantry screen.
  neverPurchase: boolean
  nutrition: IngredientNutrition | null
  unitWeights: IngredientUnitWeight[]
}

/**
 * §6.9, read-only. Deliberately NOT read-through-cached (§8.4a: the modal
 * that needs this is reachable from the grocery list, but fattening
 * `/api/ingredients/all` — refetched on every plan load — to carry every
 * field this needs would grow exactly the payload §8.4a is trying to
 * shrink, for a screen that's secondary to reading/checking off the list
 * itself). Offline, the modal still shows what the cached ingredient master
 * already has (name/store/aisle/substitutes) and says the rest needs a
 * connection — see IngredientDetailModal.tsx.
 */
export async function fetchIngredientDetail(id: number): Promise<IngredientDetail> {
  const res = await apiFetch(`/api/ingredients/${id}`)
  if (!res.ok) throw new Error(`Failed to load ingredient: ${res.status}`)
  return res.json()
}

// ── Phase 2B: offline read-through cache ───────────────────────────────

export interface IngredientMasterItem {
  id: number
  name: string
  aliases?: string[]
  defaultStore: string | null
  groceryLocation: string[]
  substitutes: number[]
  neverPurchase: boolean
}

/**
 * §8.4's "ingredient master (names, stores, aisles, substitutes)" — the
 * full ~389-row table, for offline caching. `searchIngredients` above can't
 * serve this (3-char minimum, 20-row cap); see workers/api/src/routes/
 * plans.ts's `getAllIngredients` for why this needed a new endpoint.
 */
export async function fetchIngredientMasterFromNetwork(): Promise<IngredientMasterItem[]> {
  const res = await apiFetch('/api/ingredients/all')
  if (!res.ok) throw new Error(`Failed to load ingredient master: ${res.status}`)
  return res.json()
}

export async function fetchIngredientMaster(): Promise<IngredientMasterItem[]> {
  try {
    const items = await fetchIngredientMasterFromNetwork()
    void setCachedIngredientMaster(items)
    return items
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err
    const cached = await getCachedIngredientMaster()
    if (cached) return cached
    throw err
  }
}

// ── Ops — every mutation goes through this single endpoint (Phase 2A's
// design). Phase 2B: `submitOp` now delegates to src/lib/offline/queue.ts's
// `enqueueOp` — same `Promise<boolean>` contract (queued successfully, not
// "server confirmed it"), so no call site anywhere in src/ needed to
// change. See queue.ts's header for why "queued" can mean "applied
// immediately" (online) or "durably pending" (offline) without the caller
// needing to know which.

export type OpType =
  | 'plan.add_entry'
  | 'plan.move_entry'
  | 'plan.remove_entry'
  | 'plan.set_status'
  | 'plan.start_new'
  | 'plan.discard_new'
  | 'grocery.set_status'
  | 'grocery.add_manual'
  | 'grocery.set_amount'
  | 'grocery.complete_trip'
  | 'pantry.set_status'
  | 'pantry.bulk_set_status'
  | 'breakfast.resolve_suggestion'
  | 'rotation.add'
  | 'rotation.remove'
  | 'rotation.reorder'
  | 'settings.set'
  // Phase 4 (§6.8). Creating a recipe is an ordinary op, not a new endpoint:
  // recipes.slug is UNIQUE, so the server resolves the new row's id with a
  // subquery inside the same batch (workers/api/src/import/create-recipe.ts).
  | 'recipe.create'
  | 'recipe.clone'
  | 'recipe.update'
  // In-app editing's other half (EditRecipe.tsx): recipe.update only ever
  // covers scalar recipe columns. These three are full-list replaces for
  // recipe_ingredients / recipe_steps / recipe_components — see
  // create-recipe.ts's "recipe.replace_*" section header for why that's a
  // delete-then-insert with no per-row LWW guard, unlike recipe.update.
  | 'recipe.replace_ingredients'
  | 'recipe.replace_steps'
  | 'recipe.replace_components'
  | 'recipe.set_hero_image'
  // Phase 6, from live use: test/draft recipes accumulated in the library
  // with no front-end way to remove them. This one is a HARD delete —
  // knowingly overriding CLAUDE.md's "every destructive action is undoable"
  // convention, confirmed with the user. See the handler's docblock in
  // workers/api/src/routes/ops.ts before changing it back.
  | 'recipe.delete'
  // Phase 8 (in-app ingredient cleanup — docs/PROGRESS.md's "Held for
  // Phase 8"). Two distinct jobs, not one: `ingredient.link_text` /
  // `ingredient.unlink_text` / `text.set_never_purchase` link (or flag) a
  // *display-text* line that has no `ingredient_id` at all — the bulk of
  // the 261 affected `recipe_ingredients` rows, 151 distinct texts. That's
  // different in kind from `ingredient.merge`, which folds one real
  // ingredient *record* into another (e.g. Chives id 21 into Green Onion id
  // 343) — a genuine merge, not a text-matching problem. Every one of these
  // is suggested-match-with-confirm; nothing auto-applies (his choice, see
  // IngredientCleanup.tsx). `ingredient.merge` is a HARD delete of the
  // source ingredient row with no undo — the same informed override already
  // recorded for `recipe.delete` above, confirmed with the user again for
  // this case specifically.
  | 'ingredient.link_text'
  | 'ingredient.unlink_text'
  | 'text.set_never_purchase'
  | 'ingredient.set_never_purchase'
  | 'ingredient.update'
  | 'ingredient.merge'
  // Session 9 (three weeks of daily use). The app could read its data
  // beautifully and barely author it — these five close that gap.
  //
  // `component.set_stock` exists because `pantry.set_status` structurally
  // cannot serve the Fridge & Freezer strip: that strip lists component
  // *recipes*, whose stock lives in `component_stock.in_stock` keyed by
  // recipe_id, while pantry.set_status keys on `pantry_state.ingredient_id`.
  // Until now the only writer of component_stock was `plan.set_status` with
  // status 'cooked', so a component could be made but never marked used up.
  | 'component.set_stock'
  // `ingredient.create` is the first standalone way to add an ingredient.
  // Before this the only INSERT INTO ingredients in the app was a side
  // effect of recipe.create / recipe.replace_ingredients — and that one
  // does not write a `pantry_state` row, so anything it created was
  // invisible to the Pantry screen forever (getPantry inner-joins the two).
  // Every one of these ops writes both rows. Do not add a sixth that
  // doesn't.
  | 'ingredient.create'
  // The cleanup queue could only ever point junk text at an ingredient that
  // already existed. These two handle the rest of the backlog: text naming
  // something genuinely new, and text naming *two* things at once ("White
  // vinegar and Thai chile flakes").
  | 'ingredient.create_from_text'
  | 'ingredient.split_text'
  | 'ingredient.set_nutrition'
  | 'ingredient.clear_nutrition'
  | 'ingredient.set_unit_weight'
  | 'ingredient.clear_unit_weight'
  | 'ingredient.dismiss_duplicate'
  | 'ingredient.undismiss_duplicate'


export interface IngredientSetNutritionPayload {
  ingredientId: number
  kcalPer100g?: number | null
  proteinGPer100g?: number | null
  carbsGPer100g?: number | null
  fatGPer100g?: number | null
  fiberGPer100g?: number | null
  source?: 'usda_fdc' | 'manual' | 'label' | null
  fdcId?: number | null
}

export interface IngredientClearNutritionPayload {
  ingredientId: number
}

export interface IngredientSetUnitWeightPayload {
  ingredientId: number
  unit: string
  gramsPerUnit: number
  source?: 'usda_fdc' | 'manual' | null
  note?: string | null
}

export interface IngredientClearUnitWeightPayload {
  ingredientId: number
  unit: string
}

export interface IngredientDismissDuplicatePayload {
  sourceId: number
  targetId: number
}

export async function submitOp(type: OpType, payload: Record<string, unknown>): Promise<boolean> {
  return enqueueOp(type, payload)
}

// ── Session 9 op payloads ───────────────────────────────────────────────
//
// `submitOp` takes `Record<string, unknown>`, so nothing forces a caller to
// match the server's expectations. These interfaces are the contract in
// one place, written down before the screens that send them, because four
// of the five ops below are sent from a screen and read by a handler that
// were built in parallel. Use them as the argument type at the call site
// (`submitOp('ingredient.create', payload satisfies IngredientCreatePayload)`)
// rather than trusting the object literal.

/**
 * Fridge & Freezer. `inStock: false` clears `made_at`/`expires_at`;
 * `inStock: true` stamps them from the component recipe's `keeps_days`,
 * which is why the server derives the dates rather than taking them here.
 */
export interface ComponentSetStockPayload {
  recipeId: number
  inStock: boolean
}

/**
 * The writable half of an ingredient. Shared by `ingredient.create` and the
 * widened `ingredient.update` — every field optional on update (absent means
 * "leave it alone", which is why they are optional rather than nullable),
 * `name` required on create.
 *
 * `defaultStore` must be one of the six schema-enum values or null; the
 * server re-validates rather than trusting the client.
 */
export interface IngredientFields {
  name?: string
  ingredientType?: string | null
  defaultStore?: string | null
  groceryLocation?: string[]
  aliases?: string[]
  preferredBrand?: string | null
  usageFrequency?: string | null
  sourcingType?: string | null
  defaultUnit?: string | null
  containsAllergens?: string[]
}

export interface IngredientCreatePayload extends IngredientFields {
  name: string
  /** Initial pantry status for the row this op also creates. */
  status?: PantryStatus
}

export interface IngredientUpdatePayload extends IngredientFields {
  ingredientId: number
}

/**
 * Cleanup queue: this junk text names an ingredient that does not exist
 * yet. Creates it (ingredients + pantry_state), repoints every
 * `recipe_ingredients` row carrying the text, and records a rule so the
 * text never comes back through the queue.
 */
export interface IngredientCreateFromTextPayload extends IngredientFields {
  normalizedText: string
  sampleText: string
  name: string
}

/**
 * Cleanup queue: this junk text names two or more ingredients. Each target
 * is either an existing id or a new ingredient to create. The first target
 * takes over the original `recipe_ingredients` row; every other target gets
 * a sibling row on the same recipe, carrying the same amount/unit — a split
 * cannot invent quantities, so it copies rather than divides, and the
 * result is honest about being unquantified where the original was.
 */
export type SplitTarget = { ingredientId: number } | ({ name: string } & IngredientFields)

export interface IngredientSplitTextPayload {
  normalizedText: string
  sampleText: string
  targets: SplitTarget[]
}

// ── Phase 3: guided pick (§6.4) and pantry (§6.6) ───────────────────────
//
// Neither of these is a read-through cache, unlike fetchPlan/
// fetchGroceryList above. Guided pick needs the whole library to rank
// against, and §8.4 explicitly excludes the full library from the offline
// cache — so it fails fast with OfflineError (through apiFetch) and the
// screen says so honestly, exactly as the Recipes tab does. The pantry is
// the same call: a kitchen-counter surface, not a store surface. Their
// WRITES still queue offline like everything else (see queue.ts).

export type EffortTier = 'low' | 'medium' | 'project'

/**
 * Every slot the recommender can fill. Session 9 added `breakfast` and
 * `snack`, so this is now the full `Slot` union rather than a subset of it.
 *
 * `breakfast` is a deliberate departure from §6.4.1's "breakfasts are not
 * asked about". The standing rotation is still auto-filled and still shown
 * — but a rotation that is never topped up is exactly the calcification
 * §6.4.1 worried about, and the planner now offers suggestions underneath
 * it instead of only the single weekly nudge.
 */
export type PickSlot = Slot

export interface PickCard {
  slot: PickSlot
  recipeId: number
  slug: string
  title: string
  heroImageKey: string | null
  mealType: string | null
  cuisine: string | null
  cookTimeMinutes: number | null
  effort: EffortTier
  locked: boolean
  reasons: string[]
  missingComponents: number[]
}

export interface BreakfastCard {
  recipeId: number
  slug: string
  title: string
  heroImageKey: string | null
  cookTimeMinutes: number | null
}

export interface PickResult {
  planId: number
  seed: number
  cards: PickCard[]
  shortfalls: { slot: PickSlot; requested: number; filled: number; reason: string }[]
  breakfasts: BreakfastCard[]
  nudge: BreakfastCard | null
}

export interface PickRequest {
  dinners?: number
  lunches?: number
  batchPrep?: number
  /** Suggestions *underneath* the standing rotation, not instead of it. */
  breakfasts?: number
  /** Snack-, dessert- and side-shaped recipes for the Snacks & Extras section. */
  snacks?: number
  cuisines?: string[]
  mealTypes?: string[]
  effortMix?: { low: number; project: number } | null
  useUp?: number[]
  onSpecial?: number[]
  equipment?: string[]
  avoid?: number[]
  /** "Nothing longer than this many minutes." A hard filter on the
   * candidate set, not a scoring preference — see the server's
   * pick/constraints.ts. Null or omitted means no ceiling. */
  maxCookTime?: number | null
  seed?: number
  locked?: { slot: PickSlot; recipeId: number }[]
  exclude?: number[]
  surprise?: boolean
}

export interface PickOptions {
  cuisines: { name: string; count: number }[]
  mealTypes?: { name: string; count: number }[]
  equipment: { name: string; count: number }[]
  effortCounts: Record<EffortTier, number>
}

export async function fetchPickOptions(): Promise<PickOptions> {
  const res = await apiFetch('/api/pick/options', undefined, SLOW_READ_TIMEOUT_MS)
  if (!res.ok) throw new Error('Failed to load pick options')
  return res.json()
}

/**
 * A snack you buy rather than cook — an `ingredients` row with
 * `ingredient_type = 'Snack'`.
 *
 * The planner's Snacks & Extras section offers these alongside snack
 * recipes, and the two do different things when tapped: a recipe becomes a
 * `plan.add_entry`, a pantry snack becomes a `grocery.add_manual`. A bag of
 * chips is a shopping-list item, not a meal that gets cooked — planning it
 * into a slot would make Home's pool read like the household is sitting
 * down to a dinner of Takis.
 */
export interface SnackIngredient {
  ingredientId: number
  name: string
  preferredBrand: string | null
  defaultStore: string | null
  status: PantryStatus | null
}

export async function fetchSnackIngredients(): Promise<SnackIngredient[]> {
  const res = await apiFetch('/api/ingredients/snacks', undefined, SLOW_READ_TIMEOUT_MS)
  if (!res.ok) throw new Error('Failed to load snacks')
  return res.json()
}

export async function requestPick(request: PickRequest): Promise<PickResult> {
  const res = await apiFetch(
    '/api/pick',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request) },
    SLOW_READ_TIMEOUT_MS,
  )
  if (!res.ok) throw new Error('Failed to build a shortlist')
  return res.json()
}

export interface PantryItem {
  ingredientId: number
  name: string
  status: 'in_stock' | 'out_of_stock' | 'low'
  lastPurchasedAt: string | null
  lastAuditedAt: string | null
  manualOverride: boolean
  sourcingType: string | null
  usageFrequency: string | null
  defaultStore: string | null
  preferredBrand: string | null
  probablyOut: boolean
}

export interface PantryCategory {
  name: string
  inStock: number
  low: number
  outOfStock: number
  probablyOut: number
  items: PantryItem[]
}

export interface PantryComponent {
  recipeId: number
  slug: string
  title: string
  inStock: boolean
  expired: boolean
  madeAt: string | null
  expiresAt: string | null
  keepsDays: number | null
}

export interface Pantry {
  categories: PantryCategory[]
  overdue: { ingredientId: number; name: string; daysSincePurchase: number; expectedWithinDays: number }[]
  components: PantryComponent[]
  settings: Record<string, string>
}

let demoPantryCache: Pantry | null = null
let demoSettingsCache: AppSettings | null = null
let demoTempEntryId = -100

registerDemoResetHook(() => {
  demoPantryCache = null
  demoSettingsCache = null
  demoTempEntryId = -100
})

export async function fetchPantry(): Promise<Pantry> {
  if (isDemoMode() && demoPantryCache) return demoPantryCache
  const res = await apiFetch('/api/pantry', undefined, SLOW_READ_TIMEOUT_MS)
  if (!res.ok) throw new Error('Failed to load the pantry')
  const pantry: Pantry = await res.json()
  if (isDemoMode()) demoPantryCache = pantry
  return pantry
}

export interface RotationEntryView {
  recipeId: number
  position: number
  title: string
  slug: string
  /** True when §6.4.1's accepted-and-cooked-twice rule added it, not a person. */
  autoJoined: boolean
}

export interface AppSettings {
  settings: Record<string, string>
  rotation: RotationEntryView[]
}

export async function fetchSettings(): Promise<AppSettings> {
  if (isDemoMode() && demoSettingsCache) return demoSettingsCache
  const res = await apiFetch('/api/settings', undefined, SLOW_READ_TIMEOUT_MS)
  if (!res.ok) throw new Error('Failed to load settings')
  const settings: AppSettings = await res.json()
  if (isDemoMode()) demoSettingsCache = settings
  return settings
}

// ── Phase 8: in-app ingredient cleanup (docs/PROGRESS.md's "Held for
// Phase 8") ──────────────────────────────────────────────────────────────
//
// The grocery list's unsorted-looking, no-store, no-aisle lines are 261
// `recipe_ingredients` rows with `ingredient_id IS NULL`, across 151
// distinct `display_text` values — not bad ingredient records, unlinked
// text. `fetchCleanupQueue` is the one request that lists every such group
// for IngredientCleanup.tsx to work through client-side (20 at a time —
// batching is purely a rendering concern, not a server one).
//
// Modeled on `fetchPantry`/`fetchSettings` above, deliberately NOT a
// read-through cache: like Pantry and Settings, this is a kitchen-counter
// surface, not a store surface, so it fails fast with `OfflineError`
// (through `apiFetch`) and lets the screen say so honestly rather than
// serving a stale partial queue. To be explicit about the boundary: the
// grocery list's own offline behaviour (§8.4, P0 — "offline shopping must
// work fully with no network") is completely untouched by this phase.
// Nothing here changes `fetchGroceryList`, its cache, or its queue path.

export interface CleanupSuggestion {
  id: number
  name: string
}

export interface CleanupGroup {
  normalizedText: string
  sampleText: string
  lineCount: number
  /** Capped at 3 by the server — use `lineCount` for the real total. */
  recipes: Array<{ slug: string; title: string }>
  confidence: 'exact' | 'alias' | 'synonym' | 'contained' | 'ambiguous' | 'none'
  suggestion: CleanupSuggestion | null
  alternatives: CleanupSuggestion[]
}

export interface CleanupQueue {
  totals: { groups: number; lines: number; suggested: number; undecided: number }
  /** Sorted `lineCount` DESC then alphabetical; already excludes anything with an existing rule. */
  groups: CleanupGroup[]
}

export async function fetchCleanupQueue(): Promise<CleanupQueue> {
  const res = await apiFetch('/api/cleanup/unmatched', undefined, SLOW_READ_TIMEOUT_MS)
  if (!res.ok) throw new Error('Failed to load the cleanup queue')
  return res.json()
}

// ── Session 11: the rest of Settings' "what's missing" hub ──────────────
//
// Three separate questions that used to have no screen at all:
//   - which ingredient MASTER rows duplicate each other (below),
//   - which recipes are missing a photo/steps/source/field (gaps),
//   - which staples are sitting in a status nobody has ever audited
//     (no new endpoint — Pantry's own response already carries it).
//
// None of them is read-through-cached and none is offline-queueable: this
// is desk work, not shopping. §8.4's non-negotiable is untouched.

/** Mirrors routes/duplicates.ts and shared/ingredient-fuzzy.ts. */
export type DuplicateKind = 'identical' | 'contained' | 'synonym' | 'typo'

export interface DuplicateIngredientView {
  ingredientId: number
  name: string
  ingredientType: string | null
  defaultStore: string | null
  neverPurchase: boolean
  /** How many recipe_ingredients rows point at it — which side of a merge
   * should survive. The server lists the more-used row first. */
  usageCount: number
}

export interface DuplicatePair {
  kind: DuplicateKind
  a: DuplicateIngredientView
  b: DuplicateIngredientView
}

/**
 * A generic ingredient row and the specific rows it might really be —
 * "Vinegar" beside seven named vinegars, "Tofu" beside firm and silken.
 * A different question from a duplicate PAIR: not "are these the same?"
 * but "which of these is it?", which is why it gets its own shape and its
 * own section rather than being flattened into `pairs`.
 *
 * Surfaced for review, NOT asserted to be duplicates — see
 * routes/duplicates.ts. Some survive the rule and are real distinctions.
 */
export interface VagueIngredientGroup {
  ingredient: DuplicateIngredientView
  candidates: Array<DuplicateIngredientView & { adds: string }>
}

export interface DuplicateQueue {
  totals: { pairs: number; identical: number; synonym?: number; typo?: number; vague?: number }
  truncated: boolean
  pairs: DuplicatePair[]
  /** Optional so a response from an older Worker still parses. */
  vague?: VagueIngredientGroup[]
}

export async function fetchDuplicateIngredients(): Promise<DuplicateQueue> {
  const res = await apiFetch('/api/cleanup/duplicates', undefined, SLOW_READ_TIMEOUT_MS)
  if (!res.ok) throw new Error('Failed to load possible duplicates')
  return res.json()
}

/** The seven checks. Order is the order they render in. */
export const RECIPE_GAP_KEYS = ['photo', 'steps', 'source', 'mealType', 'cuisine', 'cookTime', 'ingredients'] as const
export type RecipeGapKey = (typeof RECIPE_GAP_KEYS)[number]

export interface RecipeGapRow {
  recipeId: number
  slug: string
  title: string
  isComponent: boolean
  gaps: Record<RecipeGapKey, boolean>
}

export interface RecipeGapQueue {
  recipes: RecipeGapRow[]
  totals: Record<RecipeGapKey, number>
}

export async function fetchRecipeGaps(): Promise<RecipeGapQueue> {
  const res = await apiFetch('/api/recipes/gaps', undefined, SLOW_READ_TIMEOUT_MS)
  if (!res.ok) throw new Error('Failed to load the recipe gaps')
  return res.json()
}

// Registered once, at module load — queue.ts can't import fetchPlan/
// fetchGroceryList directly (it already exports enqueueOp, which this file
// imports; importing back would be a cycle), so it takes a reconciler
// callback instead. Fired once the outbox fully drains after being
// non-empty — see queue.ts's `reconcileAfterFlush` comment.
//
// Deliberately calls `refreshPlan`/`refreshGroceryList` — the network-
// forcing functions — and NOT the public `fetchPlan`/`fetchGroceryList`.
// Those are stale-while-revalidate now (§8.4a): with a cache entry already
// present (which it will be, right after an offline trip), they'd return
// the stale copy instantly and do the real correction in the background,
// silently defeating the one real fetch this reconciler exists to force —
// the acceptance test's "signal restored" moment.
setReconciler(async () => {
  await Promise.allSettled([refreshPlan(), refreshGroceryList()])
})
setUnauthorizedHandler(notifyUnauthorized)
setDemoOpPatcher(async (op) => {
  // Keep Pantry, Settings, and plan.add_entry / plan.start_new interactive in
  // the browser-local Option B2 demo sandbox without writing to Demo D1.
  if (op.type === 'pantry.set_status' && demoPantryCache) {
    const { ingredientId, status, manualOverride } = op.payload as {
      ingredientId: number
      status: PantryStatus
      manualOverride?: boolean
    }
    demoPantryCache = {
      ...demoPantryCache,
      categories: demoPantryCache.categories.map((cat) => {
        const items = cat.items.map((item) =>
          item.ingredientId === ingredientId
            ? { ...item, status, manualOverride: manualOverride ?? item.manualOverride }
            : item,
        )
        return {
          ...cat,
          items,
          inStock: items.filter((i) => i.status === 'in_stock').length,
          low: items.filter((i) => i.status === 'low').length,
          outOfStock: items.filter((i) => i.status === 'out_of_stock').length,
        }
      }),
    }
  } else if (op.type === 'pantry.bulk_set_status' && demoPantryCache) {
    const { ingredientIds, status } = op.payload as { ingredientIds: number[]; status: PantryStatus }
    const idSet = new Set(ingredientIds)
    demoPantryCache = {
      ...demoPantryCache,
      categories: demoPantryCache.categories.map((cat) => {
        const items = cat.items.map((item) => (idSet.has(item.ingredientId) ? { ...item, status } : item))
        return {
          ...cat,
          items,
          inStock: items.filter((i) => i.status === 'in_stock').length,
          low: items.filter((i) => i.status === 'low').length,
          outOfStock: items.filter((i) => i.status === 'out_of_stock').length,
        }
      }),
    }
  } else if (op.type === 'component.set_stock') {
    const { recipeId, inStock } = op.payload as { recipeId: number; inStock: boolean }
    if (demoPantryCache) {
      demoPantryCache = {
        ...demoPantryCache,
        components: demoPantryCache.components.map((c) =>
          c.recipeId === recipeId ? { ...c, inStock, expired: false, madeAt: inStock ? op.clientTs : null } : c,
        ),
      }
    }
    const plan = await getCachedPlan()
    if (plan) {
      const comp = demoPantryCache?.components.find((c) => c.recipeId === recipeId)
      const nextFreezer = inStock
        ? plan.freezer.some((f) => f.recipeId === recipeId)
          ? plan.freezer
          : comp
            ? [...plan.freezer, { recipeId, slug: comp.slug, title: comp.title, expiresAt: comp.expiresAt, heroImageKey: null }]
            : plan.freezer
        : plan.freezer.filter((f) => f.recipeId !== recipeId)
      await setCachedPlan({ ...plan, freezer: nextFreezer })
    }
  } else if (op.type === 'plan.add_entry') {
    const { recipeId, slot } = op.payload as { recipeId: number; slot: Slot }
    const plan = await getCachedPlan()
    if (plan) {
      const catalog = lastRecipesBody ?? (await fetchRecipes().catch(() => []))
      const r = catalog.find((item) => item.id === recipeId)
      if (r) {
        const entry: PlanEntry = {
          id: --demoTempEntryId,
          recipeId: r.id,
          recipeSlug: r.slug,
          recipeTitle: r.title,
          heroImageKey: r.heroImageKey,
          mealType: r.mealType,
          cuisine: r.cuisine,
          cookTimeMinutes: r.cookTimeMinutes,
          isComponent: r.isComponent,
          assignedDate: null,
          slot,
          status: 'planned',
          autoAdded: Boolean(op.payload.autoAdded),
          warnings: [],
        }
        await setCachedPlan({ ...plan, entries: [...plan.entries, entry] })
      }
    }
  } else if (op.type === 'plan.start_new') {
    const plan = await getCachedPlan()
    if (plan) {
      await setCachedPlan({ ...plan, entries: [], requiredComponents: [] })
    }
  } else if (op.type === 'settings.set' && demoSettingsCache) {
    const { key, value } = op.payload as { key: string; value: string }
    demoSettingsCache = {
      ...demoSettingsCache,
      settings: { ...demoSettingsCache.settings, [key]: value },
    }
  } else if (op.type === 'rotation.remove' && demoSettingsCache) {
    const { recipeId } = op.payload as { recipeId: number }
    demoSettingsCache = {
      ...demoSettingsCache,
      rotation: demoSettingsCache.rotation.filter((r) => r.recipeId !== recipeId),
    }
  } else if (op.type === 'rotation.add' && demoSettingsCache) {
    const { recipeId } = op.payload as { recipeId: number }
    const catalog = lastRecipesBody ?? []
    const r = catalog.find((item) => item.id === recipeId)
    if (r && !demoSettingsCache.rotation.some((e) => e.recipeId === recipeId)) {
      demoSettingsCache = {
        ...demoSettingsCache,
        rotation: [
          ...demoSettingsCache.rotation,
          { recipeId: r.id, position: demoSettingsCache.rotation.length, title: r.title, slug: r.slug, autoJoined: false },
        ],
      }
    }
  }
})

// ── Phase 4: recipe import (§6.8) ───────────────────────────────────────
//
// Both preview calls are READS despite being POSTs — §6.8's "nothing is
// written until confirmed" is literal, and the confirmed draft is saved via
// `submitOp('recipe.create', ...)` like every other mutation. Online-only,
// same as Pick/Pantry: there is no meaningful offline story for "fetch a
// website and match it against the ingredient master."

export interface ImportSuggestion {
  id: number
  name: string
  aliases: string[]
}

/**
 * `confidence` is deliberately NOT rendered to the user. 'exact' | 'alias' |
 * 'contained' all mean "this is fine"; 'ambiguous' | 'none' mean "you decide"
 * — see `lineNeedsDecision`. CLAUDE.md: hide the machinery.
 */
export interface ImportLine {
  raw: string
  amount: number | null
  unit: string | null
  descriptor: string
  prepNote: string | null
  ingredientId: number | null
  ingredientName: string | null
  confidence: 'exact' | 'alias' | 'synonym' | 'contained' | 'ambiguous' | 'none'
  suggestions: ImportSuggestion[]
  suggestedAllergens: string[]
  existingAllergens: string[]
}

export interface ImportStep {
  stepNumber: number
  text: string
  durationMinutes: number | null
  isPassive: boolean
  dependsOnSteps: number[]
  station: string | null
  partLabel?: string | null
  durationInferred: boolean
}

export interface ImportPreview {
  draft: {
    title: string | null
    sourceUrl: string | null
    servings: number | null
    cookTimeMinutes: number | null
    prepTimeMinutes: number | null
    imageUrl: string | null
    notes: string | null
  }
  cookTimeSource: 'imported'
  lines: ImportLine[]
  steps: ImportStep[]
  needsTimelineEnrichment: boolean
  unresolvedCount: number
  warnings: string[]
}

export function lineNeedsDecision(line: ImportLine): boolean {
  return line.confidence === 'ambiguous' || line.confidence === 'none'
}

/** A failed import that the UI can act on, rather than a generic Error. */
export class ImportError extends Error {
  reason: string
  constructor(message: string, reason: string) {
    super(message)
    this.name = 'ImportError'
    this.reason = reason
  }
}

/**
 * The server fetches a third-party website inside this request (bounded at 8s
 * on its side), so the 4s default from network-status.ts — tuned for
 * offline-path reads during a shopping trip — is the wrong bound here, for
 * the same reason REBUILD_TIMEOUT_MS exists. Long enough to cover a slow
 * site plus the server's own bound, short enough that a dead site doesn't
 * leave the screen looking frozen.
 */
export const IMPORT_TIMEOUT_MS = 15_000

async function postPreview(path: string, body: Record<string, unknown>): Promise<ImportPreview> {
  const res = await apiFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, IMPORT_TIMEOUT_MS)

  if (!res.ok) {
    const parsed = (await res.json().catch(() => ({}))) as { error?: string; reason?: string }
    throw new ImportError(parsed.error ?? "Couldn't read that page.", parsed.reason ?? 'unknown')
  }
  return res.json()
}

/** §6.8: paste a URL → scraper → parse. Writes nothing. */
export async function importFromUrl(url: string): Promise<ImportPreview> {
  return postPreview('/api/import/preview', { url })
}

/**
 * §6.8's stated fallback ("Fallbacks: paste raw text"), and R4's mitigation
 * for a site whose markup changes or which blocks us outright. Runs the
 * identical pipeline from ingredient matching onward.
 */
export async function importFromText(input: {
  title: string
  ingredientLines: string[]
  stepTexts: string[]
  servings?: number | null
  cookTimeMinutes?: number | null
  notes?: string | null
  sourceUrl?: string | null
}): Promise<ImportPreview> {
  return postPreview('/api/import/paste', input as unknown as Record<string, unknown>)
}

/** Phase E7: OCR cookbook page via Workers AI vision model. Writes nothing. */
export async function importFromOcr(image: string): Promise<ImportPreview> {
  return postPreview('/api/import/ocr', { image })
}

/** Phase E7: Extract recipe from social media video caption or transcript. Writes nothing. */
export async function importFromSocialText(text: string, sourceUrl?: string | null): Promise<ImportPreview> {
  return postPreview('/api/import/extract-text', { text, sourceUrl: sourceUrl ?? null })
}

// ── Phase 4: photo capture (§6.3, §9.5) ─────────────────────────────────

export interface RecipePhoto {
  id: number
  r2Key: string
  isHero: boolean
  source: string
  capturedAt: string | null
}

/**
 * The one Phase 4 call that is NOT an op, and the second in the whole app
 * (after grocery-list/rebuild). Image bytes don't belong in the offline
 * outbox — see workers/api/src/routes/photos.ts for the reasoning. Promoting
 * a photo to hero IS an op (`recipe.set_hero_image`), because that part is
 * small and conflict-prone.
 *
 * Uploading three variants of a photo over kitchen wifi is not a 4s
 * operation, so this carries its own bound like the import and rebuild calls
 * do.
 */
export const PHOTO_UPLOAD_TIMEOUT_MS = 30_000

export async function uploadRecipePhoto(
  slug: string,
  payload: { thumb: string; card: string; full: string; isHero?: boolean } | { imageUrl: string; isHero?: boolean },
): Promise<RecipePhoto | null> {
  const res = await apiFetch(
    `/api/recipes/${encodeURIComponent(slug)}/photos`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) },
    PHOTO_UPLOAD_TIMEOUT_MS,
  )
  if (!res.ok) {
    const parsed = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(parsed.error ?? "Couldn't save that photo.")
  }
  return res.json()
}

export async function fetchRecipePhotos(slug: string): Promise<RecipePhoto[]> {
  const res = await apiFetch(`/api/recipes/${encodeURIComponent(slug)}/photos`)
  if (!res.ok) throw new Error(`Failed to load photos: ${res.status}`)
  const body = (await res.json()) as { photos: RecipePhoto[] }
  return body.photos
}
