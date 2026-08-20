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
 * `pantry_state` gained its `updated_at` column in migration 0004, so as of
 * Phase 3 every mutating write in this file — including the pantry writes
 * that happen as a SIDE EFFECT of a grocery action (§6.5.2's bought /
 * skip-have-it) — carries the same LWW guard as everything else. That
 * matters more than 0003's original reasoning allowed for: `grocery.
 * set_status` is an offline-queued op, so two phones shopping offline could
 * previously land pantry writes in arrival order rather than timestamp
 * order, and the older one would win.
 */
import { addSubstitute } from '../grocery/substitutes'
import { resolveAisle, resolveStore } from '../grocery/routing'
import { getOrCreateActiveList, getOrCreateCurrentPlan } from '../grocery/plan-lookup'
import { PROMOTION_COOK_COUNT } from '../pick/breakfast'
import {
  buildRecipeCreateStatements,
  buildRecipeCloneStatements,
  buildRecipeUpdateStatements,
  buildRecipeReplaceIngredientsStatements,
  buildRecipeReplaceStepsStatements,
  buildRecipeReplaceComponentsStatements,
  type RecipeCreatePayload,
  type RecipeClonePayload,
  type RecipeUpdatePayload,
  type RecipeReplaceIngredientsPayload,
  type RecipeReplaceStepsPayload,
  type RecipeReplaceComponentsPayload,
} from '../import/create-recipe'
import {
  buildLinkTextStatements,
  buildUnlinkTextStatements,
  buildNeverPurchaseTextStatements,
  type LinkTextPayload,
  type UnlinkTextPayload,
  type NeverPurchaseTextPayload,
} from '../ingredients/text-rules'
import { buildIngredientMergeStatements, type IngredientMergePayload } from '../ingredients/merge'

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
    // §6.4's staleness weight ("favors meals you haven't cooked lately")
    // reads `last_planned_at`. Phase 2A never wrote it, so it was NULL for
    // all 232 recipes and the term contributed nothing to any ranking.
    // Guarded so a replayed offline op can't move the timestamp backwards.
    db
      .prepare(`UPDATE recipes SET last_planned_at = ? WHERE id = ? AND (last_planned_at IS NULL OR last_planned_at <= ?);`)
      .bind(clientTs, recipeId, clientTs),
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
  // Marking a batch-prep entry cooked IS "the component was made."
  //
  // Plain meals marked cooked are still deliberately NOT wired to decrement
  // pantry state — §6.6's "non-staple ingredients decrement toward
  // out_of_stock" assumes a quantity-on-hand model this schema doesn't have
  // (pantry_state.status is a 3-value enum, not a count). Phase 3 revisited
  // this and confirmed leaving it unwired, rather than either faking a
  // quantity model or stepping the enum down on every cook; the pantry
  // still self-repairs from shopping (§6.5.2), which is where the household
  // actually has ground truth. See docs/PROGRESS.md's Phase 3 section.
  if (status === 'cooked') {
    const recipe = await db
      .prepare(
        `SELECT r.id AS recipe_id, r.is_component, r.keeps_days, r.meal_type, r.times_cooked
           FROM meal_plan_entries e JOIN recipes r ON r.id = e.recipe_id WHERE e.id = ?;`,
      )
      .bind(entryId)
      .first<{ recipe_id: number; is_component: number; keeps_days: number | null; meal_type: string | null; times_cooked: number }>()

    if (recipe) {
      // §6.2's "most cooked" sort and §6.4.1's promotion rule both read
      // this; like last_planned_at, Phase 2A never wrote it.
      statements.push(db.prepare(`UPDATE recipes SET times_cooked = times_cooked + 1 WHERE id = ?;`).bind(recipe.recipe_id))
    }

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

    // §6.4.1: "a suggestion accepted and cooked twice auto-joins the
    // standing rotation. The rotation grows by use, not by administration."
    // Checked here rather than in a background job so the promotion happens
    // at the moment the evidence arrives. `times_cooked` is read pre-
    // increment, hence the + 1.
    if (recipe && recipe.is_component === 0 && recipe.meal_type === 'Breakfast' && recipe.times_cooked + 1 >= PROMOTION_COOK_COUNT) {
      const accepted = await db
        .prepare(`SELECT 1 FROM breakfast_suggestions WHERE recipe_id = ? AND outcome = 'accepted' LIMIT 1;`)
        .bind(recipe.recipe_id)
        .first()
      if (accepted) {
        statements.push(
          db
            .prepare(
              `INSERT OR IGNORE INTO breakfast_rotation (recipe_id, position, auto_joined, added_at)
               VALUES (?, (SELECT COALESCE(MAX(position), -1) + 1 FROM breakfast_rotation), 1, ?);`,
            )
            .bind(recipe.recipe_id, clientTs),
        )
      }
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
      db
        .prepare(
          `UPDATE pantry_state SET status = 'in_stock', last_purchased_at = ?, updated_at = ?
            WHERE ingredient_id = ? AND updated_at <= ?;`,
        )
        .bind(clientTs, clientTs, ingredientId, clientTs),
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
    return [
      db
        .prepare(
          `UPDATE pantry_state SET status = ?, last_audited_at = ?, updated_at = ? WHERE ingredient_id = ? AND updated_at <= ?;`,
        )
        .bind(status, clientTs, clientTs, ingredientId, clientTs),
    ]
  }
  return [
    db
      .prepare(
        `UPDATE pantry_state SET status = ?, manual_override = ?, last_audited_at = ?, updated_at = ?
          WHERE ingredient_id = ? AND updated_at <= ?;`,
      )
      .bind(status, manualOverride ? 1 : 0, clientTs, clientTs, ingredientId, clientTs),
  ]
}

/**
 * §6.6's "one-tap, category-by-category sweep, not a 389-row table" —
 * the whole point is that auditing a category is ONE action, so it is one
 * op with one `op_id`, not N queued writes that can partially land.
 */
const pantryBulkSetStatus: Handler = async (db, payload, clientTs) => {
  const { ingredientIds, status } = payload as { ingredientIds: number[]; status: string }
  if (!Array.isArray(ingredientIds) || ingredientIds.length === 0) return []
  const placeholders = ingredientIds.map(() => '?').join(', ')
  return [
    db
      .prepare(
        `UPDATE pantry_state SET status = ?, last_audited_at = ?, updated_at = ?
          WHERE ingredient_id IN (${placeholders}) AND updated_at <= ?;`,
      )
      .bind(status, clientTs, clientTs, ...ingredientIds, clientTs),
  ]
}

// ── breakfast.* / rotation.* (§6.4.1) ───────────────────────────────────

/**
 * Accepting the nudge does two things at once: records the outcome (which
 * feeds both the "never twice in a row" rule and the promotion rule) and
 * puts the meal in the week. The plan entry itself is a normal
 * `plan.add_entry`, sent by the client alongside this op — this handler
 * deliberately does not add it, so there is exactly one code path that
 * creates plan entries.
 */
const breakfastResolveSuggestion: Handler = async (db, payload, clientTs) => {
  const { recipeId, outcome } = payload as { recipeId: number; outcome: 'accepted' | 'dismissed' }
  return [
    db
      .prepare(
        `UPDATE breakfast_suggestions SET outcome = ?
          WHERE id = (SELECT id FROM breakfast_suggestions WHERE recipe_id = ? AND outcome IS NULL ORDER BY suggested_at DESC LIMIT 1);`,
      )
      .bind(outcome, recipeId),
    // If the suggestion was never recorded server-side (the client can
    // surface one from a cached pick response), record it now so the
    // cadence and the promotion rule still see it. INSERT-then-UPDATE order
    // within a batch would double-write, so this only fires when the UPDATE
    // above found nothing to touch.
    db
      .prepare(
        `INSERT INTO breakfast_suggestions (recipe_id, suggested_at, outcome)
         SELECT ?, ?, ?
          WHERE NOT EXISTS (SELECT 1 FROM breakfast_suggestions WHERE recipe_id = ? AND outcome = ?);`,
      )
      .bind(recipeId, clientTs, outcome, recipeId, outcome),
  ]
}

const rotationAdd: Handler = async (db, payload, clientTs) => {
  const { recipeId } = payload as { recipeId: number }
  return [
    db
      .prepare(
        `INSERT OR IGNORE INTO breakfast_rotation (recipe_id, position, auto_joined, added_at)
         VALUES (?, (SELECT COALESCE(MAX(position), -1) + 1 FROM breakfast_rotation), 0, ?);`,
      )
      .bind(recipeId, clientTs),
  ]
}

const rotationRemove: Handler = async (db, payload) => {
  const { recipeId } = payload as { recipeId: number }
  return [db.prepare(`DELETE FROM breakfast_rotation WHERE recipe_id = ?;`).bind(recipeId)]
}

const rotationReorder: Handler = async (db, payload) => {
  const { recipeIds } = payload as { recipeIds: number[] }
  if (!Array.isArray(recipeIds)) return []
  return recipeIds.map((recipeId, index) =>
    db.prepare(`UPDATE breakfast_rotation SET position = ? WHERE recipe_id = ?;`).bind(index, recipeId),
  )
}

// ── settings.* ──────────────────────────────────────────────────────────

/**
 * §6.4.1's required off switch ("if it becomes noise, it dies") and the
 * staple-overdue hint toggle. Values are stored as text — there are two
 * boolean keys today and no reason to invent a typed settings layer for it.
 */
const settingsSet: Handler = async (db, payload, clientTs) => {
  const { key, value } = payload as { key: string; value: string }
  const ALLOWED = ['breakfast_nudge_enabled', 'staple_overdue_hint_enabled']
  if (!ALLOWED.includes(key)) throw new Error(`Unknown setting: ${key}`)
  return [
    db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
          WHERE app_settings.updated_at <= excluded.updated_at;`,
      )
      .bind(key, String(value), clientTs),
  ]
}

