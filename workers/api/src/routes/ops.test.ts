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
  }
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

  throw new Error(`fakeDb: unhandled write SQL: ${sql}`)
}

function fakeDb(seed: Partial<Tables> = {}) {
  const tables: Tables = { ...emptyTables(), ...seed }

  function makeStatement(sql: string) {
    return {
      bind: (...params: unknown[]) => ({
        sql,
        params,
        first: async <T,>() => {
          if (sql.includes('FROM sync_ops WHERE op_id')) {
            const [opId] = params
            const found = tables.sync_ops.some((r) => r.op_id === opId)
            return (found ? { 1: 1 } : null) as unknown as T
          }
          throw new Error(`fakeDb: unhandled .first() for SQL: ${sql}`)
        },
        run: async () => {
          applyWrite(tables, sql, params)
          return { results: [], success: true, meta: {} }
        },
      }),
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
