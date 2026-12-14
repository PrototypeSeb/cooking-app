import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { getPlan } from './plans'
import { getGroceryList } from './grocery'
import { getRecipeGaps } from './gaps'
import { getDuplicateIngredients } from './duplicates'
import { getRecipeDetail } from './recipes'

/**
 * Every read endpoint, run against the REAL schema built from the REAL
 * migrations.
 *
 * WHY THIS EXISTS. On 2026-09-15 a shipped `/api/plan` query referenced a
 * table alias (`m`) that was never joined. SQLite rejected the whole
 * statement with `no such column: m.title`, the endpoint 500'd, and Home,
 * Plan and Pick all broke with "Couldn't load your week" — in production,
 * for hours, after a deploy that had 1304 green tests behind it.
 *
 * Nothing in the suite could have caught it:
 *
 *   - `plans.test.ts` and the other route tests use a FAKE D1 that
 *     dispatches on SQL substrings and never parses, plans or executes a
 *     statement. A query can be arbitrarily malformed and still "pass".
 *   - `blend-preview` stubs these endpoints with fixtures, so the harness
 *     that catches layout bugs never reaches the database either.
 *   - `npm run build` does not typecheck `workers/api` at all, and a SQL
 *     string is opaque to the compiler regardless.
 *
 * So this file is deliberately the opposite of a unit test: it asserts
 * almost nothing about RESULTS, and everything about the statements being
 * VALID against the schema that actually ships. `node:sqlite` is built into
 * Node 24 — no dependency added, same call as `plan-lookup.test.ts`.
 *
 * It will not catch D1-specific behaviour (see CLAUDE.md's C-1 on
 * `PRAGMA foreign_keys`), and it is not a substitute for looking at real
 * data. It catches the one thing that took production down: a statement
 * that cannot run.
 */

const MIGRATIONS_DIR = path.join(import.meta.dirname, '..', '..', 'migrations')

/**
 * D1 applies each migration file as a whole. `DatabaseSync.exec` does the
 * same thing, so the files go in verbatim — no splitting on semicolons,
 * which would break the triggers (`BEGIN ... END;` contains its own).
 */
function buildSchema(): DatabaseSync {
  const raw = new DatabaseSync(':memory:')
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()
  expect(files.length).toBeGreaterThan(0)
  for (const file of files) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')
    try {
      raw.exec(sql)
    } catch (err) {
      throw new Error(`migration ${file} failed against node:sqlite: ${(err as Error).message}`)
    }
  }
  return raw
}

/** The narrowest D1 shape these handlers use: prepare/bind/first/all/run. */
function adapt(raw: DatabaseSync): D1Database {
  const make = (sql: string, args: unknown[] = []): Record<string, unknown> => ({
    bind: (...next: unknown[]) => make(sql, next),
    first: async () => {
      const rows = raw.prepare(sql).all(...(args as never[]))
      return (rows[0] as unknown) ?? null
    },
    all: async () => ({ results: raw.prepare(sql).all(...(args as never[])), success: true, meta: {} }),
    run: async () => {
      raw.prepare(sql).run(...(args as never[]))
      return { results: [], success: true, meta: {} }
    },
  })
  return {
    prepare: (sql: string) => make(sql),
    batch: async (stmts: Array<{ run: () => Promise<unknown> }>) => Promise.all(stmts.map((s) => s.run())),
  } as unknown as D1Database
}

/**
 * Enough rows for every join to have something to chew on. A query can be
 * malformed in ways an EMPTY table hides — a bad correlated subquery, for
 * instance — so the fixtures deliberately cover the shapes the real data
 * has: a meal requiring a component, a component already planned, an
 * out-of-stock component, and a grocery item with a source row.
 */
function seed(raw: DatabaseSync) {
  raw.exec(`
    INSERT INTO ingredients (id, name, ingredient_type, grocery_location)
      VALUES (1, 'Chicken Thigh', 'Meat', '["Meat"]'), (2, 'Turmeric', 'Spice', '["Middle Aisles"]');
    INSERT INTO pantry_state (ingredient_id, status, manual_override) VALUES (1, 'out_of_stock', 0), (2, 'in_stock', 0);

    INSERT INTO recipes (id, slug, title, servings, is_component)
      VALUES (72, 'shawarma-plate', 'Blackstone Chicken Shawarma Plate', 2, 0);
    INSERT INTO recipes (id, slug, title, servings, is_component)
      VALUES (204, 'shawarma-chicken', 'Shawarma-Spiced Chicken', 2, 1);
    INSERT INTO recipe_components (recipe_id, component_recipe_id, is_required) VALUES (72, 204, 1);
    INSERT INTO recipe_ingredients (recipe_id, ingredient_id, amount, unit) VALUES (204, 1, 2, 'lb'), (204, 2, 1, 'tsp');
    INSERT INTO recipe_steps (recipe_id, step_number, text, part_label, depends_on_steps) VALUES (72, 1, 'Cook it.', 'Assembly', '[]');
    INSERT INTO recipe_steps (recipe_id, step_number, text, duration_minutes, is_passive, depends_on_steps) VALUES (204, 1, 'Marinate the chicken.', 30, 1, '[]');

    INSERT INTO meal_plans (id, period_type, start_date) VALUES (1, 'week', '2026-09-07');
    INSERT INTO meal_plan_entries (plan_id, recipe_id, slot) VALUES (1, 72, 'dinner');

    INSERT INTO grocery_lists (id, plan_id) VALUES (1, 1);
    INSERT INTO grocery_items (id, list_id, ingredient_id, source, status)
      VALUES (1, 1, 1, 'from_component', 'needed');
    INSERT INTO grocery_item_sources (grocery_item_id, recipe_id) VALUES (1, 204);
  `)
}

