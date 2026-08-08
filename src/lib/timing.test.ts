/**
 * §8.4a: the in-app "how slow, really, right now" readout (Settings.tsx) —
 * see this module's header for why it exists. These pin the plumbing only;
 * `fetchWithTimeout` and `staleWhileRevalidate` (network-status.ts, api.ts)
 * are what actually feed it, and are tested where they live.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { _clearTimingsForTests, getTimings, recordTiming, subscribeTimings } from './timing'

afterEach(() => {
  _clearTimingsForTests()
})

describe('recordTiming / getTimings', () => {
  it('keeps the most recent entry first', () => {
    recordTiming({ label: '/api/plan', kind: 'cache', durationMs: 1, ok: true, at: '2026-08-08T12:00:00.000Z' })
    recordTiming({ label: '/api/grocery-list', kind: 'network', durationMs: 250, ok: true, at: '2026-08-08T12:00:01.000Z' })

    const timings = getTimings()
    expect(timings[0].label).toBe('/api/grocery-list')
    expect(timings[1].label).toBe('/api/plan')
  })

  it('caps at 20 entries, dropping the oldest', () => {
    for (let i = 0; i < 25; i++) {
      recordTiming({ label: `/api/${i}`, kind: 'network', durationMs: i, ok: true, at: '2026-08-08T12:00:00.000Z' })
    }
    const timings = getTimings()
    expect(timings).toHaveLength(20)
    // Most recent (24) first; the oldest 5 (0-4) fell off the end.
    expect(timings[0].label).toBe('/api/24')
    expect(timings.some((t) => t.label === '/api/0')).toBe(false)
  })
})

describe('subscribeTimings', () => {
  it('notifies subscribers on every new entry, and stops after unsubscribe', () => {
    const cb = vi.fn()
    const unsubscribe = subscribeTimings(cb)

    recordTiming({ label: '/api/plan', kind: 'cache', durationMs: 1, ok: true, at: '2026-08-08T12:00:00.000Z' })
    expect(cb).toHaveBeenCalledTimes(1)

    unsubscribe()
    recordTiming({ label: '/api/plan', kind: 'cache', durationMs: 1, ok: true, at: '2026-08-08T12:00:00.000Z' })
    expect(cb).toHaveBeenCalledTimes(1)
  })
})
