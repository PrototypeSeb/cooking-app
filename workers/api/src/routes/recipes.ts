/**
 * GET /api/recipes and GET /api/recipes/:slug (§6.2, §6.3, Expansion §2.4.1).
 *
 * All 232 recipe summaries ship in one payload rather than a paginated /
 * server-filtered endpoint — a deliberate call, not an oversight: measured
 * (docs/PROGRESS.md, Phase 5) at ~19-25 KB gzipped for the real 232-recipe
 * library, so the client filters, sorts, and searches locally. That beats a
 * network round trip per keystroke and needs no full-text-search index for
 * §6.2's ingredient-text search. Revisit if the library grows past roughly
 * 1000 recipes — it isn't a permanent architectural bet.
 *
 * `listRecipes` also supports conditional GET (`ETag`/`If-None-Match`) —
 * per §8.4a, RecipeLibrary.tsx has no offline cache for this endpoint by
 * design (§8.4: "not cached: the full library"), so every visit is a real
 * network round trip even when nothing changed since the last one. The
 * ETag is a hash of the actual serialized response body, not a proxy
 * signal off `recipes.updated_at` — a hero-photo swap
 * (`recipe.set_hero_image`, ops.ts) only touches the `images` table, which
 * has no `updated_at` of its own, so a table-timestamp-based hash would
 * silently miss it and serve a stale 304. Hashing the real body sidesteps
 * needing to enumerate every table the summary depends on.
 */
import {
  mapRecipeDetail,
  mapRecipeSummary,
  type NutritionUnitWeightInput,
  type RecipeComponentIngredientRow,
  type RecipeComponentRow,
  type RecipeComponentStepRow,
  type RecipeDetailRow,
  type RecipeIngredientRow,
  type RecipeStepRow,
  type RecipeSummaryRow,
} from './recipe-mappers'

async function sha1Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const SUMMARY_COLUMNS = `
  r.id, r.slug, r.title, r.meal_type, r.cuisine, r.cook_time_minutes, r.prep_time_minutes,
  r.servings, r.attributes, r.equipment, r.origin, r.recipe_verified, r.is_component,
  r.created_at, r.times_cooked,
  (SELECT COUNT(*) FROM recipe_steps WHERE recipe_id = r.id) > 0 AS has_recipe,
  (SELECT r2_key FROM images WHERE recipe_id = r.id AND is_hero = 1 LIMIT 1) AS hero_image_key,
  (SELECT GROUP_CONCAT(COALESCE(i.name, ri.display_text), ' ')
     FROM recipe_ingredients ri LEFT JOIN ingredients i ON i.id = ri.ingredient_id
    WHERE ri.recipe_id = r.id) AS ingredient_search_blob
`

export async function listRecipes(db: D1Database, ifNoneMatch: string | null): Promise<Response> {
  const { results } = await db.prepare(`SELECT ${SUMMARY_COLUMNS} FROM recipes r ORDER BY r.title;`).all<RecipeSummaryRow>()
  const summaries = results.map(mapRecipeSummary)
  const body = JSON.stringify(summaries)
  const etag = `"${await sha1Hex(body)}"`

  if (ifNoneMatch === etag) {
    // No body at all on a match — this is the actual point: a client that
    // already has the library pays header bytes, not ~20-25 KB gzipped.
    return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': 'private, max-age=60' } })
  }

  return new Response(body, {
    headers: { 'Content-Type': 'application/json', ETag: etag, 'Cache-Control': 'private, max-age=60' },
  })
}

export async function getRecipeDetail(db: D1Database, slug: string): Promise<Response> {
  const row = await db
    .prepare(`SELECT ${SUMMARY_COLUMNS}, r.notes, r.source_citation, r.source_url FROM recipes r WHERE r.slug = ?;`)
    .bind(slug)
    .first<RecipeDetailRow>()

  if (!row) return new Response('Not found', { status: 404 })

  const [ingredients, steps, components, componentSteps, unitWeights, componentIngredients] = await Promise.all([
    db
      .prepare(
        `SELECT ri.ingredient_id, i.name AS ingredient_name, ri.display_text, ri.amount, ri.unit,
                ri.prep_note, ri.ingredient_group, ri.is_optional, ri.display_order,
                i.kcal_per_100g, i.protein_g_per_100g, i.carbs_g_per_100g, i.fat_g_per_100g, i.fiber_g_per_100g
           FROM recipe_ingredients ri LEFT JOIN ingredients i ON i.id = ri.ingredient_id
          WHERE ri.recipe_id = ?
          ORDER BY ri.display_order;`,
      )
      .bind(row.id)
      .all<RecipeIngredientRow>(),
    db
      .prepare(
        `SELECT step_number, text, duration_minutes, is_passive, station, part_label, depends_on_steps
           FROM recipe_steps WHERE recipe_id = ? ORDER BY step_number;`,
      )
      .bind(row.id)
      .all<RecipeStepRow>(),
    db
      .prepare(
        `SELECT c.slug, c.title, rc.is_required,
                (SELECT r2_key FROM images WHERE recipe_id = c.id AND is_hero = 1 LIMIT 1) AS hero_image_key,
                COALESCE((SELECT in_stock FROM component_stock WHERE recipe_id = c.id), 0) AS in_stock
           FROM recipe_components rc JOIN recipes c ON c.id = rc.component_recipe_id
          WHERE rc.recipe_id = ?;`,
      )
      .bind(row.id)
      .all<RecipeComponentRow>(),
    db
      .prepare(
        `SELECT c.slug AS component_slug, s.step_number, s.text, s.duration_minutes, s.is_passive,
                s.station, s.part_label, s.depends_on_steps
           FROM recipe_components rc
           JOIN recipes c ON c.id = rc.component_recipe_id
           JOIN recipe_steps s ON s.recipe_id = c.id
          WHERE rc.recipe_id = ?
          ORDER BY c.slug, s.step_number;`,
      )
      .bind(row.id)
      .all<RecipeComponentStepRow>(),
    db
      .prepare(
        `SELECT uw.ingredient_id, uw.unit, uw.grams_per_unit
           FROM ingredient_unit_weights uw
           JOIN recipe_ingredients ri ON ri.ingredient_id = uw.ingredient_id
          WHERE ri.recipe_id = ?;`,
      )
      .bind(row.id)
      .all<NutritionUnitWeightInput>(),
    db
      .prepare(
        `SELECT c.slug AS component_slug, ri.ingredient_id, i.name AS ingredient_name, ri.display_text,
                ri.amount, ri.unit, ri.prep_note, ri.ingredient_group, ri.is_optional, ri.display_order
           FROM recipe_components rc
           JOIN recipes c ON c.id = rc.component_recipe_id
           JOIN recipe_ingredients ri ON ri.recipe_id = c.id
           LEFT JOIN ingredients i ON i.id = ri.ingredient_id
          WHERE rc.recipe_id = ?
          ORDER BY c.slug, ri.display_order;`,
      )
      .bind(row.id)
      .all<RecipeComponentIngredientRow>(),
  ])

  const detail = mapRecipeDetail(
    row,
    ingredients.results,
    steps.results,
    components.results,
    componentSteps.results,
    unitWeights.results,
    componentIngredients.results,
  )
  return Response.json(detail, { headers: { 'Cache-Control': 'private, no-cache' } })
}
