/**
 * §6.9's ingredient detail popup — `getIngredientDetail` in plans.ts. Real
 * join/GROUP BY correctness (the `recipe_ingredients` → `recipes` de-dup
 * for an ingredient used twice in one recipe) isn't provable with an
 * in-memory fake that doesn't execute real SQL — same boundary this
 * codebase already draws around every other join-heavy route handler
 * (getRecipeDetail, getPick, getPantry have no direct unit tests either;
 * see docs/PROGRESS.md's "Verified live" sections). These tests cover what
 * IS provable without a real database: the response shape, the
 * hide-the-machinery contract (`manual_override` never appears — §6.6;
 * `sourcing_type` is a DIFFERENT case, deliberately exposed as of Session 9
 * so the ingredient editor's round-trip doesn't silently blank it), 404s,
 * and the empty-substitutes short-circuit.
 */
import { describe, expect, it } from 'vitest'
import { getIngredientDetail, getSnackIngredients, searchIngredients } from './plans'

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
  // Phase 8 (migration 0008). Unlike manual_override, this one is
  // deliberately exposed — the ingredient popup owns its toggle. See
  // getIngredientDetail's docblock for why that distinction holds.
  never_purchase: 0,
  // Session 9: the ingredient editor writes these three (ops.ts's widened
  // ingredient.update), so this read has to return them too — see
  // IngredientDetail's docblock in src/lib/api.ts.
  sourcing_type: 'By Exception',
  preferred_brand: null,
  aliases: '["Root Ginger"]',
}

