/**
 * GET /api/grocery-list and POST /api/grocery-list/rebuild — §6.5. The
 * list itself is generated server-side, online-only (this is deliberately
 * NOT an op — see workers/api/src/grocery/generate.ts's header and
 * docs/PROGRESS.md's Phase 2A note: §8.4 requires reading and checking
 * off offline, not *generating* offline; the list gets built at the
 * kitchen table on Saturday and shopped from later).
 *
 * Rebuild is NOT wrapped in one giant atomic transaction — it recomputes
 * the target state and reconciles toward it (grocery/generate.ts's
 * `reconcileGroceryItems`), so if it's interrupted partway, calling it
 * again converges to the same correct end state. That's a deliberate
 * trade against D1's `batch()` not supporting a runtime-generated id from
 * one statement as input to the next within a single batch call — an
 * INSERT's new grocery_items.id has to be read back before its
 * grocery_item_sources rows can reference it.
 */
import {
  buildGroceryLines,
  reconcileGroceryItems,
  type ExistingGroceryItem,
  type GenerateInput,
  type GeneratedLine,
  type IngredientMeta,
  type PantryEntry,
  type RecipeIngredientRow,
} from '../grocery/generate'
import type { QuantityBucket } from '../grocery/aggregate'
import { isSpecialtyStore } from '../grocery/routing'
import { getOrCreateActiveList, getOrCreateCurrentPlan } from '../grocery/plan-lookup'
import { parseJsonArray } from './recipe-mappers'

interface ListStatusRow {
  id: number
  completed_at: string | null
}

async function getActiveListStatus(db: D1Database, listId: number): Promise<ListStatusRow> {
  const row = await db.prepare(`SELECT id, completed_at FROM grocery_lists WHERE id = ?;`).bind(listId).first<ListStatusRow>()
  return row!
}

