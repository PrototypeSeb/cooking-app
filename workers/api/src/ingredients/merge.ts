/**
 * Statement builder for merging two REAL `ingredients` rows into one —
 * the "these are actually the same ingredient, recorded twice" cleanup,
 * distinct from `ingredients/text-rules.ts`'s "this unlinked TEXT means
 * that ingredient" cleanup. Phase 7's field report found the grocery
 * list's junk lines are overwhelmingly unlinked text (see migration
 * 0008's header), so this path is the minority case — but real duplicate
 * `ingredients` rows do exist, and merging one wrong is worse than most
 * bugs in this codebase: it can silently defeat D6 ("no peanuts, ever"),
 * corrupt the one 1:1 pantry table, or leave a dangling substitute
 * reference. Every step below exists because of one of those three,
 * called out inline as HAZARD 1/2/3.
 *
 * ## Structure, modeled on `routes/ops.ts`'s `recipeDelete`
 *
 * Same shape as that handler's doc comment and its "enumerate every
 * referencing table explicitly, then DELETE" structure: this codebase
 * doesn't lean on the schema's cross-table cascades as a standing
 * assumption an application write can rely on (0002/0003 only ever
 * toggle `PRAGMA foreign_keys` around a same-migration table rebuild),
 * and an explicit repoint of every table is directly testable the way an
 * implicit cascade isn't. `household_rules`, `recipe_ingredients`,
 * `grocery_items` (both of its ingredient-referencing columns),
 * `pantry_state`, `ingredients.substitutes`, `ingredients.aliases`, and
 * `ingredient_text_rules` are enumerated below — every table in the
 * schema that references `ingredients(id)`, confirmed by reading every
 * migration through 0008 before writing this.
 *
 * ## What is deliberately NOT carried over from the source
 *
 * The target keeps its OWN `never_purchase` flag — merging a never-buy
 * ingredient into one the household actually buys must not silently stop
 * them buying the survivor, and the reverse (a bought ingredient merged
 * into a never-buy one) must not silently start skipping it either. Both
 * directions are surprising, so neither is automatic; whoever merges gets
 * to flip it by hand afterward if that's really what they meant.
 *
 * The target also keeps its own `default_store`, `grocery_location`, and
 * `ingredient_type` — those are edited directly from the ingredient detail
 * popup this feature lives in, and silently overwriting them from a row
 * about to be deleted would be a surprise nobody asked for. If the
 * target's values are wrong, that's a separate, ordinary edit.
 *
 * ## Why none of these writes carries the usual LWW guard
 *
 * Every other mutating statement in this codebase ends `AND updated_at <=
 * ?clientTs` (§8.4's per-item last-write-wins; see `routes/ops.ts`'s
 * header). The writes below deliberately do NOT, and that is a correctness
 * requirement rather than an oversight.
 *
 * A merge is one structural, all-or-nothing operation, not a set of
 * independent field edits — and step 9's `DELETE` cannot be LWW-guarded at
 * all, because there is no "older value" to lose a race to. Guarding only
 * the companion writes therefore doesn't make the merge safer; it makes it
 * *partial*. Concretely, and this is the exact failure that was caught in
 * review rather than hypothesised: if the target's `updated_at` is newer
 * than this op's `clientTs` — entirely ordinary for a merge queued offline
 * that arrives after a store edit made from the ingredient popup — then a
 * guarded step 1 silently no-ops while the unguarded step 9 still deletes
 * the source. The source's allergens would vanish with it, which is
 * precisely the D6 "no peanuts, ever" hole HAZARD 1 exists to prevent,
 * reintroduced through the guard meant to be a safety feature.
 *
 * So these writes take the op's arrival order as authoritative. They still
 * SET `updated_at = clientTs`, so every ordinary field edit that follows
 * keeps comparing against a real timestamp. The protection against an
 * unwanted merge is the two-step confirm in the UI, not a timestamp
 * comparison — a merge is never something two phones race to perform
 * concurrently, unlike checking an item off a grocery list.
 *
 * ## The hard delete
 *
 * Step 9 is a genuine `DELETE FROM ingredients`, no tombstone, no undo
 * ledger. Sebastian was asked directly during this phase's scoping and
 * chose a plain confirm dialog backed by a hard delete, the same informed
 * override CLAUDE.md's "every destructive action is undoable" already
 * has on record for `recipe.delete` (Phase 6, `routes/ops.ts`). Do not
 * "fix" this back to soft-delete without asking him again.
 */
import { addAliasTo } from './text-rules'

export interface IngredientMergePayload {
  sourceId: number
  targetId: number
}

interface IngredientRow {
  id: number
  name: string
  aliases: string
  contains_allergens: string
  kcal_per_100g?: number | null
  protein_g_per_100g?: number | null
  carbs_g_per_100g?: number | null
  fat_g_per_100g?: number | null
  fiber_g_per_100g?: number | null
  nutrition_source?: string | null
  nutrition_fdc_id?: number | null
  nutrition_updated_at?: string | null
}

