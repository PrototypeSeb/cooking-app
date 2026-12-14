/**
 * Statement builders for Session 9's ingredient-AUTHORING ops —
 * `ingredient.create`, `ingredient.create_from_text`, `ingredient.split_text`
 * — as opposed to `ingredients/text-rules.ts` (linking/never-purchasing
 * EXISTING text) and `ingredients/merge.ts` (folding two EXISTING
 * `ingredients` rows together). This file is the first place in the app
 * that can mint a brand-new `ingredients` row from a screen other than the
 * recipe importer/editor.
 *
 * ## The `pantry_state` half is the whole point
 *
 * `getPantry` (`routes/pantry.ts`) INNER JOINs `pantry_state` to
 * `ingredients` — an ingredient with no `pantry_state` row is invisible on
 * the Pantry screen, permanently, with nothing in the UI to explain why.
 * `import/create-recipe.ts`'s two `INSERT INTO ingredients` call sites
 * (plain recipe-import ingredient creation) had exactly this bug before
 * this session — fixed there too, by hand, to the same shape this file
 * writes. `buildCreateIngredientStatements` below is the ONE place that
 * shape is defined; every caller that mints an ingredient — this op, and
 * both branches of `ingredient.split_text`'s new-ingredient targets —
 * routes through it. Do not add a fourth `INSERT INTO ingredients` site
 * anywhere in this codebase that skips the pantry_state half.
 *
 * ## Why `updated_at` is hardcoded to epoch here, not threaded through as `clientTs`
 *
 * `ingredient.create`'s own handler DOES have a `clientTs` (every op does),
 * and uses it for the `ingredients` row it creates. But the `pantry_state`
 * row this file also creates has never been explicitly audited/purchased by
 * anyone — nobody has stated a real fact about it yet, it just needs to
 * exist so the ingredient is visible at all. Migration 0004(a)/0008(b)'s own
 * convention for exactly this situation — "a row that has never been
 * written should lose every LWW comparison, not win the ones against ops
 * already queued" — is backfilling to epoch (`1970-01-01T00:00:00.000Z`),
 * not `CURRENT_TIMESTAMP`. Using epoch here means a genuine future
 * `pantry.set_status` write, however old its own `clientTs`, always wins
 * against this structural insert — which is the correct behavior, and it
 * also means `import/create-recipe.ts`'s two call sites (which have no
 * `clientTs` in scope at all — see their own comments) don't need one
 * threaded through just for this.
 *
 * ## Why every write here is `ON CONFLICT ... DO NOTHING`
 *
 * `ingredients.name` is UNIQUE, and `pantry_state.ingredient_id` is a
 * PRIMARY KEY. A replayed op (the offline queue's whole premise), or two
 * screens racing to create the same name, must be a silent no-op — not a
 * 500 that rolls back the entire batch (and, for `ingredient.create_from_text`
 * / `ingredient.split_text`, everything else in the same batch: the
 * recipe_ingredients repoint and the rule row). Never DO UPDATE here: a
 * create is not an edit, and the widened `ingredient.update` op is the
 * only path meant to change an existing ingredient's fields.
 */
import { canonicalIngredientKey, canonicalizeUnit, titleCaseIngredientName } from '../../../../shared/ingredients'
import { ALLERGENS, type Allergen } from '../import/allergens'
import { addAliasTo, chunk, textRuleKey, CHUNK_SIZE } from './text-rules'

/** Exhaustive per migration 0001's `default_store` CHECK. */
export const ALLOWED_STORES = ['Food Lion', 'GMart', 'Aldi', 'Compare Foods', "Sam's Club", 'Online'] as const

/** Exhaustive per migration 0001's `usage_frequency` CHECK. */
const ALLOWED_USAGE_FREQUENCIES = ['Daily', 'Weekly', 'Biweekly', 'Monthly', 'Rare'] as const

/** Exhaustive per migration 0001's `sourcing_type` CHECK. */
const ALLOWED_SOURCING_TYPES = ['By Exception', 'Auto-Trigger'] as const

/** Exhaustive per migration 0001's `pantry_state.status` CHECK. */
const ALLOWED_PANTRY_STATUSES = ['in_stock', 'out_of_stock', 'low'] as const

function isAllergenToken(token: string): token is Allergen {
  return (ALLERGENS as readonly string[]).includes(token)
}