export async function buildGenerateInput(db: D1Database, planId: number): Promise<GenerateInput> {
  const [entriesRes, allIngredientsRes, allRecipeIngredientsRes, allComponentLinksRes, componentStockRes, pantryRes, textRulesRes] =
    await Promise.all([
    db
      .prepare(`SELECT recipe_id, assigned_date FROM meal_plan_entries WHERE plan_id = ? AND status != 'skipped';`)
      .bind(planId)
      .all<{ recipe_id: number; assigned_date: string | null }>(),
    // never_purchase rides along on this same query rather than as a
    // separate SELECT — this file already deliberately fetches the full
    // ingredients table once and maps it in JS; a second query against the
    // same ~389 rows just for one more column would be a pointless extra
    // round trip.
    db.prepare(`SELECT id, default_store, grocery_location, sourcing_type, never_purchase FROM ingredients;`).all<{
      id: number
      default_store: string | null
      grocery_location: string
      sourcing_type: string | null
      never_purchase: number
    }>(),
    // Small dataset (2253 rows total) — fetched in full and grouped in JS
    // rather than built as a dynamic IN(...) clause per plan.
    db
      .prepare(`SELECT recipe_id, ingredient_id, display_text, amount, unit FROM recipe_ingredients;`)
      .all<{ recipe_id: number; ingredient_id: number | null; display_text: string | null; amount: number | null; unit: string | null }>(),
    db.prepare(`SELECT recipe_id, component_recipe_id FROM recipe_components WHERE is_required = 1;`).all<{
      recipe_id: number
      component_recipe_id: number
    }>(),
    // Expiry matters more here than anywhere else: D4 keeps an in-stock
    // component's ingredients OFF the grocery list, so a component that
    // expired silently would keep them off forever (§6.6, pantry/expiry.ts).
    db
      .prepare(`SELECT recipe_id FROM component_stock WHERE in_stock = 1 AND (expires_at IS NULL OR expires_at >= date('now'));`)
      .all<{ recipe_id: number }>(),
    db.prepare(`SELECT ingredient_id, status, manual_override FROM pantry_state;`).all<{
      ingredient_id: number
      status: string
      manual_override: number
    }>(),
    // Phase 8 (migration 0008) + Phase 2 — read all ingredient_text_rules
    // so never_purchase, link, and split rules apply during list generation.
    db.prepare(`SELECT normalized_text, action, ingredient_id, ingredient_ids FROM ingredient_text_rules;`).all<{
      normalized_text: string
      action: string
      ingredient_id: number | null
      ingredient_ids: string | null
    }>(),
  ])

  const recipeIngredientsByRecipe = new Map<number, RecipeIngredientRow[]>()
  for (const row of allRecipeIngredientsRes.results) {
    if (!recipeIngredientsByRecipe.has(row.recipe_id)) recipeIngredientsByRecipe.set(row.recipe_id, [])
    recipeIngredientsByRecipe.get(row.recipe_id)!.push({
      recipeId: row.recipe_id,
      ingredientId: row.ingredient_id,
      displayText: row.display_text,
      amount: row.amount,
      unit: row.unit,
    })
  }

  const ingredientMeta = new Map<number, IngredientMeta>(
    allIngredientsRes.results.map((r) => [
      r.id,
      { id: r.id, defaultStore: r.default_store, groceryLocation: parseJsonArray(r.grocery_location), sourcingType: r.sourcing_type },
    ]),
  )

  const pantry = new Map<number, PantryEntry>(
    pantryRes.results.map((r) => [r.ingredient_id, { status: r.status as PantryEntry['status'], manualOverride: r.manual_override === 1 }]),
  )

  // Phase 8 — the two never-purchase sets generate.ts's isNeverPurchased
  // reads. The ingredient set comes off the same row map built above
  // (never a second query); the text set is already normalized_text as
  // stored, so it needs no transformation here.
  const neverPurchaseIngredients = new Set<number>(allIngredientsRes.results.filter((r) => r.never_purchase === 1).map((r) => r.id))
  const neverPurchaseTexts = new Set<string>()
  const linkTextRules = new Map<string, number>()
  const splitTextRules = new Map<string, number[]>()

  for (const r of textRulesRes.results) {
    if (r.action === 'never_purchase') {
      neverPurchaseTexts.add(r.normalized_text)
    } else if (r.action === 'link' && r.ingredient_id !== null) {
      linkTextRules.set(r.normalized_text, r.ingredient_id)
    } else if (r.action === 'split' && r.ingredient_ids) {
      try {
        const parsed = JSON.parse(r.ingredient_ids)
        if (Array.isArray(parsed)) {
          const ids = parsed.filter((v): v is number => typeof v === 'number')
          if (ids.length > 0) splitTextRules.set(r.normalized_text, ids)
        }
      } catch {
        // Ignore malformed JSON
      }
    }
  }

  return {
    entries: entriesRes.results.map((r) => ({ recipeId: r.recipe_id, assignedDate: r.assigned_date })),
    recipeIngredientsByRecipe,
    requiredComponentLinks: allComponentLinksRes.results.map((r) => ({ recipeId: r.recipe_id, componentRecipeId: r.component_recipe_id })),
    componentInStock: new Set(componentStockRes.results.map((r) => r.recipe_id)),
    ingredientMeta,
    pantry,
    neverPurchaseIngredients,
    neverPurchaseTexts,
    linkTextRules,
    splitTextRules,
  }
}

interface ExistingItemRow {
  id: number
  ingredient_id: number | null
  display_name: string | null
  unit: string | null
  amount_total: number | null
  quantities_json: string | null
  source: string
  pantry_covered: number
  status: string
  store: string | null
  aisle: string | null
  has_sources: number
}

/**
 * D1 caps bound parameters per statement, and a single `batch()` call has to
 * fit in one request body — so both the `IN (...)` list and the batch size
 * are chunked rather than sent whole. Same instinct as scripts/transform.ts's
 * statement chunking, for the same reason.
 */
const BATCH_CHUNK = 40

async function runChunked(db: D1Database, stmts: D1PreparedStatement[]): Promise<D1Result[]> {
  const out: D1Result[] = []
  for (let i = 0; i < stmts.length; i += BATCH_CHUNK) {
    out.push(...(await db.batch(stmts.slice(i, i + BATCH_CHUNK))))
  }
  return out
}

/**
 * Phase 4 rewrite. This was one sequential `await` per item — an UPDATE, a
 * sources DELETE, and a batch, each its own round trip. Against **local** D1
 * that is invisible (~0.1ms a hop); against **remote** D1 a full list is
 * 700-1000 sequential hops, which ran past the client's abort bound. A client
 * abort cancels the Worker invocation, so the loop died mid-write and left a
 * half-built list, which the UI then reported as "couldn't load the grocery
 * list." Found by inspecting real remote rows, not locally — see
 * docs/PROGRESS.md's Phase 4 section.
 *
 * Everything is now grouped into chunked `db.batch()` calls. The one thing
 * that genuinely can't be batched with the rest is reading back a new row's
 * id before its `grocery_item_sources` rows can reference it — but that does
 * NOT require a round trip per insert, as the previous implementation
 * assumed: `batch()` returns per-statement results, so a batch of
 * `INSERT ... RETURNING id` hands back every new id at once.
 *
 * Still deliberately not one atomic transaction (see this file's header):
 * each chunk is transactional on its own, and reconciliation converges to the
 * same end state when re-run, so an interrupted rebuild is recoverable by
 * simply rebuilding again.
 */
