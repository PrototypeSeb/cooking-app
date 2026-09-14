/**
 * The regression test for the 2026-09-13 plan loss.
 *
 * Deliberately NOT the fake-db-dispatching-on-SQL-substring pattern the
 * other route tests use. The bug being guarded against was a *time*
 * dependency, and the old implementation's unit tests all passed while it
 * was live — `date.test.ts` even asserted the fatal Sunday behaviour as
 * correct ("returns the prior Monday for a Sunday"). The implementation
 * matched its spec exactly; the spec was the defect. A fake that answers
 * whatever SQL it is handed could not have caught that and cannot guard it
 * now, so these run against a real SQLite database (`node:sqlite`, built
 * into Node 24 — no dependency added) through a thin D1-shaped adapter.
 *
 * What has to stay true: the plan a household is looking at does not change
 * because time passed.
 */
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getOrCreateActiveList, getOrCreateCurrentPlan, planStartDate } from './plan-lookup'

/**
 * The two tables these helpers touch, plus the one index migration 0010
 * adds. Trimmed to the columns under test — this is a harness for the
 * lookup's behaviour, not a mirror of the production schema.
 */
function makeDb(): { db: D1Database; raw: DatabaseSync; sqlLog: string[] } {
  const raw = new DatabaseSync(':memory:')
  raw.exec(`
    CREATE TABLE meal_plans (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      period_type TEXT NOT NULL CHECK (period_type IN ('week', 'month')),
      start_date  TEXT NOT NULL
    );
    CREATE TABLE grocery_lists (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      plan_id      INTEGER NOT NULL REFERENCES meal_plans(id),
      created_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT
    );
    CREATE UNIQUE INDEX idx_grocery_lists_one_active_per_plan
        ON grocery_lists(plan_id) WHERE completed_at IS NULL;
    CREATE TABLE meal_plan_entries (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      plan_id   INTEGER NOT NULL REFERENCES meal_plans(id) ON DELETE CASCADE,
      recipe_id INTEGER NOT NULL
    );
  `)

  const sqlLog: string[] = []
  const run = (sql: string, args: unknown[]) => {
    sqlLog.push(sql)
    const stmt = raw.prepare(sql)
    // `RETURNING` produces rows from an INSERT, which D1 surfaces through
    // `.first()` exactly like a SELECT. Handled explicitly so this harness
    // stays faithful to statement shapes the lookup no longer uses but
    // previously did — otherwise a comparison against the old
    // implementation would fail on the adapter rather than on the bug.
    if (/^\s*select/i.test(sql) || /\breturning\b/i.test(sql)) return stmt.all(...(args as never[]))
    stmt.run(...(args as never[]))
    return []
  }
  const shape = (sql: string, args: unknown[]) => ({
    first: async <T>() => (run(sql, args)[0] ?? null) as T,
    all: async <T>() => ({ results: run(sql, args) as T[] }),
    run: async () => {
      run(sql, args)
      return { success: true }
    },
  })
  const db = {
    prepare: (sql: string) => ({ ...shape(sql, []), bind: (...args: unknown[]) => shape(sql, args) }),
  } as unknown as D1Database
  return { db, raw, sqlLog }
}

