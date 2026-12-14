/**
 * Every other handler test in this codebase (create-recipe.test.ts,
 * routes/grocery.test.ts) asserts on generated SQL/statement shape against
 * a fake that only ever records `.prepare()`/`.bind()` calls, never
 * executes them — that's enough when the thing under test never reads its
 * own writes back. `recipe.delete` is different: what actually needs
 * proving is state ("the row is gone", "the child survives with
 * parent_recipe_id nulled", "replaying the op is a no-op"), which a
 * record-only fake can't demonstrate. So this file's fake DB is a small
 * step up — it actually applies the specific DELETE/UPDATE/sync_ops
 * statement shapes `routes/ops.ts` emits against in-memory JS arrays. It is
 * deliberately narrow (dispatches on exact SQL prefixes this file's
 * handlers are known to emit, not a general SQL engine) — the same
 * "trimmed to what this file needs" scoping routes/grocery.test.ts's
 * header already documents for its own fake.
 *
 * Phase 8 extends the same fake rather than replacing it: the six new
 * `ingredient.*`/`text.*` ops (delegating to `ingredients/text-rules.ts` and
 * `ingredients/merge.ts`, plus two written directly in ops.ts) need real
 * reads (`.first()`/`.all()`, bound and unbound) as well as real writes
 * against `ingredients`, `household_rules`, `pantry_state`, `grocery_items`,
 * and the new `ingredient_text_rules` table — those builders read before
 * they write (see both files' headers for why), which a record-only fake
 * can't support at all. Still dispatches on known SQL prefixes, same
 * narrow-on-purpose philosophy, just a wider set of known prefixes.
 */
import { describe, expect, it } from 'vitest'
import { applyOps, type OpRequest } from './ops'

interface Row {
  [key: string]: unknown
}

interface Tables {
  recipes: Row[]
  recipe_ingredients: Row[]
  recipe_steps: Row[]
  recipe_components: Row[]
  component_stock: Row[]
  images: Row[]
  meal_plan_entries: Row[]
  grocery_item_sources: Row[]
  breakfast_rotation: Row[]
  breakfast_suggestions: Row[]
  sync_ops: Row[]
  ingredients: Row[]
  household_rules: Row[]
  pantry_state: Row[]
  grocery_items: Row[]
  ingredient_text_rules: Row[]
  ingredient_unit_weights: Row[]
  ingredient_duplicate_dismissals: Row[]
}

function emptyTables(): Tables {
  return {
    recipes: [],
    recipe_ingredients: [],
    recipe_steps: [],
    recipe_components: [],
    component_stock: [],
    images: [],
    meal_plan_entries: [],
    grocery_item_sources: [],
    breakfast_rotation: [],
    breakfast_suggestions: [],
    sync_ops: [],
    ingredients: [],
    household_rules: [],
    pantry_state: [],
    grocery_items: [],
    ingredient_text_rules: [],
    ingredient_unit_weights: [],
    ingredient_duplicate_dismissals: [],
  }
}

/**
 * The LWW guard every mutating UPDATE in this codebase carries: a row with
 * no `updated_at` yet (never written) loses no comparison — same reasoning
 * migration 0008(b) gives for backfilling `ingredients.updated_at` to epoch
 * rather than `CURRENT_TIMESTAMP`. `null`/`undefined` therefore always
 * passes here, not because that's realistic seed data, but because tests
 * that don't care about LWW shouldn't have to seed a timestamp to avoid
 * silently no-op-ing.
 */
function lwwOk(row: Row, clientTs: string): boolean {
  const existing = row.updated_at as string | null | undefined
  return existing == null || existing <= clientTs
}

function applyRead(tables: Tables, sql: string, params: unknown[]): { first?: Row | null; results?: Row[] } {
  if (sql.includes('FROM sync_ops WHERE op_id')) {
    const [opId] = params
    const found = tables.sync_ops.some((r) => r.op_id === opId)
    return { first: found ? { 1: 1 } : null }
  }

  if (sql.startsWith('SELECT id, display_text FROM recipe_ingredients WHERE ingredient_id IS NULL')) {
    return { results: tables.recipe_ingredients.filter((r) => r.ingredient_id == null && r.display_text != null) }
  }

  if (sql.startsWith('SELECT aliases FROM ingredients WHERE id = ?')) {
    const [id] = params
    const row = tables.ingredients.find((r) => r.id === id)
    return { first: row ? { aliases: row.aliases } : null }
  }

  if (sql.startsWith('SELECT id, name, aliases, contains_allergens')) {
    return { results: tables.ingredients.filter((r) => params.includes(r.id)) }
  }

  if (sql.startsWith('SELECT id, substitutes FROM ingredients;')) {
    return { results: tables.ingredients.map((r) => ({ id: r.id, substitutes: r.substitutes })) }
  }

  if (sql.startsWith('SELECT action FROM ingredient_text_rules WHERE normalized_text = ?')) {
    const [key] = params
    const row = tables.ingredient_text_rules.find((r) => r.normalized_text === key)
    return { first: row ? { action: row.action } : null }
  }

  if (sql.startsWith('SELECT action, ingredient_id, ingredient_ids, sample_text, linked_row_ids FROM ingredient_text_rules WHERE normalized_text = ?')) {
    const [key] = params
    const row = tables.ingredient_text_rules.find((r) => r.normalized_text === key)
    return {
      first: row
        ? {
            action: row.action,
            ingredient_id: row.ingredient_id,
            ingredient_ids: row.ingredient_ids ?? '[]',
            sample_text: row.sample_text,
            linked_row_ids: row.linked_row_ids,
          }
        : null,
    }
  }

  if (sql.startsWith('SELECT id, ingredient_id, rule_type, scope FROM household_rules WHERE ingredient_id IN')) {
    return { results: tables.household_rules.filter((r) => params.includes(r.ingredient_id)) }
  }

  if (sql.startsWith('SELECT ingredient_id, last_purchased_at FROM pantry_state WHERE ingredient_id IN')) {
    return { results: tables.pantry_state.filter((r) => params.includes(r.ingredient_id)) }
  }

  // ── Session 9: component.set_stock ──────────────────────────────────────
  if (sql.startsWith('SELECT is_component, keeps_days FROM recipes WHERE id = ?')) {
    const [id] = params
    const row = tables.recipes.find((r) => r.id === id)
    return { first: row ? { is_component: row.is_component, keeps_days: row.keeps_days } : null }
  }

  // ── Session 9: ingredient.create_from_text / ingredient.split_text ──────
  if (sql.startsWith('SELECT id, name FROM ingredients WHERE id != ? AND (canonical_key = ? OR LOWER(TRIM(name)) = LOWER(TRIM(?)))')) {
    const [id, canonKey, name] = params as [number, string, string]
    const norm = name.trim().toLowerCase()
    const match = tables.ingredients.find(
      (r) => r.id !== id && ((r.canonical_key && r.canonical_key === canonKey) || String(r.name ?? '').trim().toLowerCase() === norm),
    )
    return { first: match ? { id: match.id, name: match.name } : null }
  }

  if (sql.includes('FROM grocery_items') && sql.includes('pantry_covered FROM grocery_items')) {
    const [listId, key] = params
    const byId = sql.includes('AND ingredient_id = ?')
    const matches = tables.grocery_items.filter((r) => {
      if (r.list_id !== listId || r.source === 'staple') return false
      if (byId) return r.ingredient_id === key
      return r.ingredient_id == null && String(r.display_name ?? '').trim().toLowerCase() === String(key ?? '').trim().toLowerCase()
    })
    matches.sort((a, b) => (a.status === 'needed' ? 0 : 1) - (b.status === 'needed' ? 0 : 1) || (a.pantry_covered as number) - (b.pantry_covered as number) || (a.id as number) - (b.id as number))
    const row = matches[0]
    return { first: row ? { id: row.id, status: row.status, pantry_covered: row.pantry_covered ?? 0 } : null }
  }

  if (sql.startsWith('SELECT default_store, grocery_location FROM ingredients WHERE id = ?')) {
    const [id] = params
    const row = tables.ingredients.find((r) => r.id === id)
    return { first: row ? { default_store: row.default_store ?? null, grocery_location: row.grocery_location ?? '[]' } : null }
  }

  if (sql.startsWith('SELECT COALESCE(MAX(id), 0) AS maxId FROM recipe_ingredients')) {
    const maxId = tables.recipe_ingredients.reduce((max, r) => Math.max(max, r.id as number), 0)
    return { first: { maxId } }
  }

  throw new Error(`fakeDb: unhandled read SQL: ${sql}`)
}

