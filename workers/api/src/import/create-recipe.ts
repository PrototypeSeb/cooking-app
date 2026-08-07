/**
 * Statement builders for creating, cloning, and editing recipes (§6.8).
 *
 * ## The id-before-it-exists problem, and why it doesn't force a round trip
 *
 * `routes/ops.ts`'s whole contract is: one op = one `db.batch()`, containing
 * the op's effects plus the `sync_ops` sentinel, applied transactionally in
 * order. Creating a recipe looks like it breaks that — `recipe_ingredients`
 * and `recipe_steps` need `recipes.id`, which doesn't exist until the INSERT
 * runs.
 *
 * It doesn't need a round trip, because `recipes.slug` is UNIQUE and
 * `ingredients.name` is UNIQUE. A later statement in the same batch can
 * resolve the id it needs with `(SELECT id FROM recipes WHERE slug = ?)` —
 * D1 batches execute in order, so by the time that subquery runs, the
 * recipe INSERT immediately above it has already landed. Every dependent
 * statement in this file uses that pattern. If a future edit ever passes a
 * pre-fetched id instead of resolving through the slug/name subquery, that's
 * a regression: it would mean this file started doing a read before its
 * write, which is exactly the extra round trip this design avoids.
 *
 * This keeps recipe creation an ordinary op — same idempotency (the sentinel
 * insert), same atomicity (one batch), replayable through the offline queue
 * exactly like `plan.add_entry` or `grocery.set_status`. No new write path.
 *
 * ## Why these builders take a D1Database but never call it
 *
 * Only `.prepare()` is used here — never `.first()`, `.all()`, or `.batch()`.
 * That keeps every function pure (same input always produces the same
 * statement list) and lets `create-recipe.test.ts` assert on generated SQL
 * against a fake that only needs to implement `.prepare()` /
 * `.bind()`. `routes/ops.ts` owns the actual `db.batch()` call, same as
 * every other handler in that file.
 */
import { ALLERGENS, type Allergen } from './allergens'

const SLUG_PATTERN = /^[a-z0-9-]+$/
const STATIONS = ['stove', 'oven', 'prep', 'grill', 'blackstone'] as const
type Station = (typeof STATIONS)[number]
const ALLOWED_ORIGINS = ['Web', 'Manual'] as const

function isAllergen(token: string): token is Allergen {
  return (ALLERGENS as readonly string[]).includes(token)
}

function assertValidSlug(slug: string): void {
  if (!slug || !SLUG_PATTERN.test(slug)) {
    throw new Error(`Invalid slug: "${slug}" (must be non-empty, lowercase letters/digits/hyphens only)`)
  }
}

function assertValidTitle(title: string): void {
  if (!title || title.trim().length === 0) throw new Error('Recipe title is required')
}

function assertValidStation(station: string | null | undefined): void {
  if (station != null && !(STATIONS as readonly string[]).includes(station)) {
    throw new Error(`Invalid station: "${station}" (must be one of ${STATIONS.join(', ')})`)
  }
}

function assertValidAllergens(tokens: string[] | undefined): void {
  if (!tokens) return
  for (const t of tokens) {
    if (!isAllergen(t)) {
      // A typo'd token here silently disables D6-style enforcement for that
      // ingredient (household_rules matches on the literal scope string) —
      // this must fail loudly rather than write a value nothing checks.
      throw new Error(`Unknown allergen token: "${t}" (must be one of ${ALLERGENS.join(', ')})`)
    }
  }
}

// ── recipe.create ──────────────────────────────────────────────────────

export interface NewIngredientInput {
  name: string
  containsAllergens?: string[]
  defaultStore?: string | null
  groceryLocation?: string[]
}

export interface RecipeCreateIngredientLine {
  ingredientId?: number | null
  ingredientName?: string | null
  displayText?: string | null
  amount?: number | null
  unit?: string | null
  prepNote?: string | null
  group?: string | null
  isOptional?: boolean
}

export interface RecipeCreateStep {
  text: string
  durationMinutes?: number | null
  isPassive?: boolean
  dependsOnSteps?: number[]
  station?: string | null
}

export interface RecipeCreatePayload {
  slug: string
  title: string
  mealType?: string | null
  cuisine?: string | null
  servings?: number
  cookTimeMinutes?: number | null
  cookTimeSource?: string | null
  prepTimeMinutes?: number | null
  attributes?: string[]
  equipment?: string[]
  origin: 'Web' | 'Manual'
  sourceCitation?: string | null
  sourceUrl?: string | null
  notes?: string | null
  newIngredients?: NewIngredientInput[]
  ingredients: RecipeCreateIngredientLine[]
  steps: RecipeCreateStep[]
}

