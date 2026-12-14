/**
 * `getUnmatchedIngredientText` only ever reads (three plain `.all()` calls,
 * no `.bind()`, no writes at all — see cleanup.ts's header for why this
 * endpoint never mutates anything), so this fake is the simplest shape in
 * this codebase's route-test family: a read-only dispatcher keyed by a
 * distinguishing substring of the SQL text, the same idiom
 * `routes/grocery.test.ts`'s `fakeQueryDb` and `routes/plans.test.ts`'s
 * `fakeDb` already use for read-only handlers. No in-memory table state to
 * mutate, so there's nothing to apply — just three canned result sets.
 */
import { describe, expect, it } from 'vitest'
import { getUnmatchedIngredientText } from './cleanup'

interface UnmatchedSeedRow {
  id: number
  display_text: string
  slug: string
  title: string
}

interface MasterSeedRow {
  id: number
  name: string
  aliases: string
}

interface RuleSeedRow {
  normalized_text: string
  action?: string
  ingredient_id?: number | null
}

function fakeDb(opts: { unmatched?: UnmatchedSeedRow[]; master?: MasterSeedRow[]; rules?: RuleSeedRow[] } = {}): D1Database {
  const { unmatched = [], master = [], rules = [] } = opts
  return {
    prepare: (sql: string) => ({
      all: async () => {
        if (sql.includes('FROM recipe_ingredients ri')) return { results: unmatched }
        if (sql.includes('FROM ingredient_text_rules')) return { results: rules }
        if (sql.includes('FROM ingredients')) return { results: master }
        throw new Error(`fakeDb: unhandled SQL: ${sql}`)
      },
    }),
  } as unknown as D1Database
}

const row = (over: Partial<UnmatchedSeedRow> & { id: number }): UnmatchedSeedRow => ({
  display_text: 'Reserved water',
  slug: 'chicken-congee',
  title: 'Chicken Congee',
  ...over,
})