export async function applyReconciliation(db: D1Database, listId: number, existing: ExistingGroceryItem[], computed: GeneratedLine[]) {
  const { toInsert, toUpdate, toDeleteIds } = reconcileGroceryItems(existing, computed)
  const now = new Date().toISOString()

  const sourceInsert = (itemId: number, s: GeneratedLine['sources'][number]) =>
    db
      .prepare(`INSERT INTO grocery_item_sources (grocery_item_id, recipe_id, amount, unit, assigned_date) VALUES (?, ?, ?, ?, ?);`)
      .bind(itemId, s.recipeId, s.amount, s.unit, s.assignedDate)

  // Pass 1 — deletes, updates, and the updated rows' sources.
  const pass1: D1PreparedStatement[] = []

  for (let i = 0; i < toDeleteIds.length; i += BATCH_CHUNK) {
    const ids = toDeleteIds.slice(i, i + BATCH_CHUNK)
    pass1.push(db.prepare(`DELETE FROM grocery_items WHERE id IN (${ids.map(() => '?').join(',')});`).bind(...ids))
  }

  for (const { id, line } of toUpdate) {
    const quantitiesJson = line.quantities.length > 0 ? JSON.stringify(line.quantities) : null
    pass1.push(
      db
        .prepare(
          `UPDATE grocery_items SET amount_total = ?, unit = ?, quantities_json = ?, source = ?, pantry_covered = ?, store = ?, aisle = ?, updated_at = ? WHERE id = ?;`,
        )
        .bind(line.amountTotal, line.unit, quantitiesJson, line.source, line.pantryCovered ? 1 : 0, line.store, line.aisle, now, id),
    )
    pass1.push(db.prepare(`DELETE FROM grocery_item_sources WHERE grocery_item_id = ?;`).bind(id))
    for (const s of line.sources) pass1.push(sourceInsert(id, s))
  }

  if (pass1.length > 0) await runChunked(db, pass1)

  // Pass 2 — inserts, reading every new id back out of the batch results.
  if (toInsert.length === 0) return

  const insertResults = await runChunked(
    db,
    toInsert.map((line) =>
      db
        .prepare(
          `INSERT INTO grocery_items (list_id, ingredient_id, display_name, amount_total, unit, quantities_json, source, pantry_covered, store, aisle, status, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'needed', ?) RETURNING id;`,
        )
        .bind(
          listId,
          line.ingredientId,
          line.displayName,
          line.amountTotal,
          line.unit,
          line.quantities.length > 0 ? JSON.stringify(line.quantities) : null,
          line.source,
          line.pantryCovered ? 1 : 0,
          line.store,
          line.aisle,
          now,
        ),
    ),
  )

  const pass3: D1PreparedStatement[] = []
  toInsert.forEach((line, i) => {
    if (line.sources.length === 0) return
    const newId = (insertResults[i]?.results as Array<{ id: number }> | undefined)?.[0]?.id
    if (newId === undefined) return
    for (const s of line.sources) pass3.push(sourceInsert(newId, s))
  })

  if (pass3.length > 0) await runChunked(db, pass3)
}

export async function rebuildGroceryList(db: D1Database): Promise<Response> {
  const plan = await getOrCreateCurrentPlan(db)
  const list = await getOrCreateActiveList(db, plan.id)

  const [input, existingRes] = await Promise.all([
    buildGenerateInput(db, plan.id),
    // `has_sources` rides along on this same query rather than costing a
    // second one — reconcileGroceryItems needs it to tell an unchanged row
    // (skippable) from one whose source rows still have to be rewritten.
    db
      .prepare(
        `SELECT gi.id, gi.ingredient_id, gi.display_name, gi.unit, gi.amount_total, gi.quantities_json, gi.source, gi.pantry_covered, gi.status, gi.store, gi.aisle,
                EXISTS (SELECT 1 FROM grocery_item_sources s WHERE s.grocery_item_id = gi.id) AS has_sources
           FROM grocery_items gi
          WHERE gi.list_id = ?;`,
      )
      .bind(list.id)
      .all<ExistingItemRow>(),
  ])

  const computed = buildGroceryLines(input)
  const existing: ExistingGroceryItem[] = existingRes.results.map((r) => ({
    id: r.id,
    ingredientId: r.ingredient_id,
    displayName: r.display_name,
    unit: r.unit,
    amountTotal: r.amount_total,
    quantitiesJson: r.quantities_json ?? null,
    source: r.source as ExistingGroceryItem['source'],
    pantryCovered: r.pantry_covered === 1,
    status: r.status as ExistingGroceryItem['status'],
    store: r.store,
    aisle: r.aisle,
    hasSources: r.has_sources === 1,
  }))

  await applyReconciliation(db, list.id, existing, computed)

  return getGroceryList(db)
}