function applyWrite(tables: Tables, sql: string, params: unknown[]): void {
  if (sql.startsWith('INSERT INTO sync_ops')) {
    const [opId, type, appliedAt] = params
    if (tables.sync_ops.some((r) => r.op_id === opId)) {
      throw new Error('D1_ERROR: UNIQUE constraint failed: sync_ops.op_id')
    }
    tables.sync_ops.push({ op_id: opId, type, applied_at: appliedAt })
    return
  }

  if (sql.startsWith('DELETE FROM recipe_components WHERE recipe_id = ? OR component_recipe_id = ?')) {
    const [recipeId] = params
    tables.recipe_components = tables.recipe_components.filter((r) => r.recipe_id !== recipeId && r.component_recipe_id !== recipeId)
    return
  }

  if (sql.startsWith('UPDATE recipes SET parent_recipe_id = NULL WHERE parent_recipe_id = ?')) {
    const [parentId] = params
    tables.recipes = tables.recipes.map((r) => (r.parent_recipe_id === parentId ? { ...r, parent_recipe_id: null } : r))
    return
  }

  if (sql.startsWith('DELETE FROM recipes WHERE id = ?')) {
    const [id] = params
    tables.recipes = tables.recipes.filter((r) => r.id !== id)
    return
  }

  const deleteByRecipeId = sql.match(/^DELETE FROM (\w+) WHERE recipe_id = \?;?$/)
  if (deleteByRecipeId) {
    const table = deleteByRecipeId[1] as keyof Tables
    const [recipeId] = params
    ;(tables[table] as Row[]) = (tables[table] as Row[]).filter((r) => r.recipe_id !== recipeId)
    return
  }

  // ── ingredient.set_never_purchase ───────────────────────────────────────
  if (sql.startsWith('UPDATE ingredients SET never_purchase = ?, updated_at = ? WHERE id = ? AND updated_at <= ?')) {
    const [neverPurchase, updatedAt, id, clientTs] = params
    tables.ingredients = tables.ingredients.map((r) =>
      r.id === id && lwwOk(r, clientTs as string) ? { ...r, never_purchase: neverPurchase, updated_at: updatedAt } : r,
    )
    return
  }

  // ── ingredient.update ────────────────────────────────────────────────────
  if (sql.startsWith('UPDATE ingredients SET default_store = ?, grocery_location = ?, updated_at = ? WHERE id = ? AND updated_at <= ?')) {
    const [defaultStore, groceryLocation, updatedAt, id, clientTs] = params
    tables.ingredients = tables.ingredients.map((r) =>
      r.id === id && lwwOk(r, clientTs as string)
        ? { ...r, default_store: defaultStore, grocery_location: groceryLocation, updated_at: updatedAt }
        : r,
    )
    return
  }

  // ── ingredients.aliases — shared shape: link_text, unlink_text, merge step 7 ──
  if (sql.startsWith('UPDATE ingredients SET aliases = ?, updated_at = ? WHERE id = ? AND updated_at <= ?')) {
    const [aliases, updatedAt, id, clientTs] = params
    tables.ingredients = tables.ingredients.map((r) =>
      r.id === id && lwwOk(r, clientTs as string) ? { ...r, aliases, updated_at: updatedAt } : r,
    )
    return
  }

  // ── ingredients.contains_allergens/substitutes/aliases — merge.ts, NO LWW guard ──
  // merge.ts's own header explains why: a merge is one all-or-nothing
  // structural operation, and step 9's DELETE can't be LWW-guarded at all
  // (no "older value" to lose a race to) — guarding only the companion
  // writes would make the merge partial, not safer. These three therefore
  // have a DIFFERENT (shorter) SQL shape than every other ingredients
  // UPDATE in this codebase: no trailing `AND updated_at <= ?`.
  if (sql === 'UPDATE ingredients SET contains_allergens = ?, updated_at = ? WHERE id = ?;') {
    const [allergens, updatedAt, id] = params
    tables.ingredients = tables.ingredients.map((r) => (r.id === id ? { ...r, contains_allergens: allergens, updated_at: updatedAt } : r))
    return
  }
  if (sql === 'UPDATE ingredients SET substitutes = ?, updated_at = ? WHERE id = ?;') {
    const [substitutes, updatedAt, id] = params
    tables.ingredients = tables.ingredients.map((r) => (r.id === id ? { ...r, substitutes, updated_at: updatedAt } : r))
    return
  }
  if (sql === 'UPDATE ingredients SET aliases = ?, updated_at = ? WHERE id = ?;') {
    const [aliases, updatedAt, id] = params
    tables.ingredients = tables.ingredients.map((r) => (r.id === id ? { ...r, aliases, updated_at: updatedAt } : r))
    return
  }

  // ── DELETE FROM ingredients — merge step 9, the hard delete ────────────
  if (sql.startsWith('DELETE FROM ingredients WHERE id = ?')) {
    const [id] = params
    tables.ingredients = tables.ingredients.filter((r) => r.id !== id)
    return
  }

  // ── recipe_ingredients — link_text: specific ids ────────────────────────
  if (sql.startsWith('UPDATE recipe_ingredients SET ingredient_id = ? WHERE id IN')) {
    const [ingredientId, ...ids] = params
    tables.recipe_ingredients = tables.recipe_ingredients.map((r) => (ids.includes(r.id) ? { ...r, ingredient_id: ingredientId } : r))
    return
  }

  // ── recipe_ingredients — unlink_text: specific ids ──────────────────────
  if (sql.startsWith('UPDATE recipe_ingredients SET ingredient_id = NULL WHERE id IN')) {
    tables.recipe_ingredients = tables.recipe_ingredients.map((r) => (params.includes(r.id) ? { ...r, ingredient_id: null } : r))
    return
  }

  // ── recipe_ingredients — unlink_text's split branch: delete the sibling
  // rows the split created (see text-rules.ts's buildUnlinkTextStatements) ──
  if (sql.startsWith('DELETE FROM recipe_ingredients WHERE id IN')) {
    tables.recipe_ingredients = tables.recipe_ingredients.filter((r) => !params.includes(r.id))
    return
  }

  // ── recipe_ingredients — merge step 3: bulk repoint by ingredient_id ────
  if (sql.startsWith('UPDATE recipe_ingredients SET ingredient_id = ? WHERE ingredient_id = ?')) {
    const [targetId, sourceId] = params
    tables.recipe_ingredients = tables.recipe_ingredients.map((r) => (r.ingredient_id === sourceId ? { ...r, ingredient_id: targetId } : r))
    return
  }

  // ── household_rules — merge step 2 ──────────────────────────────────────
  if (sql.startsWith('DELETE FROM household_rules WHERE id = ?')) {
    const [id] = params
    tables.household_rules = tables.household_rules.filter((r) => r.id !== id)
    return
  }
  if (sql.startsWith('UPDATE household_rules SET ingredient_id = ? WHERE id = ?')) {
    const [ingredientId, id] = params
    tables.household_rules = tables.household_rules.map((r) => (r.id === id ? { ...r, ingredient_id: ingredientId } : r))
    return
  }

  // ── grocery_items — merge step 4 ────────────────────────────────────────
  if (sql.startsWith('UPDATE grocery_items SET ingredient_id = ? WHERE ingredient_id = ?')) {
    const [targetId, sourceId] = params
    tables.grocery_items = tables.grocery_items.map((r) => (r.ingredient_id === sourceId ? { ...r, ingredient_id: targetId } : r))
    return
  }
  if (sql.startsWith('UPDATE grocery_items SET substituted_ingredient_id = ? WHERE substituted_ingredient_id = ?')) {
    const [targetId, sourceId] = params
    tables.grocery_items = tables.grocery_items.map((r) =>
      r.substituted_ingredient_id === sourceId ? { ...r, substituted_ingredient_id: targetId } : r,
    )
    return
  }

  // ── pantry_state — merge step 5 ─────────────────────────────────────────
  if (sql.startsWith('UPDATE pantry_state SET ingredient_id = ? WHERE ingredient_id = ?')) {
    const [targetId, sourceId] = params
    tables.pantry_state = tables.pantry_state.map((r) => (r.ingredient_id === sourceId ? { ...r, ingredient_id: targetId } : r))
    return
  }
  if (sql.startsWith('UPDATE pantry_state SET last_purchased_at = ? WHERE ingredient_id = ?')) {
    const [lastPurchasedAt, id] = params
    tables.pantry_state = tables.pantry_state.map((r) => (r.ingredient_id === id ? { ...r, last_purchased_at: lastPurchasedAt } : r))
    return
  }
  if (sql.startsWith('DELETE FROM pantry_state WHERE ingredient_id = ?')) {
    const [id] = params
    tables.pantry_state = tables.pantry_state.filter((r) => r.ingredient_id !== id)
    return
  }


  // ── ingredient nutrition & unit weights (Phase E4) ──────────────────────
  if (sql.startsWith('UPDATE ingredients') && sql.includes('kcal_per_100g = ?')) {
    const [kcal, protein, carbs, fat, fiber, source, fdcId, nutritionUpdatedAt, updatedAt, id, clientTs] = params
    const idx = tables.ingredients.findIndex((r) => r.id === id)
    if (idx !== -1 && lwwOk(tables.ingredients[idx], clientTs as string)) {
      tables.ingredients[idx] = {
        ...tables.ingredients[idx],
        kcal_per_100g: kcal,
        protein_g_per_100g: protein,
        carbs_g_per_100g: carbs,
        fat_g_per_100g: fat,
        fiber_g_per_100g: fiber,
        nutrition_source: source,
        nutrition_fdc_id: fdcId,
        nutrition_updated_at: nutritionUpdatedAt,
        updated_at: updatedAt,
      }
    }
    return
  }
  if (sql.startsWith('UPDATE ingredients') && sql.includes('kcal_per_100g = NULL')) {
    const [updatedAt, id, clientTs] = params
    const idx = tables.ingredients.findIndex((r) => r.id === id)
    if (idx !== -1 && lwwOk(tables.ingredients[idx], clientTs as string)) {
      tables.ingredients[idx] = {
        ...tables.ingredients[idx],
        kcal_per_100g: null,
        protein_g_per_100g: null,
        carbs_g_per_100g: null,
        fat_g_per_100g: null,
        fiber_g_per_100g: null,
        nutrition_source: null,
        nutrition_fdc_id: null,
        nutrition_updated_at: null,
        updated_at: updatedAt,
      }
    }
    return
  }

  if (sql.startsWith('INSERT OR IGNORE INTO ingredient_unit_weights')) {
    const [targetId, sourceId] = params as [number, number]
    const sourceWeights = tables.ingredient_unit_weights.filter((w) => w.ingredient_id === sourceId)
    for (const sw of sourceWeights) {
      if (!tables.ingredient_unit_weights.some((tw) => tw.ingredient_id === targetId && tw.unit === sw.unit)) {
        tables.ingredient_unit_weights.push({ ...sw, ingredient_id: targetId })
      }
    }
    return
  }
  if (sql.startsWith('INSERT INTO ingredient_unit_weights')) {
    const [ingredientId, unit, gramsPerUnit, source, note, updatedAt] = params
    const idx = tables.ingredient_unit_weights.findIndex((r) => r.ingredient_id === ingredientId && r.unit === unit)
    const next = { ingredient_id: ingredientId, unit, grams_per_unit: gramsPerUnit, source, note, updated_at: updatedAt }
    if (idx === -1) tables.ingredient_unit_weights.push(next)
    else tables.ingredient_unit_weights[idx] = next
    return
  }
  if (sql.startsWith('DELETE FROM ingredient_unit_weights WHERE ingredient_id = ? AND unit = ?')) {
    const [ingredientId, unit] = params
    tables.ingredient_unit_weights = tables.ingredient_unit_weights.filter(
      (r) => !(r.ingredient_id === ingredientId && r.unit === unit)
    )
    return
  }

  // ── ingredient_duplicate_dismissals ───────────────────────────────────────
  if (sql.startsWith('INSERT OR IGNORE INTO ingredient_duplicate_dismissals')) {
    const [a, b, clientTs] = params as [number, number, string]
    if (!tables.ingredient_duplicate_dismissals.some((r) => r.ingredient_a_id === a && r.ingredient_b_id === b)) {
      tables.ingredient_duplicate_dismissals.push({ ingredient_a_id: a, ingredient_b_id: b, dismissed_at: clientTs })
    }
    return
  }
  if (sql.startsWith('DELETE FROM ingredient_duplicate_dismissals WHERE ingredient_a_id = ? AND ingredient_b_id = ?')) {
    const [a, b] = params as [number, number]
    tables.ingredient_duplicate_dismissals = tables.ingredient_duplicate_dismissals.filter(
      (r) => !(r.ingredient_a_id === a && r.ingredient_b_id === b),
    )
    return
  }

  // ── ingredient_text_rules ────────────────────────────────────────────────
  if (sql.startsWith('INSERT INTO ingredient_text_rules') && sql.includes(`'link'`)) {
    const hasSubquery = sql.includes('(SELECT id FROM ingredients WHERE canonical_key = ?')
    const normalizedText = params[0]
    const sampleText = params[1]
    const ingredientId = hasSubquery
      ? (tables.ingredients.find(
          (r) =>
            (r.canonical_key && r.canonical_key === params[2]) ||
            String(r.name ?? '').trim().toLowerCase() === String(params[3] ?? '').trim().toLowerCase(),
        )?.id ?? null)
      : params[2]
    const linkedRowIds = hasSubquery ? params[4] : params[3]
    const updatedAt = hasSubquery ? params[5] : params[4]
    const idx = tables.ingredient_text_rules.findIndex((r) => r.normalized_text === normalizedText)
    const next = {
      normalized_text: normalizedText,
      sample_text: sampleText,
      action: 'link',
      ingredient_id: ingredientId,
      linked_row_ids: linkedRowIds,
      updated_at: updatedAt,
    }
    if (idx === -1) tables.ingredient_text_rules.push(next)
    else if (lwwOk(tables.ingredient_text_rules[idx], updatedAt as string)) tables.ingredient_text_rules[idx] = next
    return
  }
  if (sql.startsWith('INSERT INTO ingredient_text_rules') && sql.includes(`'never_purchase'`)) {
    const [normalizedText, sampleText, updatedAt] = params
    const idx = tables.ingredient_text_rules.findIndex((r) => r.normalized_text === normalizedText)
    const next = {
      normalized_text: normalizedText,
      sample_text: sampleText,
      action: 'never_purchase',
      ingredient_id: null,
      linked_row_ids: '[]',
      updated_at: updatedAt,
    }
    if (idx === -1) tables.ingredient_text_rules.push(next)
    else if (lwwOk(tables.ingredient_text_rules[idx], updatedAt as string)) tables.ingredient_text_rules[idx] = next
    return
  }
  if (sql.startsWith('DELETE FROM ingredient_text_rules WHERE normalized_text = ?')) {
    const [normalizedText] = params
    tables.ingredient_text_rules = tables.ingredient_text_rules.filter((r) => r.normalized_text !== normalizedText)
    return
  }
  if (sql.startsWith('UPDATE ingredient_text_rules SET ingredient_id = ?, updated_at = ? WHERE ingredient_id = ?')) {
    const [targetId, updatedAt, sourceId] = params
    tables.ingredient_text_rules = tables.ingredient_text_rules.map((r) =>
      r.ingredient_id === sourceId ? { ...r, ingredient_id: targetId, updated_at: updatedAt } : r,
    )
    return
  }

  // ── Session 9: ingredient_text_rules — 'split' upsert ───────────────────
  if (sql.startsWith('INSERT INTO ingredient_text_rules') && sql.includes(`'split'`)) {
    const paramCount = params.length
    const normalizedText = params[0]
    const sampleText = params[1]
    // sql shape: VALUES (?, ?, 'split', NULL, json_array(<n placeholders>), ?, ?)
    // — params are [normalizedText, sampleText, ...targetIds, linkedRowIdsJson, clientTs].
    const targetIds = params.slice(2, paramCount - 2)
    const linkedRowIds = params[paramCount - 2]
    const updatedAt = params[paramCount - 1]
    const idx = tables.ingredient_text_rules.findIndex((r) => r.normalized_text === normalizedText)
    const next = {
      normalized_text: normalizedText,
      sample_text: sampleText,
      action: 'split',
      ingredient_id: null,
      ingredient_ids: JSON.stringify(targetIds),
      linked_row_ids: linkedRowIds,
      updated_at: updatedAt,
    }
    if (idx === -1) tables.ingredient_text_rules.push(next)
    else if (lwwOk(tables.ingredient_text_rules[idx], updatedAt as string)) tables.ingredient_text_rules[idx] = next
    return
  }

  // ── Session 9: component.set_stock — upsert ─────────────────────────────
  if (sql.startsWith('INSERT INTO component_stock')) {
    const [recipeId, inStock, madeAt, , , , keepsDays] = params as [number, number, string | null, number, number | null, string, number | null]
    const expiresAt = inStock === 1 && keepsDays != null ? `${madeAt}+${keepsDays}d` : null
    const idx = tables.component_stock.findIndex((r) => r.recipe_id === recipeId)
    const next = { recipe_id: recipeId, in_stock: inStock, made_at: madeAt, expires_at: expiresAt }
    if (idx === -1) tables.component_stock.push(next)
    else tables.component_stock[idx] = next
    return
  }

  // ── Session 9: ingredient.create / create_from_text / split_text — the
  // ingredients INSERT (with canonical_key) ───────────────────────────────
  if (sql.startsWith('INSERT INTO ingredients (name, canonical_key, ingredient_type, default_store, grocery_location, aliases, preferred_brand')) {
    const [name, canonicalKey, ingredientType, defaultStore, groceryLocation, aliases, preferredBrand, usageFrequency, sourcingType, defaultUnit, containsAllergens, updatedAt] =
      params as string[]
    if (
      tables.ingredients.some(
        (r) =>
          (r.canonical_key && r.canonical_key === canonicalKey) ||
          String(r.name ?? '').trim().toLowerCase() === name.trim().toLowerCase(),
      )
    ) {
      return // ON CONFLICT DO NOTHING
    }
    const nextId = tables.ingredients.reduce((max, r) => Math.max(max, r.id as number), 0) + 1
    tables.ingredients.push({
      id: nextId,
      name,
      canonical_key: canonicalKey,
      ingredient_type: ingredientType,
      default_store: defaultStore,
      grocery_location: groceryLocation,
      aliases,
      preferred_brand: preferredBrand,
      usage_frequency: usageFrequency,
      sourcing_type: sourcingType,
      default_unit: defaultUnit,
      contains_allergens: containsAllergens,
      substitutes: '[]',
      cooking_roles: '[]',
      never_purchase: 0,
      updated_at: updatedAt,
    })
    return
  }

  // ── Session 9: pantry_state — the new ingredient's row ──────────────────
  if (sql.startsWith('INSERT INTO pantry_state (ingredient_id, status, updated_at)')) {
    const [canonKey, name, status] = params as [string, string, string]
    const ingredient = tables.ingredients.find(
      (r) =>
        (r.canonical_key && r.canonical_key === canonKey) ||
        String(r.name ?? '').trim().toLowerCase() === name.trim().toLowerCase(),
    )
    if (!ingredient) return
    if (tables.pantry_state.some((r) => r.ingredient_id === ingredient.id)) return // ON CONFLICT(ingredient_id) DO NOTHING
    tables.pantry_state.push({ ingredient_id: ingredient.id, status, last_purchased_at: null, last_audited_at: null, manual_override: 0, updated_at: '1970-01-01T00:00:00.000Z' })
    return
  }

  // ── Session 9: widened ingredient.update ────────────────────────────────
  if (sql.startsWith('UPDATE ingredients SET ') && sql.includes('updated_at = ?') && sql.includes('WHERE id = ? AND updated_at <= ?')) {
    const setListMatch = sql.match(/UPDATE ingredients SET (.+) WHERE id = \? AND updated_at <= \?;?$/)
    if (!setListMatch) throw new Error(`fakeDb: could not parse ingredient.update SQL: ${sql}`)
    const columns = setListMatch[1].split(', ').map((clause) => clause.split(' = ')[0].trim())
    const clientTs = params.at(-1) as string
    const id = params.at(-2) as number
    const values = params.slice(0, -2)
    tables.ingredients = tables.ingredients.map((r) => {
      if (r.id !== id || !lwwOk(r, clientTs)) return r
      const patch: Row = {}
      columns.forEach((col, i) => {
        patch[col] = values[i]
      })
      return { ...r, ...patch }
    })
    return
  }

  // ── Session 9: recipe_ingredients — repoint via canonical/nocase subquery ──
  if (sql.startsWith('UPDATE recipe_ingredients SET ingredient_id = (SELECT id FROM ingredients WHERE canonical_key = ?')) {
    const [canonKey, name, ...ids] = params as [string, string, ...number[]]
    const ingredient = tables.ingredients.find(
      (r) =>
        (r.canonical_key && r.canonical_key === canonKey) ||
        String(r.name ?? '').trim().toLowerCase() === name.trim().toLowerCase(),
    )
    tables.recipe_ingredients = tables.recipe_ingredients.map((r) =>
      ids.includes(r.id as number) ? { ...r, ingredient_id: ingredient?.id ?? null } : r,
    )
    return
  }

  // ── Session 9: recipe_ingredients — split's sibling-row creation ────────
  if (sql.startsWith('INSERT INTO recipe_ingredients (id, recipe_id, ingredient_id')) {
    const isNameTarget = sql.includes('(SELECT id FROM ingredients WHERE canonical_key = ?')
    let newId: number
    let ingredientId: number | null
    let sourceId: number
    if (isNameTarget) {
      const [nid, canonKey, name, sid] = params as [number, string, string, number]
      newId = nid
      sourceId = sid
      ingredientId =
        (tables.ingredients.find(
          (r) =>
            (r.canonical_key && r.canonical_key === canonKey) ||
            String(r.name ?? '').trim().toLowerCase() === name.trim().toLowerCase(),
        )?.id as number | undefined) ?? null
    } else {
      const [nid, tid, sid] = params as [number, number, number]
      newId = nid
      ingredientId = tid
      sourceId = sid
    }
    const source = tables.recipe_ingredients.find((r) => r.id === sourceId)
    if (!source) return
    tables.recipe_ingredients.push({
      id: newId,
      recipe_id: source.recipe_id,
      ingredient_id: ingredientId,
      display_text: source.display_text,
      amount: source.amount,
      unit: source.unit,
      prep_note: source.prep_note,
      ingredient_group: source.ingredient_group,
      is_optional: source.is_optional,
      display_order: source.display_order,
    })
    return
  }

  // ── Phase 1: grocery.add_manual promote/insert ──────────────────────────
  if (sql.startsWith('UPDATE grocery_items SET pantry_covered = 0, updated_at = ? WHERE id = ? AND updated_at <= ?')) {
    const [updatedAt, id, clientTs] = params as [string, number, string]
    tables.grocery_items = tables.grocery_items.map((r) =>
      r.id === id && lwwOk(r, clientTs) ? { ...r, pantry_covered: 0, updated_at: updatedAt } : r,
    )
    return
  }

  if (sql.startsWith('INSERT INTO grocery_items (list_id, ingredient_id, display_name, amount_total, unit, quantities_json')) {
    const [listId, ingredientId, displayName, amountTotal, unit, quantitiesJson, store, aisle, updatedAt] = params
    const nextId = tables.grocery_items.reduce((max, r) => Math.max(max, r.id as number), 0) + 1
    tables.grocery_items.push({
      id: nextId,
      list_id: listId,
      ingredient_id: ingredientId,
      display_name: displayName,
      amount_total: amountTotal,
      unit,
      quantities_json: quantitiesJson,
      source: 'manual',
      pantry_covered: 0,
      store,
      aisle,
      status: 'needed',
      updated_at: updatedAt,
    })
    return
  }

  throw new Error(`fakeDb: unhandled write SQL: ${sql}`)
}

