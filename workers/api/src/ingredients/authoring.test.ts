/**
 * `buildCreateIngredientStatements` never reads (same "assert on generated
 * SQL/params" shape `create-recipe.test.ts` uses); `buildCreateFromTextStatements`
 * / `buildSplitTextStatements` DO read (the unlinked-row rescan, and — for
 * split — `MAX(id)`), so this fake supports both `.prepare().bind()`
 * recording AND the specific `.all()`/`.first()` queries these builders are
 * known to issue, dispatched by SQL prefix, same narrow-on-purpose shape
 * `ops.test.ts`/`text-rules.test.ts` already use.
 */
import { describe, expect, it } from 'vitest'
import {
  assertValidAllergenTokens,
  assertValidPantryStatus,
  assertValidSourcingType,
  assertValidStore,
  assertValidUsageFrequency,
  buildCreateFromTextStatements,
  buildCreateIngredientStatements,
  buildSplitTextStatements,
  type IngredientCreateFromTextPayload,
  type IngredientSplitTextPayload,
  type NewIngredientFields,
} from './authoring'
import { textRuleKey } from './text-rules'

interface RecordedStatement {
  sql: string
  params: unknown[]
}

interface UnlinkedRow {
  id: number
  display_text: string
}

function fakeDb(unlinked: UnlinkedRow[] = [], maxRecipeIngredientId = 0) {
  const statements: RecordedStatement[] = []
  const makeStatement = (sql: string, boundParams: unknown[] = []) => ({
    sql,
    params: boundParams,
    bind: (...params: unknown[]) => {
      const stmt = makeStatement(sql, params)
      statements.push(stmt)
      return stmt as unknown as D1PreparedStatement
    },
    first: async <T,>() => {
      if (sql.startsWith('SELECT COALESCE(MAX(id), 0) AS maxId FROM recipe_ingredients')) {
        return { maxId: maxRecipeIngredientId } as unknown as T
      }
      throw new Error(`fakeDb: unhandled .first() SQL: ${sql}`)
    },
    all: async <T,>() => {
      if (sql.startsWith('SELECT id, display_text FROM recipe_ingredients WHERE ingredient_id IS NULL')) {
        return { results: unlinked } as unknown as { results: T[] }
      }
      throw new Error(`fakeDb: unhandled .all() SQL: ${sql}`)
    },
  })
  const db = { prepare: (sql: string) => makeStatement(sql) }
  return { db: db as unknown as D1Database, statements }
}

