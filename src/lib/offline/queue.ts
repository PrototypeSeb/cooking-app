/**
 * Phase 2B (§8.4) — the offline write queue. `src/lib/api.ts`'s `submitOp`
 * calls `enqueueOp` here instead of POSTing directly (2A's design; see its
 * header). This is the "always-queue" half of the design (queue, then flush
 * immediately if online) — every mutation takes the same path regardless of
 * connectivity, rather than special-casing online/offline at each call site.
 *
 * `enqueueOp` does three things, synchronously with respect to its caller,
 * before returning `true`:
 *   1. Writes the op durably to the `outbox` IndexedDB store.
 *   2. Applies an optimistic patch to the SAME cached document
 *      `fetchPlan`/`fetchGroceryList` fall back to when offline (see
 *      optimistic.ts's header for why this has to be persisted, not just
 *      React state — it has to survive the app being killed mid-trip).
 *   3. Kicks off a background flush (not awaited — this is why the calling
 *      component's existing `await submitOp(...); if (ok) onChanged()`
 *      pattern needed zero changes: `onChanged()` re-reads the cache, which
 *      by then already reflects the patch from step 2).
 *
 * `pantry.set_status` is excluded from all of this — see ONLINE_ONLY_OPS.
 *
 * Reconciliation: queue.ts never imports api.ts's fetch functions directly
 * (that would create a module cycle — api.ts already imports enqueueOp from
 * here). Instead api.ts registers a reconciler via `setReconciler` once, at
 * module load. See `reconcileAfterFlush`.
 */
import { isDemoMode } from '../demo'
import { idbDelete, idbGetAll, idbPut, STORE_OUTBOX } from './idb'
import { applyGroceryOpOptimistically, applyPlanOpOptimistically, tempId, type QueuedOpLike } from './optimistic'
import { getCachedGroceryList, getCachedIngredientMaster, getCachedPlan, setCachedGroceryList, setCachedPlan } from './cache'
import { fetchWithTimeout, isOnline, NETWORK_TIMEOUT_MS, subscribeOnline } from './network-status'
import type { OpType } from '../api'

export interface OutboxOp extends QueuedOpLike {
  status: 'pending' | 'failed'
  attempts: number
  lastError?: string
  createdAt: string
}

type Reconciler = () => Promise<void>
let reconciler: Reconciler | null = null
/** Registered once by api.ts (which already imports enqueueOp from here) — avoids a module cycle. */
export function setReconciler(fn: Reconciler): void {
  reconciler = fn
}

type UnauthorizedHandler = () => void
let unauthorizedHandler: UnauthorizedHandler | null = null
/** Registered once by api.ts so a 401 during background flush triggers re-auth instead of retrying forever. */
export function setUnauthorizedHandler(fn: UnauthorizedHandler): void {
  unauthorizedHandler = fn
}

type DemoOpPatcher = (op: QueuedOpLike) => Promise<void> | void
let demoOpPatcher: DemoOpPatcher | null = null
/** Registered once by api.ts so non-grocery/plan ops (pantry, settings, plan.add_entry) update local sandbox state in DEMO_MODE. */
export function setDemoOpPatcher(fn: DemoOpPatcher): void {
  demoOpPatcher = fn
}

export interface QueueStatus {
  pendingCount: number
  failed: OutboxOp[]
}

type StatusListener = (status: QueueStatus) => void
const listeners = new Set<StatusListener>()

export async function getQueueStatus(): Promise<QueueStatus> {
  const all = await idbGetAll<OutboxOp>(STORE_OUTBOX)
  return {
    pendingCount: all.filter((o) => o.status === 'pending').length,
    failed: all.filter((o) => o.status === 'failed'),
  }
}

export function subscribeQueueStatus(cb: StatusListener): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

async function emitStatus(): Promise<void> {
  const status = await getQueueStatus()
  listeners.forEach((cb) => cb(status))
}

