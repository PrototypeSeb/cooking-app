import { afterEach, describe, expect, it, vi } from 'vitest'
// Pure function, no shared module state — safe to import statically
// alongside the dynamic-import-per-test pattern the rest of this file uses.
import { opsFlushTimeoutMs } from './queue'

// Every test gets a fresh module registry AND a fresh, uniquely-named fake-
// indexeddb database — queue.ts intentionally keeps module-level state (the
// in-flight flush guard, the backstop timer, the registered reconciler,
// status listeners), exactly what production wants (one queue, one timer,
// for the whole app lifetime) but wrong to share across tests. A unique DB
// name per test sidesteps needing to close/delete a shared database between
// tests (deleteDatabase blocks on any still-open connection, which is easy
// to leak accidentally and hang a test on).
let testDbCounter = 0

async function setup() {
  vi.resetModules()
  const idb = await import('./idb')
  idb._setDbNameForTests(`test-db-${++testDbCounter}`)
  const cache = await import('./cache')
  const queue = await import('./queue')
  return { idb, cache, queue }
}

function jsonResponse(body: unknown, ok = true): Response {
  return { ok, json: async () => body } as Response
}

function offlineFetch() {
  return vi.fn(() => Promise.reject(new Error('offline')))
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('enqueueOp', () => {
  it('queues durably and returns true even when the network is unreachable', async () => {
    const { queue } = await setup()
    vi.stubGlobal('fetch', offlineFetch())

    const ok = await queue.enqueueOp('grocery.set_status', { itemId: 1, status: 'bought' })

    expect(ok).toBe(true)
    expect((await queue.getQueueStatus()).pendingCount).toBe(1)
  })

  it('patches the cached grocery list immediately, so an offline refetch shows the change', async () => {
    const { cache, queue } = await setup()
    await cache.setCachedGroceryList({
      listId: 1,
      planId: 1,
      completedAt: null,
      items: [
        {
          id: 1,
          ingredientId: 10,
          name: 'Bacon',
          amountTotal: 1,
          unit: 'lb',
          source: 'from_meal',
          store: 'Food Lion',
          aisle: 'Meat',
          isSpecialtyStore: false,
          status: 'needed',
          skipReason: null,
          substitutedIngredientName: null,
  preferredBrand: null,
          pantryStatus: null,
          sources: [],
        },
      ],
      staples: [],
    })
    vi.stubGlobal('fetch', offlineFetch())

    await queue.enqueueOp('grocery.set_status', { itemId: 1, status: 'bought' })

    const list = await cache.getCachedGroceryList()
    expect(list?.items[0].status).toBe('bought')
  })

  /**
   * Phase 2B rejected `pantry.set_status` offline because `pantry_state`
   * had no `updated_at` column, so a replayed op could silently clobber a
   * newer write. Migration 0004 adds the column and routes/ops.ts guards
   * every pantry write with it, so the exclusion is gone and pantry ops
   * queue durably like everything else — the reason was removed rather
   * than worked around. See ONLINE_ONLY_OPS in queue.ts.
   */
  it('queues pantry.set_status offline now that pantry_state carries updated_at for LWW', async () => {
    const { queue } = await setup()
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })

    const ok = await queue.enqueueOp('pantry.set_status', { ingredientId: 1, status: 'in_stock' })

    expect(ok).toBe(true)
    expect((await queue.getQueueStatus()).pendingCount).toBe(1)
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
  })
})

describe('flushQueue', () => {
  it('removes an op from the outbox once the server reports it applied', async () => {
    const { idb, queue } = await setup()
    vi.stubGlobal('fetch', offlineFetch())
    await queue.enqueueOp('grocery.set_status', { itemId: 1, status: 'bought' })

    // opId is generated internally by enqueueOp — read it back from the
    // outbox so the mocked response can address the real op.
    const all = await idb.idbGetAll<{ opId: string }>(idb.STORE_OUTBOX)
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(jsonResponse({ results: [{ opId: all[0].opId, applied: true }] }))),
    )

    await queue.flushQueue()

    expect((await queue.getQueueStatus()).pendingCount).toBe(0)
  })

  it('moves a genuinely rejected op to failed and stops retrying it', async () => {
    const { idb, queue } = await setup()
    vi.stubGlobal('fetch', offlineFetch())
    await queue.enqueueOp('grocery.set_status', { itemId: 1, status: 'bought' })

    const all = await idb.idbGetAll<{ opId: string }>(idb.STORE_OUTBOX)
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(jsonResponse({ results: [{ opId: all[0].opId, applied: false, error: 'Unknown op type' }] }))),
    )

    await queue.flushQueue()

    const status = await queue.getQueueStatus()
    expect(status.pendingCount).toBe(0)
    expect(status.failed).toHaveLength(1)
    expect(status.failed[0].lastError).toBe('Unknown op type')
  })

  it('discardFailedOp removes a failed op for good', async () => {
    const { idb, queue } = await setup()
    vi.stubGlobal('fetch', offlineFetch())
    await queue.enqueueOp('grocery.set_status', { itemId: 1, status: 'bought' })
    const all = await idb.idbGetAll<{ opId: string }>(idb.STORE_OUTBOX)
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(jsonResponse({ results: [{ opId: all[0].opId, applied: false, error: 'boom' }] }))),
    )
    await queue.flushQueue()
    const { failed } = await queue.getQueueStatus()

    await queue.discardFailedOp(failed[0].opId)

    expect((await queue.getQueueStatus()).failed).toHaveLength(0)
  })

  it('leaves everything pending on a network throw, safe to retry (idempotent)', async () => {
    const { queue } = await setup()
    vi.stubGlobal('fetch', offlineFetch())
    await queue.enqueueOp('grocery.set_status', { itemId: 1, status: 'bought' })

    await queue.flushQueue()

    expect((await queue.getQueueStatus()).pendingCount).toBe(1)
  })

  it('calls the registered reconciler once the outbox drains from non-empty to empty', async () => {
    const { idb, queue } = await setup()
    const reconcile = vi.fn(() => Promise.resolve())
    queue.setReconciler(reconcile)
    vi.stubGlobal('fetch', offlineFetch())
    await queue.enqueueOp('grocery.set_status', { itemId: 1, status: 'bought' })
    const all = await idb.idbGetAll<{ opId: string }>(idb.STORE_OUTBOX)
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(jsonResponse({ results: [{ opId: all[0].opId, applied: true }] }))),
    )

    await queue.flushQueue()

    expect(reconcile).toHaveBeenCalledTimes(1)
  })
})

