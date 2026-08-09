import { describe, expect, it } from 'vitest'
import { suppressUniversalStaleness } from './pick'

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
