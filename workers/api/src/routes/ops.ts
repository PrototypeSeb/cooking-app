/**
 * POST /api/ops — the single write path every Phase 2A mutation goes
 * through, even though 2A is fully online. This is what lets Phase 2B's
 * offline queue be purely additive: same endpoint, same idempotency
 * guarantee, just replayed from a local queue instead of called directly.
 *
 * Each op carries a client-generated `opId`. Applying it inserts a row
 * into `sync_ops` (PRIMARY KEY = op_id) in the SAME atomic `db.batch()`
 * as its effects — a duplicate delivery hits that primary key, the whole
 * batch rolls back (D1 batches are transactional), and the op is reported
 * as already-applied rather than double-applying. A fast pre-check
 * (`SELECT ... FROM sync_ops`) skips the wasted work on the common case
 * of an obvious duplicate; the try/catch on the batch itself is what
 * actually guarantees correctness under a race between two deliveries.
 *
 * Per-item last-write-wins (§8.4's conflict policy) is implemented in
 * plain SQL, not app logic: every mutating UPDATE carries
 * `WHERE ... AND updated_at <= ?clientTs` — if the stored row is already
 * newer than this op's timestamp, the WHERE simply matches nothing and
 * the update is silently a no-op, still reported as applied (the op did
 * reach the server; it just lost the race, which is correct LWW
 * behavior, not a failure).
 *
 * `pantry_state` has no `updated_at` column (migration 0003 deliberately
 * didn't add one — pantry edits are low-frequency, online, settings-page
 * actions, not part of the offline shopping trip 2B protects) — its op
 * applies unconditionally. Disclosed here rather than silently assumed.
 */
import { addSubstitute } from '../grocery/substitutes'
import { resolveAisle, resolveStore } from '../grocery/routing'
import { getOrCreateActiveList, getOrCreateCurrentPlan } from '../grocery/plan-lookup'

export interface OpRequest {
  opId: string
  type: string
  payload: Record<string, unknown>
  clientTs: string
}

type Handler = (db: D1Database, payload: Record<string, unknown>, clientTs: string) => Promise<D1PreparedStatement[]>

// ── plan.* ──────────────────────────────────────────────────────────────

const planAddEntry: Handler = async (db, payload, clientTs) => {
  const { recipeId, slot, assignedDate = null, position = 0, autoAdded = false } = payload as {
    planId?: number | null; recipeId: number; slot: string; assignedDate?: string | null; position?: number; autoAdded?: boolean
  }
  // Omitted planId resolves to "this week's plan" — callers that don't
  // already have it (e.g. "add to plan" from a recipe detail page) never
  // need to fetch it first just to add an entry.
  const planId = (payload.planId as number | null | undefined) ?? (await getOrCreateCurrentPlan(db)).id
  return [
    db
      .prepare(
        `INSERT INTO meal_plan_entries (plan_id, recipe_id, assigned_date, slot, position, status, auto_added, updated_at)
         VALUES (?, ?, ?, ?, ?, 'planned', ?, ?);`,
      )
      .bind(planId, recipeId, assignedDate, slot, position, autoAdded ? 1 : 0, clientTs),
  ]
}

// §6.7's "adding a meal that requires an out-of-stock component prompts
// to add the component to batch prep" — the prompt itself is a client-
// side decision; accepting it is just another plan.add_entry (slot:
// 'batch_prep', autoAdded: true). No separate op type needed.

const planMoveEntry: Handler = async (db, payload, clientTs) => {
  const { entryId, assignedDate = null, slot = null, position = null } = payload as {
    entryId: number; assignedDate?: string | null; slot?: string | null; position?: number | null
  }
  return [
    db
      .prepare(
        `UPDATE meal_plan_entries SET assigned_date = ?, slot = COALESCE(?, slot), position = COALESCE(?, position), updated_at = ?
         WHERE id = ? AND updated_at <= ?;`,
      )
      .bind(assignedDate, slot, position, clientTs, entryId, clientTs),
  ]
}

const planRemoveEntry: Handler = async (db, payload) => {
  const { entryId } = payload as { entryId: number }
  return [db.prepare(`DELETE FROM meal_plan_entries WHERE id = ?;`).bind(entryId)]
}