describe('buildCreateIngredientStatements', () => {
  it('emits the ingredients INSERT then the pantry_state INSERT, both ON CONFLICT DO NOTHING', () => {
    const { db, statements } = fakeDb()
    buildCreateIngredientStatements(db, { name: 'Gochujang' }, '2026-09-10T10:00:00.000Z')

    expect(statements).toHaveLength(2)
    expect(statements[0].sql).toContain('INSERT INTO ingredients')
    expect(statements[0].sql).toContain('canonical_key')
    expect(statements[0].sql).toContain('ON CONFLICT DO NOTHING')
    expect(statements[1].sql).toContain('INSERT INTO pantry_state')
    expect(statements[1].sql).toContain('(SELECT id FROM ingredients WHERE canonical_key = ? OR LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1)')
    expect(statements[1].sql).toContain('ON CONFLICT(ingredient_id) DO NOTHING')
  })

  it('resolves the pantry_state row by canonical/nocase lookup, and defaults status to out_of_stock', () => {
    const { db, statements } = fakeDb()
    buildCreateIngredientStatements(db, { name: 'Gochujang' }, '2026-09-10T10:00:00.000Z')
    expect(statements[1].params).toEqual(['gochujang', 'Gochujang', 'out_of_stock'])
  })

  it('honors an explicit initial pantry status', () => {
    const { db, statements } = fakeDb()
    buildCreateIngredientStatements(db, { name: 'Gochujang', status: 'in_stock' }, '2026-09-10T10:00:00.000Z')
    expect(statements[1].params).toEqual(['gochujang', 'Gochujang', 'in_stock'])
  })

  it('rejects a blank name', () => {
    const { db } = fakeDb()
    expect(() => buildCreateIngredientStatements(db, { name: '  ' } as NewIngredientFields, '2026-09-10T10:00:00.000Z')).toThrow(/name/i)
  })

  it('rejects an invalid defaultStore rather than letting a CHECK violation roll back the batch', () => {
    const { db } = fakeDb()
    expect(() =>
      buildCreateIngredientStatements(db, { name: 'X', defaultStore: 'Costco' }, '2026-09-10T10:00:00.000Z'),
    ).toThrow(/defaultStore/i)
  })

  it('rejects an invalid usageFrequency', () => {
    const { db } = fakeDb()
    expect(() =>
      buildCreateIngredientStatements(db, { name: 'X', usageFrequency: 'Yearly' }, '2026-09-10T10:00:00.000Z'),
    ).toThrow(/usageFrequency/i)
  })

  it('rejects an invalid sourcingType', () => {
    const { db } = fakeDb()
    expect(() =>
      buildCreateIngredientStatements(db, { name: 'X', sourcingType: 'Sometimes' }, '2026-09-10T10:00:00.000Z'),
    ).toThrow(/sourcingType/i)
  })

  it('rejects an unknown allergen token', () => {
    const { db } = fakeDb()
    expect(() =>
      buildCreateIngredientStatements(db, { name: 'X', containsAllergens: ['unobtainium'] }, '2026-09-10T10:00:00.000Z'),
    ).toThrow(/allergen/i)
  })

  it('rejects a non-array groceryLocation', () => {
    const { db } = fakeDb()
    expect(() =>
      buildCreateIngredientStatements(db, { name: 'X', groceryLocation: 'Aisle 4' as unknown as string[] }, '2026-09-10T10:00:00.000Z'),
    ).toThrow(/groceryLocation/i)
  })

  it('rejects an invalid initial pantry status', () => {
    const { db } = fakeDb()
    expect(() =>
      buildCreateIngredientStatements(db, { name: 'X', status: 'expired' }, '2026-09-10T10:00:00.000Z'),
    ).toThrow(/status/i)
  })
})

describe('validators — null is always a no-op, only a present bad value throws', () => {
  it('assertValidStore accepts null and undefined', () => {
    expect(() => assertValidStore(null)).not.toThrow()
    expect(() => assertValidStore(undefined)).not.toThrow()
  })
  it('assertValidUsageFrequency accepts null and undefined', () => {
    expect(() => assertValidUsageFrequency(null)).not.toThrow()
    expect(() => assertValidUsageFrequency(undefined)).not.toThrow()
  })
  it('assertValidSourcingType accepts null and undefined', () => {
    expect(() => assertValidSourcingType(null)).not.toThrow()
    expect(() => assertValidSourcingType(undefined)).not.toThrow()
  })
  it('assertValidPantryStatus accepts null and undefined', () => {
    expect(() => assertValidPantryStatus(null)).not.toThrow()
    expect(() => assertValidPantryStatus(undefined)).not.toThrow()
  })
  it('assertValidAllergenTokens accepts undefined (nothing to check)', () => {
    expect(() => assertValidAllergenTokens(undefined)).not.toThrow()
  })
})

