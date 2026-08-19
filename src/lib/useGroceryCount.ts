import { useEffect, useState } from 'react'
import { fetchGroceryList, UnauthorizedError } from './api'
import { getCachedGroceryList, subscribeCacheChanged } from './offline/cache'

/**
 * The count of still-needed grocery items, kept live.
 *
 * Extracted with the Blend redesign because the number now has two
 * consumers rather than one: Home's grocery card and the tab bar's badge.
 * Both need the same value and both need it to move the moment anything
 * changes it, including a write that happened on a different screen or a
 * background reconcile after the offline outbox drained — the §8.4
 * write-queue race Home.tsx has carried a subscription for since Phase 2B.
 * Duplicating that subscription in two places would mean two chances to
 * get it subtly wrong.
 *
 * `fetchGroceryList` is cache-first (see api.ts), so mounting this in the
 * app shell costs a cache read on a warm launch, not a network round trip —
 * which matters because the shell renders on every route, including the
 * ones §8.4a benchmarks.
 *
 * Errors are swallowed to `null` on purpose. This value drives a badge and
 * a summary line; a failed read should make the badge absent, never take
 * a screen down. A 401 is the one exception worth routing — it's reported
 * through `subscribeUnauthorized` in App.tsx already, so it's simply not
 * re-thrown here.
 */
export function useGroceryNeededCount(): number | null {
  const [count, setCount] = useState<number | null>(null)

  useEffect(() => {
    let cancelled = false

    fetchGroceryList()
      .then((list) => {
        if (!cancelled) setCount(list.items.filter((i) => i.status === 'needed').length)
      })
      .catch((err) => {
        // An expired session is already surfaced app-wide by
        // subscribeUnauthorized (App.tsx); anything else just leaves the
        // badge hidden.
        if (!(err instanceof UnauthorizedError) && !cancelled) setCount(null)
      })

    const unsubscribe = subscribeCacheChanged(async (key) => {
      if (key !== 'grocery-list') return
      const cached = await getCachedGroceryList()
      if (cached && !cancelled) setCount(cached.items.filter((i) => i.status === 'needed').length)
    })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  return count
}
