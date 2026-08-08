/**
 * §8.4a: every previous verdict on "is it fast" in this project has come
 * from Sebastian testing on a real phone, because this environment has no
 * way to measure real click-to-response latency (CLAUDE.md says so
 * explicitly, more than once). This doesn't fix that — it can't — but it
 * gives Sebastian a cheap way to answer "how slow, really, right now"
 * himself: the last 20 network requests, in-app, on the Settings screen
 * (Settings.tsx), rather than needing a Mac and Safari's remote inspector.
 *
 * Two sources feed this:
 * - `fetchWithTimeout` (network-status.ts) records every real network
 *   attempt this app makes — the one choke point nearly all of them pass
 *   through (apiFetch, the write queue's flush, thumb warming).
 * - `staleWhileRevalidate` (api.ts) records a `cache` entry the instant it
 *   serves cached data, before the background network refresh even starts —
 *   this is the number that should be near-zero if §8.4a's cache-first
 *   change is actually doing its job.
 */
export interface TimingEntry {
  /** A short label for what this was — usually the request path. */
  label: string
  kind: 'network' | 'cache'
  durationMs: number
  ok: boolean
  at: string
}

const MAX_ENTRIES = 20

let entries: TimingEntry[] = []
type Listener = (entries: readonly TimingEntry[]) => void
const listeners = new Set<Listener>()

export function recordTiming(entry: TimingEntry): void {
  entries = [entry, ...entries].slice(0, MAX_ENTRIES)
  listeners.forEach((cb) => cb(entries))
}

export function getTimings(): readonly TimingEntry[] {
  return entries
}

export function subscribeTimings(cb: Listener): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

/** Test-only — timing state is module-level and otherwise leaks between tests. */
export function _clearTimingsForTests(): void {
  entries = []
}
