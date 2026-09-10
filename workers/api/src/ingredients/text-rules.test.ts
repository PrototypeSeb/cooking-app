/**
 * `ingredients/text-rules.ts` reads before it writes (it has to — SQLite
 * has no `normalizeForMatch` equivalent, see that file's header), so a
 * record-only fake can't demonstrate the actual claims here. This fake is
 * the same shape as `routes/ops.test.ts`'s: it dispatches on exact SQL
 * prefixes this file's builders are known to emit and actually applies
 * them against in-memory arrays, trimmed to exactly the tables
 * `text-rules.ts` touches (`recipe_ingredients`, `ingredients`,
 * `ingredient_text_rules`).
 */
import { describe, expect, it } from 'vitest'
import {
  addAliasTo,
  removeAliasFrom,
  textRuleKey,
  buildLinkTextStatements,
  buildUnlinkTextStatements,
  buildNeverPurchaseTextStatements,
} from './text-rules'

interface RecipeIngredientRow {
  id: number
  ingredient_id: number | null
  display_text: string | null
}

interface IngredientRow {
  id: number
  name: string
  aliases: string
  updated_at: string
}

interface TextRuleRow {
  normalized_text: string
  sample_text: string
  action: string
  ingredient_id: number | null
  ingredient_ids: string
  linked_row_ids: string
  updated_at: string
}

interface Tables {
  recipe_ingredients: RecipeIngredientRow[]
  ingredients: IngredientRow[]
  ingredient_text_rules: TextRuleRow[]
}

function emptyTables(): Tables {
  return { recipe_ingredients: [], ingredients: [], ingredient_text_rules: [] }
}