describe('getIngredientDetail', () => {
  it('shapes the response with plain field names — sourcingType/preferredBrand/aliases included, manual_override never leaked', async () => {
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
      sourcingType: 'By Exception',
      preferredBrand: null,
      aliases: ['Root Ginger'],
      cookingRoles: ['Wet Flavoring'],
      containsAllergens: [],
      neverPurchase: false,
      pantry: { status: 'in_stock', lastPurchasedAt: '2026-07-20T00:00:00.000Z' },
      substitutes: [],
      usedIn: { count: 0, recipes: [] },
      nutrition: null,
      unitWeights: [],
    })
    expect(JSON.stringify(body)).not.toMatch(/manual_override|manualOverride/)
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


  it('returns nutrition and unit weights when present on the ingredient', async () => {
    const db = fakeDb({
      ingredientRow: {
        ...baseRow,
        kcal_per_100g: 389,
        protein_g_per_100g: 16.9,
        carbs_g_per_100g: 66.3,
        fat_g_per_100g: 6.9,
        fiber_g_per_100g: 10.6,
        nutrition_source: 'usda_fdc',
        nutrition_fdc_id: 1101825,
        nutrition_updated_at: '2026-10-28T09:00:00Z',
      },
    })

    // Stub unit weights query for this test
    const origPrepare = db.prepare
    db.prepare = (sql: string) => {
      if (sql.includes('FROM ingredient_unit_weights')) {
        return {
          bind: () => ({
            all: async () => ({
              results: [
                { id: 1, unit: 'cup', grams_per_unit: 80, source: 'usda_fdc', note: '1 cup', updated_at: '2026-10-28T09:00:00Z' },
              ],
            }),
          }),
        } as unknown as ReturnType<typeof origPrepare>
      }
      return origPrepare(sql)
    }

    const res = await getIngredientDetail(db, '5')
    const body = (await res.json()) as { nutrition: unknown; unitWeights: unknown[] }
    expect(body.nutrition).toEqual({
      kcalPer100g: 389,
      proteinGPer100g: 16.9,
      carbsGPer100g: 66.3,
      fatGPer100g: 6.9,
      fiberGPer100g: 10.6,
      source: 'usda_fdc',
      fdcId: 1101825,
      updatedAt: '2026-10-28T09:00:00Z',
    })
    expect(body.unitWeights).toHaveLength(1)
    expect(body.unitWeights[0]).toEqual({
      id: 1,
      unit: 'cup',
      gramsPerUnit: 80,
      source: 'usda_fdc',
      note: '1 cup',
      updatedAt: '2026-10-28T09:00:00Z',
    })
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

describe('getSnackIngredients', () => {
  it('shapes each row and passes through preferredBrand/defaultStore/status', async () => {
    const rows = [
      { id: 1, name: 'Takis', preferred_brand: 'Fuego', default_store: 'Food Lion', status: 'out_of_stock' },
      { id: 2, name: 'Hummus', preferred_brand: null, default_store: null, status: null },
    ]
    const db = {
      prepare: (_sql: string) => ({ all: async <T>() => ({ results: rows as unknown as T[] }) }),
    } as unknown as D1Database

    const body = (await (await getSnackIngredients(db)).json()) as unknown[]
    expect(body).toEqual([
      { ingredientId: 1, name: 'Takis', preferredBrand: 'Fuego', defaultStore: 'Food Lion', status: 'out_of_stock' },
      { ingredientId: 2, name: 'Hummus', preferredBrand: null, defaultStore: null, status: null },
    ])
  })
})

describe('searchIngredients — aliases, plurals, and 2-char threshold', () => {
  const rows = [
    { id: 1, name: 'Green Onion', aliases: '["scallion","spring onion"]', default_store: 'Food Lion', grocery_location: '["Produce"]', never_purchase: 0 },
    { id: 2, name: 'Bell Pepper', aliases: '[]', default_store: 'Food Lion', grocery_location: '["Produce"]', never_purchase: 0 },
    { id: 3, name: 'Greek Yogurt', aliases: '[]', default_store: 'Food Lion', grocery_location: '["Dairy"]', never_purchase: 0 },
  ]
  const searchDb = {
    prepare: (_sql: string) => ({ all: async <T>() => ({ results: rows as unknown as T[] }) }),
  } as unknown as D1Database

  it('finds Green Onion via alias "scallion"', async () => {
    const body = (await (await searchIngredients(searchDb, 'scallion')).json()) as Array<{ name: string }>
    expect(body.map((r) => r.name)).toEqual(['Green Onion'])
  })

  it('finds Bell Pepper via plural "bell peppers"', async () => {
    const body = (await (await searchIngredients(searchDb, 'bell peppers')).json()) as Array<{ name: string }>
    expect(body.map((r) => r.name)).toEqual(['Bell Pepper'])
  })

  it('matches 2-character queries like "yo" and rejects 1-character queries', async () => {
    const two = (await (await searchIngredients(searchDb, 'yo')).json()) as Array<{ name: string }>
    expect(two.map((r) => r.name)).toEqual(['Greek Yogurt'])
    const one = (await (await searchIngredients(searchDb, 'y')).json()) as Array<{ name: string }>
    expect(one).toEqual([])
  })

  it('finds culinary synonyms bidirectionally even when aliases are empty', async () => {
    const synRows = [
      { id: 1, name: 'Green Onion', aliases: '[]', default_store: 'Food Lion', grocery_location: '["Produce"]', never_purchase: 0 },
      { id: 2, name: 'Chickpeas', aliases: '[]', default_store: 'Food Lion', grocery_location: '["Canned Goods & Broths"]', never_purchase: 0 },
      { id: 3, name: 'Bell Pepper', aliases: '[]', default_store: 'Food Lion', grocery_location: '["Produce"]', never_purchase: 0 },
      { id: 4, name: 'Scallion', aliases: '[]', default_store: 'Food Lion', grocery_location: '["Produce"]', never_purchase: 0 },
    ]
    const synDb = {
      prepare: (_sql: string) => ({ all: async <T>() => ({ results: synRows as unknown as T[] }) }),
    } as unknown as D1Database

    const res1 = (await (await searchIngredients(synDb, 'scallions')).json()) as Array<{ name: string }>
    expect(res1.map((r) => r.name)).toEqual(['Scallion', 'Green Onion'])

    const res2 = (await (await searchIngredients(synDb, 'green onion')).json()) as Array<{ name: string }>
    expect(res2.map((r) => r.name)).toEqual(['Green Onion', 'Scallion'])

    const res3 = (await (await searchIngredients(synDb, 'garbanzo')).json()) as Array<{ name: string }>
    expect(res3.map((r) => r.name)).toEqual(['Chickpeas'])

    const neg = (await (await searchIngredients(synDb, 'black pepper')).json()) as Array<{ name: string }>
    expect(neg).toEqual([])
  })
})
