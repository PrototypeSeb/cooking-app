import { describe, expect, it } from 'vitest'
import { parseCookbookBody } from './cookbook-parser.ts'
import { buildRecipeIngredientRows } from './recipe-ingredients.ts'

const YAKI_UDON = `> The Wok, p. 322 — Yield: Serves 4 · Active: 10 min · Total: 10 min
## Ingredients
- ¼ cup (60 ml) dashi
- 2 tablespoons (30 ml) light soy sauce or shoyu
- Toasted sesame seeds, for garnish
## Directions
1. Whisk together the dashi, soy sauce, and sesame oil.`

describe('buildRecipeIngredientRows', () => {
  it('creates one unenriched row per linked ingredient when there is no parsed body', () => {
    const linked = [
      { id: 1, name: 'Garlic' },
      { id: 2, name: 'Onion' },
    ]
    const rows = buildRecipeIngredientRows(linked, null)
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.amount === null && r.displayText === null)).toBe(true)
    expect(rows.map((r) => r.ingredientId)).toEqual([1, 2])
  })

  it('fills amount/unit onto a matched linked ingredient from the body', () => {
    const linked = [
      { id: 1, name: 'Dashi' },
      { id: 2, name: 'Soy Sauce' },
    ]
    const parsed = parseCookbookBody(YAKI_UDON)
    const rows = buildRecipeIngredientRows(linked, parsed)

    const dashiRow = rows.find((r) => r.ingredientId === 1)
    expect(dashiRow).toMatchObject({ amount: 0.25, unit: 'cup', displayText: null })

    const soySauceRow = rows.find((r) => r.ingredientId === 2)
    expect(soySauceRow).toMatchObject({ amount: 2, unit: 'tbsp' })
  })

  it('creates a display_text-only row for a body line matching no linked ingredient', () => {
    const linked = [{ id: 1, name: 'Dashi' }]
    const parsed = parseCookbookBody(YAKI_UDON)
    const rows = buildRecipeIngredientRows(linked, parsed)

    const sesameSeedsRow = rows.find((r) => r.displayText?.includes('sesame seeds'))
    expect(sesameSeedsRow).toBeDefined()
    expect(sesameSeedsRow?.ingredientId).toBeNull()
  })

  it('never produces a row with both ingredientId and displayText null', () => {
    const linked = [{ id: 1, name: 'Dashi' }]
    const parsed = parseCookbookBody(YAKI_UDON)
    const rows = buildRecipeIngredientRows(linked, parsed)
    expect(rows.every((r) => r.ingredientId !== null || (r.displayText !== null && r.displayText.length > 0))).toBe(true)
  })

  it('does not match the same linked ingredient to two different body lines', () => {
    const linked = [{ id: 1, name: 'Soy Sauce' }]
    const body = `> The Wok, p. 1 — Yield: Serves 4
## Ingredients
- 1 tablespoon soy sauce
- 2 tablespoons soy sauce, divided
## Directions
1. Combine.`
    const parsed = parseCookbookBody(body)
    const rows = buildRecipeIngredientRows(linked, parsed)
    const matchedRows = rows.filter((r) => r.ingredientId === 1)
    expect(matchedRows).toHaveLength(1)
    // the second mention becomes its own display_text row rather than being dropped
    expect(rows).toHaveLength(2)
  })

  it('appends linked ingredients the body never mentioned, unenriched, after body-derived rows', () => {
    const linked = [
      { id: 1, name: 'Dashi' },
      { id: 2, name: 'Bonito Flakes' }, // never appears in this body
    ]
    const parsed = parseCookbookBody(YAKI_UDON)
    const rows = buildRecipeIngredientRows(linked, parsed)
    const bonitoRow = rows.find((r) => r.ingredientId === 2)
    expect(bonitoRow).toMatchObject({ amount: null, unit: null })
  })
})
