import { describe, expect, it } from 'vitest'
import { findDuplicateIngredients, type DuplicateIngredientLine } from './duplicateIngredients'

function line(over: Partial<DuplicateIngredientLine> = {}): DuplicateIngredientLine {
  return {
    key: 'k',
    ingredientId: null,
    name: '',
    amount: '',
    unit: '',
    prepNote: '',
    newAllergens: null,
    ...over,
  }
}

describe('findDuplicateIngredients — empty/trivial input', () => {
  it('returns nothing for an empty list', () => {
    expect(findDuplicateIngredients([])).toEqual([])
  })

  it('returns nothing for a single line', () => {
    const lines = [line({ key: 'a', ingredientId: 1, name: 'Salt', amount: '1', unit: 'tsp' })]
    expect(findDuplicateIngredients(lines)).toEqual([])
  })

  it('a group of size 1 (no sharing) produces no finding', () => {
    const lines = [
      line({ key: 'a', ingredientId: 1, name: 'Salt', amount: '1', unit: 'tsp' }),
      line({ key: 'b', ingredientId: 2, name: 'Pepper', amount: '1', unit: 'tsp' }),
    ]
    expect(findDuplicateIngredients(lines)).toEqual([])
  })
})

describe('findDuplicateIngredients — redundant-blank (the "Vegetable Oil" case)', () => {
  it('flags a blank linked row alongside a real one as removable, keeps the real one untouched', () => {
    const lines = [
      line({ key: 'a', ingredientId: 7, name: 'Vegetable Oil', amount: '1', unit: 'cup', prepNote: 'vegetable or corn oil' }),
      line({ key: 'b', ingredientId: 7, name: 'Vegetable Oil', amount: '', unit: '', prepNote: '' }),
    ]
    const findings = findDuplicateIngredients(lines)
    expect(findings).toHaveLength(1)
    expect(findings[0]).toEqual({
      kind: 'redundant-blank',
      ingredientId: 7,
      ingredientName: 'Vegetable Oil',
      lineKeys: ['a', 'b'],
      removableKeys: ['b'],
    })
  })

  it('marks every blank row removable when several blanks sit alongside a real row', () => {
    const lines = [
      line({ key: 'a', ingredientId: 7, name: 'Vegetable Oil', amount: '1', unit: 'cup' }),
      line({ key: 'b', ingredientId: 7, name: 'Vegetable Oil' }),
      line({ key: 'c', ingredientId: 7, name: 'Vegetable Oil' }),
    ]
    const findings = findDuplicateIngredients(lines)
    expect(findings).toHaveLength(1)
    expect(findings[0].kind).toBe('redundant-blank')
    expect((findings[0] as { removableKeys: string[] }).removableKeys).toEqual(['b', 'c'])
  })

  it('an all-blank group keeps the first and offers the rest as removable', () => {
    const lines = [
      line({ key: 'a', ingredientId: 9, name: 'Butter' }),
      line({ key: 'b', ingredientId: 9, name: 'Butter' }),
      line({ key: 'c', ingredientId: 9, name: 'Butter' }),
    ]
    const findings = findDuplicateIngredients(lines)
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({
      kind: 'redundant-blank',
      lineKeys: ['a', 'b', 'c'],
      removableKeys: ['b', 'c'],
    })
  })
})

describe('findDuplicateIngredients — repeated-use (the "Cornstarch" case)', () => {
  it('is informational only and never yields a removable index', () => {
    const lines = [
      line({ key: 'a', ingredientId: 3, name: 'Cornstarch', amount: '0.5', unit: 'tsp' }),
      line({ key: 'b', ingredientId: 3, name: 'Cornstarch', amount: '2', unit: 'tsp', prepNote: 'cornstarch' }),
    ]
    const findings = findDuplicateIngredients(lines)
    expect(findings).toEqual([
      {
        kind: 'repeated-use',
        ingredientId: 3,
        ingredientName: 'Cornstarch',
        lineKeys: ['a', 'b'],
      },
    ])
    expect('removableKeys' in findings[0]).toBe(false)
  })

  it('never yields a removable index across many repeated-use fixtures', () => {
    const fixtures: DuplicateIngredientLine[][] = [
      [
        line({ key: 'a', ingredientId: 1, name: 'Garlic', amount: '2', unit: 'clove' }),
        line({ key: 'b', ingredientId: 1, name: 'Garlic', amount: '1', unit: 'clove' }),
      ],
      [
        line({ key: 'a', ingredientId: 2, name: 'Soy Sauce', unit: 'splash' }),
        line({ key: 'b', ingredientId: 2, name: 'Soy Sauce', prepNote: 'for marinade' }),
        line({ key: 'c', ingredientId: 2, name: 'Soy Sauce', amount: '1', unit: 'tbsp' }),
      ],
    ]
    for (const lines of fixtures) {
      for (const f of findDuplicateIngredients(lines)) {
        expect(f.kind).not.toBe('redundant-blank')
      }
    }
  })
})

