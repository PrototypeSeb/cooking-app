import { useEffect, useState } from 'react'

export type WakeLockStatus = 'off' | 'requesting' | 'held' | 'released' | 'unsupported' | 'denied'

export interface WakeLockState {
  supported: boolean
  status: WakeLockStatus
}

/**
 * Shared Screen Wake Lock lifecycle hook (Expansion §2.3.3), extracted from
 * `CookMode.tsx` so Cook Mode and Grocery share one implementation.
 *
 * Real findings from the Screen Wake Lock API:
 * - Unsupported in some browsers (`!('wakeLock' in navigator)`): reports
 *   `supported: false` and `status: 'unsupported'` (when enabled) without
 *   throwing.
 * - `.request('screen')` can reject even where the API exists (e.g.
 *   `NotAllowedError` when the document isn't visible/focused or battery
 *   saver intervenes): transitions to `'denied'` and retries on the next
 *   `visibilitychange` to `'visible'`.
 * - The browser automatically releases the sentinel whenever the page is
 *   hidden (tab switch, phone lock, notification shade) and does NOT restore
 *   it on return: listens to both the sentinel's `release` event and
 *   `document` `visibilitychange` so `status` reflects reality (`'released'`)
 *   and re-acquires when visible again.
 * - Guards against unmount/disable while `.request('screen')` is still in
 *   flight so a late-resolving sentinel is immediately released rather than
 *   leaked.
 */
export function useWakeLock(enabled: boolean): WakeLockState {
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator
  const [status, setStatus] = useState<WakeLockStatus>(() => {
    if (!enabled) return 'off'
    return supported ? 'requesting' : 'unsupported'
  })

  useEffect(() => {
    if (!enabled) {
      setStatus('off')
      return
    }
    if (!('wakeLock' in navigator)) {
      setStatus('unsupported')
      return
    }

    let sentinel: WakeLockSentinel | null = null
    let cancelled = false

    function handleSentinelRelease() {
      if (cancelled) return
      sentinel = null
      setStatus('released')
    }

    async function acquire() {
      if (cancelled || !('wakeLock' in navigator)) return
      setStatus('requesting')
      try {
        const lock = await navigator.wakeLock.request('screen')
        if (cancelled) {
          // Unmounted or disabled while the request was in flight — release
          // immediately rather than leaking a lock nothing else can release.
          void lock.release?.()
          return
        }
        sentinel = lock
        lock.addEventListener?.('release', handleSentinelRelease)
        setStatus('held')
      } catch {
        if (!cancelled) {
          sentinel = null
          setStatus('denied')
        }
      }
    }

    function handleVisibilityChange() {
      if (cancelled) return
      if (document.visibilityState === 'visible') {
        if (!sentinel || sentinel.released) {
          void acquire()
        }
      } else if (sentinel) {
        sentinel.removeEventListener?.('release', handleSentinelRelease)
        sentinel = null
        setStatus('released')
      }
    }

    void acquire()
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      if (sentinel) {
        sentinel.removeEventListener?.('release', handleSentinelRelease)
        void sentinel.release?.()
        sentinel = null
      }
    }
  }, [enabled])

  return {
    supported,
    status: !enabled ? 'off' : !supported ? 'unsupported' : status,
  }
}