function fakeDb(seed: Partial<Tables> = {}) {
  const tables: Tables = { ...emptyTables(), ...seed }

  function makeStatement(sql: string) {
    return {
      bind: (...params: unknown[]) => ({
        sql,
        params,
        first: async <T,>() => (applyRead(tables, sql, params).first ?? null) as unknown as T,
        all: async <T,>() => ({ results: (applyRead(tables, sql, params).results ?? []) as unknown as T[] }),
        run: async () => {
          applyWrite(tables, sql, params)
          return { results: [], success: true, meta: {} }
        },
      }),
      // Unbound reads — buildIngredientMergeStatements' whole-table
      // `SELECT id, substitutes FROM ingredients;` scan has no parameters
      // to bind, so it calls `.all()` directly on the prepared statement.
      first: async <T,>() => (applyRead(tables, sql, []).first ?? null) as unknown as T,
      all: async <T,>() => ({ results: (applyRead(tables, sql, []).results ?? []) as unknown as T[] }),
    }
  }

  const db = {
    prepare: (sql: string) => makeStatement(sql),
    batch: async (stmts: Array<{ sql: string; params: unknown[] }>) => {
      for (const s of stmts) applyWrite(tables, s.sql, s.params)
      return stmts.map(() => ({ results: [], success: true, meta: {} }))
    },
  }

  return { db: db as unknown as D1Database, tables }
}

