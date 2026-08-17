/**
 * §6.9's ingredient detail popup — `getIngredientDetail` in plans.ts. Real
 * join/GROUP BY correctness (the `recipe_ingredients` → `recipes` de-dup
 * for an ingredient used twice in one recipe) isn't provable with an
 * in-memory fake that doesn't execute real SQL — same boundary this
 * codebase already draws around every other join-heavy route handler
 * (getRecipeDetail, getPick, getPantry have no direct unit tests either;
 * see docs/PROGRESS.md's "Verified live" sections). These tests cover what
 * IS provable without a real database: the response shape, the
 * hide-the-machinery contract (sourcing_type/manual_override never appear
 * — §6.6), 404s, and the empty-substitutes short-circuit.
 */
import { describe, expect, it } from 'vitest'
import { getIngredientDetail } from './plans'

interface FakeDbOptions {
  ingredientRow: Record<string, unknown> | null
  substituteRows?: Record<string, unknown>[]
  usedInRows?: Record<string, unknown>[]
}

/** Dispatches by a distinguishing substring in the SQL text, like routes/grocery.test.ts's fakeDb. */
function fakeDb({ ingredientRow, substituteRows = [], usedInRows = [] }: FakeDbOptions) {
  const db = {
    prepare: (sql: string) => ({
      bind: (..._args: unknown[]) => ({
        first: async <T>() => (sql.includes('FROM ingredients i') ? (ingredientRow as unknown as T) : (null as unknown as T)),
        all: async <T>() => {
          if (sql.includes('FROM ingredients s')) return { results: substituteRows } as unknown as { results: T[] }
          if (sql.includes('FROM recipe_ingredients')) return { results: usedInRows } as unknown as { results: T[] }
          return { results: [] } as unknown as { results: T[] }
        },
      }),
    }),
  }
  return db as unknown as D1Database
}

const baseRow = {
  id: 5,
  name: 'Ginger',
  ingredient_type: 'Vegetable',
  grocery_location: '["Produce"]',
  default_store: 'Food Lion',
  is_specialty: 0,
  cooking_roles: '["Wet Flavoring"]',
  usage_frequency: 'Weekly',
  contains_allergens: '[]',
  substitutes: '[]',
  pantry_status: 'in_stock',
  last_purchased_at: '2026-07-20T00:00:00.000Z',
  // Phase 8 (migration 0008). Unlike sourcing_type/manual_override, this one
  // is deliberately exposed — the ingredient popup owns its toggle. See
  // getIngredientDetail's docblock for why that distinction holds.
  never_purchase: 0,
}

describe('getIngredientDetail', () => {
  it('shapes the response with plain field names and never leaks sourcing_type or manual_override', async () => {
    const db = fakeDb({ ingredientRow: baseRow })

    const res = await getIngredientDetail(db, '5')
    expect(res.status).toBe(200)
    const body = await res.json()

    expect(body).toEqual({
      id: 5,
      name: 'Ginger',
      ingredientType: 'Vegetable',
      defaultStore: 'Food Lion',
      isSpecialtyStore: false,
      groceryLocation: ['Produce'],
      usageFrequency: 'Weekly',
      cookingRoles: ['Wet Flavoring'],
      containsAllergens: [],
      neverPurchase: false,
      pantry: { status: 'in_stock', lastPurchasedAt: '2026-07-20T00:00:00.000Z' },
      substitutes: [],
      usedIn: { count: 0, recipes: [] },
    })
    expect(JSON.stringify(body)).not.toMatch(/sourcing_type|sourcingType|manual_override|manualOverride/)
  })

  it('resolves substitute ids to names and pantry status', async () => {
    const db = fakeDb({
      ingredientRow: { ...baseRow, substitutes: '[12, 40]' },
      substituteRows: [
        { id: 12, name: 'Shallot', pantry_status: 'in_stock' },
        { id: 40, name: 'White Onion', pantry_status: null },
      ],
    })

    const body = (await (await getIngredientDetail(db, '5')).json()) as { substitutes: unknown }
    expect(body.substitutes).toEqual([
      { id: 12, name: 'Shallot', pantryStatus: 'in_stock' },
      { id: 40, name: 'White Onion', pantryStatus: null },
    ])
  })

  it('skips the substitutes query entirely when the ingredient has none', async () => {
    let substitutesQueried = false
    const db = {
      prepare: (sql: string) => ({
        bind: () => ({
          first: async () => baseRow, // substitutes: '[]'
          all: async () => {
            if (sql.includes('FROM ingredients s')) substitutesQueried = true
            return { results: [] }
          },
        }),
      }),
    } as unknown as D1Database

    await getIngredientDetail(db, '5')
    expect(substitutesQueried).toBe(false)
  })

  it('marks a GMart-sourced ingredient as a specialty store, mirroring the DB-derived column', async () => {
    const db = fakeDb({ ingredientRow: { ...baseRow, default_store: 'GMart', is_specialty: 1 } })
    const body = (await (await getIngredientDetail(db, '5')).json()) as { isSpecialtyStore: boolean }
    expect(body.isSpecialtyStore).toBe(true)
  })

  it('reports "used in" recipes ordered as the query specifies, with component/times-cooked passed through', async () => {
    const db = fakeDb({
      ingredientRow: baseRow,
      usedInRows: [
        { slug: 'ginger-beef', title: 'Ginger Beef', is_component: 0, times_cooked: 4 },
        { slug: 'chicken-marinade', title: 'Chicken Marinade', is_component: 1, times_cooked: 0 },
      ],
    })

    const body = (await (await getIngredientDetail(db, '5')).json()) as { usedIn: { count: number; recipes: unknown[] } }
    expect(body.usedIn.count).toBe(2)
    expect(body.usedIn.recipes).toEqual([
      { slug: 'ginger-beef', title: 'Ginger Beef', isComponent: false, timesCooked: 4 },
      { slug: 'chicken-marinade', title: 'Chicken Marinade', isComponent: true, timesCooked: 0 },
    ])
  })

  it('404s for an unknown ingredient id', async () => {
    const db = fakeDb({ ingredientRow: null })
    const res = await getIngredientDetail(db, '999999')
    expect(res.status).toBe(404)
  })

  it('404s for a non-numeric id without ever querying the database', async () => {
    let queried = false
    const db = {
      prepare: () => {
        queried = true
        return { bind: () => ({ first: async () => null, all: async () => ({ results: [] }) }) }
      },
    } as unknown as D1Database

    const res = await getIngredientDetail(db, 'all')
    expect(res.status).toBe(404)
    expect(queried).toBe(false)
  })
})
