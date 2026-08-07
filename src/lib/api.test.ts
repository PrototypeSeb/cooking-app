import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchRecipes, rebuildGroceryList, REBUILD_TIMEOUT_MS } from './api'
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

  it('every other call site keeps the default 4s bound unchanged', async () => {
    vi.useFakeTimers()
    const { fetchMock, captured } = captureSignalFetch()
    vi.stubGlobal('fetch', fetchMock)

    void fetchRecipes().catch(() => {})
    await vi.advanceTimersByTimeAsync(NETWORK_TIMEOUT_MS - 1)
    expect(captured.signal?.aborted).toBe(false)

    await vi.advanceTimersByTimeAsync(2)
    expect(captured.signal?.aborted).toBe(true)
  })
})
