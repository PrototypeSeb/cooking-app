/**
 * Find-or-create "the current week's plan" and "its active grocery list"
 * — shared by routes/plans.ts, routes/grocery.ts, and routes/ops.ts so
 * every caller (including a client that just wants to quick-add an
 * ingredient or add a recipe to the plan) can omit `planId`/`listId`
 * entirely rather than needing to know it first. One definition, not
 * three copies that could drift.
 */
import { weekStartDate } from './date'

export interface PlanRef {
  id: number
  start_date: string
}

export async function getOrCreateCurrentPlan(db: D1Database): Promise<PlanRef> {
  const start = weekStartDate(new Date())
  const existing = await db
    .prepare(`SELECT id, start_date FROM meal_plans WHERE period_type = 'week' AND start_date = ?;`)
    .bind(start)
    .first<PlanRef>()
  if (existing) return existing
  const created = await db
    .prepare(`INSERT INTO meal_plans (period_type, start_date) VALUES ('week', ?) RETURNING id, start_date;`)
    .bind(start)
    .first<PlanRef>()
  return created!
}

export interface ListRef {
  id: number
}

export async function getOrCreateActiveList(db: D1Database, planId: number): Promise<ListRef> {
  const existing = await db
    .prepare(`SELECT id FROM grocery_lists WHERE plan_id = ? AND completed_at IS NULL ORDER BY id DESC LIMIT 1;`)
    .bind(planId)
    .first<ListRef>()
  if (existing) return existing
  const created = await db.prepare(`INSERT INTO grocery_lists (plan_id) VALUES (?) RETURNING id;`).bind(planId).first<ListRef>()
  return created!
}
