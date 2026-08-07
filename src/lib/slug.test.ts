import { describe, expect, it } from 'vitest'
import { slugify, uniqueSlug } from './slug'

const SERVER_PATTERN = /^[a-z0-9-]+$/

describe('slugify', () => {
  it.each([
    ['Garlic Noodles', 'garlic-noodles'],
    ['Quick & Easy Garlic Noodles', 'quick-easy-garlic-noodles'],
    ['  Spaced   Out  ', 'spaced-out'],
    ['Already-Hyphenated', 'already-hyphenated'],
    ['Recipe #1: The Best!', 'recipe-1-the-best'],
  ])('%s → %s', (input, expected) => {
    expect(slugify(input)).toBe(expected)
  })

  // The library is full of these — "Pollo al Ajillo", "Mangú", "Ajíes".
  it.each([
    ['Pollo al Ajíllo', 'pollo-al-ajillo'],
    ['Mangú con los Tres Golpes', 'mangu-con-los-tres-golpes'],
    ['Crème Brûlée', 'creme-brulee'],
  ])('strips diacritics: %s → %s', (input, expected) => {
    expect(slugify(input)).toBe(expected)
  })

  it('returns empty for input with nothing usable', () => {
    expect(slugify('🍜🍜🍜')).toBe('')
    expect(slugify('!!!')).toBe('')
    expect(slugify('')).toBe('')
  })

  it('caps length without leaving a trailing hyphen', () => {
    const slug = slugify('a'.repeat(40) + ' ' + 'b'.repeat(40))
    expect(slug.length).toBeLessThanOrEqual(60)
    expect(slug.endsWith('-')).toBe(false)
    expect(slug).toMatch(SERVER_PATTERN)
  })

  /**
   * The server rejects anything failing this pattern, and a rejection loses
   * a recipe the user already confirmed — so it is asserted against a broad
   * sample rather than trusted.
   */
  it.each([
    'Garlic Noodles',
    'Pollo al Ajíllo',
    'Recipe #1: The Best!',
    '  Spaced   Out  ',
    'Crème Brûlée',
    'Beef & Broccoli / Stir-Fry',
    "Grandma's 100% Best_Chili",
  ])('always produces a server-valid slug for %s', (input) => {
    const slug = slugify(input)
    if (slug.length > 0) expect(slug).toMatch(SERVER_PATTERN)
  })
})

describe('uniqueSlug', () => {
  it('keeps the readable base and adds a suffix', () => {
    expect(uniqueSlug('Garlic Noodles')).toMatch(/^garlic-noodles-[a-z0-9]{4}$/)
  })

  /**
   * Nothing server-side dedupes slugs, and a UNIQUE violation rolls back the
   * whole batch — so importing the same recipe twice must not collide.
   */
  it('produces a different slug each time for the same title', () => {
    const slugs = new Set(Array.from({ length: 50 }, () => uniqueSlug('Garlic Noodles')))
    expect(slugs.size).toBeGreaterThan(45)
  })

  it('still produces a valid slug when the title has nothing usable', () => {
    const slug = uniqueSlug('🍜')
    expect(slug).toMatch(SERVER_PATTERN)
    expect(slug).toMatch(/^recipe-[a-z0-9]{4}$/)
  })

  it('always satisfies the server pattern', () => {
    for (const title of ['Garlic Noodles', '🍜', 'Crème Brûlée', '', '!!!']) {
      expect(uniqueSlug(title)).toMatch(SERVER_PATTERN)
    }
  })
})