const planSetStatus: Handler = async (db, payload, clientTs) => {
  const { entryId, status } = payload as { entryId: number; status: string }
  const statements = [
    db
      .prepare(`UPDATE meal_plan_entries SET status = ?, updated_at = ? WHERE id = ? AND updated_at <= ?;`)
      .bind(status, clientTs, entryId, clientTs),
  ]

  // §6.6: "Component made → in_stock, expires_at = now + keeps_days."
  // Marking a batch-prep entry cooked IS "the component was made." Plain
  // meals marked cooked are deliberately NOT wired to decrement pantry
  // quantities here — §6.6's own phrasing ("non-staple ingredients
  // decrement toward out_of_stock") assumes a quantity-on-hand model this
  // schema doesn't have (pantry_state.status is a 3-value enum, not a
  // count); building that model is out of Phase 2A's named scope.
  if (status === 'cooked') {
    const recipe = await db
      .prepare(
        `SELECT r.id AS recipe_id, r.is_component, r.keeps_days
           FROM meal_plan_entries e JOIN recipes r ON r.id = e.recipe_id WHERE e.id = ?;`,
      )
      .bind(entryId)
      .first<{ recipe_id: number; is_component: number; keeps_days: number | null }>()
    if (recipe?.is_component === 1) {
      statements.push(
        db
          .prepare(
            `UPDATE component_stock SET in_stock = 1, made_at = ?,
                    expires_at = CASE WHEN ? IS NOT NULL THEN date(?, '+' || ? || ' days') ELSE NULL END
              WHERE recipe_id = ?;`,
          )
          .bind(clientTs, recipe.keeps_days, clientTs, recipe.keeps_days, recipe.recipe_id),
      )
    }
  }

  return statements
}

// ── grocery.* ───────────────────────────────────────────────────────────