function validateCreatePayload(payload: RecipeCreatePayload): void {
  assertValidSlug(payload.slug)
  assertValidTitle(payload.title)
  if (!(ALLOWED_ORIGINS as readonly string[]).includes(payload.origin)) {
    throw new Error(`Invalid origin: "${payload.origin}" (must be 'Web' or 'Manual')`)
  }
  for (const step of payload.steps) assertValidStation(step.station)
  for (const ing of payload.newIngredients ?? []) assertValidAllergens(ing.containsAllergens)

  // recipe_ingredients' CHECK (see resolveDisplayText) rolls back the WHOLE
  // batch — and therefore the whole recipe — if a row ends up with neither a
  // link nor text. Rejecting it here turns that into a clear message about
  // one line instead of an opaque constraint error that loses everything.
  payload.ingredients.forEach((line, index) => {
    if (line.ingredientId == null && line.ingredientName == null && (line.displayText == null || line.displayText.trim().length === 0)) {
      throw new Error(`Ingredient line ${index + 1} has no ingredient link and no text — it would be an empty row. Give it displayText at minimum.`)
    }
  })
}

/**
 * Resolves a `recipe_ingredients.ingredient_id` value. Three cases, in
 * priority order matching the spec: a literal id wins outright (no read
 * needed); a name resolves through the same UNIQUE-column subquery pattern
 * this whole file relies on; otherwise NULL, and `display_text` carries the
 * line instead (§5.3 / CLAUDE.md's "a grocery item is never dropped" rule,
 * one layer up — the ingredient link, not just the grocery line).
 */
function ingredientIdClause(line: RecipeCreateIngredientLine): { sql: string; params: unknown[] } {
  if (line.ingredientId != null) return { sql: '?', params: [line.ingredientId] }
  if (line.ingredientName != null) return { sql: '(SELECT id FROM ingredients WHERE name = ?)', params: [line.ingredientName] }
  return { sql: 'NULL', params: [] }
}

/**
 * `recipe_ingredients` carries
 * `CHECK (ingredient_id IS NOT NULL OR display_text IS NOT NULL)` (migration
 * 0002) — a row must be *either* a real link *or* a literal line, never
 * neither.
 *
 * That CHECK is a trap for the `ingredientName` path specifically. The name
 * resolves through a subquery, and a subquery that finds nothing yields NULL
 * rather than failing — so a name that doesn't actually exist (a typo, or a
 * `newIngredients` entry whose name differs by a character) produces a row
 * with a NULL id, trips the CHECK, and **rolls back the entire batch**. The
 * user would lose the whole recipe, after filling in a confirmation screen,
 * to an opaque SQL error.
 *
 * So a name-linked line always carries the name as `display_text` too. When
 * the subquery resolves, the link wins and the text is simply unused (recipe
 * detail reads the joined ingredient name first); when it doesn't, the line
 * degrades to a name-only row — the same "never dropped" outcome §5.3 and
 * CLAUDE.md require one layer down for grocery items. `validateCreatePayload`
 * separately rejects a line carrying none of the three, so the CHECK cannot
 * be reached from any input at all.
 */
function resolveDisplayText(line: RecipeCreateIngredientLine): string | null {
  if (line.displayText != null) return line.displayText
  if (line.ingredientId == null && line.ingredientName != null) return line.ingredientName
  return null
}

/** `[stepNumber - 1]` for every step after the first, `[]` for the first — a plain linear chain the client can override. */
function defaultDependsOnSteps(stepIndex: number): number[] {
  return stepIndex === 0 ? [] : [stepIndex]
}

