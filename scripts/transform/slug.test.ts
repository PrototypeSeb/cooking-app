import { describe, expect, it } from 'vitest'
import { slugify, slugifyAll } from './slug.ts'

describe('slugify', () => {
  it('lowercases and hyphenates', () => {
    expect(slugify('Pollo Guisado (Braised Chicken)', 'abc123')).toBe('pollo-guisado-braised-chicken')
  })

  it('falls back to a page-id-based slug for a blank title', () => {
    expect(slugify('', 'abcdef12-3456')).toBe('untitled-abcdef12')
  })
})

describe('slugifyAll', () => {
  it('gives non-colliding titles their plain slug', () => {
    const result = slugifyAll([
      { title: 'Bibimbap', pageId: 'aaaa1111' },
      { title: 'Kimchi Fried Rice', pageId: 'bbbb2222' },
    ])
    expect(result.get('bbbb2222')).toBe('kimchi-fried-rice')
  })

  it('disambiguates every occurrence of a colliding title with its own page-id suffix', () => {
    // The real live-data case: two distinct "Bibimbap" pages.
    const result = slugifyAll([
      { title: 'Bibimbap', pageId: 'aaaa1111' },
      { title: 'Bibimbap', pageId: 'bbbb2222' },
    ])
    expect(result.get('aaaa1111')).toBe('bibimbap-aaaa')
    expect(result.get('bbbb2222')).toBe('bibimbap-bbbb')
    expect(result.get('aaaa1111')).not.toBe(result.get('bbbb2222'))
  })

  it('is stable regardless of array order (deterministic across re-extracts)', () => {
    const items = [
      { title: 'Bibimbap', pageId: 'aaaa1111' },
      { title: 'Bibimbap', pageId: 'bbbb2222' },
      { title: 'Tacos', pageId: 'cccc3333' },
    ]
    const forward = slugifyAll(items)
    const reversed = slugifyAll([...items].reverse())
    expect(forward.get('aaaa1111')).toBe(reversed.get('aaaa1111'))
    expect(forward.get('bbbb2222')).toBe(reversed.get('bbbb2222'))
  })
})