const op = (over: Partial<OpRequest> = {}): OpRequest => ({
  opId: 'op-1',
  type: 'recipe.delete',
  payload: { recipeId: 5 },
  clientTs: '2026-08-17T10:00:00.000Z',
  ...over,
})

describe('recipe.delete', () => {
  it('removes the recipe row', async () => {
    const { db, tables } = fakeDb({ recipes: [{ id: 5, title: 'Untitled recipe' }] })
    const res = await applyOps(db, [op()])
    const body = (await res.json()) as { results: unknown[] }
    expect(body.results).toEqual([{ opId: 'op-1', applied: true }])
    expect(tables.recipes.find((r) => r.id === 5)).toBeUndefined()
  })

  it('removes ingredients, steps, images, and plan entries for the deleted recipe', async () => {
    const { db, tables } = fakeDb({
      recipes: [{ id: 5, title: 'Draft Chicken Tikka Masala' }],
      recipe_ingredients: [
        { id: 1, recipe_id: 5 },
        { id: 2, recipe_id: 5 },
      ],
      recipe_steps: [{ id: 1, recipe_id: 5 }],
      images: [{ id: 1, recipe_id: 5 }],
      meal_plan_entries: [{ id: 1, recipe_id: 5 }],
    })
    await applyOps(db, [op()])
    expect(tables.recipe_ingredients).toEqual([])
    expect(tables.recipe_steps).toEqual([])
    expect(tables.images).toEqual([])
    expect(tables.meal_plan_entries).toEqual([])
  })

  it('cleans up component_stock, grocery_item_sources, breakfast_rotation, and breakfast_suggestions', async () => {
    const { db, tables } = fakeDb({
      recipes: [{ id: 5, title: 'Overnight Oats', is_component: 1 }],
      component_stock: [{ recipe_id: 5, in_stock: 1 }],
      grocery_item_sources: [{ id: 1, grocery_item_id: 9, recipe_id: 5 }],
      breakfast_rotation: [{ recipe_id: 5, position: 0 }],
      breakfast_suggestions: [{ id: 1, recipe_id: 5, outcome: null }],
    })
    await applyOps(db, [op()])
    expect(tables.component_stock).toEqual([])
    expect(tables.grocery_item_sources).toEqual([])
    expect(tables.breakfast_rotation).toEqual([])
    expect(tables.breakfast_suggestions).toEqual([])
  })

  it('deletes recipe_components rows in both directions — as the requiring recipe and as the required component', async () => {
    const { db, tables } = fakeDb({
      recipes: [{ id: 5, title: 'Salsa Verde', is_component: 1 }],
      recipe_components: [
        // recipe 5 requires component 8
        { id: 1, recipe_id: 5, component_recipe_id: 8 },
        // recipe 12 requires component 5 (the one being deleted)
        { id: 2, recipe_id: 12, component_recipe_id: 5 },
        // unrelated row must survive
        { id: 3, recipe_id: 20, component_recipe_id: 21 },
      ],
    })
    await applyOps(db, [op()])
    expect(tables.recipe_components).toEqual([{ id: 3, recipe_id: 20, component_recipe_id: 21 }])
  })

  it('a child clone survives with parent_recipe_id nulled, not deleted', async () => {
    const { db, tables } = fakeDb({
      recipes: [
        { id: 5, title: 'Pollo Guisado', parent_recipe_id: null },
        { id: 6, title: 'Pollo Guisado (variation)', parent_recipe_id: 5 },
      ],
    })
    await applyOps(db, [op()])
    expect(tables.recipes).toEqual([{ id: 6, title: 'Pollo Guisado (variation)', parent_recipe_id: null }])
  })

  it('replaying the same opId is a no-op — reported applied, nothing double-deleted or errored', async () => {
    const { db, tables } = fakeDb({ recipes: [{ id: 5, title: 'Untitled recipe' }] })
    const first = await applyOps(db, [op()])
    const firstBody = (await first.json()) as { results: unknown[] }
    expect(firstBody.results).toEqual([{ opId: 'op-1', applied: true }])
    expect(tables.recipes).toEqual([])

    const second = await applyOps(db, [op()])
    const secondBody = (await second.json()) as { results: unknown[] }
    expect(secondBody.results).toEqual([{ opId: 'op-1', applied: true }])
    // Still gone, not re-inserted or corrupted by the replay.
    expect(tables.recipes).toEqual([])
    expect(tables.sync_ops).toHaveLength(1)
  })

  it('an unknown recipeId does not throw or corrupt anything', async () => {
    const { db, tables } = fakeDb({
      recipes: [{ id: 1, title: 'Real Recipe Untouched' }],
      recipe_ingredients: [{ id: 1, recipe_id: 1 }],
    })
    const res = await applyOps(db, [op({ payload: { recipeId: 999999 } })])
    const body = (await res.json()) as { results: unknown[] }
    expect(body.results).toEqual([{ opId: 'op-1', applied: true }])
    expect(tables.recipes).toEqual([{ id: 1, title: 'Real Recipe Untouched' }])
    expect(tables.recipe_ingredients).toEqual([{ id: 1, recipe_id: 1 }])
  })

  it('rejects a missing recipeId with a clear error, matching the other handlers\' style', async () => {
    const { db } = fakeDb({ recipes: [{ id: 5, title: 'Untitled recipe' }] })
    const res = await applyOps(db, [op({ payload: {} })])
    const body = (await res.json()) as { results: { opId: string; applied: boolean; error?: string }[] }
    expect(body.results[0].applied).toBe(false)
    expect(body.results[0].error).toMatch(/recipeId/i)
  })
})

