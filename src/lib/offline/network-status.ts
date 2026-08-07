/**
 * Phase 2B — thin `navigator.onLine` + online/offline event subscribable.
 * Used by queue.ts (trigger a flush the moment signal returns — iOS's
 * `online` event is known-flaky, which is why queue.ts also runs a short
 * interval retry as a backstop, not relying on this alone) and by
 * InstallBanner/PendingChangesIndicator for display.
 */
type Listener = (online: boolean) => void

const listeners = new Set<Listener>()

export function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine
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
