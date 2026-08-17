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

  if (sql.startsWith('SELECT id, name, aliases, contains_allergens FROM ingredients WHERE id IN')) {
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

  if (sql.startsWith('SELECT ingredient_id, sample_text, linked_row_ids FROM ingredient_text_rules WHERE normalized_text = ?')) {
    const [key] = params
    const row = tables.ingredient_text_rules.find((r) => r.normalized_text === key)
    return { first: row ?? null }
  }

  if (sql.startsWith('SELECT id, ingredient_id, rule_type, scope FROM household_rules WHERE ingredient_id IN')) {
    return { results: tables.household_rules.filter((r) => params.includes(r.ingredient_id)) }
  }

  if (sql.startsWith('SELECT ingredient_id, last_purchased_at FROM pantry_state WHERE ingredient_id IN')) {
    return { results: tables.pantry_state.filter((r) => params.includes(r.ingredient_id)) }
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

  // ── ingredient_text_rules ────────────────────────────────────────────────
  if (sql.startsWith('INSERT INTO ingredient_text_rules') && sql.includes(`'link'`)) {
    const [normalizedText, sampleText, ingredientId, linkedRowIds, updatedAt] = params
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
