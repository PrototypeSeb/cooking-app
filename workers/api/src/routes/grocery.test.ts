/**
 * Phase 4 regression. `applyReconciliation` used to be one sequential
 * `await` per item — an UPDATE, a sources DELETE and a batch each. Local D1
 * hides that completely (~0.1ms a hop); remote D1 does not, and a full list
 * ran the request past the client's abort bound. Because Cloudflare cancels
 * a Worker invocation the moment the client disconnects, the abort killed
 * the write loop partway through and left a half-built list — which is what
 * the "couldn't load the grocery list" screen actually was. Diagnosed from
 * real remote rows, not locally reproducible. See docs/PROGRESS.md's Phase 4
 * section.
 *
 * These tests assert the shape of the write traffic, not just its effects:
 * the number of round trips must scale with batch count, not with item
 * count. A future refactor that reintroduces a per-item `await` would still
 * produce a correct list and would still pass every test in
 * grocery/generate.test.ts — this is the only thing standing in its way.
 */
import { describe, expect, it } from 'vitest'
import { applyReconciliation, buildGenerateInput, getGroceryList } from './grocery'
import type { ExistingGroceryItem, GeneratedLine } from '../grocery/generate'

interface RecordedStatement {
  sql: string
  params: unknown[]
}

/**
 * A fake D1 that records every call. `run`/`first` are deliberately present
 * but counted separately from `batch` — a per-item `await` shows up as a
 * `run`/`first` call, which is exactly what these tests forbid.
 */
function fakeDb() {
  const batches: RecordedStatement[][] = []
  const singles: RecordedStatement[] = []
  let nextId = 1000

  const makeStatement = (sql: string, params: unknown[] = []) => ({
    sql,
    params,
    bind: (...args: unknown[]) => makeStatement(sql, args),
    run: async () => {
      singles.push({ sql, params })
      return { results: [], success: true, meta: {} }
    },
    first: async () => {
      singles.push({ sql, params })
      return { id: nextId++ }
    },
  })

  const db = {
    prepare: (sql: string) => makeStatement(sql),
    batch: async (stmts: Array<{ sql: string; params: unknown[] }>) => {
      batches.push(stmts.map((s) => ({ sql: s.sql, params: s.params })))
      return stmts.map((s) => ({
        // Only INSERT ... RETURNING id yields rows the caller reads back.
        results: /RETURNING id/.test(s.sql) ? [{ id: nextId++ }] : [],
        success: true,
        meta: {},
      }))
    },
  }

  return { db: db as unknown as D1Database, batches, singles, flat: () => batches.flat() }
}

const line = (over: Partial<GeneratedLine> = {}): GeneratedLine => ({
  ingredientId: 10,
  displayName: null,
  unit: null,
  amountTotal: null,
  quantities: [],
  source: 'staple',
  pantryCovered: false,
  store: 'Food Lion',
  aisle: 'Produce',
  sources: [],
  ...over,
})

const row = (over: Partial<ExistingGroceryItem> & { id: number }): ExistingGroceryItem => ({
  ingredientId: 10,
  displayName: null,
  unit: null,
  amountTotal: null,
  source: 'staple',
  pantryCovered: false,
  status: 'needed',
  store: 'Food Lion',
  aisle: 'Produce',
  hasSources: false,
  ...over,
})