export function buildRecipeCreateStatements(db: D1Database, payload: RecipeCreatePayload): D1PreparedStatement[] {
  validateCreatePayload(payload)

  const statements: D1PreparedStatement[] = []

  // 1. New master ingredients first — the recipe_ingredients rows below may
  // need to resolve `ingredientName` against them in this same batch.
  // ON CONFLICT DO NOTHING so a replayed op, or a name someone else already
  // added, doesn't fail the whole batch.
  for (const ing of payload.newIngredients ?? []) {
    statements.push(
      db
        .prepare(
          `INSERT INTO ingredients (name, contains_allergens, default_store, grocery_location, aliases, substitutes, cooking_roles)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(name) DO NOTHING;`,
        )
        .bind(
          ing.name,
          JSON.stringify(ing.containsAllergens ?? []),
          ing.defaultStore ?? null,
          JSON.stringify(ing.groceryLocation ?? []),
          '[]',
          '[]',
          '[]',
        ),
    )
  }

  // 2. The recipe itself. `recipe_verified` is hardcoded to 0 — never taken
  // from the payload. R1's mitigation: an imported/manually-typed recipe is
  // an unconfirmed draft until someone actually cooks it.
  statements.push(
    db
      .prepare(
        `INSERT INTO recipes (
           slug, title, meal_type, cuisine, servings, cook_time_minutes, cook_time_source,
           prep_time_minutes, attributes, equipment, origin, source_citation, source_url,
           notes, recipe_verified
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0);`,
      )
      .bind(
        payload.slug,
        payload.title,
        payload.mealType ?? null,
        payload.cuisine ?? null,
        payload.servings ?? 2,
        payload.cookTimeMinutes ?? null,
        payload.cookTimeSource ?? null,
        payload.prepTimeMinutes ?? null,
        JSON.stringify(payload.attributes ?? []),
        JSON.stringify(payload.equipment ?? []),
        payload.origin,
        payload.sourceCitation ?? null,
        payload.sourceUrl ?? null,
        payload.notes ?? null,
      ),
  )

  // 3. recipe_ingredients, one per line, recipe_id via the slug subquery
  // (the pattern this file's header explains). A line with neither a
  // resolvable id nor name still gets inserted — display_text carries it,
  // never dropped.
  payload.ingredients.forEach((line, index) => {
    const idClause = ingredientIdClause(line)
    statements.push(
      db
        .prepare(
          `INSERT INTO recipe_ingredients (recipe_id, ingredient_id, display_text, amount, unit, prep_note, ingredient_group, is_optional, display_order)
           VALUES ((SELECT id FROM recipes WHERE slug = ?), ${idClause.sql}, ?, ?, ?, ?, ?, ?, ?);`,
        )
        .bind(
          payload.slug,
          ...idClause.params,
          resolveDisplayText(line),
          line.amount ?? null,
          line.unit ?? null,
          line.prepNote ?? null,
          line.group ?? null,
          line.isOptional ? 1 : 0,
          index,
        ),
    )
  })

  // 4. recipe_steps, one per step, recipe_id via the same slug subquery.
  // All four §6.12b/D-21 timeline fields are written every time — the file
  // header on migration 0001 calls omitting them the single most expensive
  // ordering mistake in this project, because retrofitting means
  // regenerating every recipe a second time.
  payload.steps.forEach((step, index) => {
    const stepNumber = index + 1
    statements.push(
      db
        .prepare(
          `INSERT INTO recipe_steps (recipe_id, step_number, text, duration_minutes, is_passive, depends_on_steps, station)
           VALUES ((SELECT id FROM recipes WHERE slug = ?), ?, ?, ?, ?, ?, ?);`,
        )
        .bind(
          payload.slug,
          stepNumber,
          step.text,
          step.durationMinutes ?? null,
          step.isPassive ? 1 : 0,
          JSON.stringify(step.dependsOnSteps ?? defaultDependsOnSteps(index)),
          step.station ?? null,
        ),
    )
  })

  return statements
}

// ── recipe.clone (§6.8 lineage) ────────────────────────────────────────

export interface RecipeClonePayload {
  slug: string
  title: string
  sourceRecipeId: number
}

/**
 * Pure `INSERT ... SELECT` throughout — no reads, same batch-ordering
 * pattern as create. The new recipe row must land first in the returned
 * array; every copy below resolves its `recipe_id` through the same
 * slug subquery the source recipe is now findable by.
 */