/**
 * A CHECK violation rolls back the whole batch and surfaces as an opaque
 * SQL error — same failure mode `routes/ops.ts`'s `ingredientUpdate`
 * docblock and `import/create-recipe.ts`'s `resolveDisplayText` docblock
 * both describe for their own enum columns. Rejecting each enum here turns
 * that into a clear, catchable message naming the bad field instead.
 */
export function assertValidStore(store: string | null | undefined): void {
  if (store != null && !(ALLOWED_STORES as readonly string[]).includes(store)) {
    throw new Error(`Invalid defaultStore "${store}" — must be one of ${ALLOWED_STORES.join(', ')}, or null.`)
  }
}

export function assertValidUsageFrequency(freq: string | null | undefined): void {
  if (freq != null && !(ALLOWED_USAGE_FREQUENCIES as readonly string[]).includes(freq)) {
    throw new Error(`Invalid usageFrequency "${freq}" — must be one of ${ALLOWED_USAGE_FREQUENCIES.join(', ')}, or null.`)
  }
}

export function assertValidSourcingType(type: string | null | undefined): void {
  if (type != null && !(ALLOWED_SOURCING_TYPES as readonly string[]).includes(type)) {
    throw new Error(`Invalid sourcingType "${type}" — must be one of ${ALLOWED_SOURCING_TYPES.join(', ')}, or null.`)
  }
}

export function assertValidPantryStatus(status: string | null | undefined): void {
  if (status != null && !(ALLOWED_PANTRY_STATUSES as readonly string[]).includes(status)) {
    throw new Error(`Invalid status "${status}" — must be one of ${ALLOWED_PANTRY_STATUSES.join(', ')}.`)
  }
}

export function assertValidStringArray(value: unknown, fieldName: string): void {
  if (value === undefined) return
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) {
    throw new Error(`${fieldName} must be an array of strings.`)
  }
}

/**
 * `contains_allergens` isn't schema-CHECK-constrained (it's a free JSON
 * array — see migration 0001's header on why enum-like arrays are left
 * open), but a typo'd token here silently disables D6-style enforcement
 * for whatever recipe carries this ingredient (`household_rules` matches
 * on the literal scope string) — same reasoning as
 * `import/create-recipe.ts`'s `assertValidAllergens`. Must fail loudly.
 */
export function assertValidAllergenTokens(tokens: string[] | undefined): void {
  if (!tokens) return
  for (const t of tokens) {
    if (!isAllergenToken(t)) throw new Error(`Unknown allergen token: "${t}" (must be one of ${ALLERGENS.join(', ')})`)
  }
}

/** The writable half of an ingredient — mirrors `src/lib/api.ts`'s `IngredientFields`. */
export interface IngredientFieldsInput {
  name?: string
  ingredientType?: string | null
  defaultStore?: string | null
  groceryLocation?: string[]
  aliases?: string[]
  preferredBrand?: string | null
  usageFrequency?: string | null
  sourcingType?: string | null
  defaultUnit?: string | null
  containsAllergens?: string[]
}

export interface NewIngredientFields extends IngredientFieldsInput {
  name: string
  /** Initial pantry status for the row this also creates. Defaults to the schema's own 'out_of_stock' default. */
  status?: string
}

function assertValidIngredientFields(fields: IngredientFieldsInput): void {
  assertValidStore(fields.defaultStore)
  assertValidUsageFrequency(fields.usageFrequency)
  assertValidSourcingType(fields.sourcingType)
  assertValidAllergenTokens(fields.containsAllergens)
  assertValidStringArray(fields.groceryLocation, 'groceryLocation')
  assertValidStringArray(fields.aliases, 'aliases')
  assertValidStringArray(fields.containsAllergens, 'containsAllergens')
}

/**
 * Creates one `ingredients` row (`ON CONFLICT(name) DO NOTHING` — a
 * duplicate name is a no-op, not a 500) and its `pantry_state` row (see
 * this file's header for why the second statement is not optional). The new
 * id is never read back — every caller that needs it resolves it through
 * the same `(SELECT id FROM ingredients WHERE name = ?)` subquery pattern
 * `import/create-recipe.ts`'s header documents, which works whether this
 * INSERT actually landed or a same-named row already existed.
 */
