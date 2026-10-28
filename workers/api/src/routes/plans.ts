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
  cuisine: string | null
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

  const [entries, entryIngredients, rules, freezer, required] = await Promise.all([
    db
      .prepare(
        `SELECT e.id, e.recipe_id, e.assigned_date, e.slot, e.position, e.status, e.auto_added,
                r.slug, r.title, r.meal_type, r.cuisine, r.cook_time_minutes, r.is_component,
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
    // What the meals already in the pool require, so the planner can answer
    // "if I'm batch-prepping anyway, what else is this week asking for?"
    // without opening each recipe. Same D4 conditions the grocery
    // generator uses (is_required = 1, plus the expiry-aware stock check)
    // so the two screens can never disagree about what's needed.
    //
    // `already_planned` is what stops this from nagging about something
    // the user has already added to batch prep — it is a state on the row,
    // not a filter, because a component that IS planned is exactly the
    // reassurance the list exists to give.
    //
    // `recipes m` is the MEAL and `recipes c` is the COMPONENT — the same
    // table joined twice, which is why both aliases are needed. Shipping
    // this without the `m` join made the whole query fail with `no such
    // column: m.title`, taking /api/plan to a 500 and every screen that
    // reads it (Home, Plan, Pick) with it. See plans.sql.test.ts, added
    // because neither the unit tests (fake D1, no SQL execution) nor the
    // preview harness (stubs this endpoint) could catch it.
    db
      .prepare(
        `SELECT c.id, c.slug, c.title, c.keeps_days,
                GROUP_CONCAT(DISTINCT m.title) AS for_meals,
                (SELECT r2_key FROM images WHERE recipe_id = c.id AND is_hero = 1 LIMIT 1) AS hero_image_key,
                EXISTS (SELECT 1 FROM meal_plan_entries pe WHERE pe.plan_id = e.plan_id AND pe.recipe_id = c.id
                          AND pe.status != 'skipped') AS already_planned
           FROM meal_plan_entries e
           JOIN recipes m ON m.id = e.recipe_id
           JOIN recipe_components rc ON rc.recipe_id = e.recipe_id AND rc.is_required = 1
           JOIN recipes c ON c.id = rc.component_recipe_id
          WHERE e.plan_id = ? AND e.status != 'skipped'
            AND NOT EXISTS (
              SELECT 1 FROM component_stock cs
               WHERE cs.recipe_id = c.id AND cs.in_stock = 1
                 AND (cs.expires_at IS NULL OR cs.expires_at >= date('now'))
            )
          GROUP BY c.id
          ORDER BY c.title;`,
      )
      .bind(plan.id)
      .all<RequiredComponentRow>(),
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
      cuisine: e.cuisine,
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
    requiredComponents: required.results.map((r) => ({
      recipeId: r.id,
      slug: r.slug,
      title: r.title,
      keepsDays: r.keeps_days,
      heroImageKey: r.hero_image_key,
      // GROUP_CONCAT's separator is ',' with no space — split rather than
      // ship the raw string so the client decides how to render a list of
      // three meal titles on a phone.
      forMeals: r.for_meals === null ? [] : r.for_meals.split(','),
      alreadyPlanned: r.already_planned === 1,
    })),
  })
}

interface RequiredComponentRow {
  id: number
  slug: string
  title: string
  keeps_days: number | null
  for_meals: string | null
  hero_image_key: string | null
  already_planned: number
}

export interface IngredientSearchRow {
  id: number
  name: string
  default_store: string | null
  grocery_location: string
  never_purchase: number
}

/**
 * F9 (§6.9) — quick ingredient lookup. 3+ characters, name match.
 *
 * `never_purchase` (Phase 8) is returned but deliberately never filtered on
 * here: a never-buy ingredient must stay findable by search — both because
 * turning the flag back OFF requires finding the ingredient again, and
 * because the Phase 8 merge picker (linking an unmatched text row to a
 * real ingredient) needs the complete candidate list, never-buy ones
 * included.
 */
