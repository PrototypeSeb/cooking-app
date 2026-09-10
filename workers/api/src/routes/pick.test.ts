import { describe, expect, it } from 'vitest'
import { postPick, suppressUniversalStaleness } from './pick'

function card(reasons: string[]) {
  return { reasons }
}

describe('suppressUniversalStaleness', () => {
  it('strips staleness when every card carries it — the brand-new-install case', () => {
    const cards = [card(['cuisineMatch', 'staleness']), card(['staleness']), card(['staleness', 'equipmentMatch'])]
    const result = suppressUniversalStaleness(cards)
    expect(result.map((c) => c.reasons)).toEqual([['cuisineMatch'], [], ['equipmentMatch']])
  })

  it('leaves staleness alone once it actually differentiates cards', () => {
    const cards = [card(['staleness']), card(['cuisineMatch'])]
    const result = suppressUniversalStaleness(cards)
    expect(result).toEqual(cards)
  })

  it('leaves other reasons untouched entirely', () => {
    const cards = [card(['cuisineMatch', 'equipmentMatch']), card(['useUpPerIngredient'])]
    const result = suppressUniversalStaleness(cards)
    expect(result).toEqual(cards)
  })

  it('is a no-op on an empty shortlist', () => {
    expect(suppressUniversalStaleness([])).toEqual([])
  })

  it('does not mutate the input array', () => {
    const original = [card(['staleness']), card(['staleness'])]
    const snapshot = JSON.parse(JSON.stringify(original))
    suppressUniversalStaleness(original)
    expect(original).toEqual(snapshot)
  })
})

/**
 * `postPick` reads through `loadPickContext` (nine `.all()` queries plus
 * `getOrCreateCurrentPlan`'s own read/insert) before ever touching
 * `buildShortlist` — this fake implements exactly those, dispatched on SQL
 * prefix, the same narrow-on-purpose shape `ops.test.ts`'s fake documents.
 * Seeded with one existing `meal_plans` row so `getOrCreateCurrentPlan`
 * never needs the `INSERT ... RETURNING` branch.
 */
interface RecipeSeed {
  id: number
  slug: string
  title: string
  meal_type: string | null
  is_component?: number
}

function fakePickDb(recipes: RecipeSeed[], rotation: { recipe_id: number; position: number }[] = []) {
  function makeStatement(sql: string, params: unknown[] = []): D1PreparedStatement {
    const stmt = {
      bind: (...args: unknown[]) => makeStatement(sql, args),
      first: async <T,>() => {
        if (sql.includes('FROM meal_plans WHERE period_type')) return { id: 1, start_date: '2026-09-07' } as unknown as T
        throw new Error(`fakePickDb: unhandled .first() SQL: ${sql}`)
      },
      all: async <T,>() => {
        if (sql.startsWith('SELECT r.id, r.slug, r.title, r.meal_type')) {
          return {
            results: recipes.map((r) => ({
              id: r.id,
              slug: r.slug,
              title: r.title,
              meal_type: r.meal_type,
              cuisine: null,
              cook_time_minutes: 25,
              attributes: '[]',
              equipment: '[]',
              is_component: r.is_component ?? 0,
              last_planned_at: null,
              times_cooked: 0,
              hero_image_key: null,
            })),
          } as unknown as { results: T[] }
        }
        if (sql.startsWith('SELECT recipe_id, ingredient_id FROM recipe_ingredients')) return { results: [] } as unknown as { results: T[] }
        if (sql.startsWith('SELECT id, contains_allergens FROM ingredients')) return { results: [] } as unknown as { results: T[] }
        if (sql.startsWith('SELECT recipe_id, component_recipe_id FROM recipe_components')) return { results: [] } as unknown as { results: T[] }
        if (sql.startsWith('SELECT recipe_id, in_stock, expires_at FROM component_stock')) return { results: [] } as unknown as { results: T[] }
        if (sql.startsWith('SELECT rule_type, ingredient_id, scope FROM household_rules')) return { results: [] } as unknown as { results: T[] }
        if (sql.startsWith('SELECT recipe_id FROM meal_plan_entries')) return { results: [] } as unknown as { results: T[] }
        if (sql.startsWith('SELECT recipe_id, position FROM breakfast_rotation')) return { results: rotation } as unknown as { results: T[] }
        if (sql.startsWith('SELECT recipe_id, suggested_at, outcome FROM breakfast_suggestions')) return { results: [] } as unknown as { results: T[] }
        if (sql.startsWith('SELECT key, value FROM app_settings')) return { results: [] } as unknown as { results: T[] }
        throw new Error(`fakePickDb: unhandled .all() SQL: ${sql}`)
      },
      run: async () => ({ results: [], success: true, meta: {} }),
    }
    return stmt as unknown as D1PreparedStatement
  }
  return { prepare: (sql: string) => makeStatement(sql) } as unknown as D1Database
}

describe('postPick', () => {
  it('clamps breakfasts and snacks to [0, 14], same as the three existing slot counts', async () => {
    const db = fakePickDb([])
    const res = await postPick(db, { breakfasts: 999, snacks: -5 }, new Date('2026-09-10T12:00:00Z'))
    // Clamping happens before buildShortlist runs — an out-of-range count
    // must not reach the recommender or crash the request.
    expect(res.status).toBe(200)
  })

  it('excludes the standing rotation from the general shortlist, so a breakfast suggestion never repeats it', async () => {
    const db = fakePickDb(
      [
        { id: 401, slug: 'rotation-regular', title: 'Rotation Regular', meal_type: 'Breakfast' },
        { id: 402, slug: 'something-new', title: 'Something New', meal_type: 'Breakfast' },
      ],
      [{ recipe_id: 401, position: 0 }],
    )
    const res = await postPick(db, { breakfasts: 2, dinners: 0, lunches: 0, batchPrep: 0 }, new Date('2026-09-10T12:00:00Z'))
    const body = (await res.json()) as { cards: { slot: string; recipeId: number }[]; breakfasts: { recipeId: number }[] }

    // The rotation strip itself still lists 401 (auto-fill, unaffected).
    expect(body.breakfasts.map((b) => b.recipeId)).toContain(401)
    // But the breakfast SUGGESTION cards must never re-offer it.
    const suggestionIds = body.cards.filter((c) => c.slot === 'breakfast').map((c) => c.recipeId)
    expect(suggestionIds).not.toContain(401)
    expect(suggestionIds).toContain(402)
  })
})