export function buildRecipeCloneStatements(db: D1Database, payload: RecipeClonePayload): D1PreparedStatement[] {
  assertValidSlug(payload.slug)
  assertValidTitle(payload.title)
  if (!Number.isFinite(payload.sourceRecipeId)) throw new Error('sourceRecipeId is required')

  return [
    // New recipe: every content column copied from the source, except the
    // ones a clone must never inherit — new slug/title, parent_recipe_id
    // points at the source (§6.8 lineage), recipe_verified/times_cooked
    // reset, last_planned_at cleared.
    db
      .prepare(
        `INSERT INTO recipes (
           slug, title, meal_type, cuisine, cook_time_minutes, cook_time_source, prep_time_minutes,
           servings, attributes, equipment, origin, source_citation, source_url, parent_recipe_id,
           is_component, keeps_days, yield_amount, yield_unit, yield_portions, recipe_verified,
           notes, times_cooked, last_planned_at
         )
         SELECT ?, ?, meal_type, cuisine, cook_time_minutes, cook_time_source, prep_time_minutes,
                servings, attributes, equipment, origin, source_citation, source_url, ?,
                is_component, keeps_days, yield_amount, yield_unit, yield_portions, 0,
                notes, 0, NULL
           FROM recipes WHERE id = ?;`,
      )
      .bind(payload.slug, payload.title, payload.sourceRecipeId, payload.sourceRecipeId),

    // recipe_ingredients — copied verbatim, including display_text-only lines.
    db
      .prepare(
        `INSERT INTO recipe_ingredients (recipe_id, ingredient_id, display_text, amount, unit, prep_note, ingredient_group, is_optional, display_order)
         SELECT (SELECT id FROM recipes WHERE slug = ?), ingredient_id, display_text, amount, unit, prep_note, ingredient_group, is_optional, display_order
           FROM recipe_ingredients WHERE recipe_id = ?;`,
      )
      .bind(payload.slug, payload.sourceRecipeId),

    // recipe_steps — all four timeline fields copied. Dropping them here
    // would silently degrade the library one clone at a time.
    db
      .prepare(
        `INSERT INTO recipe_steps (recipe_id, step_number, text, duration_minutes, is_passive, depends_on_steps, station)
         SELECT (SELECT id FROM recipes WHERE slug = ?), step_number, text, duration_minutes, is_passive, depends_on_steps, station
           FROM recipe_steps WHERE recipe_id = ?;`,
      )
      .bind(payload.slug, payload.sourceRecipeId),

    // recipe_components — D4's meal → component links.
    db
      .prepare(
        `INSERT INTO recipe_components (recipe_id, component_recipe_id, is_required)
         SELECT (SELECT id FROM recipes WHERE slug = ?), component_recipe_id, is_required
           FROM recipe_components WHERE recipe_id = ?;`,
      )
      .bind(payload.slug, payload.sourceRecipeId),
  ]
}

// ── recipe.update ──────────────────────────────────────────────────────

export interface RecipeUpdatePayload {
  recipeId: number
  title?: string
  mealType?: string | null
  cuisine?: string | null
  servings?: number
  cookTimeMinutes?: number | null
  cookTimeSource?: string | null
  prepTimeMinutes?: number | null
  attributes?: string[]
  equipment?: string[]
  sourceCitation?: string | null
  sourceUrl?: string | null
  notes?: string | null
}

// Deliberately excludes slug, origin, parent_recipe_id, times_cooked,
// recipe_verified — none of those are safe for a client-driven edit to
// touch, even if a payload happens to carry one of those keys. Anything
// not listed here is silently ignored rather than erroring, so an editor
// UI can freely pass through extra fields (e.g. the id itself) without
// this file having to know its whole shape.
const EDITABLE_FIELDS: Array<{ key: keyof RecipeUpdatePayload; column: string; json?: boolean }> = [
  { key: 'title', column: 'title' },
  { key: 'mealType', column: 'meal_type' },
  { key: 'cuisine', column: 'cuisine' },
  { key: 'servings', column: 'servings' },
  { key: 'cookTimeMinutes', column: 'cook_time_minutes' },
  { key: 'cookTimeSource', column: 'cook_time_source' },
  { key: 'prepTimeMinutes', column: 'prep_time_minutes' },
  { key: 'attributes', column: 'attributes', json: true },
  { key: 'equipment', column: 'equipment', json: true },
  { key: 'sourceCitation', column: 'source_citation' },
  { key: 'sourceUrl', column: 'source_url' },
  { key: 'notes', column: 'notes' },
]

/**
 * Follows `routes/ops.ts`'s LWW convention exactly (see that file's header):
 * every column is set via `COALESCE(?, column)` so an omitted field is left
 * untouched, and the whole UPDATE carries `WHERE id = ? AND updated_at <= ?`
 * — a stale-timestamped delivery matches nothing and is silently a no-op,
 * still reported as applied.
 */
export function buildRecipeUpdateStatements(db: D1Database, payload: RecipeUpdatePayload, clientTs: string): D1PreparedStatement[] {
  if (!Number.isFinite(payload.recipeId)) throw new Error('recipeId is required')

  const setClauses = EDITABLE_FIELDS.map((f) => `${f.column} = COALESCE(?, ${f.column})`)
  const params = EDITABLE_FIELDS.map((f) => {
    const raw = payload[f.key]
    if (raw === undefined) return null
    return f.json ? JSON.stringify(raw) : raw
  })

  return [
    db
      .prepare(
        `UPDATE recipes SET ${setClauses.join(', ')}, updated_at = ?
          WHERE id = ? AND updated_at <= ?;`,
      )
      .bind(...params, clientTs, payload.recipeId, clientTs),
  ]
}