describe('buildCreateFromTextStatements', () => {
  const key = textRuleKey('white vinegar and thai chile flakes remix')

  it('creates the ingredient, repoints every matching unlinked row, and records a link rule', async () => {
    const { db } = fakeDb([
      { id: 10, display_text: 'Remix vinegar blend' },
      { id: 11, display_text: 'Remix vinegar blend' },
      { id: 12, display_text: 'Something unrelated' },
    ])
    const payload: IngredientCreateFromTextPayload = {
      normalizedText: textRuleKey('Remix vinegar blend'),
      sampleText: 'Remix vinegar blend',
      name: 'Remix Vinegar Blend',
    }
    const stmts = await buildCreateFromTextStatements(db, payload, '2026-09-10T10:00:00.000Z')

    // ingredient + pantry_state, then the repoint UPDATE, then the rule INSERT.
    expect(stmts.some((s) => s.sql.includes('INSERT INTO ingredients'))).toBe(true)
    expect(stmts.some((s) => s.sql.includes('INSERT INTO pantry_state'))).toBe(true)

    const repoint = stmts.find((s) => s.sql.startsWith('UPDATE recipe_ingredients SET ingredient_id ='))!
    expect(repoint.sql).toContain('(SELECT id FROM ingredients WHERE canonical_key = ? OR LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1)')
    expect(repoint.params).toEqual(['remix vinegar blend', 'Remix Vinegar Blend', 10, 11])

    const rule = stmts.find((s) => s.sql.includes('INSERT INTO ingredient_text_rules'))!
    expect(rule.sql).toContain("'link'")
    expect(rule.params).toEqual([
      payload.normalizedText,
      payload.sampleText,
      'remix vinegar blend',
      'Remix Vinegar Blend',
      JSON.stringify([10, 11]),
      '2026-09-10T10:00:00.000Z',
    ])
  })

  it('folds sampleText into the new ingredient\'s initial aliases', async () => {
    const { db, statements } = fakeDb([])
    await buildCreateFromTextStatements(
      db,
      { normalizedText: key, sampleText: 'A genuinely long sample phrase', name: 'New Thing' },
      '2026-09-10T10:00:00.000Z',
    )
    const ingredientInsert = statements.find((s) => s.sql.startsWith('INSERT INTO ingredients'))!
    // aliases is the 6th bound param (after name, canonical_key, ingredient_type, default_store, grocery_location).
    expect(JSON.parse(ingredientInsert.params[5] as string)).toEqual(['A genuinely long sample phrase'])
  })

  it('still records the decision even when nothing currently matches', async () => {
    const { db, statements } = fakeDb([])
    await buildCreateFromTextStatements(db, { normalizedText: key, sampleText: 'x', name: 'New Thing' }, '2026-09-10T10:00:00.000Z')
    const rule = statements.find((s) => s.sql.includes('INSERT INTO ingredient_text_rules'))!
    expect(rule.params.at(-2)).toBe('[]')
  })

  it('rejects a blank name', async () => {
    const { db } = fakeDb([])
    await expect(
      buildCreateFromTextStatements(db, { normalizedText: key, sampleText: 'x', name: '' }, '2026-09-10T10:00:00.000Z'),
    ).rejects.toThrow(/name/i)
  })
})