// ── recipe.* (§6.8, import & cloning) ──────────────────────────────────
//
// All three delegate to workers/api/src/import/create-recipe.ts's pure
// statement builders — this file's job is only to unwrap the op's untyped
// payload and hand it off. Those builders are what resolves the
// id-before-it-exists problem via the slug/name subquery pattern documented
// in that file's header; nothing about it is special-cased here.

const recipeCreate: Handler = async (db, payload) => {
  return buildRecipeCreateStatements(db, payload as unknown as RecipeCreatePayload)
}

const recipeClone: Handler = async (db, payload) => {
  return buildRecipeCloneStatements(db, payload as unknown as RecipeClonePayload)
}

const recipeUpdate: Handler = async (db, payload, clientTs) => {
  return buildRecipeUpdateStatements(db, payload as unknown as RecipeUpdatePayload, clientTs)
}

// In-app recipe editing's other half (see create-recipe.ts's "recipe.replace_*"
// section header for why these are full-list replaces, not COALESCE updates).
const recipeReplaceIngredients: Handler = async (db, payload) => {
  return buildRecipeReplaceIngredientsStatements(db, payload as unknown as RecipeReplaceIngredientsPayload)
}

const recipeReplaceSteps: Handler = async (db, payload) => {
  return buildRecipeReplaceStepsStatements(db, payload as unknown as RecipeReplaceStepsPayload)
}

