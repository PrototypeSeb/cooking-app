import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  fetchGroceryList,
  fetchPlan,
  fetchRecipes,
  mapWithConcurrency,
  rebuildGroceryList,
  REBUILD_TIMEOUT_MS,
  searchIngredients,
  SLOW_READ_TIMEOUT_MS,
  subscribeUnauthorized,
  type GroceryList,
  type Plan,
} from './api'
import { setCachedGroceryList, setCachedPlan } from './offline/cache'
import { idbDelete, STORE_CACHE } from './offline/idb'
import { NETWORK_TIMEOUT_MS } from './offline/network-status'

/**
 * A `fetch` stub that never resolves on its own — it only ever settles via
 * the `AbortSignal` `fetchWithTimeout` attaches, exactly like a real
 * request stuck on a slow remote D1 write. Captures the signal so tests can
 * assert on `aborted` at specific points in fake time without needing the
 * promise itself to settle.
 */
function captureSignalFetch() {
  const captured: { signal?: AbortSignal } = {}
  const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
    captured.signal = init?.signal ?? undefined
    return new Promise<Response>(() => {})
  })
  return { fetchMock, captured }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('apiFetch timeout override', () => {
  it('rebuildGroceryList is still pending past the default 4s bound', async () => {
    vi.useFakeTimers()
    const { fetchMock, captured } = captureSignalFetch()
    vi.stubGlobal('fetch', fetchMock)

    void rebuildGroceryList().catch(() => {})
    await vi.advanceTimersByTimeAsync(NETWORK_TIMEOUT_MS + 1000)

    expect(captured.signal?.aborted).toBe(false)
  })

  it('rebuildGroceryList aborts at REBUILD_TIMEOUT_MS (30s)', async () => {
    vi.useFakeTimers()
    const { fetchMock, captured } = captureSignalFetch()
    vi.stubGlobal('fetch', fetchMock)

    void rebuildGroceryList().catch(() => {})
    await vi.advanceTimersByTimeAsync(REBUILD_TIMEOUT_MS)

    expect(captured.signal?.aborted).toBe(true)
  })

  it('a cache-backed read (searchIngredients) keeps the default 4s bound unchanged', async () => {
    vi.useFakeTimers()
    const { fetchMock, captured } = captureSignalFetch()
    vi.stubGlobal('fetch', fetchMock)

    void searchIngredients('flour').catch(() => {})
    await vi.advanceTimersByTimeAsync(NETWORK_TIMEOUT_MS - 1)
    expect(captured.signal?.aborted).toBe(false)

    await vi.advanceTimersByTimeAsync(2)
    expect(captured.signal?.aborted).toBe(true)
  })

  /**
   * §8.4a: fetchRecipes has no offline fallback at all (§8.4 deliberately
   * excludes the full library) — the old flat 4s bound meant a connection
   * that was genuinely working, just slow, failed outright rather than
   * getting the extra few seconds that would have let it succeed. This is
   * the fix, not a hang: it still aborts, just later.
   */
  it('fetchRecipes (no offline fallback) gets the longer 12s bound instead of the default 4s', async () => {
    vi.useFakeTimers()
    const { fetchMock, captured } = captureSignalFetch()
    vi.stubGlobal('fetch', fetchMock)

    void fetchRecipes().catch(() => {})

    await vi.advanceTimersByTimeAsync(NETWORK_TIMEOUT_MS + 1000) // past the old bound
    expect(captured.signal?.aborted).toBe(false)

    await vi.advanceTimersByTimeAsync(SLOW_READ_TIMEOUT_MS - (NETWORK_TIMEOUT_MS + 1000) + 100)
    expect(captured.signal?.aborted).toBe(true)
  })
})

// §8.4a follow-up: `fetchPlan`/`fetchGroceryList` used to be network-first
// (await the network, fall back to cache only on failure) — the store
// screen waited on a full round trip even with a perfect copy already in
// IndexedDB. These pin the new stale-while-revalidate contract: an existing
// cache entry returns instantly, and the network is still consulted in the
// background so the cache stays fresh.
describe('fetchPlan / fetchGroceryList — stale-while-revalidate (§8.4a)', () => {
  const plan: Plan = { planId: 1, startDate: '2026-08-01', entries: [], freezer: [] }
  const groceryList: GroceryList = { listId: 1, planId: 1, completedAt: null, items: [], staples: [] }

  it('resolves fetchPlan from cache without waiting on a never-resolving network call', async () => {
    await setCachedPlan(plan)
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}))
    vi.stubGlobal('fetch', fetchMock)

    const result = await fetchPlan()

    expect(result).toEqual(plan)
    // The background refresh was still kicked off — it just isn't awaited.
    expect(fetchMock).toHaveBeenCalled()
  })

  it('resolves fetchGroceryList from cache without waiting on a never-resolving network call', async () => {
    await setCachedGroceryList(groceryList)
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}))
    vi.stubGlobal('fetch', fetchMock)

    const result = await fetchGroceryList()

    expect(result).toEqual(groceryList)
    expect(fetchMock).toHaveBeenCalled()
  })

  it('still awaits the network when nothing is cached yet', async () => {
    // Other tests in this file cache a plan — explicitly clear it so this
    // test genuinely exercises the cold-start (first launch ever) path
    // rather than incidentally inheriting a previous test's cache write.
    await idbDelete(STORE_CACHE, 'plan')
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify(plan), { status: 200 }))),
    )

    const result = await fetchPlan()

    expect(result).toEqual(plan)
  })

  it('routes a background 401 to subscribeUnauthorized rather than losing it silently', async () => {
    await setCachedPlan(plan)
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(null, { status: 401 }))),
    )
    const onUnauthorized = vi.fn()
    const unsubscribe = subscribeUnauthorized(onUnauthorized)

    try {
      const result = await fetchPlan()
      expect(result).toEqual(plan) // instant, from cache — the 401 hasn't landed yet
      await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalledTimes(1))
    } finally {
      unsubscribe()
    }
  })
})

describe('mapWithConcurrency', () => {
  it('never runs more than `limit` tasks at once', async () => {
    let inFlight = 0
    let maxInFlight = 0
    const items = [1, 2, 3, 4, 5, 6]

    await mapWithConcurrency(items, 2, async (n) => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((r) => setTimeout(r, 5))
      inFlight--
      return n * 2
    })

    expect(maxInFlight).toBeLessThanOrEqual(2)
  })

  it('returns results in input order regardless of completion order', async () => {
    const items = [30, 10, 20]
    const result = await mapWithConcurrency(items, 3, async (ms) => {
      await new Promise((r) => setTimeout(r, ms))
      return ms
    })
    expect(result).toEqual([30, 10, 20])
  })
})