interface HouseholdRuleRow {
  id: number
  ingredient_id: number
  rule_type: string
  scope: string | null
}

interface PantryStateRow {
  ingredient_id: number
  last_purchased_at: string | null
}

interface SubstitutesRow {
  id: number
  substitutes: string
}

function sameRuleKey(a: HouseholdRuleRow, b: HouseholdRuleRow): boolean {
  return a.rule_type === b.rule_type && a.scope === b.scope
}

/** Plain lexicographic compare works because every timestamp in this system is ISO 8601. */
function laterTimestamp(a: string | null, b: string | null): string | null {
  if (a === null) return b
  if (b === null) return a
  return a >= b ? a : b
}

/**
 * Builds the full ordered statement list for `routes/ops.ts` to run inside
 * its own `db.batch()`. Reads happen up front — a D1 batch can't interleave
 * reads between writes — then every write is emitted in the order this
 * file's header enumerates.
 */
export async function buildIngredientMergeStatements(
  db: D1Database,
  payload: IngredientMergePayload,
  clientTs: string,
): Promise<D1PreparedStatement[]> {
  if (!Number.isFinite(payload.sourceId) || !Number.isFinite(payload.targetId)) {
    throw new Error('sourceId and targetId are required')
  }
  if (payload.sourceId === payload.targetId) {
    throw new Error(`Cannot merge ingredient ${payload.sourceId} into itself`)
  }
  const { sourceId, targetId } = payload

  const { results: ingredientPair } = await db
    .prepare(`SELECT id, name, aliases, contains_allergens,
              kcal_per_100g, protein_g_per_100g, carbs_g_per_100g, fat_g_per_100g, fiber_g_per_100g,
              nutrition_source, nutrition_fdc_id, nutrition_updated_at
         FROM ingredients WHERE id IN (?, ?);`)
    .bind(sourceId, targetId)
    .all<IngredientRow>()
  const source = ingredientPair.find((r) => r.id === sourceId)
  const target = ingredientPair.find((r) => r.id === targetId)
  if (!source) throw new Error(`Source ingredient ${sourceId} does not exist`)
  if (!target) throw new Error(`Target ingredient ${targetId} does not exist`)

  const statements: D1PreparedStatement[] = []

  // ── 1. Allergen union — HAZARD 1, D6 hard-rule safety ──────────────────
  // A naive merge that let the source's allergen tags silently vanish could
  // defeat "no peanuts, ever" (CLAUDE.md): if the source carried
  // `contains_allergens: ["peanuts"]` and only the target's (empty) array
  // survived, migration 0004's scope-matched `never_recommend` rule would
  // stop firing for the merged ingredient, with nothing anywhere flagging
  // that a protection just silently disappeared. Union, not overwrite.
  const mergedAllergens = Array.from(
    new Set([...(JSON.parse(target.contains_allergens) as string[]), ...(JSON.parse(source.contains_allergens) as string[])]),
  )
  statements.push(
    db.prepare(`UPDATE ingredients SET contains_allergens = ?, updated_at = ? WHERE id = ?;`).bind(JSON.stringify(mergedAllergens), clientTs, targetId),
  )

  // ── 1b. Nutrition columns — target value wins, source fills target NULLs ─
  const mergedKcal = target.kcal_per_100g ?? source.kcal_per_100g ?? null
  const mergedProtein = target.protein_g_per_100g ?? source.protein_g_per_100g ?? null
  const mergedCarbs = target.carbs_g_per_100g ?? source.carbs_g_per_100g ?? null
  const mergedFat = target.fat_g_per_100g ?? source.fat_g_per_100g ?? null
  const mergedFiber = target.fiber_g_per_100g ?? source.fiber_g_per_100g ?? null

  const targetHasAny = [
    target.kcal_per_100g,
    target.protein_g_per_100g,
    target.carbs_g_per_100g,
    target.fat_g_per_100g,
    target.fiber_g_per_100g,
  ].some((v) => v !== null && v !== undefined)

  const sourceFilledAny =
    (target.kcal_per_100g == null && source.kcal_per_100g != null) ||
    (target.protein_g_per_100g == null && source.protein_g_per_100g != null) ||
    (target.carbs_g_per_100g == null && source.carbs_g_per_100g != null) ||
    (target.fat_g_per_100g == null && source.fat_g_per_100g != null) ||
    (target.fiber_g_per_100g == null && source.fiber_g_per_100g != null)

  const mergedSource = targetHasAny
    ? (target.nutrition_source ?? (sourceFilledAny ? source.nutrition_source : null))
    : (source.nutrition_source ?? null)
  const mergedFdcId = targetHasAny
    ? (target.nutrition_fdc_id ?? (sourceFilledAny ? source.nutrition_fdc_id : null))
    : (source.nutrition_fdc_id ?? null)
  const mergedNutritionUpdatedAt = targetHasAny
    ? (target.nutrition_updated_at ?? (sourceFilledAny ? source.nutrition_updated_at : null))
    : (source.nutrition_updated_at ?? null)

  const nutritionChanged =
    mergedKcal !== (target.kcal_per_100g ?? null) ||
    mergedProtein !== (target.protein_g_per_100g ?? null) ||
    mergedCarbs !== (target.carbs_g_per_100g ?? null) ||
    mergedFat !== (target.fat_g_per_100g ?? null) ||
    mergedFiber !== (target.fiber_g_per_100g ?? null) ||
    mergedSource !== (target.nutrition_source ?? null) ||
    mergedFdcId !== (target.nutrition_fdc_id ?? null)

  if (nutritionChanged) {
    statements.push(
      db
        .prepare(
          `UPDATE ingredients SET kcal_per_100g = ?, protein_g_per_100g = ?, carbs_g_per_100g = ?, fat_g_per_100g = ?, fiber_g_per_100g = ?, nutrition_source = ?, nutrition_fdc_id = ?, nutrition_updated_at = ?, updated_at = ? WHERE id = ?;`,
        )
        .bind(
          mergedKcal,
          mergedProtein,
          mergedCarbs,
          mergedFat,
          mergedFiber,
          mergedSource,
          mergedFdcId,
          mergedNutritionUpdatedAt,
          clientTs,
          targetId,
        ),
    )
  }

  // ── 2. household_rules — repoint without duplicating ────────────────────
  // A blanket `UPDATE household_rules SET ingredient_id = target WHERE
  // ingredient_id = source` would create a duplicate rule row whenever the
  // target already carries the same (rule_type, scope) — e.g. both are
  // separately tagged `solo_lunch_only` — which then double-fires
  // `soloLunchOnlyWarnings`/`violatesSoloLunchOnly` for no reason (they
  // dedupe by rule identity, not by (rule_type, scope), so two rows reads
  // as two warnings). Redundant source rules are dropped; only the
  // genuinely new ones are repointed.
  const { results: allRules } = await db
    .prepare(`SELECT id, ingredient_id, rule_type, scope FROM household_rules WHERE ingredient_id IN (?, ?);`)
    .bind(sourceId, targetId)
    .all<HouseholdRuleRow>()
  const sourceRuleRows = allRules.filter((r) => r.ingredient_id === sourceId)
  const targetRuleRows = allRules.filter((r) => r.ingredient_id === targetId)
  for (const rule of sourceRuleRows) {
    if (targetRuleRows.some((t) => sameRuleKey(t, rule))) {
      statements.push(db.prepare(`DELETE FROM household_rules WHERE id = ?;`).bind(rule.id))
    } else {
      statements.push(db.prepare(`UPDATE household_rules SET ingredient_id = ? WHERE id = ?;`).bind(targetId, rule.id))
    }
  }

  // ── 3. recipe_ingredients ────────────────────────────────────────────────
  // Amounts and units are untouched — that's what "merging preserves recipe
  // amounts" means. The recipe then displays the target's name because
  // `recipe-mappers.ts` already prefers the joined ingredient name over any
  // `display_text` on the row.
  statements.push(db.prepare(`UPDATE recipe_ingredients SET ingredient_id = ? WHERE ingredient_id = ?;`).bind(targetId, sourceId))

  // ── 4. grocery_items — both ingredient-referencing columns ──────────────
  // This can leave two rows for the same ingredient sitting in one list at
  // once (one that already pointed at the target, one just repointed from
  // the source). That is not a constraint violation — grocery_items has no
  // UNIQUE(list_id, ingredient_id), by 0001's own design, since mismatched
  // units on one ingredient are meant to render as separate lines. The next
  // rebuild's `reconcileGroceryItems` collapses true duplicates, and
  // `Grocery.tsx`'s same-name clustering already covers the interim display.
  statements.push(db.prepare(`UPDATE grocery_items SET ingredient_id = ? WHERE ingredient_id = ?;`).bind(targetId, sourceId))
  statements.push(
    db.prepare(`UPDATE grocery_items SET substituted_ingredient_id = ? WHERE substituted_ingredient_id = ?;`).bind(targetId, sourceId),
  )

  // ── 5. pantry_state — HAZARD 2, ingredient_id is the PRIMARY KEY ────────
  // A plain `UPDATE pantry_state SET ingredient_id = target WHERE
  // ingredient_id = source` fails outright the moment the target already
  // has a row — two rows both trying to become `ingredient_id = target`
  // collides with the PRIMARY KEY, and D1 batches are transactional, so
  // that single UPDATE would roll back the entire merge. The three cases
  // below are handled explicitly instead of trusting one UPDATE to cover
  // all of them.
  const { results: pantryRows } = await db
    .prepare(`SELECT ingredient_id, last_purchased_at FROM pantry_state WHERE ingredient_id IN (?, ?);`)
    .bind(sourceId, targetId)
    .all<PantryStateRow>()
  const sourcePantry = pantryRows.find((r) => r.ingredient_id === sourceId)
  const targetPantry = pantryRows.find((r) => r.ingredient_id === targetId)
  if (sourcePantry && !targetPantry) {
    // Only the source has stock info — it just moves to the target's id.
    statements.push(db.prepare(`UPDATE pantry_state SET ingredient_id = ? WHERE ingredient_id = ?;`).bind(targetId, sourceId))
  } else if (sourcePantry && targetPantry) {
    // Both exist: the target's row wins (its status/manual_override are
    // kept as-is), but `last_purchased_at` takes the LATER of the two —
    // that's a real fact about the household ("we last actually bought
    // this on whichever date is more recent"), not a coin-flip tiebreak
    // that arbitrarily picking either row's value would be.
    const later = laterTimestamp(sourcePantry.last_purchased_at, targetPantry.last_purchased_at)
    if (later !== targetPantry.last_purchased_at) {
      statements.push(db.prepare(`UPDATE pantry_state SET last_purchased_at = ? WHERE ingredient_id = ?;`).bind(later, targetId))
    }
    statements.push(db.prepare(`DELETE FROM pantry_state WHERE ingredient_id = ?;`).bind(sourceId))
  }
  // Neither exists: nothing to do.

  // ── 6. ingredients.substitutes — HAZARD 3, JSON array of ingredient ids ─
  // One query across the whole table (substitute lists are small and this
  // runs once per merge, not per row of some larger table). For every row
  // whose array contains `sourceId`, replace it with `targetId`, dedupe,
  // and strip any self-reference — an ingredient must never list itself,
  // which is exactly what would happen to the TARGET's own row if its
  // array already named the source (`[sourceId]` → naive replace →
  // `[targetId]` pointing at itself). Only rows that actually changed emit
  // a write.
  const { results: allSubs } = await db.prepare(`SELECT id, substitutes FROM ingredients;`).all<SubstitutesRow>()
  for (const row of allSubs) {
    const original = JSON.parse(row.substitutes) as number[]
    if (!original.includes(sourceId)) continue
    const replaced = original.map((id) => (id === sourceId ? targetId : id))
    const deduped = Array.from(new Set(replaced)).filter((id) => id !== row.id)
    if (JSON.stringify(deduped) === JSON.stringify(original)) continue
    statements.push(
      db.prepare(`UPDATE ingredients SET substitutes = ?, updated_at = ? WHERE id = ?;`).bind(JSON.stringify(deduped), clientTs, row.id),
    )
  }

  // ── 7. ingredients.aliases ────────────────────────────────────────────
  // The target gains the source's `name` and the source's own aliases,
  // deduped via the same `addAliasTo` the text-rule links use — so a future
  // import of the merged-away name (or any alias it carried) matches the
  // survivor instead of creating a new orphaned ingredient.
  let mergedAliases = JSON.parse(target.aliases) as string[]
  mergedAliases = addAliasTo(mergedAliases, source.name)
  for (const alias of JSON.parse(source.aliases) as string[]) mergedAliases = addAliasTo(mergedAliases, alias)
  statements.push(
    db.prepare(`UPDATE ingredients SET aliases = ?, updated_at = ? WHERE id = ?;`).bind(JSON.stringify(mergedAliases), clientTs, targetId),
  )

  // ── 8. ingredient_text_rules ─────────────────────────────────────────
  // Easy to miss: `ingredient_text_rules.ingredient_id` is a real FK to
  // `ingredients(id)`, and the source row is about to be deleted. Any
  // `link` rule still pointing at the source gets repointed to the target
  // so it keeps re-applying to future imports.
  statements.push(
    db
      .prepare(`UPDATE ingredient_text_rules SET ingredient_id = ?, updated_at = ? WHERE ingredient_id = ?;`)
      .bind(targetId, clientTs, sourceId),
  )

  // ── 8b. ingredient_unit_weights — repoint before cascade delete ────────
  statements.push(
    db
      .prepare(
        `INSERT OR IGNORE INTO ingredient_unit_weights (ingredient_id, unit, grams_per_unit, source, note, updated_at) SELECT ?, unit, grams_per_unit, source, note, updated_at FROM ingredient_unit_weights WHERE ingredient_id = ?;`,
      )
      .bind(targetId, sourceId),
  )

  // ── 9. DELETE FROM ingredients — the hard delete, see file header ──────
  statements.push(db.prepare(`DELETE FROM ingredients WHERE id = ?;`).bind(sourceId))

  return statements
}