describe('findDuplicateIngredients — possible-link (the "steamed white rice" case)', () => {
  it('pairs a blank linked row with an unlinked text row, score included even at 0', () => {
    const lines = [
      line({ key: 'rice-unlinked', ingredientId: null, name: 'steamed white rice' }),
      line({ key: 'rice-blank', ingredientId: 42, name: 'Short-Grain Rice (Sushi Rice)' }),
    ]
    const findings = findDuplicateIngredients(lines)
    expect(findings).toHaveLength(1)
    expect(findings[0].kind).toBe('possible-link')
    const f = findings[0] as { blankKey: string; blankIngredientId: number; blankIngredientName: string; candidates: { unlinkedKey: string; unlinkedName: string; score: number }[] }
    expect(f.blankKey).toBe('rice-blank')
    expect(f.blankIngredientId).toBe(42)
    expect(f.candidates).toHaveLength(1)
    expect(f.candidates[0].unlinkedKey).toBe('rice-unlinked')
    expect(f.candidates[0].score).toBeGreaterThan(0) // "rice" is a shared word
  })

  it('still surfaces a candidate with zero lexical overlap', () => {
    const lines = [
      line({ key: 'u', ingredientId: null, name: 'a splash of something' }),
      line({ key: 'b', ingredientId: 5, name: 'Fish Sauce' }),
    ]
    const findings = findDuplicateIngredients(lines)
    expect(findings).toHaveLength(1)
    const f = findings[0] as { candidates: { score: number }[] }
    expect(f.candidates).toHaveLength(1)
    expect(f.candidates[0].score).toBe(0)
  })

  it('excludes lines pending new-ingredient creation from candidacy', () => {
    const lines = [
      line({ key: 'u', ingredientId: null, name: 'gochujang paste', newAllergens: ['soy'] }),
      line({ key: 'b', ingredientId: 5, name: 'Gochujang' }),
    ]
    expect(findDuplicateIngredients(lines)).toEqual([])
  })

  it('produces no finding when a blank linked row has no unlinked lines to pair with', () => {
    const lines = [line({ key: 'b', ingredientId: 5, name: 'Fish Sauce' })]
    expect(findDuplicateIngredients(lines)).toEqual([])
  })

  it('ranks multiple candidates best-first and caps the list', () => {
    const lines = [
      line({ key: 'far', ingredientId: null, name: 'a completely unrelated thing' }),
      line({ key: 'close', ingredientId: null, name: 'short grain rice' }),
      line({ key: 'mid', ingredientId: null, name: 'rice vinegar' }),
      line({ key: 'blank', ingredientId: 42, name: 'Short-Grain Rice (Sushi Rice)' }),
    ]
    const findings = findDuplicateIngredients(lines)
    expect(findings).toHaveLength(1)
    const f = findings[0] as { candidates: { unlinkedKey: string; score: number }[] }
    expect(f.candidates[0].unlinkedKey).toBe('close')
    const scores = f.candidates.map((c) => c.score)
    expect([...scores]).toEqual([...scores].sort((a, b) => b - a))
  })

  it('ranks culinary synonyms and bounded typos above unrelated candidates', () => {
    const exactSynLines = [
      line({ key: 'unrelated', ingredientId: null, name: 'kosher salt' }),
      line({ key: 'syn', ingredientId: null, name: 'scallions' }),
      line({ key: 'blank', ingredientId: 343, name: 'Green Onion' }),
    ]
    const synFindings = findDuplicateIngredients(exactSynLines)
    const fSyn = synFindings[0] as { candidates: { unlinkedKey: string; score: number }[] }
    expect(fSyn.candidates[0].unlinkedKey).toBe('syn')
    expect(fSyn.candidates[0].score).toBeGreaterThanOrEqual(1)

    const typoLines = [
      line({ key: 'unrelated', ingredientId: null, name: 'kosher salt' }),
      line({ key: 'typo', ingredientId: null, name: 'Greek Yoghurt' }),
      line({ key: 'blank', ingredientId: 108, name: 'Greek Yogurt' }),
    ]
    const typoFindings = findDuplicateIngredients(typoLines)
    const fTypo = typoFindings[0] as { candidates: { unlinkedKey: string; score: number }[] }
    expect(fTypo.candidates[0].unlinkedKey).toBe('typo')
    expect(fTypo.candidates[0].score).toBeGreaterThan(0.75)
  })
})

describe('findDuplicateIngredients — determinism', () => {
  it('orders findings by first line index, stably, across repeated calls', () => {
    const lines = [
      line({ key: 'rice-unlinked', ingredientId: null, name: 'steamed white rice' }),
      line({ key: 'oil-real', ingredientId: 7, name: 'Vegetable Oil', amount: '1', unit: 'cup' }),
      line({ key: 'oil-blank', ingredientId: 7, name: 'Vegetable Oil' }),
      line({ key: 'corn-a', ingredientId: 3, name: 'Cornstarch', amount: '0.5', unit: 'tsp' }),
      line({ key: 'rice-blank', ingredientId: 42, name: 'Short-Grain Rice (Sushi Rice)' }),
      line({ key: 'corn-b', ingredientId: 3, name: 'Cornstarch', amount: '2', unit: 'tsp' }),
    ]
    const first = findDuplicateIngredients(lines)
    const second = findDuplicateIngredients(lines)
    expect(second).toEqual(first)
    // Anchors, in the order they should appear: oil group starts at index 1,
    // cornstarch group starts at index 3, the rice pairing anchors on the
    // blank row at index 4.
    expect(first.map((f) => f.kind)).toEqual(['redundant-blank', 'repeated-use', 'possible-link'])
  })

  it('never mutates the input array or its lines', () => {
    const lines = [
      line({ key: 'a', ingredientId: 7, name: 'Vegetable Oil', amount: '1', unit: 'cup' }),
      line({ key: 'b', ingredientId: 7, name: 'Vegetable Oil' }),
    ]
    const snapshot = JSON.parse(JSON.stringify(lines))
    findDuplicateIngredients(lines)
    expect(lines).toEqual(snapshot)
  })
})