const recipeReplaceComponents: Handler = async (db, payload) => {
  return buildRecipeReplaceComponentsStatements(db, payload as unknown as RecipeReplaceComponentsPayload)
}

/**
 * §6.3/§9.5: "any photo can be promoted to hero."
 *
 * The photo UPLOAD is not an op (image bytes don't belong in the offline
 * outbox — see routes/photos.ts), but this is: it's a small, conflict-prone
 * metadata change, which is exactly what the op log exists for. Two phones
 * promoting different photos is a real possibility and last-write-wins is the
 * right answer.
 *
 * Both statements are scoped to the recipe that actually owns the image, so a
 * payload naming an image from another recipe clears nothing and promotes
 * nothing rather than corrupting a second recipe's hero.
 */
const recipeSetHeroImage: Handler = async (db, payload) => {
  const { imageId } = payload as { imageId: number }
  if (!Number.isFinite(imageId)) throw new Error('imageId is required')
  return [
    db
      .prepare(`UPDATE images SET is_hero = 0 WHERE recipe_id = (SELECT recipe_id FROM images WHERE id = ?);`)
      .bind(imageId),
    db.prepare(`UPDATE images SET is_hero = 1 WHERE id = ?;`).bind(imageId),
  ]
}

/**
 * §6.8 follow-up (Phase 6, Fix B). The user was asked explicitly about the
 * delete model and chose **hard delete with confirm**, knowingly
 * overriding CLAUDE.md's "every destructive action is undoable" — recipes
 * created only for testing (an "Untitled recipe", a draft Chicken Tikka
 * Masala) had no way to leave the library at all. Do NOT "fix" this back
 * to a soft-delete/tombstone without asking the user again; this was a
 * deliberate, informed choice, not an oversight.
 *
 * Every table that references `recipes(id)` is enumerated below and
 * cleaned up EXPLICITLY, rather than leaning on the schema's `ON DELETE
 * CASCADE` declarations (recipe_ingredients, recipe_steps,
 * recipe_components.recipe_id, images, breakfast_rotation,
 * breakfast_suggestions all have one). This codebase doesn't otherwise
 * depend on cross-connection FK enforcement — 0002/0003 only ever toggle
 * `PRAGMA foreign_keys` around a same-migration table rebuild, never as a
 * standing assumption an application write can lean on — and an explicit
 * delete is directly testable the way an implicit cascade isn't.
 *
 * `recipe_components.component_recipe_id` has NO cascade in the schema at
 * all (a recipe used as someone else's Requires-component link must not
 * silently disappear out from under that other recipe) — deleted
 * explicitly here too, in both directions, per this op's own explicit
 * "delete everywhere" semantics.
 *
 * `recipes.parent_recipe_id` is deliberately NOT cascaded: deleting a
 * parent must not take its clones down with it (§6.8's lineage). Children
 * are re-parented to NULL instead — the UPDATE runs before the DELETE, so
 * no child row is ever left pointing at an id that no longer exists.
 *
 * `grocery_item_sources.recipe_id` references `recipes(id)` with no
 * cascade — cleaned up here so deleting a recipe doesn't leave a dangling
 * source row behind (the same orphaned-FK-reference class of bug
 * documented in docs/PROGRESS.md for this table, avoided the same way:
 * explicit cleanup, not an assumption about cascade). `grocery_items`
 * itself has no column referencing `recipes` or `meal_plan_entries` at all
 * (checked against migrations 0001/0003), so it needs no cleanup of its
 * own — only the source rows that cite the deleted recipe.
 *
 * R2 image objects are NOT deleted here. This file only ever touches D1,
 * and the op log has no R2 binding — the `images` ROWS are gone below, but
 * their R2 objects are orphaned. Accepted for now; not pretending
 * otherwise (see workers/api/src/routes/photos.ts for the R2 write path
 * this op has no access to).
 */