describe('unknown op type / handler failure — existing dispatch behaviour must still hold', () => {
  it('an unknown op type is reported as not applied, with a clear error, not a thrown exception', async () => {
    const { db } = fakeDb()
    const res = await applyOps(db, [op({ type: 'nonsense.op', payload: {} })])
    const body = (await res.json()) as { results: { opId: string; applied: boolean; error?: string }[] }
    expect(body.results).toEqual([{ opId: 'op-1', applied: false, error: 'Unknown op type: nonsense.op' }])
  })

  it('a handler that throws is reported applied: false with its message, not a 500', async () => {
    const { db } = fakeDb({ ingredients: [{ id: 1, name: 'Salt' }] })
    const res = await applyOps(db, [op({ type: 'ingredient.merge', payload: { sourceId: 1, targetId: 1 } })])
    const body = (await res.json()) as { results: { opId: string; applied: boolean; error?: string }[] }
    expect(body.results[0].applied).toBe(false)
    expect(body.results[0].error).toMatch(/cannot merge/i)
  })
})

describe('ingredient.set_never_purchase — never_purchase is a shopping preference, not a D6 rule', () => {
  it('writes ONLY the ingredients row — household_rules is untouched, created, changed, or deleted', async () => {
    const { db, tables } = fakeDb({
      ingredients: [{ id: 10, name: 'Peanut Butter', never_purchase: 0, updated_at: '2026-08-01T00:00:00.000Z' }],
      household_rules: [{ id: 1, ingredient_id: 10, rule_type: 'never_recommend', scope: null }],
    })
    const before = JSON.parse(JSON.stringify(tables.household_rules))

    const res = await applyOps(db, [
      op({ type: 'ingredient.set_never_purchase', payload: { ingredientId: 10, neverPurchase: true }, clientTs: '2026-08-17T10:00:00.000Z' }),
    ])
    const body = (await res.json()) as { results: { applied: boolean }[] }

    expect(body.results[0].applied).toBe(true)
    // Stored as SQLite's 1/0, same as every other boolean column in this
    // schema (never_purchase's own CHECK constrains it to exactly that).
    expect(tables.ingredients.find((r) => r.id === 10)?.never_purchase).toBe(1)
    // household_rules is byte-for-byte identical to before the op ran — not
    // just "still length 1", but the exact same row, untouched.
    expect(tables.household_rules).toEqual(before)
  })

  it('respects LWW — an op older than the row\'s updated_at is a silent no-op but still reports applied: true', async () => {
    const { db, tables } = fakeDb({
      ingredients: [{ id: 10, name: 'Peanut Butter', never_purchase: 0, updated_at: '2026-08-20T00:00:00.000Z' }],
    })
    const res = await applyOps(db, [
      op({
        type: 'ingredient.set_never_purchase',
        payload: { ingredientId: 10, neverPurchase: true },
        clientTs: '2026-08-17T10:00:00.000Z', // older than the row's updated_at
      }),
    ])
    const body = (await res.json()) as { results: { applied: boolean }[] }
    expect(body.results[0].applied).toBe(true) // the op reached the server — correct LWW behaviour, not a failure
    expect(tables.ingredients.find((r) => r.id === 10)?.never_purchase).toBe(0) // but the row lost the race
  })

  it('replaying the same opId is a no-op', async () => {
    const { db, tables } = fakeDb({ ingredients: [{ id: 10, name: 'Peanut Butter', never_purchase: 0 }] })
    const theOp = op({ type: 'ingredient.set_never_purchase', payload: { ingredientId: 10, neverPurchase: true }, clientTs: '2026-08-17T10:00:00.000Z' })
    await applyOps(db, [theOp])
    await applyOps(db, [theOp])
    expect(tables.ingredients.find((r) => r.id === 10)?.never_purchase).toBe(1)
    expect(tables.sync_ops).toHaveLength(1)
  })
})

describe('ingredient.update', () => {
  const validStores = ['Food Lion', 'GMart', 'Aldi', 'Compare Foods', "Sam's Club", 'Online', null] as const

  for (const store of validStores) {
    it(`accepts defaultStore = ${JSON.stringify(store)}`, async () => {
      const { db, tables } = fakeDb({ ingredients: [{ id: 7, name: 'Ginger', default_store: null, grocery_location: '[]' }] })
      const res = await applyOps(db, [
        op({ type: 'ingredient.update', payload: { ingredientId: 7, defaultStore: store, groceryLocation: ['Produce'] } }),
      ])
      const body = (await res.json()) as { results: { applied: boolean; error?: string }[] }
      expect(body.results[0].applied).toBe(true)
      const row = tables.ingredients.find((r) => r.id === 7)
      expect(row?.default_store).toBe(store)
      expect(row?.grocery_location).toBe(JSON.stringify(['Produce']))
    })
  }

  it('rejects an invalid defaultStore with a clear error and applies nothing', async () => {
    const { db, tables } = fakeDb({ ingredients: [{ id: 7, name: 'Ginger', default_store: 'Aldi', grocery_location: '["Produce"]' }] })
    const res = await applyOps(db, [
      op({ type: 'ingredient.update', payload: { ingredientId: 7, defaultStore: 'Costco', groceryLocation: ['Produce'] } }),
    ])
    const body = (await res.json()) as { results: { applied: boolean; error?: string }[] }
    expect(body.results[0].applied).toBe(false)
    expect(body.results[0].error).toMatch(/defaultStore/i)
    // Nothing applied — the row is exactly as seeded, not partially updated.
    expect(tables.ingredients.find((r) => r.id === 7)).toEqual({ id: 7, name: 'Ginger', default_store: 'Aldi', grocery_location: '["Produce"]' })
  })

  it('rejects a non-array groceryLocation and applies nothing', async () => {
    const { db, tables } = fakeDb({ ingredients: [{ id: 7, name: 'Ginger', default_store: 'Aldi', grocery_location: '["Produce"]' }] })
    const res = await applyOps(db, [
      op({ type: 'ingredient.update', payload: { ingredientId: 7, defaultStore: 'Aldi', groceryLocation: 'Produce' } }),
    ])
    const body = (await res.json()) as { results: { applied: boolean; error?: string }[] }
    expect(body.results[0].applied).toBe(false)
    expect(body.results[0].error).toMatch(/groceryLocation/i)
    expect(tables.ingredients.find((r) => r.id === 7)?.grocery_location).toBe('["Produce"]')
  })
})