describe('startup catch-up', () => {
  it('flushes an op left over from a previous session as soon as the module loads, if already online', async () => {
    // Simulates the app being killed mid-trip while offline and relaunched
    // after signal was already back — nothing else would trigger a flush
    // in that case (`online` only fires on the transition, not for a page
    // that loads already-connected).
    vi.resetModules()
    const idb = await import('./idb')
    idb._setDbNameForTests(`test-db-${++testDbCounter}`)
    await idb.idbPut(idb.STORE_OUTBOX, {
      opId: 'leftover-1',
      type: 'grocery.set_status',
      payload: { itemId: 1, status: 'bought' },
      clientTs: '2026-08-08T12:00:00.000Z',
      status: 'pending',
      attempts: 0,
      createdAt: '2026-08-08T12:00:00.000Z',
    })

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(jsonResponse({ results: [{ opId: 'leftover-1', applied: true }] }))),
    )
    const queue = await import('./queue') // module-load side effect should pick up the leftover pending op

    await vi.waitFor(async () => {
      expect((await queue.getQueueStatus()).pendingCount).toBe(0)
    })
  })
})

describe('opsFlushTimeoutMs', () => {
  it('is the 4s default plus 500ms per op, even for a single op', () => {
    expect(opsFlushTimeoutMs(0)).toBe(4000)
    expect(opsFlushTimeoutMs(1)).toBe(4500)
  })

  it('scales up 500ms per queued op', () => {
    expect(opsFlushTimeoutMs(10)).toBe(4000 + 10 * 500)
  })

  it('caps at 20s regardless of how large the batch gets', () => {
    expect(opsFlushTimeoutMs(100)).toBe(20_000)
    expect(opsFlushTimeoutMs(100_000)).toBe(20_000)
  })
})

describe('queue hardening — 401, 4xx poison pill, and offline manual check-off folding', () => {
  it('invokes unauthorized handler on 401 instead of looping silently', async () => {
    const { queue } = await setup()
    const onUnauth = vi.fn()
    queue.setUnauthorizedHandler(onUnauth)
    vi.stubGlobal('fetch', offlineFetch())
    await queue.enqueueOp('grocery.set_status', { itemId: 1, status: 'bought' })

    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, status: 401 } as Response)))
    await queue.flushQueue()

    expect(onUnauth).toHaveBeenCalledTimes(1)
    expect((await queue.getQueueStatus()).pendingCount).toBe(1)
  })

  it('marks ops failed on terminal 400 response so they do not retry forever', async () => {
    const { queue } = await setup()
    vi.stubGlobal('fetch', offlineFetch())
    await queue.enqueueOp('grocery.set_status', { itemId: 1, status: 'bought' })

    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, status: 400 } as Response)))
    await queue.flushQueue()

    const status = await queue.getQueueStatus()
    expect(status.pendingCount).toBe(0)
    expect(status.failed).toHaveLength(1)
    expect(status.failed[0].lastError).toMatch(/400/)
  })

  it('folds an offline check-off on a temp-id manual item into the pending grocery.add_manual op', async () => {
    const { idb, cache, queue } = await setup()
    await cache.setCachedGroceryList({
      listId: 1,
      planId: 1,
      completedAt: null,
      items: [],
      staples: [],
    })
    vi.stubGlobal('fetch', offlineFetch())

    await queue.enqueueOp('grocery.add_manual', { ingredientId: null, displayName: 'Paper Towels' })
    const listAfterAdd = await cache.getCachedGroceryList()
    const addedTempId = listAfterAdd!.items[0].id
    expect(addedTempId).toBeLessThan(0)

    const ok = await queue.enqueueOp('grocery.set_status', { itemId: addedTempId, status: 'bought' })
    expect(ok).toBe(true)

    const all = await idb.idbGetAll<{ opId: string; type: string; payload: Record<string, unknown> }>(idb.STORE_OUTBOX)
    expect(all).toHaveLength(1)
    expect(all[0].type).toBe('grocery.add_manual')
    expect(all[0].payload.status).toBe('bought')
    expect((await cache.getCachedGroceryList())!.items[0].status).toBe('bought')
  })
})
