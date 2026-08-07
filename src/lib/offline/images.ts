/**
 * Phase 2B (§8.4) — "thumbnail hero images for planned recipes only" (never
 * card/full — the 40KB thumb budget is what keeps this inside Safari's
 * ~50MB PWA cache cap; see docs/PRD.md §8.4).
 *
 * Binary image bytes belong in the Cache Storage API, not IndexedDB — this
 * is a distinct, app-driven cache (`thumbs-v1`) that only ever receives
 * writes from here, never from a service-worker fetch handler proactively
 * caching everything it sees. src/sw.ts's fetch handler for `/images/*
 * /thumb` only ever *reads* this cache as a fallback when the network is
 * down — the scope (only planned recipes) is enforced entirely by what
 * `warmThumbCache` is called with, from `fetchPlan`'s success path.
 */
import { fetchWithTimeout } from './network-status'

const THUMBS_CACHE = 'thumbs-v1'

function resolve(url: string): string {
  return new URL(url, location.origin).href
}

/** Best-effort — a failed prefetch just means that one thumb won't be available offline; never throws, never blocks the caller. */
export async function warmThumbCache(urls: readonly string[]): Promise<void> {
  if (typeof caches === 'undefined') return
  const cache = await caches.open(THUMBS_CACHE)
  await Promise.all(
    urls.map(async (url) => {
      try {
        if (await cache.match(url)) return
        const res = await fetchWithTimeout(url)
        if (res.ok) await cache.put(url, res)
      } catch {
        // Offline, or the fetch failed for some other reason — fine, this is opportunistic warming, not a required step.
      }
    }),
  )
}

/**
 * §8.4's "not cached" column excludes full-res images and (implicitly, by
 * omission) any thumb not currently needed — mirrors
 * `lib/offline/cache.ts`'s `pruneRecipeCache`, called alongside it from the
 * same plan-refresh hook, so the thumb cache doesn't grow across every week
 * this app has ever been used.
 */
export async function pruneThumbCache(keepUrls: readonly string[]): Promise<void> {
  if (typeof caches === 'undefined') return
  const cache = await caches.open(THUMBS_CACHE)
  const keep = new Set(keepUrls.map(resolve))
  const requests = await cache.keys()
  await Promise.all(requests.filter((req) => !keep.has(req.url)).map((req) => cache.delete(req)))
}
