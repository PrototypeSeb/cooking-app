/**
 * Find-or-create "the current plan" and "its active grocery list"
 * — shared by routes/plans.ts, routes/grocery.ts, routes/pick.ts and
 * routes/ops.ts so every caller (including a client that just wants to
 * quick-add an ingredient or add a recipe to the plan) can omit
 * `planId`/`listId` entirely rather than needing to know it first. One
 * definition, not four copies that could drift.
 *
 * ── The current plan is the MOST RECENT plan, not the calendar week's ──
 *
 * This used to resolve the plan by `start_date = weekStartDate(now)` — the
 * ISO-Monday of the UTC week containing the current instant. That silently
 * destroyed a real week of planning (2026-09-13; see docs/PROGRESS.md):
 * the plan was built on a Sunday afternoon, which under a Monday-start week
 * belongs to the *outgoing* week, and at the next UTC midnight — 8pm local,
 * three hours after the shopping trip — the key moved to a week with no
 * rows. Home, Grocery and Pick all resolve through here, so the plan, the
 * 205-item grocery list and its checked-off state all went blank at once,
 * with no UI anywhere that could reach the old key again.
 *
 * Moving the boundary (Sunday-start, a Saturday-evening cutoff) would only
 * relocate the same failure onto whoever plans the day before it. The
 * defect is the timer itself: a clock the user cannot see must not discard
 * data they haven't finished with. Day assignment was deliberately removed
 * from this app (no week grid, no day chips, PRD §6.5 F6 retired) and Home
 * is a pool — so the week bucket was vestigial plumbing from a retired
 * design whose only remaining effect was expiring plans on a schedule.
 *
 * A pool now persists until the household explicitly ends it
 * (`plan.start_new`). Entries still leave it one at a time via the cooked
 * toggle and the remove button on PlanEntryCard. `start_date` survives as
 * "when this plan was started" and is what the Plan screen shows.
 *
 * Both helpers create atomically (`INSERT ... WHERE NOT EXISTS`, then
 * re-read) rather than SELECT-then-INSERT. The old pattern raced: every
 * week in production held 2-3 duplicate `meal_plans` rows, and one plan
 * held two active `grocery_lists`, because a cold app launch fires Home,
 * Grocery and Pick concurrently and each one created its own. Reads landed
 * on the lowest rowid while a racing request's writes went to a sibling —
 * a live data-loss path, cleaned up and constrained in migration 0010.
 */

/** Today, UTC, as YYYY-MM-DD — the stamp a newly started plan carries. */
export function planStartDate(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString().slice(0, 10)
}

export interface PlanRef {
  id: number
  start_date: string
}

const LATEST_PLAN = `SELECT id, start_date FROM meal_plans WHERE period_type = 'week' ORDER BY id DESC LIMIT 1;`

export async function getOrCreateCurrentPlan(db: D1Database): Promise<PlanRef> {
  const existing = await db.prepare(LATEST_PLAN).first<PlanRef>()
  if (existing) return existing
  // Only reachable on a genuinely empty table (first ever launch, or every
  // plan discarded). The guard makes a concurrent pair of callers produce
  // one row rather than two.
  await db
    .prepare(
      `INSERT INTO meal_plans (period_type, start_date)
       SELECT 'week', ? WHERE NOT EXISTS (SELECT 1 FROM meal_plans WHERE period_type = 'week');`,
    )
    .bind(planStartDate(new Date()))
    .run()
  return (await db.prepare(LATEST_PLAN).first<PlanRef>())!
}

export interface ListRef {
  id: number
}

const ACTIVE_LIST = `SELECT id FROM grocery_lists WHERE plan_id = ? AND completed_at IS NULL ORDER BY id DESC LIMIT 1;`

export async function getOrCreateActiveList(db: D1Database, planId: number): Promise<ListRef> {
  const existing = await db.prepare(ACTIVE_LIST).bind(planId).first<ListRef>()
  if (existing) return existing
  // Migration 0010's partial unique index makes "at most one active list
  // per plan" an invariant; this guard keeps the racing caller from taking
  // a constraint failure to do it.
  await db
    .prepare(
      `INSERT INTO grocery_lists (plan_id)
       SELECT ? WHERE NOT EXISTS (SELECT 1 FROM grocery_lists WHERE plan_id = ? AND completed_at IS NULL);`,
    )
    .bind(planId, planId)
    .run()
  return (await db.prepare(ACTIVE_LIST).bind(planId).first<ListRef>())!
}
