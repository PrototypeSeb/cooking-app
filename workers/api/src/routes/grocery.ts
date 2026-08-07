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
import { isSpecialtyStore } from '../grocery/routing'
import { getOrCreateActiveList, getOrCreateCurrentPlan } from '../grocery/plan-lookup'

interface ListStatusRow {
  id: number
  completed_at: string | null
}

async function getActiveListStatus(db: D1Database, listId: number): Promise<ListStatusRow> {
  const row = await db.prepare(`SELECT id, completed_at FROM grocery_lists WHERE id = ?;`).bind(listId).first<ListStatusRow>()
  return row!
}

function parseJsonArray(text: string | null): string[] {
  if (!text) return []
  try {
    const parsed = JSON.parse(text)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

async function buildGenerateInput(db: D1Database, planId: number): Promise<GenerateInput> {
  const [entriesRes, allIngredientsRes, allRecipeIngredientsRes, allComponentLinksRes, componentStockRes, pantryRes] = await Promise.all([
    db
      .prepare(`SELECT recipe_id, assigned_date FROM meal_plan_entries WHERE plan_id = ? AND status != 'skipped';`)
      .bind(planId)
      .all<{ recipe_id: number; assigned_date: string | null }>(),
    db.prepare(`SELECT id, default_store, grocery_location, sourcing_type FROM ingredients;`).all<{
      id: number
      default_store: string | null
      grocery_location: string
      sourcing_type: string | null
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

  return {
    entries: entriesRes.results.map((r) => ({ recipeId: r.recipe_id, assignedDate: r.assigned_date })),
    recipeIngredientsByRecipe,
    requiredComponentLinks: allComponentLinksRes.results.map((r) => ({ recipeId: r.recipe_id, componentRecipeId: r.component_recipe_id })),
    componentInStock: new Set(componentStockRes.results.map((r) => r.recipe_id)),
    ingredientMeta,
    pantry,
  }
}

interface ExistingItemRow {
  id: number
  ingredient_id: number | null
  display_name: string | null
  unit: string | null
  amount_total: number | null
  source: string
  status: string
}

async function applyReconciliation(db: D1Database, listId: number, existing: ExistingGroceryItem[], computed: GeneratedLine[]) {
  const { toInsert, toUpdate, toDeleteIds } = reconcileGroceryItems(existing, computed)
  const now = new Date().toISOString()

  if (toDeleteIds.length > 0) {
    const placeholders = toDeleteIds.map(() => '?').join(',')
    await db.prepare(`DELETE FROM grocery_items WHERE id IN (${placeholders});`).bind(...toDeleteIds).run()
  }

  for (const { id, line } of toUpdate) {
    await db
      .prepare(
        `UPDATE grocery_items SET amount_total = ?, unit = ?, source = ?, store = ?, aisle = ?, updated_at = ? WHERE id = ?;`,
      )
      .bind(line.amountTotal, line.unit, line.source, line.store, line.aisle, now, id)
      .run()
    await db.prepare(`DELETE FROM grocery_item_sources WHERE grocery_item_id = ?;`).bind(id).run()
    if (line.sources.length > 0) {
      const stmts = line.sources.map((s) =>
        db
          .prepare(`INSERT INTO grocery_item_sources (grocery_item_id, recipe_id, amount, unit, assigned_date) VALUES (?, ?, ?, ?, ?);`)
          .bind(id, s.recipeId, s.amount, s.unit, s.assignedDate),
      )
      await db.batch(stmts)
    }
  }

  for (const line of toInsert) {
    const inserted = await db
      .prepare(
        `INSERT INTO grocery_items (list_id, ingredient_id, display_name, amount_total, unit, source, store, aisle, status, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'needed', ?) RETURNING id;`,
      )
      .bind(listId, line.ingredientId, line.displayName, line.amountTotal, line.unit, line.source, line.store, line.aisle, now)
      .first<{ id: number }>()
    if (line.sources.length > 0 && inserted) {
      const stmts = line.sources.map((s) =>
        db
          .prepare(`INSERT INTO grocery_item_sources (grocery_item_id, recipe_id, amount, unit, assigned_date) VALUES (?, ?, ?, ?, ?);`)
          .bind(inserted.id, s.recipeId, s.amount, s.unit, s.assignedDate),
      )
      await db.batch(stmts)
    }
  }
}

export async function rebuildGroceryList(db: D1Database): Promise<Response> {
  const plan = await getOrCreateCurrentPlan(db)
  const list = await getOrCreateActiveList(db, plan.id)

  const [input, existingRes] = await Promise.all([
    buildGenerateInput(db, plan.id),
    db
      .prepare(`SELECT id, ingredient_id, display_name, unit, amount_total, source, status FROM grocery_items WHERE list_id = ?;`)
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
    source: r.source as ExistingGroceryItem['source'],
    status: r.status as ExistingGroceryItem['status'],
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
  source: string
  store: string | null
  aisle: string | null
  status: string
  skip_reason: string | null
  substituted_ingredient_id: number | null
  substituted_ingredient_name: string | null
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

  const [listStatus, itemsRes, sourcesRes, pantryRes] = await Promise.all([
    getActiveListStatus(db, list.id),
    db
      .prepare(
        `SELECT gi.id, gi.ingredient_id, gi.display_name, i.name AS ingredient_name,
                gi.amount_total, gi.unit, gi.source, gi.store, gi.aisle, gi.status, gi.skip_reason,
                gi.substituted_ingredient_id, si.name AS substituted_ingredient_name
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
    db.prepare(`SELECT ingredient_id, status FROM pantry_state;`).all<{ ingredient_id: number; status: string }>(),
  ])

  const sourcesByItem = new Map<number, SourceRow[]>()
  for (const row of sourcesRes.results) {
    if (!sourcesByItem.has(row.grocery_item_id)) sourcesByItem.set(row.grocery_item_id, [])
    sourcesByItem.get(row.grocery_item_id)!.push(row)
  }

  const pantryByIngredient = new Map(pantryRes.results.map((r) => [r.ingredient_id, r.status]))

  const items = itemsRes.results.map((r) => ({
    id: r.id,
    ingredientId: r.ingredient_id,
    name: r.ingredient_name ?? r.display_name ?? '',
    amountTotal: r.amount_total,
    unit: r.unit,
    source: r.source,
    store: r.store,
    aisle: r.aisle,
    isSpecialtyStore: r.store !== null && isSpecialtyStore(r.store),
    status: r.status,
    skipReason: r.skip_reason,
    substitutedIngredientName: r.substituted_ingredient_name,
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
    items: items.filter((i) => i.source !== 'staple'),
    staples: items.filter((i) => i.source === 'staple'),
  })
}
