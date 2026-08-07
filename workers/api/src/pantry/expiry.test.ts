import { describe, expect, it } from 'vitest'
import { isComponentStocked, isExpired, stockedComponentIds } from './expiry'

const NOW = new Date('2026-08-07T12:00:00Z')

describe('isExpired', () => {
  it('treats a past date as expired', () => {
    expect(isExpired('2026-08-06', NOW)).toBe(true)
  })

  it('does not expire on the expiry date itself', () => {
    expect(isExpired('2026-08-07', NOW)).toBe(false)
  })

  it('does not expire a future date', () => {
    expect(isExpired('2026-09-01', NOW)).toBe(false)
  })

  it('never expires a component with no keeps_days (§5.2 allows a null expiry)', () => {
    expect(isExpired(null, NOW)).toBe(false)
  })

  it('does not silently drop a component on an unparseable date', () => {
    expect(isExpired('whenever', NOW)).toBe(false)
  })
})

describe('isComponentStocked', () => {
  it('is stocked when in_stock and unexpired', () => {
    expect(isComponentStocked({ recipeId: 1, inStock: true, expiresAt: '2026-09-01' }, NOW)).toBe(true)
  })

  it('is not stocked once expired, even though in_stock is still 1 in the row', () => {
    // The bug this closes: Phase 2A wrote expires_at but nothing ever read it.
    expect(isComponentStocked({ recipeId: 1, inStock: true, expiresAt: '2026-07-01' }, NOW)).toBe(false)
  })

  it('is not stocked when in_stock is 0 regardless of the date', () => {
    expect(isComponentStocked({ recipeId: 1, inStock: false, expiresAt: '2026-09-01' }, NOW)).toBe(false)
  })
})

describe('stockedComponentIds', () => {
  it('returns only genuinely available components', () => {
    const rows = [
      { recipeId: 1, inStock: true, expiresAt: '2026-09-01' },
      { recipeId: 2, inStock: true, expiresAt: '2026-07-01' },
      { recipeId: 3, inStock: false, expiresAt: null },
      { recipeId: 4, inStock: true, expiresAt: null },
    ]
    expect(stockedComponentIds(rows, NOW)).toEqual([1, 4])
  })
})