const grocerySetStatus: Handler = async (db, payload, clientTs) => {
  const { itemId, status, skipReason = null, substitutedIngredientId = null, resolvedBy = null } = payload as {
    itemId: number; status: string; skipReason?: string | null; substitutedIngredientId?: number | null; resolvedBy?: number | null
  }
  const isSubstituting = status === 'skipped' && skipReason === 'substituting'
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE grocery_items SET status = ?, skip_reason = ?, substituted_ingredient_id = ?, resolved_at = ?, resolved_by = ?, updated_at = ?
          WHERE id = ? AND updated_at <= ?;`,
      )
      .bind(
        status,
        status === 'skipped' ? skipReason : null,
        isSubstituting ? substitutedIngredientId : null,
        status === 'needed' ? null : clientTs,
        status === 'needed' ? null : resolvedBy,
        clientTs,
        itemId,
        clientTs,
      ),
  ]

  const item = await db.prepare(`SELECT ingredient_id FROM grocery_items WHERE id = ?;`).bind(itemId).first<{ ingredient_id: number | null }>()
  const ingredientId = item?.ingredient_id ?? null

  // §6.5.2's pantry-effect table: bought, and skip-have-it (a stale-audit
  // correction), both mean "this is actually in stock now."
  if (ingredientId !== null && (status === 'bought' || (status === 'skipped' && skipReason === 'have_it'))) {
    statements.push(
      db.prepare(`UPDATE pantry_state SET status = 'in_stock', last_purchased_at = ? WHERE ingredient_id = ?;`).bind(clientTs, ingredientId),
    )
  }

  // §6.5.2: "logs the swap to strengthen substitutes[] over time" — the
  // real mechanism that starts filling ingredients.substitutes[] (empty
  // for all 389 today, R12), independent of §9.2 ever running. Recorded
  // symmetrically on both ingredients, per the PRD's own "Red Onion ⇄
  // White Onion" example.
  if (isSubstituting && ingredientId !== null && substitutedIngredientId !== null) {
    const [orig, sub] = await Promise.all([
      db.prepare(`SELECT substitutes FROM ingredients WHERE id = ?;`).bind(ingredientId).first<{ substitutes: string }>(),
      db.prepare(`SELECT substitutes FROM ingredients WHERE id = ?;`).bind(substitutedIngredientId).first<{ substitutes: string }>(),
    ])
    if (orig && sub) {
      const origList = addSubstitute(JSON.parse(orig.substitutes), substitutedIngredientId)
      const subList = addSubstitute(JSON.parse(sub.substitutes), ingredientId)
      statements.push(
        db.prepare(`UPDATE ingredients SET substitutes = ? WHERE id = ?;`).bind(JSON.stringify(origList), ingredientId),
        db.prepare(`UPDATE ingredients SET substitutes = ? WHERE id = ?;`).bind(JSON.stringify(subList), substitutedIngredientId),
      )
    }
  }

  return statements
}

const groceryAddManual: Handler = async (db, payload, clientTs) => {
  const { ingredientId = null, displayName = null, amountTotal = null, unit = null } = payload as {
    listId?: number | null; ingredientId?: number | null; displayName?: string | null; amountTotal?: number | null; unit?: string | null
  }
  // Omitted listId resolves to the current week's active list — mirrors
  // planAddEntry's planId resolution, for the same reason (§6.9's quick
  // add shouldn't need to know a list id to use).
  const listId =
    (payload.listId as number | null | undefined) ??
    (await getOrCreateActiveList(db, (await getOrCreateCurrentPlan(db)).id)).id
  let store = (payload.store as string | null | undefined) ?? null
  let aisle = (payload.aisle as string | null | undefined) ?? null

  if (ingredientId !== null && (store === null || aisle === null)) {
    const meta = await db
      .prepare(`SELECT default_store, grocery_location FROM ingredients WHERE id = ?;`)
      .bind(ingredientId)
      .first<{ default_store: string | null; grocery_location: string }>()
    if (meta) {
      store = store ?? resolveStore(meta.default_store)
      aisle = aisle ?? resolveAisle(JSON.parse(meta.grocery_location))
    }
  }

  return [
    db
      .prepare(
        `INSERT INTO grocery_items (list_id, ingredient_id, display_name, amount_total, unit, source, store, aisle, status, updated_at)
         VALUES (?, ?, ?, ?, ?, 'manual', ?, ?, 'needed', ?);`,
      )
      .bind(listId, ingredientId, displayName, amountTotal, unit, store ?? 'Other', aisle ?? 'Other', clientTs),
  ]
}

const grocerySetAmount: Handler = async (db, payload, clientTs) => {
  const { itemId, amountTotal = null, unit = null } = payload as { itemId: number; amountTotal?: number | null; unit?: string | null }
  return [
    db
      .prepare(`UPDATE grocery_items SET amount_total = ?, unit = ?, updated_at = ? WHERE id = ? AND updated_at <= ?;`)
      .bind(amountTotal, unit, clientTs, itemId, clientTs),
  ]
}

const groceryCompleteTrip: Handler = async (db, payload, clientTs) => {
  const { listId } = payload as { listId: number }
  // No separate "On Hand" flag to sweep clear (§6.6) — the new schema
  // never carried that transient Notion-only concept forward at all
  // (see docs/PRD.md §6.5.2); pantry_state.status already changes live,
  // per action, via grocerySetStatus above. Completing the trip is just
  // closing out the list.
  return [db.prepare(`UPDATE grocery_lists SET completed_at = ? WHERE id = ?;`).bind(clientTs, listId)]
}

// ── pantry.* ────────────────────────────────────────────────────────────

const pantrySetStatus: Handler = async (db, payload, clientTs) => {
  const { ingredientId, status, manualOverride } = payload as { ingredientId: number; status: string; manualOverride?: boolean }
  if (manualOverride === undefined) {
    return [db.prepare(`UPDATE pantry_state SET status = ?, last_audited_at = ? WHERE ingredient_id = ?;`).bind(status, clientTs, ingredientId)]
  }
  return [
    db
      .prepare(`UPDATE pantry_state SET status = ?, manual_override = ?, last_audited_at = ? WHERE ingredient_id = ?;`)
      .bind(status, manualOverride ? 1 : 0, clientTs, ingredientId),
  ]
}

// ── dispatch ────────────────────────────────────────────────────────────

const HANDLERS: Record<string, Handler> = {
  'plan.add_entry': planAddEntry,
  'plan.move_entry': planMoveEntry,
  'plan.remove_entry': planRemoveEntry,
  'plan.set_status': planSetStatus,
  'grocery.set_status': grocerySetStatus,
  'grocery.add_manual': groceryAddManual,
  'grocery.set_amount': grocerySetAmount,
  'grocery.complete_trip': groceryCompleteTrip,
  'pantry.set_status': pantrySetStatus,
}

function isDuplicateOpError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return message.includes('UNIQUE constraint failed') && message.includes('sync_ops')
}

interface OpResult {
  opId: string
  applied: boolean
  error?: string
}

export async function applyOps(db: D1Database, ops: OpRequest[]): Promise<Response> {
  const results: OpResult[] = []

  for (const op of ops) {
    const handler = HANDLERS[op.type]
    if (!handler) {
      results.push({ opId: op.opId, applied: false, error: `Unknown op type: ${op.type}` })
      continue
    }

    const already = await db.prepare(`SELECT 1 FROM sync_ops WHERE op_id = ?;`).bind(op.opId).first()
    if (already) {
      results.push({ opId: op.opId, applied: true })
      continue
    }

    try {
      const effectStatements = await handler(db, op.payload, op.clientTs)
      const sentinel = db
        .prepare(`INSERT INTO sync_ops (op_id, type, applied_at) VALUES (?, ?, ?);`)
        .bind(op.opId, op.type, new Date().toISOString())
      await db.batch([sentinel, ...effectStatements])
      results.push({ opId: op.opId, applied: true })
    } catch (err) {
      if (isDuplicateOpError(err)) {
        // Lost the race against a concurrent delivery of the same op —
        // this IS the idempotency guarantee, not a failure.
        results.push({ opId: op.opId, applied: true })
      } else {
        results.push({ opId: op.opId, applied: false, error: err instanceof Error ? err.message : String(err) })
      }
    }
  }

  return Response.json({ results })
}