function newOpId(): string {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

async function patchCacheOptimistically(op: QueuedOpLike): Promise<void> {
  if (op.type.startsWith('grocery.')) {
    const [list, master] = await Promise.all([getCachedGroceryList(), getCachedIngredientMaster()])
    if (list) await setCachedGroceryList(applyGroceryOpOptimistically(list, op, master ?? []))
  } else if (op.type.startsWith('plan.')) {
    const plan = await getCachedPlan()
    if (plan) await setCachedPlan(applyPlanOpOptimistically(plan, op))
  }
}

/**
 * If an offline shopper checks off or edits the amount of a manual item they
 * just added while offline, that row carries a negative client-generated
 * `tempId(opId)`. Sending `WHERE id = -12345` to the server would match 0 rows
 * and silently lose the check-off on reconcile. Fold the mutation onto the
 * matching pending `grocery.add_manual` outbox op instead.
 */
async function tryFoldIntoPendingManualAdd(op: QueuedOpLike): Promise<'folded' | 'unmatched_temp' | 'not_temp'> {
  if (op.type !== 'grocery.set_status' && op.type !== 'grocery.set_amount') return 'not_temp'
  const itemId = op.payload.itemId
  if (typeof itemId !== 'number' || itemId >= 0) return 'not_temp'

  const pending = await idbGetAll<OutboxOp>(STORE_OUTBOX, 'status', 'pending')
  const parent = pending.find((o) => o.type === 'grocery.add_manual' && tempId(o.opId) === itemId)
  if (!parent) return 'unmatched_temp'

  const nextPayload: Record<string, unknown> = { ...parent.payload }
  if (op.type === 'grocery.set_status') {
    nextPayload.status = op.payload.status
    nextPayload.skipReason = op.payload.skipReason ?? null
  } else {
    nextPayload.amountTotal = op.payload.amountTotal ?? null
    nextPayload.unit = op.payload.unit ?? null
  }
  await idbPut(STORE_OUTBOX, { ...parent, payload: nextPayload, clientTs: op.clientTs } satisfies OutboxOp)
  return 'folded'
}

export async function enqueueOp(type: OpType, payload: Record<string, unknown>): Promise<boolean> {
  const op: QueuedOpLike = { opId: newOpId(), type, payload, clientTs: new Date().toISOString() }

  // Option B2 public demo sandbox: apply changes purely locally in the browser
  // (IndexedDB + in-memory sandbox caches) without queuing outbox writes or
  // triggering a server reconcile that would overwrite local demo edits.
  if (isDemoMode()) {
    await patchCacheOptimistically(op)
    await demoOpPatcher?.(op)
    return true
  }

  const foldResult = await tryFoldIntoPendingManualAdd(op)
  if (foldResult === 'unmatched_temp') {
    return false
  }
  if (foldResult === 'not_temp') {
    const record: OutboxOp = { ...op, status: 'pending', attempts: 0, createdAt: op.clientTs }
    await idbPut(STORE_OUTBOX, record)
  }

  await patchCacheOptimistically(op)
  await emitStatus()
  scheduleFlush()

  // Wait a bounded amount of time for the flush to actually land before
  // resolving — found necessary live (see docs/PROGRESS.md): callers
  // universally do `await submitOp(...); if (ok) onChanged()`, and
  // `onChanged` re-fetches over the network. If `submitOp` resolved the
  // instant the op was queued (truly fire-and-forget), that refetch could
  // race the still-in-flight POST and load pre-write server state — which
  // then overwrote the optimistic patch. Awaiting up to 1.5s means the
  // common (fast, online) case resolves only once the write is actually
  // durable, so the caller's refetch is safe; a genuinely slow or offline
  // flush still returns quickly, correctly relying on the optimistic patch
  // already sitting in the cache for the immediate visual update.
  await Promise.race([flushQueue(), new Promise((resolve) => setTimeout(resolve, 1500))])
  return true
}

export async function discardFailedOp(opId: string): Promise<void> {
  await idbDelete(STORE_OUTBOX, opId)
  await emitStatus()
}

let flushInFlight: Promise<void> | null = null

export function flushQueue(): Promise<void> {
  if (flushInFlight) return flushInFlight
  flushInFlight = doFlush().finally(() => {
    flushInFlight = null
  })
  return flushInFlight
}

/**
 * §8.4a follow-up: the flat 4s default was tuned for a handful of ops, but
 * a phone that was offline for a while (or just missed a few backstop
 * ticks) can accumulate a much larger outbox before the next flush — a
 * bigger batched POST genuinely needs more time on remote D1 than a 1-2 op
 * flush does (PROGRESS.md flagged this as an explicitly open question).
 * Scales with batch size rather than just raising the flat bound, so a
 * small flush — the common case, and the one the airplane-mode
 * acceptance test's retry cadence depends on — still fails fast, while a
 * large one gets room to actually land instead of getting killed
 * mid-write server-side (Cloudflare cancels a Worker invocation the
 * moment the client disconnects — see this file's `doFlush` comment
 * below). Capped at 20s so a truly enormous batch still fails into a
 * retry rather than hanging indefinitely.
 */
export function opsFlushTimeoutMs(pendingCount: number): number {
  return Math.min(20_000, NETWORK_TIMEOUT_MS + pendingCount * 500)
}

const MAX_FLUSH_LOOPS = 5

async function doFlush(): Promise<void> {
  for (let pass = 0; pass < MAX_FLUSH_LOOPS; pass++) {
    const all = await idbGetAll<OutboxOp>(STORE_OUTBOX, 'status', 'pending')
    const pending = all.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    if (pending.length === 0) {
      stopBackstopTimer()
      return
    }

    let res: Response
    try {
      res = await fetchWithTimeout(
        '/api/ops',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ops: pending.map(({ opId, type, payload, clientTs }) => ({ opId, type, payload, clientTs })) }),
        },
        opsFlushTimeoutMs(pending.length),
      )
    } catch {
      // No network, a genuine connection failure, or the bounded timeout
      // aborting a hung request — everything stays pending, retried on the
      // next `online` event or backstop tick.
      return
    }

    if (res.status === 401) {
      stopBackstopTimer()
      unauthorizedHandler?.()
      return
    }

    // Terminal 4xx (excluding transient 408 timeout / 429 rate-limit): do not
    // poison-loop every 20s forever; surface the failure in PendingChangesIndicator.
    if (!res.ok) {
      if (typeof res.status === 'number' && res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
        const errMsg = `Server rejected change (${res.status})`
        for (const op of pending) {
          await idbPut(STORE_OUTBOX, { ...op, status: 'failed', attempts: op.attempts + 1, lastError: errMsg } satisfies OutboxOp)
        }
        await emitStatus()
        stopBackstopTimer()
      }
      return
    }

    let body: { results?: Array<{ opId: string; applied: boolean; error?: string }> }
    try {
      body = (await res.json()) as { results?: Array<{ opId: string; applied: boolean; error?: string }> }
    } catch {
      // Captive portal or proxy returned 200 HTML instead of JSON — treat as transient.
      return
    }
    if (!Array.isArray(body?.results)) return

    const resultsByOp = new Map(body.results.map((r) => [r.opId, r]))
    let resolvedAny = false

    for (const op of pending) {
      const result = resultsByOp.get(op.opId)
      if (!result) continue // Shouldn't happen; leave pending, retried next time.
      resolvedAny = true
      if (result.applied) {
        await idbDelete(STORE_OUTBOX, op.opId)
      } else {
        await idbPut(STORE_OUTBOX, { ...op, status: 'failed', attempts: op.attempts + 1, lastError: result.error } satisfies OutboxOp)
      }
    }

    await emitStatus()

    const remaining = await idbGetAll<OutboxOp>(STORE_OUTBOX, 'status', 'pending')
    if (remaining.length === 0) {
      stopBackstopTimer()
      await reconciler?.()
      return
    }
    // If new ops were enqueued while this POST was in flight, loop immediately
    // so they flush without waiting for the 20s backstop timer.
    if (!resolvedAny) return
  }
}

