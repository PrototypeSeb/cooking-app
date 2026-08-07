import { describe, expect, it } from 'vitest'
import {
  cookTimeBucketToMinutes,
  mapDefaultStore,
  mapUsageFrequency,
  splitRecipeLink,
  splitTags,
} from './taxonomy.ts'

describe('cookTimeBucketToMinutes', () => {
  it('maps each bucket to its midpoint', () => {
    expect(cookTimeBucketToMinutes('Under 30 Min')).toBe(25)
    expect(cookTimeBucketToMinutes('30-60 Min')).toBe(45)
    expect(cookTimeBucketToMinutes('60-120 Min')).toBe(90)
    expect(cookTimeBucketToMinutes('120+ Min')).toBe(150)
  })

  it('passes null through rather than guessing for the 11 unset recipes', () => {
    expect(cookTimeBucketToMinutes(null)).toBeNull()
  })
})

describe('splitTags', () => {
  it('splits attributes from equipment', () => {
    expect(splitTags(['Healthy', 'Fast', 'Blackstone'])).toEqual({
      attributes: ['Healthy', 'Fast'],
      equipment: ['Blackstone'],
    })
  })

  it('handles an empty tag list', () => {
    expect(splitTags([])).toEqual({ attributes: [], equipment: [] })
  })
})

describe('splitRecipeLink', () => {
  it('treats a page citation as source_citation', () => {
    expect(splitRecipeLink('The Dominican Kitchen, p. 118')).toEqual({
      sourceCitation: 'The Dominican Kitchen, p. 118',
      sourceUrl: null,
    })
  })

  it('treats an http(s) URL as source_url', () => {
    expect(splitRecipeLink('https://example.com/recipe')).toEqual({
      sourceCitation: null,
      sourceUrl: 'https://example.com/recipe',
    })
  })

  it('returns both null for an empty value', () => {
    expect(splitRecipeLink('')).toEqual({ sourceCitation: null, sourceUrl: null })
  })
})

describe('mapDefaultStore', () => {
  it('fixes up "Sams Club" to match the schema CHECK constraint', () => {
    expect(mapDefaultStore('Sams Club')).toBe("Sam's Club")
  })

  it('passes through already-correct values unchanged', () => {
    expect(mapDefaultStore('Food Lion')).toBe('Food Lion')
  })

  it('passes null through', () => {
    expect(mapDefaultStore(null)).toBeNull()
  })
})

describe('mapUsageFrequency', () => {
  it('maps "Couple times a year" to the schema\'s "Rare"', () => {
    expect(mapUsageFrequency('Couple times a year')).toBe('Rare')
  })

  it('passes through already-correct values unchanged', () => {
    expect(mapUsageFrequency('Weekly')).toBe('Weekly')
  })

  it('passes null through for an empty multi_select (219/389 ingredients)', () => {
    // "How often I use these" is a Notion multi_select, not a select — the
    // call site reads it as `multiSelectOf(page, ...)[0] ?? null`, which is
    // `null` when the array is empty. Regression test for the real Phase 1
    // bug where selectOf() silently returned null for all 389 rows
    // regardless of value (see scripts/transform.ts).
    expect(mapUsageFrequency(null)).toBeNull()
  })
})