describe('applyReconciliation — write traffic scales with batch count, not item count', () => {
  it('issues no per-item round trips at all', async () => {
    const { db, singles } = fakeDb()
    const lines = Array.from({ length: 120 }, (_, i) => line({ ingredientId: i + 1 }))
    await applyReconciliation(db, 1, [], lines)
    expect(singles).toEqual([])
  })

  it('inserts 120 new lines in a handful of batches, not 120 calls', async () => {
    const { db, batches, flat } = fakeDb()
    const lines = Array.from({ length: 120 }, (_, i) => line({ ingredientId: i + 1 }))
    await applyReconciliation(db, 1, [], lines)
    expect(flat()).toHaveLength(120)
    // 120 statements at a 40-statement chunk size.
    expect(batches).toHaveLength(3)
  })

  it('writes nothing whatsoever when a full staple section is unchanged', async () => {
    const { db, batches, singles } = fakeDb()
    const rows = Array.from({ length: 300 }, (_, i) => row({ id: i + 1, ingredientId: i + 1 }))
    const lines = rows.map((r) => line({ ingredientId: r.ingredientId }))
    await applyReconciliation(db, 1, rows, lines)
    expect(batches).toEqual([])
    expect(singles).toEqual([])
  })

  it('chunks a large delete list rather than binding every id to one statement', async () => {
    const { db, flat } = fakeDb()
    const rows = Array.from({ length: 100 }, (_, i) => row({ id: i + 1, ingredientId: i + 1 }))
    await applyReconciliation(db, 1, rows, [])
    const deletes = flat().filter((s) => s.sql.includes('DELETE FROM grocery_items'))
    expect(deletes).toHaveLength(3)
    // D1 caps bound parameters per statement; no single statement may carry all 100.
    for (const d of deletes) expect(d.params.length).toBeLessThanOrEqual(40)
  })

  /**
   * The one thing that genuinely needs a new row's id before it can be
   * written: `grocery_item_sources.grocery_item_id`. The previous
   * implementation read it back one insert at a time, believing a batch
   * couldn't return it. It can — this asserts the id actually round-trips
   * from the INSERT batch into the sources batch, since getting it wrong
   * would silently attach every source row to the wrong item.
   */
  it('carries each new row id from the insert batch into its source rows', async () => {
    const { db, flat } = fakeDb()
    const lines = [
      line({ ingredientId: 1, source: 'from_meal', sources: [{ recipeId: 7, amount: 2, unit: 'cup', assignedDate: '2026-08-11' }] }),
      line({ ingredientId: 2, source: 'from_meal', sources: [{ recipeId: 8, amount: 1, unit: null, assignedDate: null }] }),
    ]
    await applyReconciliation(db, 1, [], lines)

    const inserts = flat().filter((s) => s.sql.includes('INSERT INTO grocery_items'))
    const sources = flat().filter((s) => s.sql.includes('INSERT INTO grocery_item_sources'))
    expect(inserts).toHaveLength(2)
    expect(sources).toHaveLength(2)

    // Two distinct ids, each paired with its own recipe — not both on one row.
    const pairs = sources.map((s) => [s.params[0], s.params[1]])
    expect(new Set(pairs.map((p) => p[0])).size).toBe(2)
    expect(pairs.map((p) => p[1]).sort()).toEqual([7, 8])
  })

  it('persists quantities_json on both INSERT and UPDATE', async () => {
    const { db, flat } = fakeDb()
    const q = [{ amount: 1, unit: null }, { amount: null, unit: null }]
    await applyReconciliation(
      db,
      1,
      [row({ id: 5, ingredientId: 369, source: 'from_meal', hasSources: true })],
      [
        line({ ingredientId: 369, amountTotal: 1, unit: null, quantities: q, source: 'from_meal', sources: [] }),
        line({ ingredientId: 400, amountTotal: 2, unit: 'tsp', quantities: [{ amount: 2, unit: 'tsp' }], source: 'from_meal' }),
      ],
    )
    const update = flat().find((s) => s.sql.includes('UPDATE grocery_items'))!
    const insert = flat().find((s) => s.sql.includes('INSERT INTO grocery_items'))!
    expect(update.sql).toContain('quantities_json = ?')
    expect(update.params).toContain(JSON.stringify(q))
    expect(insert.sql).toContain('quantities_json')
    expect(insert.params).toContain(JSON.stringify([{ amount: 2, unit: 'tsp' }]))
  })

  it('rewrites an updated row\'s sources rather than leaving stale ones behind', async () => {
    const { db, flat } = fakeDb()
    const existing = [row({ id: 5, source: 'from_meal', hasSources: true })]
    const computed = [line({ source: 'from_meal', sources: [{ recipeId: 9, amount: null, unit: null, assignedDate: null }] })]
    await applyReconciliation(db, 1, existing, computed)

    const sql = flat().map((s) => s.sql)
    expect(sql.some((s) => s.includes('UPDATE grocery_items'))).toBe(true)
    expect(sql.some((s) => s.includes('DELETE FROM grocery_item_sources'))).toBe(true)
    expect(sql.some((s) => s.includes('INSERT INTO grocery_item_sources'))).toBe(true)
  })
})

/**
 * A second, separate fake from `fakeDb()` above — that one is purpose-built
 * to record WRITE traffic shape (batch vs. single calls) and has no `.all()`
 * at all. `buildGenerateInput` only ever reads, via `.prepare(sql).all()`
 * or `.prepare(sql).bind(...).all()`, so this fake routes each query to a
 * canned result set by matching a distinctive substring of its SQL — good
 * enough for this file's narrow purpose (see this file's header) without
 * pretending to be a real query engine.
 */
