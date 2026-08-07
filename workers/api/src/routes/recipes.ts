/**
 * GET /api/recipes and GET /api/recipes/:slug (§6.2, §6.3).
 *
 * All 232 recipe summaries ship in one payload rather than a paginated /
 * server-filtered endpoint — a deliberate call, not an oversight: 232 rows
 * is ~150-200 KB raw (~40 KB gzipped), so the client filters, sorts, and
 * searches locally. That beats a network round trip per keystroke and
 * needs no full-text-search index for §6.2's ingredient-text search.
 * Revisit if the library grows past roughly 1000 recipes (see
 * docs/PROGRESS.md) — it isn't a permanent architectural bet.
 */
import {
  mapRecipeDetail,
  mapRecipeSummary,
  type RecipeComponentRow,
  type RecipeDetailRow,
  type RecipeIngredientRow,
  type RecipeStepRow,
  type RecipeSummaryRow,
} from './recipe-mappers'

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

export async function listRecipes(db: D1Database): Promise<Response> {
  const { results } = await db.prepare(`SELECT ${SUMMARY_COLUMNS} FROM recipes r ORDER BY r.title;`).all<RecipeSummaryRow>()
  const summaries = results.map(mapRecipeSummary)
  return Response.json(summaries, {
    headers: { 'Cache-Control': 'private, max-age=60' },
  })
}

export async function getRecipeDetail(db: D1Database, slug: string): Promise<Response> {
  const row = await db
    .prepare(`SELECT ${SUMMARY_COLUMNS}, r.notes, r.source_citation, r.source_url FROM recipes r WHERE r.slug = ?;`)
    .bind(slug)
    .first<RecipeDetailRow>()

  if (!row) return new Response('Not found', { status: 404 })

  const [ingredients, steps, components] = await Promise.all([
    db
      .prepare(
        `SELECT ri.ingredient_id, i.name AS ingredient_name, ri.display_text, ri.amount, ri.unit,
                ri.prep_note, ri.ingredient_group, ri.is_optional, ri.display_order
           FROM recipe_ingredients ri LEFT JOIN ingredients i ON i.id = ri.ingredient_id
          WHERE ri.recipe_id = ?
          ORDER BY ri.display_order;`,
      )
      .bind(row.id)
      .all<RecipeIngredientRow>(),
    db
      .prepare(
        `SELECT step_number, text, duration_minutes, is_passive, station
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
  ])

  const detail = mapRecipeDetail(row, ingredients.results, steps.results, components.results)
  return Response.json(detail, { headers: { 'Cache-Control': 'private, max-age=60' } })
}