describe('the four delegating ops (ingredient.link_text / unlink_text / text.set_never_purchase / ingredient.merge)', () => {
  it('ingredient.link_text repoints matching unlinked rows, aliases the target, records the rule, and is idempotent on replay', async () => {
    const { db, tables } = fakeDb({
      recipe_ingredients: [
        { id: 1, ingredient_id: null, display_text: 'Scallions', recipe_id: 5 },
        { id: 2, ingredient_id: null, display_text: 'green onion', recipe_id: 6 }, // different normalized key — must NOT be touched
      ],
      ingredients: [{ id: 42, name: 'Green Onion', aliases: '[]' }],
    })
    const theOp = op({
      type: 'ingredient.link_text',
      payload: { normalizedText: 'scallions', sampleText: 'Scallions', ingredientId: 42 },
      clientTs: '2026-08-17T10:00:00.000Z',
    })

    const res = await applyOps(db, [theOp])
    const body = (await res.json()) as { results: { applied: boolean }[] }
    expect(body.results[0].applied).toBe(true)
    expect(tables.recipe_ingredients.find((r) => r.id === 1)?.ingredient_id).toBe(42)
    expect(tables.recipe_ingredients.find((r) => r.id === 2)?.ingredient_id).toBe(null)
    expect(JSON.parse(tables.ingredients.find((r) => r.id === 42)?.aliases as string)).toContain('Scallions')
    expect(tables.ingredient_text_rules.find((r) => r.normalized_text === 'scallions')).toMatchObject({ action: 'link', ingredient_id: 42 })

    // Replay: the sync_ops pre-check short-circuits before the handler ever
    // runs again — state must be byte-for-byte the same, not just "still correct".
    const snapshot = JSON.parse(JSON.stringify(tables))
    await applyOps(db, [theOp])
    expect(tables).toEqual(snapshot)
    expect(tables.sync_ops).toHaveLength(1)
  })

  it('ingredient.unlink_text dispatches and reports applied: true', async () => {
    const { db, tables } = fakeDb({
      ingredient_text_rules: [{ normalized_text: 'scallions', sample_text: 'Scallions', action: 'link', ingredient_id: 42, linked_row_ids: '[1]' }],
      recipe_ingredients: [{ id: 1, ingredient_id: 42, display_text: 'Scallions', recipe_id: 5 }],
      ingredients: [{ id: 42, name: 'Green Onion', aliases: '["Scallions"]' }],
    })
    const res = await applyOps(db, [op({ type: 'ingredient.unlink_text', payload: { normalizedText: 'scallions' }, clientTs: '2026-08-17T10:00:00.000Z' })])
    const body = (await res.json()) as { results: { applied: boolean }[] }
    expect(body.results[0].applied).toBe(true)
    expect(tables.recipe_ingredients.find((r) => r.id === 1)?.ingredient_id).toBe(null)
    expect(tables.ingredient_text_rules.find((r) => r.normalized_text === 'scallions')).toBeUndefined()
  })

  it('text.set_never_purchase dispatches and reports applied: true', async () => {
    const { db, tables } = fakeDb()
    const res = await applyOps(db, [
      op({
        type: 'text.set_never_purchase',
        payload: { normalizedText: 'reserved water', sampleText: 'Reserved water', neverPurchase: true },
        clientTs: '2026-08-17T10:00:00.000Z',
      }),
    ])
    const body = (await res.json()) as { results: { applied: boolean }[] }
    expect(body.results[0].applied).toBe(true)
    expect(tables.ingredient_text_rules.find((r) => r.normalized_text === 'reserved water')).toMatchObject({ action: 'never_purchase' })
  })

  it('ingredient.merge dispatches, deletes the source, and is idempotent on replay', async () => {
    const { db, tables } = fakeDb({
      ingredients: [
        { id: 20, name: 'Scallion', aliases: '[]', contains_allergens: '[]', substitutes: '[]' },
        { id: 21, name: 'Green Onion', aliases: '[]', contains_allergens: '[]', substitutes: '[]' },
      ],
    })
    const theOp = op({ type: 'ingredient.merge', payload: { sourceId: 20, targetId: 21 }, clientTs: '2026-08-17T10:00:00.000Z' })

    const res = await applyOps(db, [theOp])
    const body = (await res.json()) as { results: { applied: boolean; error?: string }[] }
    expect(body.results[0].applied).toBe(true)
    expect(tables.ingredients.find((r) => r.id === 20)).toBeUndefined()
    expect(tables.ingredients.find((r) => r.id === 21)).toBeDefined()

    // Replay: the pre-check short-circuits before the handler (which would
    // otherwise throw — the source no longer exists) ever runs again.
    const second = await applyOps(db, [theOp])
    const secondBody = (await second.json()) as { results: { applied: boolean }[] }
    expect(secondBody.results[0].applied).toBe(true)
    expect(tables.sync_ops).toHaveLength(1)
  })
})

describe('component.set_stock', () => {
  it('upserts a fresh row when none was pre-seeded (an in-app-created component has none — see ops.ts docblock)', async () => {
    const { db, tables } = fakeDb({ recipes: [{ id: 10, is_component: 1, keeps_days: 5 }] })
    const res = await applyOps(db, [
      op({ type: 'component.set_stock', payload: { recipeId: 10, inStock: true }, clientTs: '2026-09-10T10:00:00.000Z' }),
    ])
    const body = (await res.json()) as { results: { applied: boolean }[] }
    expect(body.results[0].applied).toBe(true)
    const row = tables.component_stock.find((r) => r.recipe_id === 10)
    expect(row).toMatchObject({ in_stock: 1, made_at: '2026-09-10T10:00:00.000Z' })
    expect(row?.expires_at).not.toBeNull()
  })

  it('updates a pre-seeded row (the transform-time-seeded common case) rather than duplicating it', async () => {
    const { db, tables } = fakeDb({
      recipes: [{ id: 11, is_component: 1, keeps_days: 3 }],
      component_stock: [{ recipe_id: 11, in_stock: 0, made_at: null, expires_at: null }],
    })
    await applyOps(db, [op({ type: 'component.set_stock', payload: { recipeId: 11, inStock: true }, clientTs: '2026-09-10T10:00:00.000Z' })])
    expect(tables.component_stock.filter((r) => r.recipe_id === 11)).toHaveLength(1)
    expect(tables.component_stock.find((r) => r.recipe_id === 11)).toMatchObject({ in_stock: 1 })
  })

  it('marking out of stock clears made_at and expires_at', async () => {
    const { db, tables } = fakeDb({
      recipes: [{ id: 11, is_component: 1, keeps_days: 3 }],
      component_stock: [{ recipe_id: 11, in_stock: 1, made_at: '2026-09-01T00:00:00.000Z', expires_at: '2026-09-04' }],
    })
    await applyOps(db, [op({ type: 'component.set_stock', payload: { recipeId: 11, inStock: false }, clientTs: '2026-09-10T10:00:00.000Z' })])
    expect(tables.component_stock.find((r) => r.recipe_id === 11)).toMatchObject({ in_stock: 0, made_at: null, expires_at: null })
  })

  it('a null keeps_days produces a null expires_at even when marked in stock', async () => {
    const { db, tables } = fakeDb({ recipes: [{ id: 12, is_component: 1, keeps_days: null }] })
    await applyOps(db, [op({ type: 'component.set_stock', payload: { recipeId: 12, inStock: true }, clientTs: '2026-09-10T10:00:00.000Z' })])
    expect(tables.component_stock.find((r) => r.recipe_id === 12)).toMatchObject({ in_stock: 1, expires_at: null })
  })

  it('rejects a recipe that is not a component', async () => {
    const { db } = fakeDb({ recipes: [{ id: 13, is_component: 0, keeps_days: null }] })
    const res = await applyOps(db, [op({ type: 'component.set_stock', payload: { recipeId: 13, inStock: true }, clientTs: '2026-09-10T10:00:00.000Z' })])
    const body = (await res.json()) as { results: { applied: boolean; error?: string }[] }
    expect(body.results[0].applied).toBe(false)
    expect(body.results[0].error).toMatch(/not a component/i)
  })

  it('rejects an unknown recipe', async () => {
    const { db } = fakeDb()
    const res = await applyOps(db, [op({ type: 'component.set_stock', payload: { recipeId: 999, inStock: true }, clientTs: '2026-09-10T10:00:00.000Z' })])
    const body = (await res.json()) as { results: { applied: boolean; error?: string }[] }
    expect(body.results[0].applied).toBe(false)
    expect(body.results[0].error).toMatch(/not found/i)
  })

  it('is deliberately unguarded — an older clientTs still overwrites a newer write, same as rotation.reorder', async () => {
    const { db, tables } = fakeDb({ recipes: [{ id: 14, is_component: 1, keeps_days: null }] })
    await applyOps(db, [op({ opId: 'a', type: 'component.set_stock', payload: { recipeId: 14, inStock: true }, clientTs: '2026-09-10T12:00:00.000Z' })])
    await applyOps(db, [op({ opId: 'b', type: 'component.set_stock', payload: { recipeId: 14, inStock: false }, clientTs: '2026-09-10T09:00:00.000Z' })])
    // component_stock has no updated_at column to guard on — the later-
    // ARRIVING op always wins, regardless of its own clientTs.
    expect(tables.component_stock.find((r) => r.recipe_id === 14)).toMatchObject({ in_stock: 0 })
  })
})

describe('ingredient.create', () => {
  it('creates the ingredient and its pantry_state row in one op', async () => {
    const { db, tables } = fakeDb()
    const res = await applyOps(db, [
      op({ type: 'ingredient.create', payload: { name: 'Gochujang', defaultStore: 'GMart' }, clientTs: '2026-09-10T10:00:00.000Z' }),
    ])
    const body = (await res.json()) as { results: { applied: boolean }[] }
    expect(body.results[0].applied).toBe(true)
    const ingredient = tables.ingredients.find((r) => r.name === 'Gochujang')
    expect(ingredient).toMatchObject({ default_store: 'GMart' })
    expect(tables.pantry_state.find((r) => r.ingredient_id === ingredient?.id)).toMatchObject({ status: 'out_of_stock' })
  })

  it('a duplicate name is a no-op, not an error', async () => {
    const { db, tables } = fakeDb({ ingredients: [{ id: 1, name: 'Gochujang' }] })
    const res = await applyOps(db, [op({ type: 'ingredient.create', payload: { name: 'Gochujang' }, clientTs: '2026-09-10T10:00:00.000Z' })])
    const body = (await res.json()) as { results: { applied: boolean }[] }
    expect(body.results[0].applied).toBe(true)
    expect(tables.ingredients.filter((r) => r.name === 'Gochujang')).toHaveLength(1)
  })

  it('prevents case-variant and plural-variant duplicate creation via canonical_key', async () => {
    const { db, tables } = fakeDb({ ingredients: [{ id: 1, name: 'Olive Oil', canonical_key: 'olive oil' }] })
    const res = await applyOps(db, [
      op({ opId: 'dup-case', type: 'ingredient.create', payload: { name: 'olive oil' }, clientTs: '2026-09-10T10:00:00.000Z' }),
      op({ opId: 'dup-plural', type: 'ingredient.create', payload: { name: 'Olive Oils' }, clientTs: '2026-09-10T10:00:01.000Z' }),
    ])
    const body = (await res.json()) as { results: { applied: boolean }[] }
    expect(body.results.every((r) => r.applied)).toBe(true)
    expect(tables.ingredients).toHaveLength(1)
  })

  it('rejects an invalid defaultStore', async () => {
    const { db } = fakeDb()
    const res = await applyOps(db, [
      op({ type: 'ingredient.create', payload: { name: 'X', defaultStore: 'Costco' }, clientTs: '2026-09-10T10:00:00.000Z' }),
    ])
    const body = (await res.json()) as { results: { applied: boolean; error?: string }[] }
    expect(body.results[0].applied).toBe(false)
    expect(body.results[0].error).toMatch(/defaultStore/i)
  })
})