const recipeDelete: Handler = async (db, payload) => {
  const { recipeId } = payload as { recipeId: number }
  if (!Number.isFinite(recipeId)) throw new Error('recipeId is required')
  return [
    db.prepare(`DELETE FROM recipe_ingredients WHERE recipe_id = ?;`).bind(recipeId),
    db.prepare(`DELETE FROM recipe_steps WHERE recipe_id = ?;`).bind(recipeId),
    db.prepare(`DELETE FROM recipe_components WHERE recipe_id = ? OR component_recipe_id = ?;`).bind(recipeId, recipeId),
    db.prepare(`DELETE FROM component_stock WHERE recipe_id = ?;`).bind(recipeId),
    db.prepare(`DELETE FROM images WHERE recipe_id = ?;`).bind(recipeId),
    db.prepare(`DELETE FROM meal_plan_entries WHERE recipe_id = ?;`).bind(recipeId),
    db.prepare(`DELETE FROM grocery_item_sources WHERE recipe_id = ?;`).bind(recipeId),
    db.prepare(`DELETE FROM breakfast_rotation WHERE recipe_id = ?;`).bind(recipeId),
    db.prepare(`DELETE FROM breakfast_suggestions WHERE recipe_id = ?;`).bind(recipeId),
    // Children re-parented to NULL before the recipe itself is deleted —
    // must run first, or a clone would (briefly, and if FK enforcement is
    // ever on) point at an id that's already gone.
    db.prepare(`UPDATE recipes SET parent_recipe_id = NULL WHERE parent_recipe_id = ?;`).bind(recipeId),
    db.prepare(`DELETE FROM recipes WHERE id = ?;`).bind(recipeId),
  ]
}