const countOf = (raw: DatabaseSync, sql: string, ...args: unknown[]) =>
  (raw.prepare(sql).get(...(args as never[])) as { n: number }).n

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('getOrCreateCurrentPlan', () => {
  it('creates exactly one plan on an empty database', async () => {
    const { db, raw } = makeDb()
    vi.setSystemTime(new Date('2026-09-13T19:01:26Z'))
    const plan = await getOrCreateCurrentPlan(db)
    expect(plan.id).toBe(1)
    expect(plan.start_date).toBe('2026-09-13')
    expect(countOf(raw, 'SELECT COUNT(*) AS n FROM meal_plans;')).toBe(1)
  })

  it('survives the week boundary that destroyed the 2026-09-13 plan', async () => {
    const { db, raw, sqlLog } = makeDb()

    // Sunday afternoon: the plan is built. Under the old ISO-Monday-of-the-
    // UTC-week key this landed in the OUTGOING week (start_date 2026-09-07).
    vi.setSystemTime(new Date('2026-09-13T19:01:26Z'))
    const sunday = await getOrCreateCurrentPlan(db)
    raw.prepare('INSERT INTO meal_plan_entries (plan_id, recipe_id) VALUES (?, ?);').run(sunday.id, 42)

    // 8pm local / next UTC midnight — the exact instant the pool used to
    // empty itself, three hours after the shopping trip.
    vi.setSystemTime(new Date('2026-09-14T00:00:00Z'))
    expect((await getOrCreateCurrentPlan(db)).id).toBe(sunday.id)

    // Monday morning, when it was actually noticed.
    vi.setSystemTime(new Date('2026-09-14T15:45:44Z'))
    const monday = await getOrCreateCurrentPlan(db)
    expect(monday.id).toBe(sunday.id)
    expect(monday.start_date).toBe(sunday.start_date)

    // The entry is still reachable from the plan the app resolves to —
    // the property that actually failed in production.
    expect(countOf(raw, 'SELECT COUNT(*) AS n FROM meal_plan_entries WHERE plan_id = ?;', monday.id)).toBe(1)

    // And no second plan was conjured on the way. An empty duplicate
    // created after the real one would now outrank it, presenting as the
    // same data loss by a different route.
    expect(countOf(raw, 'SELECT COUNT(*) AS n FROM meal_plans;')).toBe(1)
    expect(sqlLog.filter((s) => s.includes('INSERT INTO meal_plans'))).toHaveLength(1)
  })

  it('still returns the same plan a month later', async () => {
    const { db, raw } = makeDb()
    vi.setSystemTime(new Date('2026-09-13T19:01:26Z'))
    const original = await getOrCreateCurrentPlan(db)
    vi.setSystemTime(new Date('2026-10-20T11:00:00Z'))
    expect((await getOrCreateCurrentPlan(db)).id).toBe(original.id)
    expect(countOf(raw, 'SELECT COUNT(*) AS n FROM meal_plans;')).toBe(1)
  })

  it('follows an explicitly started plan, and returns to the old one when it is discarded', async () => {
    const { db, raw } = makeDb()
    vi.setSystemTime(new Date('2026-09-13T19:01:26Z'))
    const first = await getOrCreateCurrentPlan(db)

    // What `plan.start_new` does.
    raw.prepare("INSERT INTO meal_plans (period_type, start_date) VALUES ('week', ?);").run('2026-09-20')
    const second = await getOrCreateCurrentPlan(db)
    expect(second.id).toBeGreaterThan(first.id)
    expect(second.start_date).toBe('2026-09-20')

    // What `plan.discard_new` does — the undo puts the old pool back.
    raw.prepare('DELETE FROM meal_plans WHERE id = ?;').run(second.id)
    expect((await getOrCreateCurrentPlan(db)).id).toBe(first.id)
  })
})

describe('getOrCreateActiveList', () => {
  it('reuses the open list rather than opening a second one', async () => {
    const { db, raw } = makeDb()
    vi.setSystemTime(new Date('2026-09-13T19:01:26Z'))
    const plan = await getOrCreateCurrentPlan(db)
    const first = await getOrCreateActiveList(db, plan.id)
    const second = await getOrCreateActiveList(db, plan.id)
    expect(second.id).toBe(first.id)
    expect(countOf(raw, 'SELECT COUNT(*) AS n FROM grocery_lists;')).toBe(1)
  })

  it('opens a fresh list once the trip is completed', async () => {
    const { db, raw } = makeDb()
    vi.setSystemTime(new Date('2026-09-13T19:01:26Z'))
    const plan = await getOrCreateCurrentPlan(db)
    const first = await getOrCreateActiveList(db, plan.id)
    raw.prepare('UPDATE grocery_lists SET completed_at = ? WHERE id = ?;').run('2026-09-13T21:07:57Z', first.id)
    const next = await getOrCreateActiveList(db, plan.id)
    expect(next.id).not.toBe(first.id)
    expect(countOf(raw, 'SELECT COUNT(*) AS n FROM grocery_lists;')).toBe(2)
  })

  it('keeps the list attached to the plan across a week boundary', async () => {
    const { db } = makeDb()
    vi.setSystemTime(new Date('2026-09-13T19:35:00Z'))
    const plan = await getOrCreateCurrentPlan(db)
    const shopping = await getOrCreateActiveList(db, plan.id)
    vi.setSystemTime(new Date('2026-09-14T15:45:44Z'))
    const monday = await getOrCreateCurrentPlan(db)
    expect((await getOrCreateActiveList(db, monday.id)).id).toBe(shopping.id)
  })
})

describe('planStartDate', () => {
  it('stamps the actual day, not a week boundary', () => {
    expect(planStartDate(new Date('2026-09-13T19:01:26Z'))).toBe('2026-09-13')
    expect(planStartDate(new Date('2026-09-14T00:00:00Z'))).toBe('2026-09-14')
  })
})