describe('buildSplitTextStatements', () => {
  it('rejects fewer than two targets', async () => {
    const { db } = fakeDb([])
    await expect(
      buildSplitTextStatements(db, { normalizedText: 'x', sampleText: 'x', targets: [{ ingredientId: 1 }] }, '2026-09-10T10:00:00.000Z'),
    ).rejects.toThrow(/two targets/i)
  })

  it('repoints matching rows onto the first target and creates one sibling per row per remaining target', async () => {
    const key = textRuleKey('white vinegar and thai chile flakes')
    const { db } = fakeDb(
      [
        { id: 20, display_text: 'White vinegar and Thai chile flakes' },
        { id: 21, display_text: 'White vinegar and Thai chile flakes' },
        { id: 22, display_text: 'unrelated' },
      ],
      50, // MAX(id) in recipe_ingredients before the split
    )
    const payload: IngredientSplitTextPayload = {
      normalizedText: key,
      sampleText: 'White vinegar and Thai chile flakes',
      targets: [{ ingredientId: 100 }, { ingredientId: 101 }],
    }
    const stmts = await buildSplitTextStatements(db, payload, '2026-09-10T11:00:00.000Z')

    const repoint = stmts.find((s) => s.sql.startsWith('UPDATE recipe_ingredients SET ingredient_id ='))!
    expect(repoint.params).toEqual([100, 20, 21])

    const siblingInserts = stmts.filter((s) => s.sql.startsWith('INSERT INTO recipe_ingredients (id, recipe_id, ingredient_id'))
    expect(siblingInserts).toHaveLength(2) // one per matching row (20, 21), one additional target (101)
    // Explicit ids allocated sequentially from MAX(id) + 1.
    expect(siblingInserts.map((s) => s.params[0])).toEqual([51, 52])
    expect(siblingInserts[0].params).toEqual([51, 101, 20])
    expect(siblingInserts[1].params).toEqual([52, 101, 21])

    const rule = stmts.find((s) => s.sql.includes('INSERT INTO ingredient_text_rules'))!
    expect(rule.sql).toContain("'split'")
    expect(rule.sql).toContain('json_array(?, ?)')
    // params: normalizedText, sampleText, target1, target2, linked_row_ids(JSON), clientTs
    expect(rule.params).toEqual([key, payload.sampleText, 100, 101, JSON.stringify([20, 21, 51, 52]), '2026-09-10T11:00:00.000Z'])
  })

  it('creates a brand-new ingredient target first, and resolves it by name subquery everywhere else', async () => {
    const key = textRuleKey('salt and pepper')
    const { db } = fakeDb([{ id: 5, display_text: 'Salt and pepper' }], 10)
    const payload: IngredientSplitTextPayload = {
      normalizedText: key,
      sampleText: 'Salt and pepper',
      targets: [{ ingredientId: 200 }, { name: 'Black Pepper' }],
    }
    const stmts = await buildSplitTextStatements(db, payload, '2026-09-10T11:00:00.000Z')

    expect(stmts.some((s) => s.sql.includes('INSERT INTO ingredients') && s.params.includes('Black Pepper'))).toBe(true)

    const siblingInsert = stmts.find((s) => s.sql.startsWith('INSERT INTO recipe_ingredients (id, recipe_id, ingredient_id'))!
    expect(siblingInsert.sql).toContain('(SELECT id FROM ingredients WHERE canonical_key = ? OR LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1)')
    expect(siblingInsert.params).toEqual([11, 'black pepper', 'Black Pepper', 5])

    const rule = stmts.find((s) => s.sql.includes('INSERT INTO ingredient_text_rules'))!
    expect(rule.sql).toContain('json_array(?, (SELECT id FROM ingredients WHERE canonical_key = ? OR LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1))')
    expect(rule.params[2]).toBe(200)
    expect(rule.params[3]).toBe('black pepper')
    expect(rule.params[4]).toBe('Black Pepper')
  })

  it('creates no sibling rows and records an empty linked_row_ids when nothing currently matches', async () => {
    const key = textRuleKey('nothing matches this')
    const { db, statements } = fakeDb([], 10)
    await buildSplitTextStatements(
      db,
      { normalizedText: key, sampleText: 'x', targets: [{ ingredientId: 1 }, { ingredientId: 2 }] },
      '2026-09-10T11:00:00.000Z',
    )
    expect(statements.some((s) => s.sql.startsWith('INSERT INTO recipe_ingredients (id, recipe_id, ingredient_id'))).toBe(false)
    const rule = statements.find((s) => s.sql.includes('INSERT INTO ingredient_text_rules'))!
    expect(rule.params.at(-2)).toBe('[]')
  })

  it('a target naming neither ingredientId nor name throws — caught at ingredient creation, since anything without a numeric ingredientId is treated as a new-ingredient target', async () => {
    const { db } = fakeDb([{ id: 1, display_text: 'x' }])
    await expect(
      buildSplitTextStatements(
        db,
        { normalizedText: 'x', sampleText: 'x', targets: [{ ingredientId: 1 }, {} as unknown as { ingredientId: number }] },
        '2026-09-10T11:00:00.000Z',
      ),
    ).rejects.toThrow(/name/i)
  })
})
