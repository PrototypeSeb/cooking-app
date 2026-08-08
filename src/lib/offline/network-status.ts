/**
 * Phase 2B — thin `navigator.onLine` + online/offline event subscribable.
 * Used by queue.ts (trigger a flush the moment signal returns — iOS's
 * `online` event is known-flaky, which is why queue.ts also runs a short
 * interval retry as a backstop, not relying on this alone) and by
 * InstallBanner/PendingChangesIndicator for display.
 *
 * Real-device finding (see docs/PROGRESS.md's Phase 2B addenda):
 * `navigator.onLine` is a well-documented-unreliable API on iOS Safari
 * specifically — it can report `true` regardless of actual connectivity.
 * `isOnline()` below is still worth checking first (free, correct in the
 * common case), but nothing offline-related may trust it as the *only*
 * safety net. `fetchWithTimeout` is that net: every raw `fetch()` call
 * anywhere in the offline path (api.ts's `apiFetch`, queue.ts's flush,
 * images.ts's thumb warming, sw.ts's image fallback) goes through this
 * instead of a bare `fetch()`, so a lying `navigator.onLine` can cost at
 * most one bounded timeout, never an indefinite hang. Found necessary
 * live: `apiFetch` alone had this originally, and everything else calling
 * a bare `fetch()` could hang long enough to exhaust the browser's
 * per-origin connection pool, queueing up every *other* request behind it
 * — which is what "every tap felt slow, the whole trip" actually was.
 */
import { recordTiming } from '../timing'

type Listener = (online: boolean) => void

const listeners = new Set<Listener>()

export function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine
}

export const NETWORK_TIMEOUT_MS = 4000

function requestLabel(input: RequestInfo | URL): string {
  try {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    return new URL(url, typeof location === 'undefined' ? 'http://localhost' : location.href).pathname
  } catch {
    return String(input)
  }
}

export async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}, timeoutMs = NETWORK_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  // §8.4a: every real network attempt this app makes goes through here —
  // see timing.ts's header for why this is the one instrumentation point
  // that covers apiFetch, the write queue's flush, and thumb warming alike.
  const label = requestLabel(input)
  const start = typeof performance === 'undefined' ? Date.now() : performance.now()
  const elapsed = () => Math.round((typeof performance === 'undefined' ? Date.now() : performance.now()) - start)
  try {
    const res = await fetch(input, { ...init, signal: controller.signal })
    recordTiming({ label, kind: 'network', durationMs: elapsed(), ok: res.ok, at: new Date().toISOString() })
    return res
  } catch (err) {
    recordTiming({ label, kind: 'network', durationMs: elapsed(), ok: false, at: new Date().toISOString() })
    throw err
  } finally {
    clearTimeout(timer)
  }
}

export function subscribeOnline(cb: Listener): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => listeners.forEach((cb) => cb(true)))
  window.addEventListener('offline', () => listeners.forEach((cb) => cb(false)))
}
