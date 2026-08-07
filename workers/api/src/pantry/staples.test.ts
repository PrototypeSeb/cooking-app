import { describe, expect, it } from 'vitest'
import { findOverdueStaples, isOverdue, overdueThresholdDays, type StapleCandidate } from './staples'

const NOW = new Date('2026-08-07T12:00:00Z')

function daysAgo(n: number): string {
  return new Date(NOW.getTime() - n * 86_400_000).toISOString()
}

function staple(over: Partial<StapleCandidate> = {}): StapleCandidate {
  return {
    ingredientId: 1,
    name: 'Milk',
    sourcingType: 'Auto-Trigger',
    usageFrequency: 'Weekly',
    lastPurchasedAt: daysAgo(5),
    status: 'in_stock',
    ...over,
  }
}

describe('overdueThresholdDays', () => {
  it('is 3x the frequency window', () => {
    expect(overdueThresholdDays('Daily')).toBe(3)
    expect(overdueThresholdDays('Weekly')).toBe(21)
    expect(overdueThresholdDays('Biweekly')).toBe(42)
    expect(overdueThresholdDays('Monthly')).toBe(90)
    expect(overdueThresholdDays('Rare')).toBe(540)
  })

  it('has no threshold without a frequency — 219 of 389 ingredients today', () => {
    expect(overdueThresholdDays(null)).toBeNull()
    expect(overdueThresholdDays('Occasionally')).toBeNull()
  })
})

describe('isOverdue', () => {
  it('flags a weekly staple unpurchased for over three weeks', () => {
    expect(isOverdue(staple({ lastPurchasedAt: daysAgo(22) }), NOW)).toBe(true)
  })

  it('does not flag one inside the window', () => {
    expect(isOverdue(staple({ lastPurchasedAt: daysAgo(20) }), NOW)).toBe(false)
  })

  it('only applies to Auto-Trigger staples', () => {
    expect(isOverdue(staple({ sourcingType: 'By Exception', lastPurchasedAt: daysAgo(200) }), NOW)).toBe(false)
  })

  it('says nothing about an ingredient with no purchase history', () => {
    // 382 of 389 ingredients today. Flagging these would produce a wall of
    // noise on first run — see the file header.
    expect(isOverdue(staple({ lastPurchasedAt: null }), NOW)).toBe(false)
  })

  it('says nothing about an ingredient with no usage_frequency', () => {
    expect(isOverdue(staple({ usageFrequency: null, lastPurchasedAt: daysAgo(500) }), NOW)).toBe(false)
  })

  it('does not flag something already known to be out of stock', () => {
    expect(isOverdue(staple({ status: 'out_of_stock', lastPurchasedAt: daysAgo(200) }), NOW)).toBe(false)
  })

  it('does flag something marked low — being overdue is new information there', () => {
    expect(isOverdue(staple({ status: 'low', lastPurchasedAt: daysAgo(200) }), NOW)).toBe(true)
  })

  it('respects each frequency\'s own window', () => {
    expect(isOverdue(staple({ usageFrequency: 'Daily', lastPurchasedAt: daysAgo(4) }), NOW)).toBe(true)
    expect(isOverdue(staple({ usageFrequency: 'Monthly', lastPurchasedAt: daysAgo(4) }), NOW)).toBe(false)
    expect(isOverdue(staple({ usageFrequency: 'Rare', lastPurchasedAt: daysAgo(200) }), NOW)).toBe(false)
  })
})

describe('findOverdueStaples', () => {
  it('returns the most overdue first, with the numbers behind the flag', () => {
    const result = findOverdueStaples(
      [
        staple({ ingredientId: 1, name: 'Milk', lastPurchasedAt: daysAgo(30) }),
        staple({ ingredientId: 2, name: 'Eggs', lastPurchasedAt: daysAgo(60) }),
        staple({ ingredientId: 3, name: 'Rice', lastPurchasedAt: daysAgo(2) }),
      ],
      NOW,
    )
    expect(result.map((r) => r.name)).toEqual(['Eggs', 'Milk'])
    expect(result[0]).toEqual({ ingredientId: 2, name: 'Eggs', daysSincePurchase: 60, expectedWithinDays: 21 })
  })

  it('is empty against data that looks like today\'s library', () => {
    const realistic = [
      staple({ ingredientId: 1, usageFrequency: null, lastPurchasedAt: null }),
      staple({ ingredientId: 2, usageFrequency: 'Weekly', lastPurchasedAt: null }),
      staple({ ingredientId: 3, usageFrequency: 'Monthly', lastPurchasedAt: daysAgo(1), status: 'in_stock' }),
    ]
    expect(findOverdueStaples(realistic, NOW)).toEqual([])
  })
})