export function buildCreateIngredientStatements(db: D1Database, fields: NewIngredientFields, clientTs: string): D1PreparedStatement[] {
  if (typeof fields.name !== 'string' || fields.name.trim().length === 0) throw new Error('name is required')
  assertValidIngredientFields(fields)
  assertValidPantryStatus(fields.status)

  const displayName = titleCaseIngredientName(fields.name)
  const canonKey = canonicalIngredientKey(displayName)
  const defaultUnit = canonicalizeUnit(fields.defaultUnit ?? null)

  return [
    db
      .prepare(
        `INSERT INTO ingredients (name, canonical_key, ingredient_type, default_store, grocery_location, aliases, preferred_brand, usage_frequency, sourcing_type, default_unit, contains_allergens, substitutes, cooking_roles, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', ?)
         ON CONFLICT DO NOTHING;`,
      )
      .bind(
        displayName,
        canonKey,
        fields.ingredientType ?? null,
        fields.defaultStore ?? null,
        JSON.stringify(fields.groceryLocation ?? []),
        JSON.stringify(fields.aliases ?? []),
        fields.preferredBrand ?? null,
        fields.usageFrequency ?? null,
        fields.sourcingType ?? null,
        defaultUnit,
        JSON.stringify(fields.containsAllergens ?? []),
        clientTs,
      ),
    db
      .prepare(
        `INSERT INTO pantry_state (ingredient_id, status, updated_at)
         VALUES ((SELECT id FROM ingredients WHERE canonical_key = ? OR LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1), ?, '1970-01-01T00:00:00.000Z')
         ON CONFLICT(ingredient_id) DO NOTHING;`,
      )
      .bind(canonKey, displayName, fields.status ?? 'out_of_stock'),
  ]
}

export type IngredientCreatePayload = NewIngredientFields

// ── ingredient.create_from_text ─────────────────────────────────────────
//
// Models `ingredients/text-rules.ts`'s `buildLinkTextStatements` exactly
// (same JS rescan of unlinked rows, same CHUNK_SIZE chunking) — the only
// difference is the target ingredient doesn't exist yet, so it's created
// first in this same batch and resolved everywhere else by the name
// subquery. Because the resulting `ingredient_text_rules` row is
// indistinguishable in shape from one `buildLinkTextStatements` would have
// written (action='link', a real ingredient_id, linked_row_ids), the
// EXISTING `ingredient.unlink_text` reverses it exactly as it reverses a
// plain link — no special-casing needed there for this op.

export interface IngredientCreateFromTextPayload extends IngredientFieldsInput {
  normalizedText: string
  sampleText: string
  name: string
}

interface UnlinkedTextRow {
  id: number
  display_text: string
}

export async function buildCreateFromTextStatements(
  db: D1Database,
  payload: IngredientCreateFromTextPayload,
  clientTs: string,
): Promise<D1PreparedStatement[]> {
  if (!payload.normalizedText) throw new Error('normalizedText is required')
  if (typeof payload.name !== 'string' || payload.name.trim().length === 0) throw new Error('name is required')

  const displayName = titleCaseIngredientName(payload.name)
  const canonKey = canonicalIngredientKey(displayName)
  const statements: D1PreparedStatement[] = []

  // The new ingredient starts life already knowing the text that named it —
  // same "teach the importer" intent as buildLinkTextStatements's alias
  // write, just folded into the single creation INSERT since there is no
  // prior alias state to merge with (a genuinely new ingredient has none).
  const initialAliases = addAliasTo(payload.aliases ?? [], payload.sampleText)
  statements.push(...buildCreateIngredientStatements(db, { ...payload, aliases: initialAliases }, clientTs))

  const { results: unlinked } = await db
    .prepare(`SELECT id, display_text FROM recipe_ingredients WHERE ingredient_id IS NULL AND display_text IS NOT NULL;`)
    .all<UnlinkedTextRow>()
  const matchingIds = unlinked.filter((row) => textRuleKey(row.display_text) === payload.normalizedText).map((row) => row.id)

  for (const idsChunk of chunk(matchingIds, CHUNK_SIZE)) {
    statements.push(
      db
        .prepare(
          `UPDATE recipe_ingredients SET ingredient_id = (SELECT id FROM ingredients WHERE canonical_key = ? OR LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1) WHERE id IN (${idsChunk.map(() => '?').join(', ')});`,
        )
        .bind(canonKey, displayName, ...idsChunk),
    )
  }

  statements.push(
    db
      .prepare(
        `INSERT INTO ingredient_text_rules (normalized_text, sample_text, action, ingredient_id, linked_row_ids, updated_at)
         VALUES (?, ?, 'link', (SELECT id FROM ingredients WHERE canonical_key = ? OR LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1), ?, ?)
         ON CONFLICT(normalized_text) DO UPDATE SET
           sample_text = excluded.sample_text,
           action = excluded.action,
           ingredient_id = excluded.ingredient_id,
           linked_row_ids = excluded.linked_row_ids,
           updated_at = excluded.updated_at
          WHERE ingredient_text_rules.updated_at <= excluded.updated_at;`,
      )
      .bind(payload.normalizedText, payload.sampleText, canonKey, displayName, JSON.stringify(matchingIds), clientTs),
  )

  return statements
}

