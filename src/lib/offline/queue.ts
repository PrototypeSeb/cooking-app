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
import { idbDelete, idbGetAll, idbPut, STORE_OUTBOX } from './idb'
import { applyGroceryOpOptimistically, applyPlanOpOptimistically, type QueuedOpLike } from './optimistic'
import { getCachedGroceryList, getCachedIngredientMaster, getCachedPlan, setCachedGroceryList, setCachedPlan } from './cache'
import { fetchWithTimeout, isOnline, NETWORK_TIMEOUT_MS, subscribeOnline } from './network-status'
import type { OpType } from '../api'

export interface OutboxOp extends QueuedOpLike {
  status: 'pending' | 'failed'
  attempts: number
  lastError?: string
  createdAt: string
}

/**
 * Empty as of Phase 3, and deliberately so.
 *
 * This held `pantry.set_status` for one reason only: `pantry_state` had no
 * `updated_at` column, so a queued edit would replay with no LWW protection
 * and could silently lose an update. Migration 0004 adds that column and
 * routes/ops.ts now guards every pantry write with it, which removes the
 * reason rather than working around it — so the special case goes away and
 * pantry ops queue like everything else.
 *
 * Note this is about WRITE durability, not about the pantry screen being
 * usable offline. That screen reads through `fetchPantry`, which has no
 * offline cache (§8.4 doesn't call for one — the pantry is a kitchen-
 * counter surface, not a store surface), so in practice these ops rarely
 * queue. The value is the edge case: a write already in flight when
 * connectivity drops now survives instead of being lost.
 */
const ONLINE_ONLY_OPS = new Set<OpType>([])

type Reconciler = () => Promise<void>
let reconciler: Reconciler | null = null
/** Registered once by api.ts (which already imports enqueueOp from here) — avoids a module cycle. */
export function setReconciler(fn: Reconciler): void {
  reconciler = fn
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

/** `pantry.set_status`'s bypass path — direct, online-only, not durable. */
async function postOpsDirect(ops: QueuedOpLike[]): Promise<boolean> {
  try {
    const res = await fetchWithTimeout('/api/ops', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ops }),
    })
    if (!res.ok) return false
    const body = (await res.json()) as { results: Array<{ opId: string; applied: boolean }> }
    return body.results.every((r) => r.applied)
  } catch {
    return false
  }
}

export async function enqueueOp(type: OpType, payload: Record<string, unknown>): Promise<boolean> {
  const op: QueuedOpLike = { opId: newOpId(), type, payload, clientTs: new Date().toISOString() }

  if (ONLINE_ONLY_OPS.has(type)) {
    if (!isOnline()) return false
    return postOpsDirect([op])
  }

  const record: OutboxOp = { ...op, status: 'pending', attempts: 0, createdAt: op.clientTs }
  await idbPut(STORE_OUTBOX, record)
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

async function doFlush(): Promise<void> {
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
    // aborting a hung request (see network-status.ts's header — this is
    // what actually bounds the offline case, not `navigator.onLine`,
    // which real-device testing found unreliable) — everything stays
    // pending, retried on the next `online` event or backstop tick. This
    // is the common case during the actual airplane-mode window.
    return
  }

  if (!res.ok) return // Not a per-op decision from the server — treat like a network failure, retry later.

  const body = (await res.json()) as { results: Array<{ opId: string; applied: boolean; error?: string }> }
  const resultsByOp = new Map(body.results.map((r) => [r.opId, r]))

  for (const op of pending) {
    const result = resultsByOp.get(op.opId)
    if (!result) continue // Shouldn't happen; leave pending, retried next time.
    if (result.applied) {
      await idbDelete(STORE_OUTBOX, op.opId)
    } else {
      await idbPut(STORE_OUTBOX, { ...op, status: 'failed', attempts: op.attempts + 1, lastError: result.error } satisfies OutboxOp)
    }
  }

  await emitStatus()

  // Drained (nothing pending remains, whether applied or moved to failed) —
  // this is the acceptance test's "signal restored" moment. One real fetch
  // corrects anything the optimistic patches couldn't reflect (pantry
  // writes, substitutes[] logging, component stock/freezer effects, real
  // server ids for anything added via grocery.add_manual while offline).
  const remaining = await idbGetAll<OutboxOp>(STORE_OUTBOX, 'status', 'pending')
  if (remaining.length === 0) {
    stopBackstopTimer()
    await reconciler?.()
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
  getQueueStatus().then((status) => {
    if (status.pendingCount === 0) return
    scheduleFlush()
    if (isOnline()) void flushQueue()
  })
}