// ── ingredient.* (§6.9b, Phase 8 cleanup) ──────────────────────────────
//
// The first four delegate to workers/api/src/ingredients/text-rules.ts and
// ingredients/merge.ts's pure statement builders, exactly like recipeCreate/
// recipeClone/recipeUpdate above delegate to import/create-recipe.ts — this
// file's job is only to unwrap the op's untyped payload and hand it off. See
// those files' headers for the actual cleanup reasoning; nothing about it is
// repeated here.

const ingredientLinkText: Handler = async (db, payload, clientTs) => {
  return buildLinkTextStatements(db, payload as unknown as LinkTextPayload, clientTs)
}

const ingredientUnlinkText: Handler = async (db, payload, clientTs) => {
  return buildUnlinkTextStatements(db, payload as unknown as UnlinkTextPayload, clientTs)
}

const textSetNeverPurchase: Handler = async (db, payload, clientTs) => {
  return buildNeverPurchaseTextStatements(db, payload as unknown as NeverPurchaseTextPayload, clientTs)
}

const ingredientMerge: Handler = async (db, payload, clientTs) => {
  return buildIngredientMergeStatements(db, payload as unknown as IngredientMergePayload, clientTs)
}

/**
 * `never_purchase` (migration 0008(a)) is a shopping-list preference on a
 * REAL `ingredients` row — "we have a standing jar of this" / "we'll never
 * buy this" — and must touch `ingredients` alone. `household_rules` is D6
 * dietary-safety enforcement (no peanuts ever, pork lunch-only), read by
 * `pick/constraints.ts` as a hard filter. Agent A flagged this explicitly
 * while writing the migration: collapsing the two would mean flagging a
 * merely-disliked or already-stocked ingredient as never_purchase silently
 * made every recipe containing it unrecommendable, which nobody asking to
 * stop buying breadcrumbs would expect. This handler is the enforcement
 * point for that boundary at the write layer — it emits exactly one
 * statement, against exactly one table, and nothing here ever reads or
 * writes `household_rules`. See ops.test.ts's "writes ONLY ingredients" case,
 * which asserts this against the fake's actual table state.
 */
const ingredientSetNeverPurchase: Handler = async (db, payload, clientTs) => {
  const { ingredientId, neverPurchase } = payload as { ingredientId: number; neverPurchase: boolean }
  return [
    db
      .prepare(`UPDATE ingredients SET never_purchase = ?, updated_at = ? WHERE id = ? AND updated_at <= ?;`)
      .bind(neverPurchase ? 1 : 0, clientTs, ingredientId, clientTs),
  ]
}

