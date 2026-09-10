/**
 * Statement builders for the "link this junk text to a real ingredient" /
 * "never buy this junk text" decisions surfaced by Phase 8's grocery/recipe
 * cleanup UI, backed by migration 0008's `ingredient_text_rules` table.
 *
 * ## Why this exists at all — read migration 0008's header first
 *
 * Phase 7's field-report pass found that the grocery list's duplicate/junk
 * lines are 261 `recipe_ingredients` rows with `ingredient_id IS NULL` (151
 * distinct texts), not bad `ingredients` records. So the fix this file
 * implements is mostly "teach the app what a literal piece of text means",
 * not merging ingredient rows (that's `ingredients/merge.ts`, a different
 * problem with different hazards).
 *
 * ## Why these builders read before they write
 *
 * `buildLinkTextStatements` re-scans every unlinked `recipe_ingredients`
 * row and re-normalizes its `display_text` in JS on every call, rather than
 * trusting a previously-recorded id list. That's deliberate, for two
 * reasons:
 *
 *   1. SQLite has no equivalent of `normalizeForMatch` (lowercasing,
 *      stripping punctuation, collapsing whitespace) — there is no SQL
 *      expression that reproduces it, so the comparison has to happen in
 *      JS. Every handler in `routes/ops.ts` that needs a value it can't
 *      express in a WHERE clause already reads first (see
 *      `grocerySetStatus`'s substitutes read) — same shape here.
 *   2. It makes a replayed link op self-healing. If the household relinks
 *      "thinly sliced scallions" a second time — because `npm run db:load`
 *      re-ran and reintroduced fresh `recipe_ingredients` rows carrying the
 *      exact same junk text (migration 0008's header (c) explains why that
 *      table doesn't survive a reload but this rule row does) — the rescan
 *      picks up those new rows too, with no separate migration/backfill
 *      step required.
 *
 * ## Only `.prepare()` calls, never `.batch()`
 *
 * Same convention as `import/create-recipe.ts`: these builders return
 * statements for `routes/ops.ts` to run inside its own `db.batch()`
 * alongside the op's `sync_ops` sentinel row. They DO call `.first()`/
 * `.all()` on the given `db` (unlike create-recipe.ts's builders, which
 * never read) because the JS-side normalization above requires it — but
 * they never call `.batch()` themselves, so the whole op stays one
 * transaction owned by the caller.
 */
import { normalizeForMatch } from '../shared/units'

/**
 * D1 caps bound parameters per statement; same chunk size as
 * `routes/grocery.ts`'s `BATCH_CHUNK`. Exported (with `chunk` below) so
 * `ingredients/authoring.ts`'s `ingredient.create_from_text` / `ingredient.
 * split_text` builders — which repoint `recipe_ingredients` rows the same
 * way `buildLinkTextStatements` does — reuse this instead of a second copy.
 */
export const CHUNK_SIZE = 40

/**
 * Auto-linking a sub-4-character alias is guesswork ("oil", "egg", "ice") —
 * mirrors `import/match.ts`'s `MIN_CONFIDENT_LENGTH`. Not imported from
 * there because that file doesn't export it (it's a local matching-
 * confidence threshold, not a shared constant) — kept in sync by
 * intent, and by the fact both constants exist to guard the exact same
 * failure mode against the exact same `normalizeForMatch` output.
 */
const MIN_CONFIDENT_ALIAS_LENGTH = 4

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/**
 * The single place that decides what a text rule is keyed by. Re-exported
 * (rather than importing `normalizeForMatch` directly everywhere a key is
 * needed) so a future change to the keying scheme has exactly one call site
 * to update.
 */
export function textRuleKey(displayText: string): string {
  return normalizeForMatch(displayText)
}

/**
 * Appends `text` to `aliases` if it isn't already present (compared
 * normalized, so "Scallions" and "scallions" don't produce two entries) and
 * if it's long enough to be a confident match on its own. Returns a new
 * array — callers own the read-modify-write cycle.
 */
export function addAliasTo(aliases: string[], text: string): string[] {
  if (textRuleKey(text).length < MIN_CONFIDENT_ALIAS_LENGTH) return aliases
  const norm = textRuleKey(text)
  if (aliases.some((a) => textRuleKey(a) === norm)) return aliases
  return [...aliases, text]
}

/** The inverse of `addAliasTo`, comparing normalized. */
export function removeAliasFrom(aliases: string[], text: string): string[] {
  const norm = textRuleKey(text)
  return aliases.filter((a) => textRuleKey(a) !== norm)
}

export interface LinkTextPayload {
  normalizedText: string
  sampleText: string
  ingredientId: number
}

export interface UnlinkTextPayload {
  normalizedText: string
}

export interface NeverPurchaseTextPayload {
  normalizedText: string
  sampleText: string
  neverPurchase: boolean
}

interface UnlinkedRow {
  id: number
  display_text: string
}

interface IngredientAliasRow {
  aliases: string
}