// ── triggers ────────────────────────────────────────────────────────────

let backstopTimer: ReturnType<typeof setInterval> | null = null

/** iOS `online` events are known-flaky — this is the safety net, and only ticks while there's something to send. */
function scheduleFlush(): void {
  if (backstopTimer) return
  backstopTimer = setInterval(() => void flushQueue(), 20_000)
  // Node-only escape hatch (no-op in a real browser): without this, a test
  // that leaves an op pending keeps a live 20s timer past the test's own
  // lifetime, since queue.ts is re-imported fresh per test but the real
  // JS-engine timer isn't torn down by that — it'd otherwise hold the
  // Vitest worker process open.
  ;(backstopTimer as unknown as { unref?: () => void }).unref?.()
}

function stopBackstopTimer(): void {
  if (backstopTimer) {
    clearInterval(backstopTimer)
    backstopTimer = null
  }
}

if (typeof window !== 'undefined') {
  subscribeOnline((online) => {
    if (online) void flushQueue()
  })

  // Catch-up on a fresh page load — e.g. the app was killed mid-trip while
  // offline and relaunched after signal was already back. `online` is
  // edge-triggered (fires on the *transition*, not for a page that simply
  // loads already-connected), so without this, ops queued in a previous
  // session would sit in the outbox until the next explicit write or the
  // next real online/offline flip — neither of which is guaranteed to
  // happen soon. Also arms the backstop timer if anything's left pending.
  getQueueStatus()
    .then((status) => {
      if (status.pendingCount === 0) return
      scheduleFlush()
      if (isOnline()) void flushQueue()
    })
    .catch(() => {})
}
