/**
 * GET /api/plan — §6.1/§6.7: this week's meal pool with day chips, plus
 * the freezer/fridge strip (§6.1) of in-stock components. Auto-creates
 * the current week's `meal_plans` row on first request — there's no
 * separate "start a new plan" action, matching §6.7's "the Home list
 * stays a pool" model (an empty pool is a valid, expected state, not an
 * error to guard against).
 *
 * Each entry carries `warnings` — §6.7's "pork surfaces for lunch, never
 * for shared dinners" made real: a `solo_lunch_only` rule firing against
 * that recipe's ingredients when it's assigned outside the lunch slot.
 * This is a hint, not a block (see grocery/rules.ts's header) — the Plan
 * screen still lets it happen.
 */
import { getOrCreateCurrentPlan } from '../grocery/plan-lookup'
import { soloLunchOnlyWarnings, type DietaryRule, type RuleIngredient } from '../grocery/rules'

interface EntryRow {
  id: number
  recipe_id: number
  assigned_date: string | null
  slot: string
  position: number
  status: string
  auto_added: number
  slug: string
  title: string
  meal_type: string | null
  cook_time_minutes: number | null
  is_component: number
  hero_image_key: string | null
}

interface EntryIngredientRow {
  entry_id: number
  ingredient_id: number
  contains_allergens: string
}

interface HouseholdRuleRow {
  rule_type: string
  ingredient_id: number | null
  scope: string | null
}

interface FreezerRow {
  id: number
  slug: string
  title: string
  expires_at: string | null
  hero_image_key: string | null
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

export async function getPlan(db: D1Database): Promise<Response> {
  const plan = await getOrCreateCurrentPlan(db)

  const [entries, entryIngredients, rules, freezer] = await Promise.all([
    db
      .prepare(
        `SELECT e.id, e.recipe_id, e.assigned_date, e.slot, e.position, e.status, e.auto_added,
                r.slug, r.title, r.meal_type, r.cook_time_minutes, r.is_component,
                (SELECT r2_key FROM images WHERE recipe_id = r.id AND is_hero = 1 LIMIT 1) AS hero_image_key
           FROM meal_plan_entries e JOIN recipes r ON r.id = e.recipe_id
          WHERE e.plan_id = ?
          ORDER BY e.slot, e.position, e.id;`,
      )
      .bind(plan.id)
      .all<EntryRow>(),
    db
      .prepare(
        `SELECT e.id AS entry_id, i.id AS ingredient_id, i.contains_allergens
           FROM meal_plan_entries e
           JOIN recipe_ingredients ri ON ri.recipe_id = e.recipe_id
           JOIN ingredients i ON i.id = ri.ingredient_id
          WHERE e.plan_id = ?;`,
      )
      .bind(plan.id)
      .all<EntryIngredientRow>(),
    db.prepare(`SELECT rule_type, ingredient_id, scope FROM household_rules;`).all<HouseholdRuleRow>(),
    db
      .prepare(
        // §6.6's "component expires → auto out_of_stock, surfaced in the
        // freezer strip." Phase 2A wrote `expires_at` but nothing read it
        // back, so an expired component stayed on the strip indefinitely.
        // Filtered in SQL here (rather than via pantry/expiry.ts's helper)
        // because this is a single-purpose query and the date comparison is
        // the whole filter — the helper governs every path that has to
        // reason about a stock row in JS.
        `SELECT r.id, r.slug, r.title, cs.expires_at,
                (SELECT r2_key FROM images WHERE recipe_id = r.id AND is_hero = 1 LIMIT 1) AS hero_image_key
           FROM component_stock cs JOIN recipes r ON r.id = cs.recipe_id
          WHERE cs.in_stock = 1 AND (cs.expires_at IS NULL OR cs.expires_at >= date('now'))
          ORDER BY r.title;`,
      )
      .all<FreezerRow>(),
  ])

  const ingredientsByEntry = new Map<number, RuleIngredient[]>()
  for (const row of entryIngredients.results) {
    if (!ingredientsByEntry.has(row.entry_id)) ingredientsByEntry.set(row.entry_id, [])
    ingredientsByEntry.get(row.entry_id)!.push({ id: row.ingredient_id, containsAllergens: parseJsonArray(row.contains_allergens) })
  }
  const dietaryRules: DietaryRule[] = rules.results.map((r) => ({
    ruleType: r.rule_type as DietaryRule['ruleType'],
    ingredientId: r.ingredient_id,
    scope: r.scope,
  }))

  return Response.json({
    planId: plan.id,
    startDate: plan.start_date,
    entries: entries.results.map((e) => ({
      id: e.id,
      recipeId: e.recipe_id,
      recipeSlug: e.slug,
      recipeTitle: e.title,
      heroImageKey: e.hero_image_key,
      mealType: e.meal_type,
      cookTimeMinutes: e.cook_time_minutes,
      isComponent: e.is_component === 1,
      assignedDate: e.assigned_date,
      slot: e.slot,
      status: e.status,
      autoAdded: e.auto_added === 1,
      warnings: soloLunchOnlyWarnings(e.slot, ingredientsByEntry.get(e.id) ?? [], dietaryRules).map((w) => w.ruleType),
    })),
    freezer: freezer.results.map((f) => ({
      recipeId: f.id,
      slug: f.slug,
      title: f.title,
      expiresAt: f.expires_at,
      heroImageKey: f.hero_image_key,
    })),
  })
}

export interface IngredientSearchRow {
  id: number
  name: string
  default_store: string | null
  grocery_location: string
}

/** F9 (§6.9) — quick ingredient lookup. 3+ characters, name match. */
export async function searchIngredients(db: D1Database, query: string): Promise<Response> {
  if (query.trim().length < 3) return Response.json([])
  const { results } = await db
    .prepare(`SELECT id, name, default_store, grocery_location FROM ingredients WHERE name LIKE ? ORDER BY name LIMIT 20;`)
    .bind(`%${query.trim()}%`)
    .all<IngredientSearchRow>()
  return Response.json(
    results.map((r) => ({ id: r.id, name: r.name, defaultStore: r.default_store, groceryLocation: parseJsonArray(r.grocery_location) })),
  )
}

interface IngredientMasterRow extends IngredientSearchRow {
  substitutes: string
}

/**
 * §8.4's offline cache set names "ingredient master (names, stores, aisles,
 * substitutes)" as a thing the client caches — but until Phase 2B, nothing
 * ever returned the *full* ~389-row table; `searchIngredients` above only
 * ever returns a 3-char-minimum, 20-row-capped slice. This is that endpoint.
 * Small, bounded dataset (same scale as the 232-recipe library payload,
 * see docs/PROGRESS.md's Phase 1 note on that design) — fetched in full,
 * same as `buildGenerateInput` already does for the same table elsewhere.
 */
export async function getAllIngredients(db: D1Database): Promise<Response> {
  const { results } = await db
    .prepare(`SELECT id, name, default_store, grocery_location, substitutes FROM ingredients ORDER BY name;`)
    .all<IngredientMasterRow>()
  return Response.json(
    results.map((r) => ({
      id: r.id,
      name: r.name,
      defaultStore: r.default_store,
      groceryLocation: parseJsonArray(r.grocery_location),
      substitutes: JSON.parse(r.substitutes) as number[],
    })),
  )
}