function fakeQueryDb(resultsBySql: Array<{ match: string; results: unknown[] }>): D1Database {
  const resolve = (sql: string) => resultsBySql.find((r) => sql.includes(r.match))?.results ?? []
  const makeStatement = (sql: string): unknown => ({
    bind: (..._args: unknown[]) => makeStatement(sql),
    all: async () => ({ results: resolve(sql) }),
  })
  return { prepare: (sql: string) => makeStatement(sql) } as unknown as D1Database
}

/**
 * Phase 8 (migration 0008). `buildGenerateInput` is exported (same idiom as
 * `applyReconciliation` above) specifically so this can be tested directly
 * against a fake, without also exercising getOrCreateCurrentPlan/the full
 * route.
 */
describe('buildGenerateInput — Phase 8 never-purchase & Phase 2 link/split rules', () => {
  it('populates neverPurchaseIngredients and partitions ingredient_text_rules into neverPurchaseTexts, linkTextRules, and splitTextRules', async () => {
    const db = fakeQueryDb([
      { match: 'FROM meal_plan_entries', results: [] },
      {
        match: 'FROM ingredients',
        results: [
          { id: 1, default_store: 'Food Lion', grocery_location: '[]', sourcing_type: null, never_purchase: 0 },
          { id: 2, default_store: 'Food Lion', grocery_location: '[]', sourcing_type: null, never_purchase: 1 },
          { id: 3, default_store: 'Food Lion', grocery_location: '[]', sourcing_type: null, never_purchase: 1 },
        ],
      },
      { match: 'FROM recipe_ingredients', results: [] },
      { match: 'FROM recipe_components', results: [] },
      { match: 'FROM component_stock', results: [] },
      { match: 'FROM pantry_state', results: [] },
      {
        match: 'FROM ingredient_text_rules',
        results: [
          { normalized_text: 'reserved water', action: 'never_purchase', ingredient_id: null, ingredient_ids: null },
          { normalized_text: 'msg', action: 'never_purchase', ingredient_id: null, ingredient_ids: null },
          { normalized_text: 'thinly sliced scallions', action: 'link', ingredient_id: 1, ingredient_ids: null },
          { normalized_text: 'salt and pepper', action: 'split', ingredient_id: null, ingredient_ids: '[10, 11]' },
        ],
      },
    ])

    const input = await buildGenerateInput(db, 1)

    expect(input.neverPurchaseIngredients).toEqual(new Set([2, 3]))
    expect(input.neverPurchaseTexts).toEqual(new Set(['reserved water', 'msg']))
    expect(input.linkTextRules).toEqual(new Map([['thinly sliced scallions', 1]]))
    expect(input.splitTextRules).toEqual(new Map([['salt and pepper', [10, 11]]]))
  })
})

/**
 * The 2026-09-14 fix: §6.5 step 3 must PARTITION, never delete.
 *
 * The bug this guards was reported as "a couple of items in the shawarma
 * chicken component that I didn't see on my list", and the reason it
 * survived a year is that every layer behaved exactly as written — the
 * component was resolved, its ingredients were computed, and then four of
 * them were filtered away because `pantry_state` (inherited unaudited from
 * the Notion import for 165 ingredients) said we had them. No error, no
 * row, no trace.
 *
 * `stillCovered` is the second half of the fix and is what these tests
 * exist for specifically: the stored flag is what the last REBUILD decided,
 * and the GET re-checks it against pantry state as it stands right now. A
 * one-tap "actually, I'm out" therefore has to fire `pantry.set_status`
 * ALONE — no companion `grocery.add_manual` — and the item still moves onto
 * the real list on the very next load, with no duplicate row for the next
 * rebuild to reconcile away.
 */
function readDb(rows: {
  items: Array<Record<string, unknown>>
  pantry: Array<{ ingredient_id: number; status: string; manual_override: number }>
}) {
  const make = (sql: string, params: unknown[] = []): Record<string, unknown> => ({
    sql,
    params,
    bind: (...args: unknown[]) => make(sql, args),
    first: async () => {
      if (sql.includes('FROM meal_plans')) return { id: 13, start_date: '2026-09-07' }
      if (sql.includes('FROM grocery_lists WHERE plan_id')) return { id: 13 }
      if (sql.includes('FROM grocery_lists WHERE id')) return { id: 13, completed_at: null }
      return null
    },
    all: async () => {
      if (sql.includes('FROM grocery_items gi')) return { results: rows.items, success: true, meta: {} }
      if (sql.includes('FROM grocery_item_sources')) return { results: [], success: true, meta: {} }
      if (sql.includes('FROM pantry_state')) return { results: rows.pantry, success: true, meta: {} }
      return { results: [], success: true, meta: {} }
    },
  })
  return { prepare: (sql: string) => make(sql) } as unknown as D1Database
}