// ── ingredient.split_text ───────────────────────────────────────────────

export type SplitTargetInput = { ingredientId: number } | ({ name: string } & IngredientFieldsInput)

export interface IngredientSplitTextPayload {
  normalizedText: string
  sampleText: string
  targets: SplitTargetInput[]
}

function isIdTarget(target: SplitTargetInput): target is { ingredientId: number } {
  return typeof (target as { ingredientId?: unknown }).ingredientId === 'number'
}

/** Resolves one target to a SQL expression — a literal bound id, or canonical/nocase lookup subquery. */
function targetIdClause(target: SplitTargetInput): { sql: string; params: unknown[] } {
  if (isIdTarget(target)) return { sql: '?', params: [target.ingredientId] }
  if (!('name' in target) || !target.name) throw new Error('Each split target needs an ingredientId or a name.')
  const displayName = titleCaseIngredientName(target.name)
  const canonKey = canonicalIngredientKey(displayName)
  return {
    sql: '(SELECT id FROM ingredients WHERE canonical_key = ? OR LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1)',
    params: [canonKey, displayName],
  }
}

/**
 * Splits every currently-unlinked `recipe_ingredients` row matching
 * `normalizedText` across `targets`: the FIRST target takes over the
 * original row in place, every OTHER target gets a sibling row on the same
 * `recipe_id`, copying `amount`/`unit`/`display_text`/`prep_note`/
 * `ingredient_group`/`is_optional`/`display_order` unchanged — CLAUDE.md's
 * "a grocery item is never dropped because its quantity failed to parse"
 * one layer up: a split has no way to know how much of each target the
 * original line meant, so it copies rather than invents a division.
 *
 * ## Why sibling rows get an explicit, pre-allocated `id`
 *
 * `linked_row_ids` must cover "every row touched (original + created)" so
 * `ingredient.unlink_text` can reverse this exactly — the same
 * `create-recipe.ts` `display_text`-trap reasoning `buildLinkTextStatements`
 * already documents applies here too, and reversal needs precise ids, not
 * a re-scan that could also catch an unrelated row. But a D1 batch can't
 * read back an autoincrement id mid-batch. `recipe_ingredients.id` is a
 * plain `INTEGER PRIMARY KEY AUTOINCREMENT` — legal SQLite lets an INSERT
 * name that column explicitly — so this reads `MAX(id)` once, up front, and
 * hands out sequential ids in JS as each sibling statement is built.
 *
 * Accepted, narrow race: a second op creating `recipe_ingredients` rows in
 * the exact same window could collide on a pre-allocated id and fail the
 * whole batch. A two-person household running two cleanup-queue splits at
 * the same instant is vanishingly unlikely, and a collision surfaces as an
 * ordinary unapplied-op error (`routes/ops.ts`'s `isDuplicateOpError`
 * doesn't special-case it, so it just reports `applied: false` with the
 * SQL error), not silent data corruption.
 *
 * ## Why `ingredient_ids` never needs a pre-allocated id
 *
 * Unlike sibling `recipe_ingredients` rows, a "new ingredient" target only
 * needs its id recorded as JSON, not referenced by a batch statement that
 * has to bind a literal — `json_array(...)` accepts scalar subqueries as
 * arguments, so `(SELECT id FROM ingredients WHERE name = ?)` can sit
 * directly inside the `ingredient_ids` INSERT. That sidesteps the
 * ON CONFLICT(name) DO NOTHING ambiguity entirely: whether the name was
 * genuinely new or already existed, the subquery resolves the real id.
 */