describe('ingredient.update — widened, and absent vs. explicit null', () => {
  it('leaves an absent field untouched', async () => {
    const { db, tables } = fakeDb({
      ingredients: [{ id: 1, name: 'Salt', preferred_brand: 'Morton', usage_frequency: 'Daily', updated_at: '1970-01-01T00:00:00.000Z' }],
    })
    await applyOps(db, [op({ type: 'ingredient.update', payload: { ingredientId: 1, usageFrequency: 'Weekly' }, clientTs: '2026-09-10T10:00:00.000Z' })])
    const row = tables.ingredients.find((r) => r.id === 1)
    expect(row?.usage_frequency).toBe('Weekly')
    expect(row?.preferred_brand).toBe('Morton') // untouched — never mentioned in the payload
  })

  it('clears a field the payload explicitly sends as null', async () => {
    const { db, tables } = fakeDb({
      ingredients: [{ id: 1, name: 'Salt', preferred_brand: 'Morton', updated_at: '1970-01-01T00:00:00.000Z' }],
    })
    await applyOps(db, [op({ type: 'ingredient.update', payload: { ingredientId: 1, preferredBrand: null }, clientTs: '2026-09-10T10:00:00.000Z' })])
    expect(tables.ingredients.find((r) => r.id === 1)?.preferred_brand).toBeNull()
  })

  it('updates every widened field at once', async () => {
    const { db, tables } = fakeDb({ ingredients: [{ id: 1, name: 'Salt', updated_at: '1970-01-01T00:00:00.000Z' }] })
    await applyOps(db, [
      op({
        type: 'ingredient.update',
        payload: {
          ingredientId: 1,
          name: 'Kosher Salt',
          ingredientType: 'Seasoning',
          preferredBrand: "Diamond Crystal",
          usageFrequency: 'Daily',
          sourcingType: 'By Exception',
          defaultUnit: 'tsp',
          aliases: ['Table Salt'],
          containsAllergens: [],
        },
        clientTs: '2026-09-10T10:00:00.000Z',
      }),
    ])
    const row = tables.ingredients.find((r) => r.id === 1)
    expect(row).toMatchObject({
      name: 'Kosher Salt',
      ingredient_type: 'Seasoning',
      preferred_brand: 'Diamond Crystal',
      usage_frequency: 'Daily',
      sourcing_type: 'By Exception',
      default_unit: 'tsp',
    })
    expect(JSON.parse(row?.aliases as string)).toEqual(['Table Salt'])
  })

  it('rejects an invalid usageFrequency', async () => {
    const { db } = fakeDb({ ingredients: [{ id: 1, name: 'Salt', updated_at: '1970-01-01T00:00:00.000Z' }] })
    const res = await applyOps(db, [
      op({ type: 'ingredient.update', payload: { ingredientId: 1, usageFrequency: 'Yearly' }, clientTs: '2026-09-10T10:00:00.000Z' }),
    ])
    const body = (await res.json()) as { results: { applied: boolean; error?: string }[] }
    expect(body.results[0].applied).toBe(false)
    expect(body.results[0].error).toMatch(/usageFrequency/i)
  })

  it('carries the LWW guard on updated_at', async () => {
    const { db, tables } = fakeDb({
      ingredients: [{ id: 1, name: 'Salt', preferred_brand: 'Old Brand', updated_at: '2026-09-10T12:00:00.000Z' }],
    })
    // A stale-timestamped delivery matches nothing — silently a no-op, still reported applied.
    const res = await applyOps(db, [
      op({ type: 'ingredient.update', payload: { ingredientId: 1, preferredBrand: 'New Brand' }, clientTs: '2026-09-10T09:00:00.000Z' }),
    ])
    const body = (await res.json()) as { results: { applied: boolean }[] }
    expect(body.results[0].applied).toBe(true)
    expect(tables.ingredients.find((r) => r.id === 1)?.preferred_brand).toBe('Old Brand')
  })

  it('rejects renaming an ingredient onto an existing canonical_key or case-insensitive name', async () => {
    const { db } = fakeDb({
      ingredients: [
        { id: 1, name: 'Salt', canonical_key: 'salt', updated_at: '1970-01-01T00:00:00.000Z' },
        { id: 2, name: 'Bell Pepper', canonical_key: 'bell pepper', updated_at: '1970-01-01T00:00:00.000Z' },
      ],
    })
    const res = await applyOps(db, [
      op({ type: 'ingredient.update', payload: { ingredientId: 1, name: 'bell peppers' }, clientTs: '2026-09-10T10:00:00.000Z' }),
    ])
    const body = (await res.json()) as { results: { applied: boolean; error?: string }[] }
    expect(body.results[0].applied).toBe(false)
    expect(body.results[0].error).toMatch(/Bell Pepper/)
  })
})

describe('grocery.add_manual deduplication & promotion', () => {
  it('no-ops when a needed uncovered row already exists for that ingredientId', async () => {
    const { db, tables } = fakeDb({
      grocery_items: [{ id: 1, list_id: 1, ingredient_id: 10, display_name: null, source: 'from_meal', status: 'needed', pantry_covered: 0 }],
    })
    const res = await applyOps(db, [op({ type: 'grocery.add_manual', payload: { listId: 1, ingredientId: 10 } })])
    const body = (await res.json()) as { results: { applied: boolean }[] }
    expect(body.results[0].applied).toBe(true)
    expect(tables.grocery_items).toHaveLength(1)
  })

  it('promotes a pantry_covered row to needed instead of inserting a duplicate', async () => {
    const { db, tables } = fakeDb({
      grocery_items: [{ id: 1, list_id: 1, ingredient_id: 10, display_name: null, source: 'from_meal', status: 'needed', pantry_covered: 1, updated_at: '1970-01-01T00:00:00.000Z' }],
    })
    const res = await applyOps(db, [op({ type: 'grocery.add_manual', payload: { listId: 1, ingredientId: 10 }, clientTs: '2026-09-10T10:00:00.000Z' })])
    const body = (await res.json()) as { results: { applied: boolean }[] }
    expect(body.results[0].applied).toBe(true)
    expect(tables.grocery_items).toHaveLength(1)
    expect(tables.grocery_items[0].pantry_covered).toBe(0)
  })

  it('no-ops when an unlinked manual row with matching case-insensitive displayName already exists', async () => {
    const { db, tables } = fakeDb({
      grocery_items: [{ id: 1, list_id: 1, ingredient_id: null, display_name: 'Nori Sheets', source: 'manual', status: 'needed', pantry_covered: 0 }],
    })
    const res = await applyOps(db, [op({ type: 'grocery.add_manual', payload: { listId: 1, ingredientId: null, displayName: 'nori sheets' } })])
    const body = (await res.json()) as { results: { applied: boolean }[] }
    expect(body.results[0].applied).toBe(true)
    expect(tables.grocery_items).toHaveLength(1)
  })
})

describe('ingredient.create_from_text', () => {
  it('creates the ingredient, repoints every matching unlinked row, and is idempotent on replay', async () => {
    const { db, tables } = fakeDb({
      recipe_ingredients: [
        { id: 1, ingredient_id: null, display_text: 'Fresh chile paste', recipe_id: 5 },
        { id: 2, ingredient_id: null, display_text: 'unrelated text', recipe_id: 6 },
      ],
    })
    const theOp = op({
      type: 'ingredient.create_from_text',
      payload: { normalizedText: 'fresh chile paste', sampleText: 'Fresh chile paste', name: 'Fresh Chile Paste' },
      clientTs: '2026-09-10T10:00:00.000Z',
    })
    const res = await applyOps(db, [theOp])
    const body = (await res.json()) as { results: { applied: boolean }[] }
    expect(body.results[0].applied).toBe(true)

    const ingredient = tables.ingredients.find((r) => r.name === 'Fresh Chile Paste')
    expect(ingredient).toBeDefined()
    expect(tables.pantry_state.find((r) => r.ingredient_id === ingredient?.id)).toBeDefined()
    expect(tables.recipe_ingredients.find((r) => r.id === 1)?.ingredient_id).toBe(ingredient?.id)
    expect(tables.recipe_ingredients.find((r) => r.id === 2)?.ingredient_id).toBeNull()
    expect(tables.ingredient_text_rules.find((r) => r.normalized_text === 'fresh chile paste')).toMatchObject({ action: 'link' })

    const snapshot = JSON.parse(JSON.stringify(tables))
    await applyOps(db, [theOp])
    expect(tables).toEqual(snapshot)
  })

  it('reverses exactly like a plain link via ingredient.unlink_text (no special-casing needed)', async () => {
    const { db, tables } = fakeDb({
      recipe_ingredients: [{ id: 1, ingredient_id: null, display_text: 'Fresh chile paste', recipe_id: 5 }],
    })
    await applyOps(db, [
      op({
        type: 'ingredient.create_from_text',
        payload: { normalizedText: 'fresh chile paste', sampleText: 'Fresh chile paste', name: 'Fresh Chile Paste' },
        clientTs: '2026-09-10T10:00:00.000Z',
      }),
    ])
    await applyOps(db, [
      op({ opId: 'unlink-1', type: 'ingredient.unlink_text', payload: { normalizedText: 'fresh chile paste' }, clientTs: '2026-09-10T11:00:00.000Z' }),
    ])
    expect(tables.recipe_ingredients.find((r) => r.id === 1)?.ingredient_id).toBeNull()
    expect(tables.ingredient_text_rules.find((r) => r.normalized_text === 'fresh chile paste')).toBeUndefined()
    // The ingredient row itself survives an unlink — only the link is undone.
    expect(tables.ingredients.find((r) => r.name === 'Fresh Chile Paste')).toBeDefined()
  })
})