describe('getUnmatchedIngredientText', () => {
  it('empty database → groups: [], all-zero totals, not an error', async () => {
    const res = await getUnmatchedIngredientText(fakeDb())
    expect(res.status).toBe(200)
    const body = (await res.json()) as { totals: Record<string, number>; groups: unknown[] }
    expect(body.groups).toEqual([])
    expect(body.totals).toEqual({ groups: 0, lines: 0, suggested: 0, undecided: 0 })
  })

  it('5 rows across 3 distinct normalized texts produce 3 groups with correct lineCounts, and totals.lines is 5', async () => {
    const unmatched = [
      row({ id: 1, display_text: 'Reserved water' }),
      row({ id: 2, display_text: 'Reserved water' }),
      row({ id: 3, display_text: 'Thinly sliced scallions' }),
      row({ id: 4, display_text: 'Thinly sliced scallions' }),
      row({ id: 5, display_text: 'MSG' }),
    ]
    const res = await getUnmatchedIngredientText(fakeDb({ unmatched }))
    const body = (await res.json()) as { totals: { groups: number; lines: number }; groups: { lineCount: number }[] }
    expect(body.totals.groups).toBe(3)
    expect(body.totals.lines).toBe(5)
    expect(body.groups.map((g) => g.lineCount).sort((a, b) => b - a)).toEqual([2, 2, 1])
  })

  it('grouping is on the NORMALIZED key: differing case/whitespace collapse into ONE group', async () => {
    const unmatched = [row({ id: 1, display_text: 'Reserved water' }), row({ id: 2, display_text: 'reserved  water' })]
    const res = await getUnmatchedIngredientText(fakeDb({ unmatched }))
    const body = (await res.json()) as { totals: { groups: number; lines: number }; groups: { normalizedText: string; lineCount: number }[] }
    expect(body.totals.groups).toBe(1)
    expect(body.groups).toHaveLength(1)
    expect(body.groups[0]).toMatchObject({ normalizedText: 'reserved water', lineCount: 2 })
  })

  it('excludes only never_purchase rules; never hides unlinked rows matching older link or split rules (black-hole regression)', async () => {
    const master: MasterSeedRow[] = [
      { id: 1, name: 'Green Onion', aliases: '["scallion"]' },
      { id: 2, name: 'Salt', aliases: '[]' },
    ]
    const unmatched = [
      row({ id: 1, display_text: 'Reserved water' }), // never_purchase: excluded
      row({ id: 2, display_text: 'MSG' }), // never_purchase: excluded
      row({ id: 3, display_text: 'Thinly sliced scallions' }), // has an older link rule -> MUST STAY VISIBLE with pre-populated suggestion!
      row({ id: 4, display_text: 'Salt and pepper' }), // has an older split rule -> MUST STAY VISIBLE!
    ]
    const rules: RuleSeedRow[] = [
      { normalized_text: 'reserved water', action: 'never_purchase', ingredient_id: null },
      { normalized_text: 'msg', action: 'never_purchase', ingredient_id: null },
      { normalized_text: 'thinly sliced scallions', action: 'link', ingredient_id: 1 },
      { normalized_text: 'salt and pepper', action: 'split', ingredient_id: null },
    ]
    const res = await getUnmatchedIngredientText(fakeDb({ unmatched, master, rules }))
    const body = (await res.json()) as {
      totals: { groups: number; lines: number }
      groups: { normalizedText: string; confidence: string; suggestion: { id: number; name: string } | null }[]
    }
    expect(body.totals.groups).toBe(2)
    expect(body.totals.lines).toBe(2)
    expect(body.groups.map((g) => g.normalizedText).sort()).toEqual(['salt and pepper', 'thinly sliced scallions'])
    const linkedGroup = body.groups.find((g) => g.normalizedText === 'thinly sliced scallions')!
    expect(linkedGroup.confidence).toBe('alias')
    expect(linkedGroup.suggestion).toEqual({ id: 1, name: 'Green Onion' })
    expect(body.totals.groups).toBe(body.groups.length)
  })

  it('sorts by lineCount DESC, ties broken alphabetically (case-insensitive)', async () => {
    const unmatched = [
      row({ id: 1, display_text: 'zucchini ribbons' }),
      row({ id: 2, display_text: 'apple slices' }),
      row({ id: 3, display_text: 'Reserved water' }),
      row({ id: 4, display_text: 'Reserved water' }),
      row({ id: 5, display_text: 'Reserved water' }),
    ]
    const res = await getUnmatchedIngredientText(fakeDb({ unmatched }))
    const body = (await res.json()) as { groups: { sampleText: string; lineCount: number }[] }
    expect(body.groups.map((g) => [g.sampleText, g.lineCount])).toEqual([
      ['Reserved water', 3],
      ['apple slices', 1], // tie with zucchini at lineCount 1, alphabetically first (case-insensitive)
      ['zucchini ribbons', 1],
    ])
  })

  it('recipes is capped at 3 while lineCount still reports the true total', async () => {
    const unmatched = [
      row({ id: 1, display_text: 'Reserved water', slug: 'r1', title: 'Recipe One' }),
      row({ id: 2, display_text: 'Reserved water', slug: 'r2', title: 'Recipe Two' }),
      row({ id: 3, display_text: 'Reserved water', slug: 'r3', title: 'Recipe Three' }),
      row({ id: 4, display_text: 'Reserved water', slug: 'r4', title: 'Recipe Four' }),
      row({ id: 5, display_text: 'Reserved water', slug: 'r5', title: 'Recipe Five' }),
    ]
    const res = await getUnmatchedIngredientText(fakeDb({ unmatched }))
    const body = (await res.json()) as { groups: { lineCount: number; recipes: unknown[] }[] }
    expect(body.groups[0].lineCount).toBe(5)
    expect(body.groups[0].recipes).toHaveLength(3)
  })

  it('confidence routing is real, through matchDescriptor against a fixture master', async () => {
    const master: MasterSeedRow[] = [
      { id: 1, name: 'Green Onion', aliases: '[]' },
      { id: 2, name: 'Chives', aliases: '[]' },
    ]
    const unmatched = [
      row({ id: 1, display_text: 'Green Onion' }), // exact
      row({ id: 2, display_text: 'Bag of nonsense xyzzy' }), // none
    ]
    const res = await getUnmatchedIngredientText(fakeDb({ unmatched, master }))
    const body = (await res.json()) as {
      totals: { groups: number; suggested: number; undecided: number }
      groups: { sampleText: string; confidence: string; suggestion: { id: number; name: string } | null }[]
    }

    const exactGroup = body.groups.find((g) => g.sampleText === 'Green Onion')
    expect(exactGroup?.confidence).toBe('exact')
    expect(exactGroup?.suggestion).toEqual({ id: 1, name: 'Green Onion' })

    const noneGroup = body.groups.find((g) => g.sampleText === 'Bag of nonsense xyzzy')
    expect(noneGroup?.confidence).toBe('none')
    expect(noneGroup?.suggestion).toBeNull()

    expect(body.totals.suggested + body.totals.undecided).toBe(body.totals.groups)
  })
})