const itemRow = (over: Record<string, unknown>) => ({
  id: 1,
  ingredient_id: 302,
  display_name: null,
  ingredient_name: 'Turmeric',
  amount_total: 1,
  unit: 'tsp',
  quantities_json: null,
  source: 'from_component',
  pantry_covered: 1,
  store: 'Food Lion',
  aisle: 'Spices',
  status: 'needed',
  skip_reason: null,
  substituted_ingredient_id: null,
  substituted_ingredient_name: null,
  preferred_brand: null,
  ...over,
})

describe('getGroceryList — pantry-covered partitioning', () => {
  it('serves a covered line in pantryCovered, never in items', async () => {
    const db = readDb({
      items: [itemRow({}), itemRow({ id: 2, ingredient_id: 99, ingredient_name: 'Chicken Thigh', pantry_covered: 0 })],
      pantry: [{ ingredient_id: 302, status: 'in_stock', manual_override: 0 }],
    })
    const body = await (await getGroceryList(db)).json() as {
      items: Array<{ id: number }>
      pantryCovered: Array<{ id: number; name: string }>
    }
    expect(body.items.map((i) => i.id)).toEqual([2])
    expect(body.pantryCovered.map((i) => i.name)).toEqual(['Turmeric'])
  })

  it('moves a covered line back onto the list once the pantry says out — no rebuild needed', async () => {
    // Exactly what "Actually, I'm out" does: one pantry.set_status write,
    // nothing touching grocery_items. The row is still flagged covered.
    const db = readDb({
      items: [itemRow({})],
      pantry: [{ ingredient_id: 302, status: 'out_of_stock', manual_override: 0 }],
    })
    const body = await (await getGroceryList(db)).json() as { items: Array<{ id: number }>; pantryCovered: unknown[] }
    expect(body.items.map((i) => i.id)).toEqual([1])
    expect(body.pantryCovered).toEqual([])
  })

  it('treats manual_override as not covered — "always put it on the list" wins', async () => {
    const db = readDb({
      items: [itemRow({})],
      pantry: [{ ingredient_id: 302, status: 'in_stock', manual_override: 1 }],
    })
    const body = await (await getGroceryList(db)).json() as { items: unknown[]; pantryCovered: unknown[] }
    expect(body.items).toHaveLength(1)
    expect(body.pantryCovered).toEqual([])
  })

  it('never covers a line the rebuild computed as needed, even if now in stock', async () => {
    // One-directional on purpose: marking something in-stock mid-trip must
    // not quietly pull it off the list you are standing in the shop holding.
    const db = readDb({
      items: [itemRow({ pantry_covered: 0 })],
      pantry: [{ ingredient_id: 302, status: 'in_stock', manual_override: 0 }],
    })
    const body = await (await getGroceryList(db)).json() as { items: unknown[]; pantryCovered: unknown[] }
    expect(body.items).toHaveLength(1)
    expect(body.pantryCovered).toEqual([])
  })

  it('parses quantities_json onto each returned item and falls back to scalar amount/unit', async () => {
    const db = readDb({
      items: [
        itemRow({
          id: 1,
          pantry_covered: 0,
          amount_total: 1,
          unit: null,
          quantities_json: JSON.stringify([{ amount: 1, unit: null }, { amount: null, unit: null }]),
        }),
        itemRow({
          id: 2,
          pantry_covered: 0,
          amount_total: 2,
          unit: 'tbsp',
          quantities_json: null,
        }),
      ],
      pantry: [],
    })
    const body = await (await getGroceryList(db)).json() as {
      items: Array<{ id: number; quantities?: Array<{ amount: number | null; unit: string | null }> }>
    }
    expect(body.items[0].quantities).toEqual([{ amount: 1, unit: null }, { amount: null, unit: null }])
    expect(body.items[1].quantities).toEqual([{ amount: 2, unit: 'tbsp' }])
  })
})
