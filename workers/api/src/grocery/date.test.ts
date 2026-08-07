import { describe, expect, it } from 'vitest'
import { weekStartDate } from './date'

describe('weekStartDate', () => {
  it('returns the same date when given a Monday', () => {
    expect(weekStartDate(new Date('2026-08-03T00:00:00Z'))).toBe('2026-08-03')
  })

  it('returns the prior Monday for a mid-week date', () => {
    expect(weekStartDate(new Date('2026-08-06T00:00:00Z'))).toBe('2026-08-03') // Thursday
  })

  it('returns the prior Monday for a Sunday (last day of its week)', () => {
    expect(weekStartDate(new Date('2026-08-09T00:00:00Z'))).toBe('2026-08-03')
  })

  it('rolls over to the next Monday correctly', () => {
    expect(weekStartDate(new Date('2026-08-10T00:00:00Z'))).toBe('2026-08-10')
  })

  it('is time-of-day independent', () => {
    expect(weekStartDate(new Date('2026-08-06T23:59:59Z'))).toBe('2026-08-03')
  })
})