export async function buildSplitTextStatements(
  db: D1Database,
  payload: IngredientSplitTextPayload,
  clientTs: string,
): Promise<D1PreparedStatement[]> {
  if (!payload.normalizedText) throw new Error('normalizedText is required')
  if (!Array.isArray(payload.targets) || payload.targets.length < 2) {
    throw new Error('ingredient.split_text needs at least two targets — a single target is a plain link, not a split.')
  }

  const statements: D1PreparedStatement[] = []

  // 1. Create every "new ingredient" target first (+ its pantry_state row) —
  // later statements resolve these by name subquery, same ordering
  // guarantee create-recipe.ts's header documents for recipe.create.
  for (const target of payload.targets) {
    if (isIdTarget(target)) continue
    statements.push(...buildCreateIngredientStatements(db, target as NewIngredientFields, clientTs))
  }

  // 2. Same JS rescan buildLinkTextStatements uses — SQLite has no
  // normalizeForMatch equivalent, so the comparison has to happen here.
  const { results: unlinked } = await db
    .prepare(`SELECT id, display_text FROM recipe_ingredients WHERE ingredient_id IS NULL AND display_text IS NOT NULL;`)
    .all<UnlinkedTextRow>()
  const matching = unlinked.filter((row) => textRuleKey(row.display_text) === payload.normalizedText)
  const matchingIds = matching.map((row) => row.id)

  // 3. Repoint every matching row onto the FIRST target.
  const [firstTarget, ...restTargets] = payload.targets
  const firstClause = targetIdClause(firstTarget)
  for (const idsChunk of chunk(matchingIds, CHUNK_SIZE)) {
    statements.push(
      db
        .prepare(`UPDATE recipe_ingredients SET ingredient_id = ${firstClause.sql} WHERE id IN (${idsChunk.map(() => '?').join(', ')});`)
        .bind(...firstClause.params, ...idsChunk),
    )
  }

  // 4. One sibling row per additional target, per matching row.
  const createdRowIds: number[] = []
  if (restTargets.length > 0 && matching.length > 0) {
    const maxIdRow = await db.prepare(`SELECT COALESCE(MAX(id), 0) AS maxId FROM recipe_ingredients;`).first<{ maxId: number }>()
    let nextId = (maxIdRow?.maxId ?? 0) + 1
    for (const row of matching) {
      for (const target of restTargets) {
        const clause = targetIdClause(target)
        const newId = nextId++
        createdRowIds.push(newId)
        statements.push(
          db
            .prepare(
              `INSERT INTO recipe_ingredients (id, recipe_id, ingredient_id, display_text, amount, unit, prep_note, ingredient_group, is_optional, display_order)
               SELECT ?, recipe_id, ${clause.sql}, display_text, amount, unit, prep_note, ingredient_group, is_optional, display_order
                 FROM recipe_ingredients WHERE id = ?;`,
            )
            .bind(newId, ...clause.params, row.id),
        )
      }
    }
  }

  // 5. Record the rule. `ingredient_ids` holds every target's resolved id,
  // in order — index 0 is what the original rows now point at, the rest are
  // the sibling targets. `linked_row_ids` is [...originals, ...siblings], in
  // that order — buildUnlinkTextStatements's split branch derives the split
  // point from `linked_row_ids.length / ingredient_ids.length` rather than
  // needing a third column, since this file always produces that exact
  // shape (every original row gets exactly `restTargets.length` siblings).
  const targetClauses = payload.targets.map((t) => targetIdClause(t))
  const ingredientIdsSql = `json_array(${targetClauses.map((c) => c.sql).join(', ')})`
  const ingredientIdsParams = targetClauses.flatMap((c) => c.params)

  statements.push(
    db
      .prepare(
        `INSERT INTO ingredient_text_rules (normalized_text, sample_text, action, ingredient_id, ingredient_ids, linked_row_ids, updated_at)
         VALUES (?, ?, 'split', NULL, ${ingredientIdsSql}, ?, ?)
         ON CONFLICT(normalized_text) DO UPDATE SET
           sample_text = excluded.sample_text,
           action = excluded.action,
           ingredient_id = excluded.ingredient_id,
           ingredient_ids = excluded.ingredient_ids,
           linked_row_ids = excluded.linked_row_ids,
           updated_at = excluded.updated_at
          WHERE ingredient_text_rules.updated_at <= excluded.updated_at;`,
      )
      .bind(payload.normalizedText, payload.sampleText, ...ingredientIdsParams, JSON.stringify([...matchingIds, ...createdRowIds]), clientTs),
  )

  return statements
}
