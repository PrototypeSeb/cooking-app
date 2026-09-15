/**
 * "What's missing" — the read side of Settings' fill-in-the-gaps hub.
 *
 * WHY IT EXISTS. The library is 232 recipes imported from Notion, and the
 * import could only carry what Notion held: 107 have no cover image, a
 * large share have no steps, and `meal_type` is nullable so some render as
 * "Other" with nothing saying why. Until now the only way to find those
 * was to scroll the library looking for holes. The request was to be able
 * to "see how many meals have no image, no recipe, no source, or otherwise
 * missing information... I can knock it out in batches when I have free
 * time at my PC or my phone."
 *
 * Two things this deliberately is NOT:
 *
 *   - Not an opinion about which gaps matter. Every check is returned for
 *     every recipe and the CLIENT decides which ones count, because which
 *     gaps are worth chasing is a judgement that changes with mood and
 *     with how much time is free. The server counting only "real" gaps
 *     would bake that judgement into a place it can't be changed from.
 *
 *   - Not a write path. Everything here is fixed through screens that
 *     already exist — EditRecipe for fields, RecipeDetail's PhotoStrip for
 *     a cover — so this endpoint only has to find the holes and link to
 *     them. No new ops, same instinct as routes/cleanup.ts.
 *
 * `is_component` rides along because two checks mean different things for
 * a component: a marinade legitimately has no cuisine and often no cover,
 * while a component with no ingredients at all is a genuine fault — it
 * contributes nothing to the grocery list and does so silently (see
 * grocery/generate.ts's component walk).
 */

interface GapRow {
  id: number
  slug: string
  title: string
  meal_type: string | null
  cuisine: string | null
  cook_time_minutes: number | null
  is_component: number
  source_url: string | null
  source_citation: string | null
  has_photo: number
  has_steps: number
  has_ingredients: number
}

export async function getRecipeGaps(db: D1Database): Promise<Response> {
  const rows = await db
    .prepare(
      // One query, three correlated subqueries. The whole table is 232
      // rows; the alternative (three separate queries grouped in JS, as
      // buildGenerateInput does for its much larger sets) would cost more
      // round trips than it saves work.
      `SELECT r.id, r.slug, r.title, r.meal_type, r.cuisine, r.cook_time_minutes, r.is_component,
              r.source_url, r.source_citation,
              EXISTS (SELECT 1 FROM images WHERE recipe_id = r.id AND is_hero = 1) AS has_photo,
              EXISTS (SELECT 1 FROM recipe_steps WHERE recipe_id = r.id) AS has_steps,
              EXISTS (SELECT 1 FROM recipe_ingredients WHERE recipe_id = r.id) AS has_ingredients
         FROM recipes r
        ORDER BY r.title;`,
    )
    .all<GapRow>()

  const recipes = rows.results.map((r) => ({
    recipeId: r.id,
    slug: r.slug,
    title: r.title,
    isComponent: r.is_component === 1,
    gaps: {
      photo: r.has_photo === 0,
      steps: r.has_steps === 0,
      // Either field counts as a source: an imported recipe carries a URL,
      // one typed in from a cookbook carries a citation and never will.
      source: r.source_url === null && r.source_citation === null,
      mealType: r.meal_type === null,
      cuisine: r.cuisine === null,
      cookTime: r.cook_time_minutes === null,
      ingredients: r.has_ingredients === 0,
    },
  }))

  const totals: Record<string, number> = {}
  for (const key of ['photo', 'steps', 'source', 'mealType', 'cuisine', 'cookTime', 'ingredients'] as const) {
    totals[key] = recipes.filter((r) => r.gaps[key]).length
  }

  return Response.json({ recipes, totals })
}