describe('ingredient.split_text', () => {
  it('repoints matching rows onto the first target and creates siblings for the rest, then reverses cleanly', async () => {
    const { db, tables } = fakeDb({
      ingredients: [
        { id: 100, name: 'White Vinegar' },
        { id: 101, name: 'Thai Chile Flakes' },
      ],
      recipe_ingredients: [
        { id: 20, ingredient_id: null, display_text: 'White vinegar and Thai chile flakes', recipe_id: 5, amount: 2, unit: 'tbsp' },
      ],
    })
    const key = 'white vinegar and thai chile flakes'
    const theOp = op({
      type: 'ingredient.split_text',
      payload: { normalizedText: key, sampleText: 'White vinegar and Thai chile flakes', targets: [{ ingredientId: 100 }, { ingredientId: 101 }] },
      clientTs: '2026-09-10T10:00:00.000Z',
    })
    const res = await applyOps(db, [theOp])
    const body = (await res.json()) as { results: { applied: boolean }[] }
    expect(body.results[0].applied).toBe(true)

    const original = tables.recipe_ingredients.find((r) => r.id === 20)!
    expect(original.ingredient_id).toBe(100)
    const sibling = tables.recipe_ingredients.find((r) => r.id !== 20)!
    expect(sibling).toBeDefined()
    expect(sibling.ingredient_id).toBe(101)
    // A split copies quantities, it does not divide them.
    expect(sibling.amount).toBe(2)
    expect(sibling.unit).toBe('tbsp')

    const rule = tables.ingredient_text_rules.find((r) => r.normalized_text === key)!
    expect(rule.action).toBe('split')
    expect(JSON.parse(rule.ingredient_ids as string)).toEqual([100, 101])
    expect(JSON.parse(rule.linked_row_ids as string)).toEqual([20, sibling.id])

    // Reversal: the sibling is deleted outright, the original restored to NULL.
    await applyOps(db, [op({ opId: 'unlink-split', type: 'ingredient.unlink_text', payload: { normalizedText: key }, clientTs: '2026-09-10T11:00:00.000Z' })])
    expect(tables.recipe_ingredients.find((r) => r.id === 20)?.ingredient_id).toBeNull()
    expect(tables.recipe_ingredients.find((r) => r.id === sibling.id)).toBeUndefined()
    expect(tables.ingredient_text_rules.find((r) => r.normalized_text === key)).toBeUndefined()
  })

  it('creates a brand-new ingredient target (+ its pantry_state row) as part of the split', async () => {
    const { db, tables } = fakeDb({
      ingredients: [{ id: 100, name: 'White Vinegar' }],
      recipe_ingredients: [{ id: 30, ingredient_id: null, display_text: 'White vinegar and gochugaru', recipe_id: 5 }],
    })
    await applyOps(db, [
      op({
        type: 'ingredient.split_text',
        payload: {
          normalizedText: 'white vinegar and gochugaru',
          sampleText: 'White vinegar and gochugaru',
          targets: [{ ingredientId: 100 }, { name: 'Gochugaru' }],
        },
        clientTs: '2026-09-10T10:00:00.000Z',
      }),
    ])
    const gochugaru = tables.ingredients.find((r) => r.name === 'Gochugaru')
    expect(gochugaru).toBeDefined()
    expect(tables.pantry_state.find((r) => r.ingredient_id === gochugaru?.id)).toBeDefined()
    const sibling = tables.recipe_ingredients.find((r) => r.id !== 30)
    expect(sibling?.ingredient_id).toBe(gochugaru?.id)
  })

  it('rejects fewer than two targets', async () => {
    const { db } = fakeDb()
    const res = await applyOps(db, [
      op({ type: 'ingredient.split_text', payload: { normalizedText: 'x', sampleText: 'x', targets: [{ ingredientId: 1 }] }, clientTs: '2026-09-10T10:00:00.000Z' }),
    ])
    const body = (await res.json()) as { results: { applied: boolean; error?: string }[] }
    expect(body.results[0].applied).toBe(false)
    expect(body.results[0].error).toMatch(/two targets/i)
  })
})


describe('ingredient nutrition ops (Phase E4)', () => {
  it('ingredient.set_nutrition applies macros and respects last-write-wins', async () => {
    const { db, tables } = fakeDb({
      ingredients: [{ id: 10, name: 'Rolled Oats', updated_at: '2026-10-28T09:00:00.000Z' }],
    })

    // Newer write succeeds
    await applyOps(db, [
      op({
        type: 'ingredient.set_nutrition',
        payload: {
          ingredientId: 10,
          kcalPer100g: 389,
          proteinGPer100g: 16.9,
          carbsGPer100g: 66.3,
          fatGPer100g: 6.9,
          fiberGPer100g: 10.6,
          source: 'manual',
        },
        clientTs: '2026-10-28T10:00:00.000Z',
      }),
    ])

    const row = tables.ingredients.find((r) => r.id === 10)!
    expect(row.kcal_per_100g).toBe(389)
    expect(row.protein_g_per_100g).toBe(16.9)
    expect(row.nutrition_source).toBe('manual')

    // Stale write loses to LWW
    await applyOps(db, [
      op({
        type: 'ingredient.set_nutrition',
        payload: { ingredientId: 10, kcalPer100g: 100 },
        clientTs: '2026-10-28T09:30:00.000Z',
      }),
    ])
    expect(tables.ingredients.find((r) => r.id === 10)!.kcal_per_100g).toBe(389)
  })

  it('ingredient.clear_nutrition resets macros to null with LWW', async () => {
    const { db, tables } = fakeDb({
      ingredients: [
        {
          id: 10,
          name: 'Rolled Oats',
          kcal_per_100g: 389,
          nutrition_source: 'manual',
          updated_at: '2026-10-28T09:00:00.000Z',
        },
      ],
    })

    await applyOps(db, [
      op({
        type: 'ingredient.clear_nutrition',
        payload: { ingredientId: 10 },
        clientTs: '2026-10-28T10:00:00.000Z',
      }),
    ])

    const row = tables.ingredients.find((r) => r.id === 10)!
    expect(row.kcal_per_100g).toBeNull()
    expect(row.nutrition_source).toBeNull()
  })

  it('ingredient.set_unit_weight upserts unit weights and clear_unit_weight removes them', async () => {
    const { db, tables } = fakeDb({
      ingredients: [{ id: 10, name: 'Rolled Oats', updated_at: '2026-10-28T09:00:00.000Z' }],
      ingredient_unit_weights: [],
    })

    await applyOps(db, [
      op({
        type: 'ingredient.set_unit_weight',
        payload: { ingredientId: 10, unit: 'cup', gramsPerUnit: 80, source: 'manual', note: '1 cup rolled oats' },
      }),
    ])

    expect(tables.ingredient_unit_weights).toHaveLength(1)
    expect(tables.ingredient_unit_weights[0].grams_per_unit).toBe(80)

    // Upsert update
    await applyOps(db, [
      op({
        opId: 'op-2',
        type: 'ingredient.set_unit_weight',
        payload: { ingredientId: 10, unit: 'cup', gramsPerUnit: 82, source: 'manual' },
      }),
    ])
    expect(tables.ingredient_unit_weights).toHaveLength(1)
    expect(tables.ingredient_unit_weights[0].grams_per_unit).toBe(82)

    // Clear unit weight
    await applyOps(db, [
      op({
        opId: 'op-3',
        type: 'ingredient.clear_unit_weight',
        payload: { ingredientId: 10, unit: 'cup' },
      }),
    ])
    expect(tables.ingredient_unit_weights).toHaveLength(0)
  })

  it('ingredient.dismiss_duplicate inserts sorted pair and undismiss_duplicate deletes it', async () => {
    const { db, tables } = fakeDb({
      ingredients: [
        { id: 2, name: 'Salt', updated_at: '1970-01-01T00:00:00.000Z' },
        { id: 5, name: 'Table Salt', updated_at: '1970-01-01T00:00:00.000Z' },
      ],
      ingredient_duplicate_dismissals: [],
    })

    // Dismiss with sourceId > targetId - handler must sort so a < b
    await applyOps(db, [
      op({
        type: 'ingredient.dismiss_duplicate',
        payload: { sourceId: 5, targetId: 2 },
        clientTs: '2026-10-28T10:00:00.000Z',
      }),
    ])

    expect(tables.ingredient_duplicate_dismissals).toHaveLength(1)
    expect(tables.ingredient_duplicate_dismissals[0].ingredient_a_id).toBe(2)
    expect(tables.ingredient_duplicate_dismissals[0].ingredient_b_id).toBe(5)

    // Replay is idempotent
    await applyOps(db, [
      op({
        opId: 'op-dup',
        type: 'ingredient.dismiss_duplicate',
        payload: { sourceId: 2, targetId: 5 },
      }),
    ])
    expect(tables.ingredient_duplicate_dismissals).toHaveLength(1)

    // Undismiss
    await applyOps(db, [
      op({
        opId: 'op-undup',
        type: 'ingredient.undismiss_duplicate',
        payload: { sourceId: 5, targetId: 2 },
      }),
    ])
    expect(tables.ingredient_duplicate_dismissals).toHaveLength(0)
  })
})