export async function searchIngredients(db: D1Database, query: string): Promise<Response> {
  if (query.trim().length < 3) return Response.json([])
  const { results } = await db
    .prepare(`SELECT id, name, default_store, grocery_location, never_purchase FROM ingredients WHERE name LIKE ? ORDER BY name LIMIT 20;`)
    .bind(`%${query.trim()}%`)
    .all<IngredientSearchRow>()
  return Response.json(
    results.map((r) => ({
      id: r.id,
      name: r.name,
      defaultStore: r.default_store,
      groceryLocation: parseJsonArray(r.grocery_location),
      neverPurchase: r.never_purchase === 1,
    })),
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
 *
 * `neverPurchase` (Phase 8) rides along here too, for the same never-filter
 * reasoning as `searchIngredients` above: this is the offline master cache
 * consumed by `src/lib/offline/cache.ts`, and both the merge picker and the
 * "turn the flag back off" flow need the full list, never-buy rows
 * included — everything else about the payload shape is unchanged.
 */
export async function getAllIngredients(db: D1Database): Promise<Response> {
  const { results } = await db
    .prepare(`SELECT id, name, default_store, grocery_location, substitutes, never_purchase FROM ingredients ORDER BY name;`)
    .all<IngredientMasterRow>()
  return Response.json(
    results.map((r) => ({
      id: r.id,
      name: r.name,
      defaultStore: r.default_store,
      groceryLocation: parseJsonArray(r.grocery_location),
      substitutes: JSON.parse(r.substitutes) as number[],
      neverPurchase: r.never_purchase === 1,
    })),
  )
}

interface SnackIngredientRow {
  id: number
  name: string
  preferred_brand: string | null
  default_store: string | null
  status: string | null
}

/**
 * GET /api/ingredients/snacks — Session 9's Snacks & Extras section, the
 * "buy it, don't cook it" half (a bag of chips is a `grocery.add_manual`
 * when tapped, never a `plan.add_entry` — see `SnackIngredient`'s own
 * docblock in `src/lib/api.ts`). `never_purchase = 1` excludes the same way
 * `getPantry` already does — a standing "we don't buy this" flag has no
 * business surfacing as something to add to the list.
 */
export async function getSnackIngredients(db: D1Database): Promise<Response> {
  const { results } = await db
    .prepare(
      `SELECT i.id, i.name, i.preferred_brand, i.default_store, p.status
         FROM ingredients i
         LEFT JOIN pantry_state p ON p.ingredient_id = i.id
        WHERE i.ingredient_type = 'Snack' AND i.never_purchase = 0
        ORDER BY i.name;`,
    )
    .all<SnackIngredientRow>()
  return Response.json(
    results.map((r) => ({
      ingredientId: r.id,
      name: r.name,
      preferredBrand: r.preferred_brand,
      defaultStore: r.default_store,
      status: r.status,
    })),
  )
}

interface IngredientDetailRow {
  id: number
  name: string
  ingredient_type: string | null
  grocery_location: string
  default_store: string | null
  is_specialty: number
  cooking_roles: string
  usage_frequency: string | null
  contains_allergens: string
  substitutes: string
  pantry_status: string | null
  last_purchased_at: string | null
  never_purchase: number
  // Session 9: the ingredient editor (routes/ops.ts's widened
  // `ingredient.update`) writes these three, so this read has to return
  // them or an edit round-trip would silently blank them the next time the
  // popup reopens — see IngredientDetail's own docblock in src/lib/api.ts.
  sourcing_type: string | null
  preferred_brand: string | null
  aliases: string
  kcal_per_100g?: number | null
  protein_g_per_100g?: number | null
  carbs_g_per_100g?: number | null
  fat_g_per_100g?: number | null
  fiber_g_per_100g?: number | null
  nutrition_source?: string | null
  nutrition_fdc_id?: number | null
  nutrition_updated_at?: string | null
}

interface UnitWeightRow {
  id: number
  unit: string
  grams_per_unit: number
  source: string
  note: string | null
  updated_at: string
}

interface SubstituteRow {
  id: number
  name: string
  pantry_status: string | null
}

interface UsedInRow {
  slug: string
  title: string
  is_component: number
  times_cooked: number
}

/**
 * GET /api/ingredients/:id — Phase 4 follow-up, §6.9's read-only ingredient
 * detail popup. One round trip (three queries, in parallel) rather than
 * three endpoints, per §8.4a's "fewer round trips on a weak connection"
 * priority: the ingredient row itself, its substitutes resolved to names +
 * pantry status, and a real `recipe_ingredients` → `recipes` join for "used
 * in" — no endpoint did that join in this direction before.
 *
 * `sourcing_type` and `manual_override` are deliberately never selected —
 * §6.6 states outright that both are settings-only, "never visible during
 * planning or shopping," and this modal is reachable from the grocery list.
 * That reasoning does NOT extend to `never_purchase` (Phase 8, migration
 * 0008): unlike those two, never_purchase has a client-facing toggle that
 * lives in exactly this popup (§6.9's ingredient detail view), so it has to
 * round-trip both ways here — read on GET, written through its own op.
 *
 * `GROUP BY r.id` matters and isn't decorative: `recipe_ingredients` has no
 * uniqueness on `(recipe_id, ingredient_id)` (0001's own comment — divided
 * use, or once in a marinade and once as a garnish), so a naive join would
 * double-count a recipe that uses this ingredient twice.
 */
export async function getIngredientDetail(db: D1Database, idParam: string): Promise<Response> {
  const id = Number(idParam)
  if (!Number.isInteger(id) || id <= 0) return new Response('Not found', { status: 404 })

  const ingredient = await db
    .prepare(
      `SELECT i.id, i.name, i.ingredient_type, i.grocery_location, i.default_store, i.is_specialty,
              i.cooking_roles, i.usage_frequency, i.contains_allergens, i.substitutes, i.never_purchase,
              i.sourcing_type, i.preferred_brand, i.aliases,
              i.kcal_per_100g, i.protein_g_per_100g, i.carbs_g_per_100g, i.fat_g_per_100g, i.fiber_g_per_100g,
              i.nutrition_source, i.nutrition_fdc_id, i.nutrition_updated_at,
              p.status AS pantry_status, p.last_purchased_at
         FROM ingredients i
         LEFT JOIN pantry_state p ON p.ingredient_id = i.id
        WHERE i.id = ?;`,
    )
    .bind(id)
    .first<IngredientDetailRow>()
  if (!ingredient) return new Response('Not found', { status: 404 })

  const substituteIds = (JSON.parse(ingredient.substitutes) as number[]).filter((n) => Number.isInteger(n))

  const [substitutesResult, usedInResult, unitWeightsResult] = await Promise.all([
    substituteIds.length === 0
      ? Promise.resolve({ results: [] as SubstituteRow[] })
      : db
          .prepare(
            `SELECT s.id, s.name, ps.status AS pantry_status
               FROM ingredients s
               LEFT JOIN pantry_state ps ON ps.ingredient_id = s.id
              WHERE s.id IN (${substituteIds.map(() => '?').join(',')});`,
          )
          .bind(...substituteIds)
          .all<SubstituteRow>(),
    db
      .prepare(
        `SELECT r.slug, r.title, r.is_component, r.times_cooked
           FROM recipe_ingredients ri
           JOIN recipes r ON r.id = ri.recipe_id
          WHERE ri.ingredient_id = ?
          GROUP BY r.id
          ORDER BY r.times_cooked DESC, r.title ASC
          LIMIT 50;`,
      )
      .bind(id)
          .all<UsedInRow>(),
    db
      .prepare(
        `SELECT id, unit, grams_per_unit, source, note, updated_at
           FROM ingredient_unit_weights
          WHERE ingredient_id = ?
          ORDER BY unit ASC;`,
      )
      .bind(id)
      .all<UnitWeightRow>(),
  ])

  return Response.json({
    id: ingredient.id,
    name: ingredient.name,
    ingredientType: ingredient.ingredient_type,
    defaultStore: ingredient.default_store,
    isSpecialtyStore: ingredient.is_specialty === 1,
    groceryLocation: parseJsonArray(ingredient.grocery_location),
    usageFrequency: ingredient.usage_frequency,
    sourcingType: ingredient.sourcing_type,
    preferredBrand: ingredient.preferred_brand,
    aliases: parseJsonArray(ingredient.aliases),
    cookingRoles: parseJsonArray(ingredient.cooking_roles),
    containsAllergens: parseJsonArray(ingredient.contains_allergens),
    neverPurchase: ingredient.never_purchase === 1,
    pantry: { status: ingredient.pantry_status, lastPurchasedAt: ingredient.last_purchased_at },
    substitutes: substitutesResult.results.map((s) => ({ id: s.id, name: s.name, pantryStatus: s.pantry_status })),
        usedIn: {
      count: usedInResult.results.length,
      recipes: usedInResult.results.map((r) => ({ slug: r.slug, title: r.title, isComponent: r.is_component === 1, timesCooked: r.times_cooked })),
    },
    nutrition:
      (ingredient.kcal_per_100g ?? null) !== null ||
      (ingredient.protein_g_per_100g ?? null) !== null ||
      (ingredient.carbs_g_per_100g ?? null) !== null ||
      (ingredient.fat_g_per_100g ?? null) !== null ||
      (ingredient.fiber_g_per_100g ?? null) !== null
        ? {
            kcalPer100g: ingredient.kcal_per_100g ?? null,
            proteinGPer100g: ingredient.protein_g_per_100g ?? null,
            carbsGPer100g: ingredient.carbs_g_per_100g ?? null,
            fatGPer100g: ingredient.fat_g_per_100g ?? null,
            fiberGPer100g: ingredient.fiber_g_per_100g ?? null,
            source: ingredient.nutrition_source ?? null,
            fdcId: ingredient.nutrition_fdc_id ?? null,
            updatedAt: ingredient.nutrition_updated_at ?? null,
          }
        : null,
    unitWeights: (unitWeightsResult?.results ?? []).map((w) => ({
      id: w.id,
      unit: w.unit,
      gramsPerUnit: w.grams_per_unit,
      source: w.source,
      note: w.note,
      updatedAt: w.updated_at,
    })),
  })
}