function applyWrite(tables: Tables, sql: string, params: unknown[]): void {
  if (sql.startsWith('UPDATE recipe_ingredients SET ingredient_id = NULL WHERE id IN')) {
    const ids = params as number[]
    tables.recipe_ingredients = tables.recipe_ingredients.map((r) => (ids.includes(r.id) ? { ...r, ingredient_id: null } : r))
    return
  }
  if (sql.startsWith('UPDATE recipe_ingredients SET ingredient_id = ? WHERE id IN')) {
    const [newId, ...ids] = params as [number, ...number[]]
    tables.recipe_ingredients = tables.recipe_ingredients.map((r) => (ids.includes(r.id) ? { ...r, ingredient_id: newId } : r))
    return
  }
  if (sql.startsWith('DELETE FROM recipe_ingredients WHERE id IN')) {
    const ids = params as number[]
    tables.recipe_ingredients = tables.recipe_ingredients.filter((r) => !ids.includes(r.id))
    return
  }
  if (sql.startsWith('UPDATE ingredients SET aliases = ?, updated_at = ? WHERE id = ? AND updated_at <= ?')) {
    const [aliases, updatedAt, id, clientTs] = params as [string, string, number, string]
    tables.ingredients = tables.ingredients.map((r) => (r.id === id && r.updated_at <= clientTs ? { ...r, aliases, updated_at: updatedAt } : r))
    return
  }
  if (sql.startsWith('INSERT INTO ingredient_text_rules')) {
    const isLink = sql.includes("'link'")
    const normalizedText = params[0] as string
    const existingIdx = tables.ingredient_text_rules.findIndex((r) => r.normalized_text === normalizedText)
    let row: TextRuleRow
    if (isLink) {
      const [, sampleText, ingredientId, linkedRowIds, updatedAt] = params as [string, string, number, string, string]
      row = {
        normalized_text: normalizedText,
        sample_text: sampleText,
        action: 'link',
        ingredient_id: ingredientId,
        ingredient_ids: '[]',
        linked_row_ids: linkedRowIds,
        updated_at: updatedAt,
      }
    } else {
      const [, sampleText, updatedAt] = params as [string, string, string]
      row = {
        normalized_text: normalizedText,
        sample_text: sampleText,
        action: 'never_purchase',
        ingredient_id: null,
        ingredient_ids: '[]',
        linked_row_ids: '[]',
        updated_at: updatedAt,
      }
    }
    if (existingIdx === -1) tables.ingredient_text_rules.push(row)
    else if (tables.ingredient_text_rules[existingIdx].updated_at <= row.updated_at) tables.ingredient_text_rules[existingIdx] = row
    return
  }
  if (sql.startsWith('DELETE FROM ingredient_text_rules WHERE normalized_text = ?')) {
    const [normalizedText] = params
    tables.ingredient_text_rules = tables.ingredient_text_rules.filter((r) => r.normalized_text !== normalizedText)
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
      first: async <T,>() => {
        if (sql.startsWith('SELECT aliases FROM ingredients WHERE id = ?')) {
          const row = tables.ingredients.find((r) => r.id === params[0])
          return (row ? { aliases: row.aliases } : null) as unknown as T
        }
        if (sql.startsWith('SELECT action, ingredient_id, ingredient_ids, sample_text, linked_row_ids FROM ingredient_text_rules WHERE normalized_text = ?')) {
          const row = tables.ingredient_text_rules.find((r) => r.normalized_text === params[0])
          return (row
            ? {
                action: row.action,
                ingredient_id: row.ingredient_id,
                ingredient_ids: row.ingredient_ids,
                sample_text: row.sample_text,
                linked_row_ids: row.linked_row_ids,
              }
            : null) as unknown as T
        }
        if (sql.startsWith('SELECT action FROM ingredient_text_rules WHERE normalized_text = ?')) {
          const row = tables.ingredient_text_rules.find((r) => r.normalized_text === params[0])
          return (row ? { action: row.action } : null) as unknown as T
        }
        throw new Error(`fakeDb: unhandled .first() SQL: ${sql}`)
      },
      all: async <T,>() => {
        if (sql.startsWith('SELECT id, display_text FROM recipe_ingredients WHERE ingredient_id IS NULL AND display_text IS NOT NULL')) {
          const results = tables.recipe_ingredients
            .filter((r) => r.ingredient_id === null && r.display_text !== null)
            .map((r) => ({ id: r.id, display_text: r.display_text }))
          return { results } as unknown as { results: T[] }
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

describe('textRuleKey / addAliasTo / removeAliasFrom', () => {
  it('textRuleKey normalizes the same way import/match.ts does', () => {
    expect(textRuleKey('Thinly Sliced Scallions!')).toBe('thinly sliced scallions')
  })

  it('addAliasTo appends a new alias, comparing normalized', () => {
    expect(addAliasTo([], 'Green Onion Tops')).toEqual(['Green Onion Tops'])
    expect(addAliasTo(['Green Onion Tops'], 'green onion tops')).toEqual(['Green Onion Tops'])
  })

  it('addAliasTo skips a sub-4-character alias — guesswork, mirrors MIN_CONFIDENT_LENGTH', () => {
    expect(addAliasTo([], 'soy')).toEqual([])
    expect(addAliasTo([], 'egg')).toEqual([])
  })

  it('removeAliasFrom is the exact inverse, comparing normalized', () => {
    expect(removeAliasFrom(['Green Onion Tops', 'Scallion'], 'GREEN ONION TOPS')).toEqual(['Scallion'])
  })
})

describe('buildLinkTextStatements / buildUnlinkTextStatements — round trip', () => {
  const key = textRuleKey('thinly sliced scallions')

  it('links only the truly-unlinked rows, leaving a same-text-but-already-linked row alone (the create-recipe.ts trap)', async () => {
    const { db, tables } = fakeDb({
      recipe_ingredients: [
        { id: 1, ingredient_id: null, display_text: 'Thinly sliced scallions' },
        // A second real unlinked row carrying the exact same text, to prove
        // this isn't a one-row-only coincidence.
        { id: 2, ingredient_id: null, display_text: 'Thinly sliced scallions' },
        // The trap: already linked to a DIFFERENT ingredient (42), but its
        // display_text (written by create-recipe.ts's resolveDisplayText,
        // or surviving from a prior link) normalizes to the same key.
        { id: 3, ingredient_id: 42, display_text: 'Thinly Sliced Scallions' },
      ],
      ingredients: [
        { id: 7, name: 'Green Onion', aliases: '[]', updated_at: '1970-01-01T00:00:00.000Z' },
        { id: 42, name: 'Sesame Oil', aliases: '[]', updated_at: '1970-01-01T00:00:00.000Z' },
      ],
    })

    const stmts = await buildLinkTextStatements(db, { normalizedText: key, sampleText: 'Thinly sliced scallions', ingredientId: 7 }, '2026-08-17T10:00:00.000Z')
    await runAll(stmts)

    expect(tables.recipe_ingredients.find((r) => r.id === 1)?.ingredient_id).toBe(7)
    expect(tables.recipe_ingredients.find((r) => r.id === 2)?.ingredient_id).toBe(7)
    // Row 3 was already linked (not in the WHERE ingredient_id IS NULL scan)
    // — it must never be touched by a text-keyed operation.
    expect(tables.recipe_ingredients.find((r) => r.id === 3)?.ingredient_id).toBe(42)

    const rule = tables.ingredient_text_rules.find((r) => r.normalized_text === key)
    expect(rule?.ingredient_id).toBe(7)
    expect(JSON.parse(rule!.linked_row_ids).sort()).toEqual([1, 2])

    // Unlink restores exactly rows 1 and 2, and row 3 is still untouched.
    const unlinkStmts = await buildUnlinkTextStatements(db, { normalizedText: key }, '2026-08-17T11:00:00.000Z')
    await runAll(unlinkStmts)

    expect(tables.recipe_ingredients.find((r) => r.id === 1)?.ingredient_id).toBeNull()
    expect(tables.recipe_ingredients.find((r) => r.id === 2)?.ingredient_id).toBeNull()
    expect(tables.recipe_ingredients.find((r) => r.id === 3)?.ingredient_id).toBe(42)
    expect(tables.ingredient_text_rules.find((r) => r.normalized_text === key)).toBeUndefined()
  })

  it('unlinking a normalizedText with no rule row is a no-op, not an error', async () => {
    const { db } = fakeDb()
    const stmts = await buildUnlinkTextStatements(db, { normalizedText: 'nothing here' }, '2026-08-17T10:00:00.000Z')
    expect(stmts).toEqual([])
  })

  it('still records the decision even when nothing needs repointing today', async () => {
    const { db, tables } = fakeDb({
      ingredients: [{ id: 7, name: 'Green Onion', aliases: '[]', updated_at: '1970-01-01T00:00:00.000Z' }],
    })
    const stmts = await buildLinkTextStatements(db, { normalizedText: key, sampleText: 'Thinly sliced scallions', ingredientId: 7 }, '2026-08-17T10:00:00.000Z')
    await runAll(stmts)
    const rule = tables.ingredient_text_rules.find((r) => r.normalized_text === key)
    expect(rule?.ingredient_id).toBe(7)
    expect(rule?.linked_row_ids).toBe('[]')
  })
})

describe('buildUnlinkTextStatements — reversing a split (ingredients/authoring.ts)', () => {
  const key = textRuleKey('white vinegar and thai chile flakes')

  it('nulls the originals and DELETEs the sibling rows the split created', async () => {
    // Mirrors what buildSplitTextStatements actually writes: two original
    // rows (10, 11) each split across two targets (100, 101) — so each
    // original keeps ingredient_id = 100 (the first target) and gets one
    // sibling (12, 13) pointing at 101. linked_row_ids is [originals...,
    // siblings...] = [10, 11, 12, 13]; ingredient_ids.length (2) is what
    // buildUnlinkTextStatements divides by to find the 2-original split point.
    const { db, tables } = fakeDb({
      recipe_ingredients: [
        { id: 10, ingredient_id: 100, display_text: 'White vinegar and Thai chile flakes' },
        { id: 11, ingredient_id: 100, display_text: 'White vinegar and Thai chile flakes' },
        { id: 12, ingredient_id: 101, display_text: 'White vinegar and Thai chile flakes' },
        { id: 13, ingredient_id: 101, display_text: 'White vinegar and Thai chile flakes' },
      ],
      ingredient_text_rules: [
        {
          normalized_text: key,
          sample_text: 'White vinegar and Thai chile flakes',
          action: 'split',
          ingredient_id: null,
          ingredient_ids: '[100, 101]',
          linked_row_ids: '[10, 11, 12, 13]',
          updated_at: '2026-09-10T10:00:00.000Z',
        },
      ],
    })

    await runAll(await buildUnlinkTextStatements(db, { normalizedText: key }, '2026-09-10T11:00:00.000Z'))

    expect(tables.recipe_ingredients.find((r) => r.id === 10)?.ingredient_id).toBeNull()
    expect(tables.recipe_ingredients.find((r) => r.id === 11)?.ingredient_id).toBeNull()
    expect(tables.recipe_ingredients.find((r) => r.id === 12)).toBeUndefined()
    expect(tables.recipe_ingredients.find((r) => r.id === 13)).toBeUndefined()
    expect(tables.ingredient_text_rules.find((r) => r.normalized_text === key)).toBeUndefined()
  })
})

describe('buildLinkTextStatements — alias learning', () => {
  it('adds the sample text to the target ingredient aliases, deduped on a second identical link', async () => {
    const { db, tables } = fakeDb({
      ingredients: [{ id: 7, name: 'Green Onion', aliases: '[]', updated_at: '1970-01-01T00:00:00.000Z' }],
    })
    const payload = { normalizedText: textRuleKey('Thinly sliced scallions'), sampleText: 'Thinly sliced scallions', ingredientId: 7 }

    await runAll(await buildLinkTextStatements(db, payload, '2026-08-17T10:00:00.000Z'))
    expect(JSON.parse(tables.ingredients.find((r) => r.id === 7)!.aliases)).toEqual(['Thinly sliced scallions'])

    // Same link, replayed (e.g. a re-tap, or a replayed offline op) —
    // aliases must not gain a second identical entry.
    await runAll(await buildLinkTextStatements(db, payload, '2026-08-17T10:00:01.000Z'))
    expect(JSON.parse(tables.ingredients.find((r) => r.id === 7)!.aliases)).toEqual(['Thinly sliced scallions'])
  })

  it('does not learn a sub-4-character alias', async () => {
    const { db, tables } = fakeDb({
      ingredients: [{ id: 8, name: 'Soy Sauce', aliases: '[]', updated_at: '1970-01-01T00:00:00.000Z' }],
    })
    const payload = { normalizedText: textRuleKey('soy'), sampleText: 'soy', ingredientId: 8 }
    await runAll(await buildLinkTextStatements(db, payload, '2026-08-17T10:00:00.000Z'))
    expect(JSON.parse(tables.ingredients.find((r) => r.id === 8)!.aliases)).toEqual([])
  })
})

describe('buildNeverPurchaseTextStatements', () => {
  it('upserts a never_purchase rule, then removes it', async () => {
    const { db, tables } = fakeDb()
    const key = textRuleKey('freezer-burnt mystery item')

    await runAll(await buildNeverPurchaseTextStatements(db, { normalizedText: key, sampleText: 'Freezer-burnt mystery item', neverPurchase: true }, '2026-08-17T10:00:00.000Z'))
    const rule = tables.ingredient_text_rules.find((r) => r.normalized_text === key)
    expect(rule?.action).toBe('never_purchase')
    expect(rule?.ingredient_id).toBeNull()

    await runAll(await buildNeverPurchaseTextStatements(db, { normalizedText: key, sampleText: 'Freezer-burnt mystery item', neverPurchase: false }, '2026-08-17T11:00:00.000Z'))
    expect(tables.ingredient_text_rules.find((r) => r.normalized_text === key)).toBeUndefined()
  })

  it('throws rather than silently overwriting an existing link rule', async () => {
    const { db } = fakeDb({
      ingredient_text_rules: [
        { normalized_text: 'garlic cloves', sample_text: 'garlic cloves', action: 'link', ingredient_id: 3, ingredient_ids: '[]', linked_row_ids: '[1]', updated_at: '2026-08-17T09:00:00.000Z' },
      ],
    })
    await expect(
      buildNeverPurchaseTextStatements(db, { normalizedText: 'garlic cloves', sampleText: 'garlic cloves', neverPurchase: true }, '2026-08-17T10:00:00.000Z'),
    ).rejects.toThrow(/unlink/i)
  })
})
