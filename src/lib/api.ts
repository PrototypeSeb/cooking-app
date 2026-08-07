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
import { enqueueOp, setReconciler } from './offline/queue'
import { fetchWithTimeout, isOnline } from './offline/network-status'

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
}

export interface RecipeStepView {
  stepNumber: number
  text: string
  durationMinutes: number | null
  isPassive: boolean
  station: string | null
}

export interface RecipeComponentView {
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
}

export class UnauthorizedError extends Error {
  constructor() {
    super('Unauthorized')
    this.name = 'UnauthorizedError'
  }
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
    const body = (await res.json()) as { authenticated: boolean }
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
export async function submitPasscode(passcode: string): Promise<boolean> {
  try {
    const res = await fetchWithTimeout('/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode }),
    })
    return res.ok
  } catch {
    return false
  }
}

export async function fetchRecipes(): Promise<RecipeSummary[]> {
  const res = await apiFetch('/api/recipes')
  if (!res.ok) throw new Error(`Failed to load recipes: ${res.status}`)
  return res.json()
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

export type Slot = 'breakfast' | 'lunch' | 'dinner' | 'batch_prep'
export type EntryStatus = 'planned' | 'cooked' | 'skipped'

export interface PlanEntry {
  id: number
  recipeId: number
  recipeSlug: string
  recipeTitle: string
  heroImageKey: string | null
  mealType: string | null
  cookTimeMinutes: number | null
  isComponent: boolean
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

export interface Plan {
  planId: number
  startDate: string
  entries: PlanEntry[]
  freezer: FreezerItem[]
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
 */
async function warmPlanRelatedCache(plan: Plan): Promise<void> {
  const slugs = plan.entries.map((e) => e.recipeSlug)
  const thumbUrls = plan.entries.filter((e) => e.heroImageKey).map((e) => imageUrl(e.heroImageKey!, 'thumb'))
  await Promise.all([
    pruneRecipeCache(slugs).then(() => Promise.all(slugs.map((slug) => fetchRecipeDetail(slug).catch(() => null)))),
    pruneThumbCache(thumbUrls).then(() => warmThumbCache(thumbUrls)),
    fetchIngredientMaster().catch(() => {}),
  ])
}

export async function fetchPlan(): Promise<Plan> {
  try {
    const res = await apiFetch('/api/plan')
    if (!res.ok) throw new Error(`Failed to load plan: ${res.status}`)
    const plan: Plan = await res.json()
    void setCachedPlan(plan)
    void warmPlanRelatedCache(plan)
    return plan
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err
    const cached = await getCachedPlan()
    if (cached) return cached
    throw err
  }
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
  source: 'from_meal' | 'from_component' | 'manual' | 'staple'
  store: string | null
  aisle: string | null
  isSpecialtyStore: boolean
  status: GroceryItemStatus
  skipReason: SkipReason | null
  substitutedIngredientName: string | null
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
}

export async function fetchGroceryList(): Promise<GroceryList> {
  try {
    const res = await apiFetch('/api/grocery-list')
    if (!res.ok) throw new Error(`Failed to load grocery list: ${res.status}`)
    const list: GroceryList = await res.json()
    void setCachedGroceryList(list)
    return list
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err
    const cached = await getCachedGroceryList()
    if (cached) return cached
    throw err
  }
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
}

export async function searchIngredients(query: string): Promise<IngredientSearchResult[]> {
  const res = await apiFetch(`/api/ingredients?q=${encodeURIComponent(query)}`)
  if (!res.ok) throw new Error(`Failed to search ingredients: ${res.status}`)
  return res.json()
}

// ── Phase 2B: offline read-through cache ───────────────────────────────

export interface IngredientMasterItem {
  id: number
  name: string
  defaultStore: string | null
  groceryLocation: string[]
  substitutes: number[]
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
  | 'recipe.set_hero_image'

export async function submitOp(type: OpType, payload: Record<string, unknown>): Promise<boolean> {
  return enqueueOp(type, payload)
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
export type PickSlot = 'dinner' | 'lunch' | 'batch_prep'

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
  cuisines?: string[]
  effortMix?: { low: number; project: number } | null
  useUp?: number[]
  onSpecial?: number[]
  equipment?: string[]
  avoid?: number[]
  seed?: number
  locked?: { slot: PickSlot; recipeId: number }[]
  exclude?: number[]
  surprise?: boolean
}

export interface PickOptions {
  cuisines: { name: string; count: number }[]
  equipment: { name: string; count: number }[]
  effortCounts: Record<EffortTier, number>
}

export async function fetchPickOptions(): Promise<PickOptions> {
  const res = await apiFetch('/api/pick/options')
  if (!res.ok) throw new Error('Failed to load pick options')
  return res.json()
}

export async function requestPick(request: PickRequest): Promise<PickResult> {
  const res = await apiFetch('/api/pick', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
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

export async function fetchPantry(): Promise<Pantry> {
  const res = await apiFetch('/api/pantry')
  if (!res.ok) throw new Error('Failed to load the pantry')
  return res.json()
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
  const res = await apiFetch('/api/settings')
  if (!res.ok) throw new Error('Failed to load settings')
  return res.json()
}

// Registered once, at module load — queue.ts can't import fetchPlan/
// fetchGroceryList directly (it already exports enqueueOp, which this file
// imports; importing back would be a cycle), so it takes a reconciler
// callback instead. Fired once the outbox fully drains after being
// non-empty — see queue.ts's `reconcileAfterFlush` comment.
setReconciler(async () => {
  await Promise.allSettled([fetchPlan(), fetchGroceryList()])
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
  confidence: 'exact' | 'alias' | 'contained' | 'ambiguous' | 'none'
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

export async function uploadRecipePhoto(slug: string, variants: { thumb: string; card: string; full: string }): Promise<RecipePhoto | null> {
  const res = await apiFetch(
    `/api/recipes/${encodeURIComponent(slug)}/photos`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(variants) },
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