interface ItemRow {
  id: number
  ingredient_id: number | null
  display_name: string | null
  ingredient_name: string | null
  amount_total: number | null
  unit: string | null
  quantities_json: string | null
  source: string
  pantry_covered: number
  store: string | null
  aisle: string | null
  status: string
  skip_reason: string | null
  substituted_ingredient_id: number | null
  substituted_ingredient_name: string | null
  // Session 9: "when we add Lay's to the list we want to know to get the
  // Barbecue" — resolved from the joined ingredient so the shopper sees it
  // in the aisle, not just in the ingredient popup. NULL for a manual/
  // unlinked line, same as every other ingredient-joined field here.
  preferred_brand: string | null
  ingredient_type: string | null
}

interface SourceRow {
  grocery_item_id: number
  recipe_id: number
  recipe_title: string
  recipe_slug: string
  amount: number | null
  unit: string | null
  assigned_date: string | null
}

export async function getGroceryList(db: D1Database): Promise<Response> {
  const plan = await getOrCreateCurrentPlan(db)
  const list = await getOrCreateActiveList(db, plan.id)

  const [listStatus, itemsRes, sourcesRes, pantryRes, unbuiltRes] = await Promise.all([
    getActiveListStatus(db, list.id),
    db
      .prepare(
        `SELECT gi.id, gi.ingredient_id, gi.display_name, i.name AS ingredient_name,
                gi.amount_total, gi.unit, gi.quantities_json, gi.source, gi.pantry_covered, gi.store, gi.aisle, gi.status, gi.skip_reason,
                gi.substituted_ingredient_id, si.name AS substituted_ingredient_name, i.preferred_brand, i.ingredient_type
           FROM grocery_items gi
           LEFT JOIN ingredients i ON i.id = gi.ingredient_id
           LEFT JOIN ingredients si ON si.id = gi.substituted_ingredient_id
          WHERE gi.list_id = ?;`,
      )
      .bind(list.id)
      .all<ItemRow>(),
    db
      .prepare(
        `SELECT s.grocery_item_id, s.recipe_id, r.title AS recipe_title, r.slug AS recipe_slug, s.amount, s.unit, s.assigned_date
           FROM grocery_item_sources s
           JOIN grocery_items gi ON gi.id = s.grocery_item_id
           JOIN recipes r ON r.id = s.recipe_id
          WHERE gi.list_id = ?;`,
      )
      .bind(list.id)
      .all<SourceRow>(),
    // §8.4's "pantry state for anything on the list" — small table (1:1
    // with ingredients), fetched in full and mapped in JS rather than
    // joined per-item, matching buildGenerateInput's existing pattern above.
    db.prepare(`SELECT ingredient_id, status, manual_override FROM pantry_state;`).all<{
      ingredient_id: number
      status: string
      manual_override: number
    }>(),
    /**
     * Planned meals this list has never been built against.
     *
     * NO OP REGENERATES THE GROCERY LIST — not `plan.add_entry`, not any
     * of the others; `rebuildGroceryList` is reachable only from the two
     * Rebuild buttons (index.ts's single POST route). That is a
     * deliberate design (a rebuild is slow and deletes every `needed`
     * row, so it must not fire on a tap), but it means adding a meal and
     * not pressing Rebuild produces a list that silently does not include
     * it — which is the second half of what was reported as "items I
     * didn't see on my list".
     *
     * Detected by attribution rather than by timestamp: a recipe in the
     * plan with no `grocery_item_sources` row on this list was never part
     * of a build. Timestamps would have needed a new column, and
     * `grocery_items.updated_at` moves every time something is checked
     * off, so a mid-trip tap would have cleared the warning.
     *
     * Known false positive, accepted: a planned recipe whose every
     * ingredient is flagged never-purchase, or which has no ingredients
     * at all, contributes no sources and so always reads as unbuilt. Both
     * are rare, both are surfaced elsewhere (the recipe-gaps screen finds
     * the second), and the cost is a hint suggesting a rebuild that would
     * change nothing.
     */
    db
      .prepare(
        `SELECT r.title
           FROM meal_plan_entries e
           JOIN recipes r ON r.id = e.recipe_id
          WHERE e.plan_id = ? AND e.status != 'skipped'
            AND NOT EXISTS (
              SELECT 1 FROM grocery_item_sources s
                JOIN grocery_items gi ON gi.id = s.grocery_item_id
               WHERE gi.list_id = ? AND s.recipe_id = e.recipe_id
            )
          ORDER BY r.title;`,
      )
      .bind(plan.id, list.id)
      .all<{ title: string }>(),
  ])

  const sourcesByItem = new Map<number, SourceRow[]>()
  for (const row of sourcesRes.results) {
    if (!sourcesByItem.has(row.grocery_item_id)) sourcesByItem.set(row.grocery_item_id, [])
    sourcesByItem.get(row.grocery_item_id)!.push(row)
  }

  const pantryByIngredient = new Map(pantryRes.results.map((r) => [r.ingredient_id, r.status]))
  const pantryOverride = new Set(pantryRes.results.filter((r) => r.manual_override === 1).map((r) => r.ingredient_id))

  /**
   * The stored `pantry_covered` flag is what the last REBUILD decided.
   * This re-checks it against the pantry as it stands right now, so the
   * section self-heals between rebuilds: tap "actually, I'm out" (which
   * fires `pantry.set_status` and nothing else) and the item moves onto
   * the real list on the next load, without waiting for a rebuild and
   * without a duplicate `manual` row to reconcile away later.
   *
   * Deliberately one-directional. A row can stop being covered here, but
   * nothing here can start covering a row that the rebuild computed as
   * needed — marking something in-stock mid-trip must never quietly pull
   * it off the list you are standing in the shop holding.
   */
  const stillCovered = (r: ItemRow): boolean => {
    if (r.pantry_covered !== 1 || r.ingredient_id === null) return false
    return pantryByIngredient.get(r.ingredient_id) === 'in_stock' && !pantryOverride.has(r.ingredient_id)
  }

  const parseQuantities = (r: ItemRow): QuantityBucket[] => {
    if (r.quantities_json) {
      try {
        const parsed = JSON.parse(r.quantities_json)
        if (Array.isArray(parsed)) return parsed as QuantityBucket[]
      } catch {
        // Fall through to legacy scalar fallback
      }
    }
    if (r.amount_total !== null || r.unit !== null) {
      return [{ amount: r.amount_total, unit: r.unit }]
    }
    return []
  }

  const items = itemsRes.results.map((r) => ({
    id: r.id,
    ingredientId: r.ingredient_id,
    name: r.ingredient_name ?? r.display_name ?? '',
    amountTotal: r.amount_total,
    unit: r.unit,
    quantities: parseQuantities(r),
    source: r.source,
    pantryCovered: stillCovered(r),
    store: r.store,
    aisle: r.aisle,
    isSpecialtyStore: r.store !== null && isSpecialtyStore(r.store),
    status: r.status,
    skipReason: r.skip_reason,
    substitutedIngredientName: r.substituted_ingredient_name,
    preferredBrand: r.preferred_brand,
    ingredientType: r.ingredient_type,
    pantryStatus: r.ingredient_id !== null ? (pantryByIngredient.get(r.ingredient_id) ?? null) : null,
    sources: (sourcesByItem.get(r.id) ?? []).map((s) => ({
      recipeId: s.recipe_id,
      recipeTitle: s.recipe_title,
      recipeSlug: s.recipe_slug,
      amount: s.amount,
      unit: s.unit,
      assignedDate: s.assigned_date,
    })),
  }))

  return Response.json({
    listId: list.id,
    planId: plan.id,
    completedAt: listStatus.completed_at,
    items: items.filter((i) => i.source !== 'staple' && !i.pantryCovered),
    staples: items.filter((i) => i.source === 'staple'),
    /**
     * §6.5 step 3 made visible. Lines a planned meal genuinely asked for
     * that the pantry says we already have — kept out of `items` (and so
     * out of the header counter, the cart and `allDone`) but shipped so
     * the shopper can see what was held back and why, and say otherwise.
     * See migration 0011.
     */
    pantryCovered: items.filter((i) => i.pantryCovered),
    /** Titles of planned meals this list has never been built against. */
    unbuiltMeals: unbuiltRes.results.map((r) => r.title),
  })
}