/**
 * Links every currently-unlinked `recipe_ingredients` row whose
 * `display_text` normalizes to `payload.normalizedText` onto
 * `payload.ingredientId`, records the decision so it re-applies to future
 * imports of the same text, and teaches `import/match.ts` the same lesson
 * by adding `payload.sampleText` to the target ingredient's `aliases`.
 *
 * Deliberately does NOT clear `display_text` on the repointed rows —
 * leaving it is what makes the link reversible for free (unlink just nulls
 * `ingredient_id` back out, the text is still sitting right there), and
 * `recipe-mappers.ts` already prefers the joined ingredient name over
 * `display_text` when both are present, so nothing downstream regresses.
 */
export async function buildLinkTextStatements(
  db: D1Database,
  payload: LinkTextPayload,
  clientTs: string,
): Promise<D1PreparedStatement[]> {
  const statements: D1PreparedStatement[] = []

  const { results: unlinked } = await db
    .prepare(`SELECT id, display_text FROM recipe_ingredients WHERE ingredient_id IS NULL AND display_text IS NOT NULL;`)
    .all<UnlinkedRow>()
  const matchingIds = unlinked.filter((row) => textRuleKey(row.display_text) === payload.normalizedText).map((row) => row.id)

  // Even when nothing needs repointing today (every matching row may already
  // have been cleaned up by a previous run), the decision is still worth
  // recording — it's what makes a FUTURE recipe_ingredients row carrying
  // this text self-heal without a human repeating the same tap.
  for (const idsChunk of chunk(matchingIds, CHUNK_SIZE)) {
    statements.push(
      db
        .prepare(`UPDATE recipe_ingredients SET ingredient_id = ? WHERE id IN (${idsChunk.map(() => '?').join(', ')});`)
        .bind(payload.ingredientId, ...idsChunk),
    )
  }

  const target = await db.prepare(`SELECT aliases FROM ingredients WHERE id = ?;`).bind(payload.ingredientId).first<IngredientAliasRow>()
  if (target) {
    const nextAliases = addAliasTo(JSON.parse(target.aliases) as string[], payload.sampleText)
    statements.push(
      db
        .prepare(`UPDATE ingredients SET aliases = ?, updated_at = ? WHERE id = ? AND updated_at <= ?;`)
        .bind(JSON.stringify(nextAliases), clientTs, payload.ingredientId, clientTs),
    )
  }

  statements.push(
    db
      .prepare(
        `INSERT INTO ingredient_text_rules (normalized_text, sample_text, action, ingredient_id, linked_row_ids, updated_at)
         VALUES (?, ?, 'link', ?, ?, ?)
         ON CONFLICT(normalized_text) DO UPDATE SET
           sample_text = excluded.sample_text,
           action = excluded.action,
           ingredient_id = excluded.ingredient_id,
           linked_row_ids = excluded.linked_row_ids,
           updated_at = excluded.updated_at
          WHERE ingredient_text_rules.updated_at <= excluded.updated_at;`,
      )
      .bind(payload.normalizedText, payload.sampleText, payload.ingredientId, JSON.stringify(matchingIds), clientTs),
  )

  return statements
}

interface TextRuleRow {
  action: string
  ingredient_id: number | null
  ingredient_ids: string
  sample_text: string
  linked_row_ids: string
}

/**
 * Reverses exactly what `buildLinkTextStatements` (action='link', including
 * `ingredients/authoring.ts`'s `ingredient.create_from_text`, which writes
 * the identical row shape) or `buildSplitTextStatements` (action='split',
 * `ingredients/authoring.ts`) did — never a fresh text match. That's the
 * point of recording `linked_row_ids` in the first place (see this file's
 * header, and `import/create-recipe.ts`'s `resolveDisplayText`): a row can
 * carry both a real `ingredient_id` AND a `display_text` that happens to
 * equal this rule's text (a name-linked line writes `display_text` too),
 * and a text-keyed unlink would wrongly sever a link that was never part of
 * this rule at all.
 *
 * ## The 'split' branch
 *
 * A split's `linked_row_ids` is always `[...originals, ...siblings]`, and
 * `buildSplitTextStatements` guarantees every original got EXACTLY
 * `ingredient_ids.length - 1` siblings — so `linked_row_ids.length /
 * ingredient_ids.length` recovers how many of the leading entries are
 * originals (restore to `ingredient_id = NULL`) versus trailing siblings
 * (rows the split itself created — delete them outright, not null them,
 * or they'd survive as phantom zero-info rows). No extra column needed;
 * see `buildSplitTextStatements`'s own header for why this arithmetic is
 * exact rather than a heuristic.
 */