/** Exhaustive per migration 0001's `default_store` CHECK — see that constraint before touching this list. */
const ALLOWED_STORES = ['Food Lion', 'GMart', 'Aldi', 'Compare Foods', "Sam's Club", 'Online'] as const

/**
 * §6.9's ingredient detail popup, the store/aisle edit fields. Both are
 * plain preference edits — never gated on LWW conflict-worthiness beyond the
 * usual `updated_at` guard.
 *
 * `defaultStore` is validated here, against the schema's exact enumerated
 * set, rather than let a typo hit the column's CHECK constraint: the same
 * failure mode `import/create-recipe.ts`'s `resolveDisplayText` docblock
 * describes for `recipe_ingredients` — a CHECK violation rolls back the
 * WHOLE batch (this op's own sync_ops sentinel included) and surfaces as an
 * opaque SQL error instead of a message that names the bad field. Rejecting
 * it here turns that into a clear, catchable Error instead.
 *
 * `groceryLocation` is validated as an array of strings before being stored
 * as JSON text — the column only enforces `json_valid`, which a bare string
 * or a number would still satisfy while silently breaking every downstream
 * `JSON.parse(...) as string[]` reader (grocery/routing.ts's `resolveAisle`
 * among them).
 *
 * Not written here, and not missing: `is_specialty` is a GENERATED VIRTUAL
 * column (migration 0001) derived from `default_store` — `IN ('GMart',
 * 'Compare Foods')`. Editing the store alone automatically moves the
 * ingredient in and out of "specialty trip" grouping with no extra write.
 * Worth saying explicitly, because a diff that touches `default_store` but
 * never touches `is_specialty` looks like a missed update otherwise.
 */
const ingredientUpdate: Handler = async (db, payload, clientTs) => {
  const { ingredientId, defaultStore = null, groceryLocation } = payload as {
    ingredientId: number; defaultStore?: string | null; groceryLocation: unknown
  }

  if (defaultStore !== null && !ALLOWED_STORES.includes(defaultStore as (typeof ALLOWED_STORES)[number])) {
    throw new Error(`Invalid defaultStore "${defaultStore}" — must be one of ${ALLOWED_STORES.join(', ')}, or null.`)
  }
  if (!Array.isArray(groceryLocation) || groceryLocation.some((loc) => typeof loc !== 'string')) {
    throw new Error('groceryLocation must be an array of strings.')
  }

  return [
    db
      .prepare(`UPDATE ingredients SET default_store = ?, grocery_location = ?, updated_at = ? WHERE id = ? AND updated_at <= ?;`)
      .bind(defaultStore, JSON.stringify(groceryLocation), clientTs, ingredientId, clientTs),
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
  'pantry.bulk_set_status': pantryBulkSetStatus,
  'breakfast.resolve_suggestion': breakfastResolveSuggestion,
  'rotation.add': rotationAdd,
  'rotation.remove': rotationRemove,
  'rotation.reorder': rotationReorder,
  'settings.set': settingsSet,
  'recipe.create': recipeCreate,
  'recipe.clone': recipeClone,
  'recipe.update': recipeUpdate,
  'recipe.replace_ingredients': recipeReplaceIngredients,
  'recipe.replace_steps': recipeReplaceSteps,
  'recipe.replace_components': recipeReplaceComponents,
  'recipe.set_hero_image': recipeSetHeroImage,
  'recipe.delete': recipeDelete,
  'ingredient.link_text': ingredientLinkText,
  'ingredient.unlink_text': ingredientUnlinkText,
  'text.set_never_purchase': textSetNeverPurchase,
  'ingredient.merge': ingredientMerge,
  'ingredient.set_never_purchase': ingredientSetNeverPurchase,
  'ingredient.update': ingredientUpdate,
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