describe('every read endpoint runs against the real migrations', () => {
  const raw = buildSchema()
  seed(raw)
  const db = adapt(raw)

  // Named individually rather than looped so a failure says which endpoint.
  it('GET /api/plan', async () => {
    const body = (await (await getPlan(db)).json()) as { requiredComponents: Array<{ title: string; forMeals: string[] }> }
    // The exact regression: this is the field that needed the `recipes m`
    // join, and an empty forMeals would mean the join silently produced
    // nothing rather than failing loudly.
    expect(body.requiredComponents).toHaveLength(1)
    expect(body.requiredComponents[0].title).toBe('Shawarma-Spiced Chicken')
    expect(body.requiredComponents[0].forMeals).toEqual(['Blackstone Chicken Shawarma Plate'])
  })

  it('GET /api/grocery-list', async () => {
    const body = (await (await getGroceryList(db)).json()) as { items: unknown[]; pantryCovered: unknown[]; unbuiltMeals: string[] }
    expect(Array.isArray(body.items)).toBe(true)
    expect(Array.isArray(body.pantryCovered)).toBe(true)
    // Recipe 72 is planned and has no source row on this list.
    expect(body.unbuiltMeals).toEqual(['Blackstone Chicken Shawarma Plate'])
  })

  it('GET /api/recipes/gaps', async () => {
    const body = (await (await getRecipeGaps(db)).json()) as { recipes: Array<{ title: string; gaps: Record<string, boolean> }> }
    expect(body.recipes).toHaveLength(2)
    const component = body.recipes.find((r) => r.title === 'Shawarma-Spiced Chicken')!
    expect(component.gaps.steps).toBe(false)
    expect(component.gaps.ingredients).toBe(false)
  })

  it('GET /api/recipes/:slug (including partLabel, dependsOnSteps, and embedded component steps)', async () => {
    const body = (await (await getRecipeDetail(db, 'shawarma-plate')).json()) as {
      steps: Array<{ partLabel: string | null; dependsOnSteps: number[] }>
      components: Array<{ slug: string; steps: Array<{ text: string; durationMinutes: number | null }> }>
    }
    expect(body.steps).toHaveLength(1)
    expect(body.steps[0].partLabel).toBe('Assembly')
    expect(body.steps[0].dependsOnSteps).toEqual([])
    expect(body.components).toHaveLength(1)
    expect(body.components[0].slug).toBe('shawarma-chicken')
    expect(body.components[0].steps).toHaveLength(1)
    expect(body.components[0].steps[0].text).toBe('Marinate the chicken.')
  })

  it('GET /api/cleanup/duplicates', async () => {
    const body = (await (await getDuplicateIngredients(db)).json()) as { pairs: unknown[] }
    expect(Array.isArray(body.pairs)).toBe(true)
  })

  it('0016 enforces case-insensitive and canonical_key uniqueness on ingredients with ON CONFLICT DO NOTHING', () => {
    raw.exec(`INSERT INTO ingredients (name, canonical_key) VALUES ('Bell Pepper', 'bell pepper');`)
    expect(() => raw.exec(`INSERT INTO ingredients (name, canonical_key) VALUES ('bell pepper', 'bell pepper');`)).toThrow()
    expect(() => raw.exec(`INSERT INTO ingredients (name, canonical_key) VALUES ('Bell Peppers', 'bell pepper');`)).toThrow()
    raw.exec(`INSERT INTO ingredients (name, canonical_key) VALUES ('Bell Peppers', 'bell pepper') ON CONFLICT DO NOTHING;`)
    const count = raw.prepare(`SELECT COUNT(*) AS cnt FROM ingredients WHERE LOWER(TRIM(name)) LIKE 'bell pepper%';`).get() as { cnt: number }
    expect(count.cnt).toBe(1)
  })

  it('0015 allows multiple unit-distinct grocery_item_sources rows for the same (grocery_item_id, recipe_id)', () => {
    raw.exec(`INSERT INTO grocery_item_sources (grocery_item_id, recipe_id, amount, unit) VALUES (1, 204, 3, 'clove'), (1, 204, 1, 'tbsp');`)
    const rows = raw.prepare(`SELECT amount, unit FROM grocery_item_sources WHERE grocery_item_id = 1 AND recipe_id = 204 ORDER BY id;`).all() as Array<{ amount: number | null; unit: string | null }>
    expect(rows.length).toBeGreaterThanOrEqual(3)
  })
})