export async function buildUnlinkTextStatements(
  db: D1Database,
  payload: UnlinkTextPayload,
  clientTs: string,
): Promise<D1PreparedStatement[]> {
  const rule = await db
    .prepare(`SELECT action, ingredient_id, ingredient_ids, sample_text, linked_row_ids FROM ingredient_text_rules WHERE normalized_text = ?;`)
    .bind(payload.normalizedText)
    .first<TextRuleRow>()
  if (!rule) return []

  const statements: D1PreparedStatement[] = []
  const linkedRowIds = JSON.parse(rule.linked_row_ids) as number[]

  if (rule.action === 'split') {
    const targetIds = JSON.parse(rule.ingredient_ids) as number[]
    const originalsCount = targetIds.length > 0 ? linkedRowIds.length / targetIds.length : linkedRowIds.length
    const originals = linkedRowIds.slice(0, originalsCount)
    const siblings = linkedRowIds.slice(originalsCount)

    for (const idsChunk of chunk(originals, CHUNK_SIZE)) {
      statements.push(
        db
          .prepare(`UPDATE recipe_ingredients SET ingredient_id = NULL WHERE id IN (${idsChunk.map(() => '?').join(', ')});`)
          .bind(...idsChunk),
      )
    }
    for (const idsChunk of chunk(siblings, CHUNK_SIZE)) {
      statements.push(db.prepare(`DELETE FROM recipe_ingredients WHERE id IN (${idsChunk.map(() => '?').join(', ')});`).bind(...idsChunk))
    }

    statements.push(db.prepare(`DELETE FROM ingredient_text_rules WHERE normalized_text = ?;`).bind(payload.normalizedText))
    return statements
  }

  for (const idsChunk of chunk(linkedRowIds, CHUNK_SIZE)) {
    statements.push(
      db
        .prepare(`UPDATE recipe_ingredients SET ingredient_id = NULL WHERE id IN (${idsChunk.map(() => '?').join(', ')});`)
        .bind(...idsChunk),
    )
  }

  if (rule.ingredient_id !== null) {
    const target = await db.prepare(`SELECT aliases FROM ingredients WHERE id = ?;`).bind(rule.ingredient_id).first<IngredientAliasRow>()
    if (target) {
      const nextAliases = removeAliasFrom(JSON.parse(target.aliases) as string[], rule.sample_text)
      statements.push(
        db
          .prepare(`UPDATE ingredients SET aliases = ?, updated_at = ? WHERE id = ? AND updated_at <= ?;`)
          .bind(JSON.stringify(nextAliases), clientTs, rule.ingredient_id, clientTs),
      )
    }
  }

  statements.push(db.prepare(`DELETE FROM ingredient_text_rules WHERE normalized_text = ?;`).bind(payload.normalizedText))

  return statements
}

interface TextRuleActionRow {
  action: string
}

/**
 * `neverPurchase: true` records "this literal text is junk, stop asking" —
 * an upsert with the same LWW shape as `buildLinkTextStatements`'s rule
 * write. `neverPurchase: false` deletes the rule row outright (there's no
 * softer "off" state for a text rule the way `never_purchase` on a real
 * `ingredients` row can just flip back to 0 — the row's only reason to
 * exist IS the decision).
 *
 * Flipping a text from `link` to `never_purchase` deliberately does NOT
 * auto-unlink the rows a prior link already repointed — those rows keep
 * pointing at a real ingredient either way, and un-repointing them is a
 * separate, explicit decision with its own hazard (the create-recipe.ts
 * display_text trap `buildUnlinkTextStatements` guards against). A caller
 * that actually means "undo the link AND mark this junk" sends an explicit
 * unlink op first. Guarded here so the two states can't silently disagree:
 * if a `link` rule already exists for this key, this throws rather than
 * overwriting it out from under the linked rows.
 */
export async function buildNeverPurchaseTextStatements(
  db: D1Database,
  payload: NeverPurchaseTextPayload,
  clientTs: string,
): Promise<D1PreparedStatement[]> {
  if (!payload.neverPurchase) {
    return [db.prepare(`DELETE FROM ingredient_text_rules WHERE normalized_text = ?;`).bind(payload.normalizedText)]
  }

  const existing = await db
    .prepare(`SELECT action FROM ingredient_text_rules WHERE normalized_text = ?;`)
    .bind(payload.normalizedText)
    .first<TextRuleActionRow>()
  if (existing && existing.action === 'link') {
    throw new Error(
      `"${payload.normalizedText}" is currently linked to an ingredient. Unlink it first before marking it never-purchase.`,
    )
  }

  return [
    db
      .prepare(
        `INSERT INTO ingredient_text_rules (normalized_text, sample_text, action, ingredient_id, linked_row_ids, updated_at)
         VALUES (?, ?, 'never_purchase', NULL, '[]', ?)
         ON CONFLICT(normalized_text) DO UPDATE SET
           sample_text = excluded.sample_text,
           action = excluded.action,
           ingredient_id = excluded.ingredient_id,
           linked_row_ids = excluded.linked_row_ids,
           updated_at = excluded.updated_at
          WHERE ingredient_text_rules.updated_at <= excluded.updated_at;`,
      )
      .bind(payload.normalizedText, payload.sampleText, clientTs),
  ]
}
