/**
 * `ingredients/merge.ts` reads every table it touches before writing to it
 * (see that file's header), so — same reasoning as `routes/ops.test.ts`'s
 * `recipe.delete` tests and `text-rules.test.ts` — this needs a fake that
 * actually applies the emitted statements against in-memory tables, not
 * one that only records call shape. Dispatches on exact SQL prefixes this
 * file's builder is known to emit, trimmed to the tables it touches:
 * `ingredients`, `household_rules`, `recipe_ingredients`, `grocery_items`,
 * `pantry_state`, `ingredient_text_rules`.
 *
 * The three HAZARD tests (allergen union, pantry_state PK conflict,
 * substitutes rewrite) are proven through real state, not just statement
 * shape — and the allergen test goes one step further and proves the
 * merged allergen actually re-fires `grocery/rules.ts`'s `matchesRule`
 * against migration 0004's seeded D6 peanut rule, per this phase's
 * instructions: "prove the rule still bites, don't just read a column."
 */
import { describe, expect, it } from 'vitest'
import { buildIngredientMergeStatements } from './merge'
import { matchesRule, type DietaryRule, type RuleIngredient } from '../grocery/rules'
import { isNeverRecommend } from '../pick/constraints'
import type { Candidate } from '../pick/types'

interface IngredientRow {
  id: number
  name: string
  aliases: string
  contains_allergens: string
  substitutes: string
  updated_at: string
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

interface RecipeIngredientRow {
  id: number
  ingredient_id: number | null
}

interface GroceryItemRow {
  id: number
  ingredient_id: number | null
  substituted_ingredient_id: number | null
}

interface PantryStateRow {
  ingredient_id: number
  status: string
  last_purchased_at: string | null
}

interface TextRuleRow {
  normalized_text: string
  ingredient_id: number | null
  updated_at: string
}

interface UnitWeightRow {
  ingredient_id: number
  unit: string
  grams_per_unit: number
  source: string
  note: string | null
  updated_at: string
}

interface Tables {
  ingredients: IngredientRow[]
  household_rules: HouseholdRuleRow[]
  recipe_ingredients: RecipeIngredientRow[]
  grocery_items: GroceryItemRow[]
  pantry_state: PantryStateRow[]
  ingredient_text_rules: TextRuleRow[]
  ingredient_unit_weights: UnitWeightRow[]
}

function emptyTables(): Tables {
  return { ingredients: [], household_rules: [], recipe_ingredients: [], grocery_items: [], pantry_state: [], ingredient_text_rules: [], ingredient_unit_weights: [] }
}

function applyWrite(tables: Tables, sql: string, params: unknown[]): void {
  // No `AND updated_at <= ?` on any of the three below — see merge.ts's
  // "Why none of these writes carries the usual LWW guard" section. The
  // fake mirrors the real statements exactly, guard included or omitted,
  // because the absence of that guard is itself load-bearing D6 behaviour
  // (see the "arrives after a newer edit" regression test).
  if (sql.startsWith('UPDATE ingredients SET kcal_per_100g = ?')) {
    const [kcal, protein, carbs, fat, fiber, source, fdcId, nutritionUpdatedAt, updatedAt, id] = params as [
      number | null, number | null, number | null, number | null, number | null, string | null, number | null, string | null, string, number
    ]
    tables.ingredients = tables.ingredients.map((r) =>
      r.id === id
        ? {
            ...r,
            kcal_per_100g: kcal,
            protein_g_per_100g: protein,
            carbs_g_per_100g: carbs,
            fat_g_per_100g: fat,
            fiber_g_per_100g: fiber,
            nutrition_source: source,
            nutrition_fdc_id: fdcId,
            nutrition_updated_at: nutritionUpdatedAt,
            updated_at: updatedAt,
          }
        : r
    )
    return
  }
  if (sql.startsWith('INSERT OR IGNORE INTO ingredient_unit_weights')) {
    const [targetId, sourceId] = params as [number, number]
    const sourceWeights = tables.ingredient_unit_weights.filter((w) => w.ingredient_id === sourceId)
    for (const sw of sourceWeights) {
      if (!tables.ingredient_unit_weights.some((tw) => tw.ingredient_id === targetId && tw.unit === sw.unit)) {
        tables.ingredient_unit_weights.push({ ...sw, ingredient_id: targetId })
      }
    }
    return
  }
  if (sql.startsWith('UPDATE ingredients SET contains_allergens = ?, updated_at = ? WHERE id = ?')) {
    const [containsAllergens, updatedAt, id] = params as [string, string, number]
    tables.ingredients = tables.ingredients.map((r) => (r.id === id ? { ...r, contains_allergens: containsAllergens, updated_at: updatedAt } : r))
    return
  }
  if (sql.startsWith('UPDATE ingredients SET substitutes = ?, updated_at = ? WHERE id = ?')) {
    const [substitutes, updatedAt, id] = params as [string, string, number]
    tables.ingredients = tables.ingredients.map((r) => (r.id === id ? { ...r, substitutes, updated_at: updatedAt } : r))
    return
  }
  if (sql.startsWith('UPDATE ingredients SET aliases = ?, updated_at = ? WHERE id = ?')) {
    const [aliases, updatedAt, id] = params as [string, string, number]
    tables.ingredients = tables.ingredients.map((r) => (r.id === id ? { ...r, aliases, updated_at: updatedAt } : r))
    return
  }
  if (sql.startsWith('DELETE FROM ingredients WHERE id = ?')) {
    const [id] = params as [number]
    tables.ingredients = tables.ingredients.filter((r) => r.id !== id)
    tables.ingredient_unit_weights = tables.ingredient_unit_weights.filter((w) => w.ingredient_id !== id)
    return
  }
  if (sql.startsWith('DELETE FROM household_rules WHERE id = ?')) {
    const [id] = params as [number]
    tables.household_rules = tables.household_rules.filter((r) => r.id !== id)
    return
  }
  if (sql.startsWith('UPDATE household_rules SET ingredient_id = ? WHERE id = ?')) {
    const [ingredientId, id] = params as [number, number]
    tables.household_rules = tables.household_rules.map((r) => (r.id === id ? { ...r, ingredient_id: ingredientId } : r))
    return
  }
  if (sql.startsWith('UPDATE recipe_ingredients SET ingredient_id = ? WHERE ingredient_id = ?')) {
    const [newId, oldId] = params as [number, number]
    tables.recipe_ingredients = tables.recipe_ingredients.map((r) => (r.ingredient_id === oldId ? { ...r, ingredient_id: newId } : r))
    return
  }
  if (sql.startsWith('UPDATE grocery_items SET ingredient_id = ? WHERE ingredient_id = ?')) {
    const [newId, oldId] = params as [number, number]
    tables.grocery_items = tables.grocery_items.map((r) => (r.ingredient_id === oldId ? { ...r, ingredient_id: newId } : r))
    return
  }
  if (sql.startsWith('UPDATE grocery_items SET substituted_ingredient_id = ? WHERE substituted_ingredient_id = ?')) {
    const [newId, oldId] = params as [number, number]
    tables.grocery_items = tables.grocery_items.map((r) => (r.substituted_ingredient_id === oldId ? { ...r, substituted_ingredient_id: newId } : r))
    return
  }
  if (sql.startsWith('UPDATE pantry_state SET ingredient_id = ? WHERE ingredient_id = ?')) {
    const [newId, oldId] = params as [number, number]
    tables.pantry_state = tables.pantry_state.map((r) => (r.ingredient_id === oldId ? { ...r, ingredient_id: newId } : r))
    return
  }
  if (sql.startsWith('UPDATE pantry_state SET last_purchased_at = ? WHERE ingredient_id = ?')) {
    const [lastPurchasedAt, id] = params as [string | null, number]
    tables.pantry_state = tables.pantry_state.map((r) => (r.ingredient_id === id ? { ...r, last_purchased_at: lastPurchasedAt } : r))
    return
  }
  if (sql.startsWith('DELETE FROM pantry_state WHERE ingredient_id = ?')) {
    const [id] = params as [number]
    tables.pantry_state = tables.pantry_state.filter((r) => r.ingredient_id !== id)
    return
  }
  if (sql.startsWith('UPDATE ingredient_text_rules SET ingredient_id = ?, updated_at = ? WHERE ingredient_id = ?')) {
    const [newId, updatedAt, oldId] = params as [number, string, number]
    tables.ingredient_text_rules = tables.ingredient_text_rules.map((r) => (r.ingredient_id === oldId ? { ...r, ingredient_id: newId, updated_at: updatedAt } : r))
    return
  }
  throw new Error(`fakeDb: unhandled write SQL: ${sql}`)
}

function fakeDb(seed: Partial<Tables> = {}) {
  const tables: Tables = { ...emptyTables(), ...seed }

  function makeStatement(sql: string, params: unknown[] = []): {
    sql: string
    params: unknown[]
    bind: (...args: unknown[]) => ReturnType<typeof makeStatement>
    first: <T>() => Promise<T | null>
    all: <T>() => Promise<{ results: T[] }>
    run: () => Promise<{ results: never[]; success: true; meta: object }>
  } {
    return {
      sql,
      params,
      bind: (...args: unknown[]) => makeStatement(sql, args),
      // No type parameter: this builder never calls `.first()` (every read
      // it makes is an `.all()`), so there is no row shape to be generic
      // over — an unused `<T>` here is just a lint warning pretending to be
      // an interface.
      first: async () => {
        throw new Error(`fakeDb: unhandled .first() SQL: ${sql}`)
      },
      all: async <T,>() => {
        if (sql.startsWith('SELECT id, name, aliases, contains_allergens')) {
          const ids = params as number[]
          return { results: tables.ingredients.filter((r) => ids.includes(r.id)) } as unknown as { results: T[] }
        }
        if (sql.startsWith('SELECT id, ingredient_id, rule_type, scope FROM household_rules WHERE ingredient_id IN')) {
          const ids = params as number[]
          return { results: tables.household_rules.filter((r) => ids.includes(r.ingredient_id)) } as unknown as { results: T[] }
        }
        if (sql.startsWith('SELECT ingredient_id, last_purchased_at FROM pantry_state WHERE ingredient_id IN')) {
          const ids = params as number[]
          return { results: tables.pantry_state.filter((r) => ids.includes(r.ingredient_id)) } as unknown as { results: T[] }
        }
        if (sql.startsWith('SELECT id, substitutes FROM ingredients;')) {
          return { results: tables.ingredients.map((r) => ({ id: r.id, substitutes: r.substitutes })) } as unknown as { results: T[] }
        }
        throw new Error(`fakeDb: unhandled .all() SQL: ${sql}`)
      },
      run: async () => {
        applyWrite(tables, sql, params)
        return { results: [], success: true, meta: {} }
      },
    }
  }

  const db = { prepare: (sql: string) => makeStatement(sql) }
  return { db: db as unknown as D1Database, tables }
}

async function runAll(stmts: D1PreparedStatement[]): Promise<void> {
  for (const s of stmts) await s.run()
}

const ing = (over: Partial<IngredientRow> & { id: number; name: string }): IngredientRow => ({
  aliases: '[]',
  contains_allergens: '[]',
  substitutes: '[]',
  updated_at: '1970-01-01T00:00:00.000Z',
  ...over,
})

describe('buildIngredientMergeStatements — validation', () => {
  it('rejects merging an ingredient into itself', async () => {
    const { db } = fakeDb({ ingredients: [ing({ id: 1, name: 'Onion' })] })
    await expect(buildIngredientMergeStatements(db, { sourceId: 1, targetId: 1 }, '2026-08-17T10:00:00.000Z')).rejects.toThrow(/itself/i)
  })

  it('rejects a missing source ingredient', async () => {
    const { db } = fakeDb({ ingredients: [ing({ id: 2, name: 'Onion' })] })
    await expect(buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-08-17T10:00:00.000Z')).rejects.toThrow(/source/i)
  })

  it('rejects a missing target ingredient', async () => {
    const { db } = fakeDb({ ingredients: [ing({ id: 1, name: 'Onion' })] })
    await expect(buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-08-17T10:00:00.000Z')).rejects.toThrow(/target/i)
  })
})

describe('buildIngredientMergeStatements — HAZARD 1: allergen union fires the D6 rule', () => {
  it('carries the source allergen onto the target, and matchesRule fires the real D6 peanut rule afterward', async () => {
    const { db, tables } = fakeDb({
      ingredients: [
        ing({ id: 1, name: 'Peanut Oil', contains_allergens: '["peanuts"]' }),
        ing({ id: 2, name: 'Neutral Oil', contains_allergens: '[]' }),
      ],
    })

    await runAll(await buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-08-17T10:00:00.000Z'))

    const merged = tables.ingredients.find((r) => r.id === 2)!
    expect(JSON.parse(merged.contains_allergens)).toEqual(['peanuts'])

    // Migration 0004's seeded D6 row, verbatim.
    const peanutRule: DietaryRule = { ruleType: 'never_recommend', ingredientId: null, scope: 'peanuts' }
    const mergedIngredient: RuleIngredient = { id: 2, containsAllergens: JSON.parse(merged.contains_allergens) }
    expect(matchesRule(peanutRule, mergedIngredient)).toBe(true)
  })

  /**
   * Regression, caught in review rather than by a failing test. Every other
   * mutating write in this codebase ends `AND updated_at <= ?clientTs`, and
   * the merge builder originally did too — but step 9's `DELETE FROM
   * ingredients` cannot be guarded that way, so guarding the companion
   * writes made the merge *partial* instead of safer: a merge arriving with
   * a `clientTs` older than the target's `updated_at` (an ordinary outcome
   * for one queued offline and delivered after a store edit made from the
   * ingredient popup) silently skipped the allergen union while still
   * deleting the source. That is exactly the D6 hole HAZARD 1 exists to
   * close, reopened by the guard meant to be a safety feature.
   *
   * The target below was edited a full day AFTER the merge op's timestamp.
   * The union must still land.
   */
  it('still unions allergens when the merge arrives with an older clientTs than the target row — a stale merge must never half-apply', async () => {
    const { db, tables } = fakeDb({
      ingredients: [
        ing({ id: 1, name: 'Peanut Oil', contains_allergens: '["peanuts"]' }),
        ing({ id: 2, name: 'Neutral Oil', contains_allergens: '[]', updated_at: '2026-08-18T00:00:00.000Z' }),
      ],
    })

    await runAll(await buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-08-17T10:00:00.000Z'))

    const merged = tables.ingredients.find((r) => r.id === 2)!
    const peanutRule: DietaryRule = { ruleType: 'never_recommend', ingredientId: null, scope: 'peanuts' }
    expect(matchesRule(peanutRule, { id: 2, containsAllergens: JSON.parse(merged.contains_allergens) })).toBe(true)
    // The other half of the invariant: the source really is gone, so a
    // passing assertion above can't be explained by the merge no-opping.
    expect(tables.ingredients.find((r) => r.id === 1)).toBeUndefined()
  })

  it('dedupes overlapping allergens rather than concatenating', async () => {
    const { db, tables } = fakeDb({
      ingredients: [
        ing({ id: 1, name: 'Peanut Butter', contains_allergens: '["peanuts","soy"]' }),
        ing({ id: 2, name: 'Peanut Spread', contains_allergens: '["peanuts"]' }),
      ],
    })
    await runAll(await buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-08-17T10:00:00.000Z'))
    const merged = tables.ingredients.find((r) => r.id === 2)!
    expect(JSON.parse(merged.contains_allergens).sort()).toEqual(['peanuts', 'soy'])
  })
})

describe('never_purchase is not a dietary rule', () => {
  it('an ingredient flagged never_purchase does not make matchesRule or isNeverRecommend fire — "I don\'t buy this" is not "never recommend this"', () => {
    // never_purchase lives on the ingredients row (migration 0008) and is
    // never read by RuleIngredient, matchesRule, or isNeverRecommend at
    // all — there is no code path from one concept to the other. Modeled
    // here directly against the real matching functions rather than
    // through a builder, because neither text-rules.ts nor merge.ts ever
    // touches household_rules on account of never_purchase — that absence
    // of a code path IS the guarantee.
    const neverPurchaseIngredient: RuleIngredient = { id: 99, containsAllergens: [] }
    const rules: DietaryRule[] = [{ ruleType: 'never_recommend', ingredientId: null, scope: 'peanuts' }]
    expect(rules.some((r) => matchesRule(r, neverPurchaseIngredient))).toBe(false)

    const candidate: Candidate = {
      recipeId: 1,
      slug: 'test-recipe',
      title: 'Test Recipe',
      mealType: 'Main',
      cuisine: null,
      cookTimeMinutes: 30,
      attributes: [],
      equipment: [],
      isComponent: false,
      heroImageKey: null,
      lastPlannedAt: null,
      timesCooked: 0,
      ingredients: [neverPurchaseIngredient],
      requiredComponents: [],
    }
    expect(isNeverRecommend(candidate, rules)).toBe(false)
  })

  it('buildNeverPurchaseTextStatements-style rules never touch household_rules — the merge builder does not either', async () => {
    // Regression against a specific way the two concepts could collapse:
    // a future edit to buildIngredientMergeStatements starts writing
    // household_rules from ingredients.never_purchase. Assert no statement
    // this builder emits ever mentions household_rules unless the source
    // ALREADY had a real household_rules row (§D6, orthogonal to
    // never_purchase entirely).
    const { db } = fakeDb({
      ingredients: [ing({ id: 1, name: 'Peanut Oil' }), ing({ id: 2, name: 'Neutral Oil' })],
    })
    const stmts = await buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-08-17T10:00:00.000Z')
    expect(stmts.every((s) => !(s as unknown as { sql: string }).sql?.includes('household_rules'))).toBe(true)
  })
})

describe('buildIngredientMergeStatements — household_rules repoint does not duplicate', () => {
  it('drops the redundant source rule and keeps exactly one on the target', async () => {
    const { db, tables } = fakeDb({
      ingredients: [ing({ id: 1, name: 'Pork Belly' }), ing({ id: 2, name: 'Pork Shoulder' })],
      household_rules: [
        { id: 10, ingredient_id: 1, rule_type: 'solo_lunch_only', scope: null },
        { id: 11, ingredient_id: 2, rule_type: 'solo_lunch_only', scope: null },
      ],
    })
    await runAll(await buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-08-17T10:00:00.000Z'))
    const survivors = tables.household_rules.filter((r) => r.ingredient_id === 2)
    expect(survivors).toHaveLength(1)
    expect(survivors[0].id).toBe(11)
    expect(tables.household_rules.find((r) => r.id === 10)).toBeUndefined()
  })

  it('repoints a genuinely new rule rather than dropping it', async () => {
    const { db, tables } = fakeDb({
      ingredients: [ing({ id: 1, name: 'Shrimp Paste' }), ing({ id: 2, name: 'Fish Sauce' })],
      household_rules: [{ id: 10, ingredient_id: 1, rule_type: 'minimize', scope: null }],
    })
    await runAll(await buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-08-17T10:00:00.000Z'))
    expect(tables.household_rules).toEqual([{ id: 10, ingredient_id: 2, rule_type: 'minimize', scope: null }])
  })
})

describe('buildIngredientMergeStatements — HAZARD 2: pantry_state PK conflict', () => {
  it('both exist: target wins, source is deleted, last_purchased_at is the LATER of the two', async () => {
    const { db, tables } = fakeDb({
      ingredients: [ing({ id: 1, name: 'Red Onion' }), ing({ id: 2, name: 'Yellow Onion' })],
      pantry_state: [
        { ingredient_id: 1, status: 'in_stock', last_purchased_at: '2026-08-15T00:00:00.000Z' },
        { ingredient_id: 2, status: 'out_of_stock', last_purchased_at: '2026-08-10T00:00:00.000Z' },
      ],
    })
    await runAll(await buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-08-17T10:00:00.000Z'))
    expect(tables.pantry_state).toHaveLength(1)
    const survivor = tables.pantry_state[0]
    expect(survivor.ingredient_id).toBe(2)
    // Target's own status wins (not overwritten from the source)...
    expect(survivor.status).toBe('out_of_stock')
    // ...but last_purchased_at takes the later of the two real dates.
    expect(survivor.last_purchased_at).toBe('2026-08-15T00:00:00.000Z')
  })

  it('only the source has a row: it moves to the target id, no PK error', async () => {
    const { db, tables } = fakeDb({
      ingredients: [ing({ id: 1, name: 'Red Onion' }), ing({ id: 2, name: 'Yellow Onion' })],
      pantry_state: [{ ingredient_id: 1, status: 'in_stock', last_purchased_at: '2026-08-15T00:00:00.000Z' }],
    })
    await runAll(await buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-08-17T10:00:00.000Z'))
    expect(tables.pantry_state).toEqual([{ ingredient_id: 2, status: 'in_stock', last_purchased_at: '2026-08-15T00:00:00.000Z' }])
  })

  it('neither has a row: nothing is emitted for pantry_state', async () => {
    const { db, tables } = fakeDb({
      ingredients: [ing({ id: 1, name: 'Red Onion' }), ing({ id: 2, name: 'Yellow Onion' })],
    })
    await runAll(await buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-08-17T10:00:00.000Z'))
    expect(tables.pantry_state).toEqual([])
  })
})

describe('buildIngredientMergeStatements — HAZARD 3: substitutes rewrite dedupes', () => {
  it('an ingredient listing both source and target ends up with target only once', async () => {
    const { db, tables } = fakeDb({
      ingredients: [
        ing({ id: 1, name: 'Red Onion' }),
        ing({ id: 2, name: 'Yellow Onion' }),
        ing({ id: 3, name: 'White Onion', substitutes: '[1, 2]' }),
      ],
    })
    await runAll(await buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-08-17T10:00:00.000Z'))
    const row = tables.ingredients.find((r) => r.id === 3)!
    expect(JSON.parse(row.substitutes)).toEqual([2])
  })

  it("the target's own array never ends up containing itself", async () => {
    const { db, tables } = fakeDb({
      ingredients: [ing({ id: 1, name: 'Red Onion' }), ing({ id: 2, name: 'Yellow Onion', substitutes: '[1]' })],
    })
    await runAll(await buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-08-17T10:00:00.000Z'))
    const row = tables.ingredients.find((r) => r.id === 2)!
    expect(JSON.parse(row.substitutes)).toEqual([])
  })

  it('an unrelated ingredient not referencing the source is left untouched', async () => {
    const { db, tables } = fakeDb({
      ingredients: [
        ing({ id: 1, name: 'Red Onion' }),
        ing({ id: 2, name: 'Yellow Onion' }),
        ing({ id: 3, name: 'Garlic', substitutes: '[2]', updated_at: '2026-08-16T00:00:00.000Z' }),
      ],
    })
    await runAll(await buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-08-17T10:00:00.000Z'))
    const row = tables.ingredients.find((r) => r.id === 3)!
    expect(row.substitutes).toBe('[2]')
    expect(row.updated_at).toBe('2026-08-16T00:00:00.000Z') // untouched — no write was emitted at all
  })
})

describe('buildIngredientMergeStatements — the rest of the merge', () => {
  it('repoints recipe_ingredients, both grocery_items columns, and ingredient_text_rules, then hard-deletes the source', async () => {
    const { db, tables } = fakeDb({
      ingredients: [ing({ id: 1, name: 'Red Onion' }), ing({ id: 2, name: 'Yellow Onion' })],
      recipe_ingredients: [{ id: 100, ingredient_id: 1 }],
      grocery_items: [
        { id: 200, ingredient_id: 1, substituted_ingredient_id: null },
        { id: 201, ingredient_id: 5, substituted_ingredient_id: 1 },
      ],
      ingredient_text_rules: [{ normalized_text: 'red onion', ingredient_id: 1, updated_at: '1970-01-01T00:00:00.000Z' }],
    })
    await runAll(await buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-08-17T10:00:00.000Z'))

    expect(tables.recipe_ingredients).toEqual([{ id: 100, ingredient_id: 2 }])
    expect(tables.grocery_items).toEqual([
      { id: 200, ingredient_id: 2, substituted_ingredient_id: null },
      { id: 201, ingredient_id: 5, substituted_ingredient_id: 2 },
    ])
    expect(tables.ingredient_text_rules[0].ingredient_id).toBe(2)
    expect(tables.ingredients.find((r) => r.id === 1)).toBeUndefined()
  })

  it('the target gains the source name and source aliases, deduped', async () => {
    const { db, tables } = fakeDb({
      ingredients: [
        ing({ id: 1, name: 'Scallion', aliases: '["Green Onion Tops"]' }),
        ing({ id: 2, name: 'Green Onion', aliases: '["Green Onion Tops"]' }),
      ],
    })
    await runAll(await buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-08-17T10:00:00.000Z'))
    const merged = tables.ingredients.find((r) => r.id === 2)!
    const aliases = JSON.parse(merged.aliases) as string[]
    expect(aliases).toContain('Scallion')
    // "Green Onion Tops" already present on the target — must not duplicate.
    expect(aliases.filter((a) => a === 'Green Onion Tops')).toHaveLength(1)
  })

  it("does not carry over the target's never_purchase, default_store, or ingredient_type — no statement touches those columns", async () => {
    const { db } = fakeDb({
      ingredients: [ing({ id: 1, name: 'Red Onion' }), ing({ id: 2, name: 'Yellow Onion' })],
    })
    const stmts = (await buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-08-17T10:00:00.000Z')) as unknown as { sql: string }[]
    for (const s of stmts) {
      expect(s.sql).not.toMatch(/never_purchase/)
      expect(s.sql).not.toMatch(/default_store/)
      expect(s.sql).not.toMatch(/ingredient_type/)
    }
  })
})


describe('buildIngredientMergeStatements — nutrition and unit weights (Phase E4)', () => {
  it('target value wins, and source fills target nulls with provenance preserved', async () => {
    const { db, tables } = fakeDb({
      ingredients: [
        ing({
          id: 1,
          name: 'Rolled Oats (Old Fashioned)',
          kcal_per_100g: 389,
          protein_g_per_100g: 16.9,
          carbs_g_per_100g: null, // missing carbs on source
          fat_g_per_100g: 6.9,
          fiber_g_per_100g: 10.6,
          nutrition_source: 'usda_fdc',
          nutrition_fdc_id: 1101825,
          nutrition_updated_at: '2026-10-27T00:00:00Z',
        }),
        ing({
          id: 2,
          name: 'Oats',
          kcal_per_100g: 375, // target has its own kcal (target wins!)
          protein_g_per_100g: null, // target lacks protein (source fills!)
          carbs_g_per_100g: 68.0, // target has carbs
          fat_g_per_100g: null,
          fiber_g_per_100g: null,
          nutrition_source: 'manual',
          nutrition_fdc_id: null,
          nutrition_updated_at: '2026-10-26T00:00:00Z',
        }),
      ],
    })

    const stmts = await buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-10-28T12:00:00.000Z')
    await runAll(stmts)

    const survivor = tables.ingredients.find((r) => r.id === 2)!
    expect(survivor).toBeDefined()
    expect(survivor.kcal_per_100g).toBe(375) // target won
    expect(survivor.protein_g_per_100g).toBe(16.9) // filled from source
    expect(survivor.carbs_g_per_100g).toBe(68.0) // target won
    expect(survivor.fat_g_per_100g).toBe(6.9) // filled from source
    expect(survivor.fiber_g_per_100g).toBe(10.6) // filled from source
    // Target already had nutrition, so target source ('manual') is kept
    expect(survivor.nutrition_source).toBe('manual')
  })

  it('repoints unit weights to target without overwriting existing target unit weight', async () => {
    const { db, tables } = fakeDb({
      ingredients: [ing({ id: 1, name: 'Garlic Bulb' }), ing({ id: 2, name: 'Garlic' })],
      ingredient_unit_weights: [
        { ingredient_id: 1, unit: 'clove', grams_per_unit: 4, source: 'manual', note: null, updated_at: '2026-10-27T00:00:00Z' },
        { ingredient_id: 1, unit: 'head', grams_per_unit: 45, source: 'usda_fdc', note: '1 head', updated_at: '2026-10-27T00:00:00Z' },
        { ingredient_id: 2, unit: 'clove', grams_per_unit: 3, source: 'manual', note: null, updated_at: '2026-10-26T00:00:00Z' },
      ],
    })

    const stmts = await buildIngredientMergeStatements(db, { sourceId: 1, targetId: 2 }, '2026-10-28T12:00:00.000Z')
    await runAll(stmts)

    // Source is deleted
    expect(tables.ingredients.some((r) => r.id === 1)).toBe(false)
    // Target kept its own clove weight (3g, not source's 4g)
    const targetClove = tables.ingredient_unit_weights.find((w) => w.ingredient_id === 2 && w.unit === 'clove')
    expect(targetClove?.grams_per_unit).toBe(3)
    // Target gained the unique head weight (45g) from source
    const targetHead = tables.ingredient_unit_weights.find((w) => w.ingredient_id === 2 && w.unit === 'head')
    expect(targetHead?.grams_per_unit).toBe(45)
    // No orphan weights for source 1 remain
    expect(tables.ingredient_unit_weights.some((w) => w.ingredient_id === 1)).toBe(false)
  })
})
