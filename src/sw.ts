/// <reference lib="webworker" />
/**
 * Phase 2B (§8.4) — the authored service worker (vite-plugin-pwa's
 * `injectManifest` strategy: we own this file, the plugin only injects
 * `self.__WB_MANIFEST` — the content-hashed list of build assets — and
 * handles registration timing via src/lib/offline/register-sw.ts).
 *
 * Three jobs, deliberately narrow:
 *
 * 1. Precache the app shell (JS/CSS/HTML/icons) so the installed PWA can
 *    *boot* with zero network — this is what makes "days after the last
 *    sync" survivable at all. `cleanupOutdatedCaches` + `skipWaiting`/
 *    `clientsClaim` handle the version lifecycle: an old cache never
 *    lingers past its Worker's own activation, and a new deploy takes over
 *    on next load rather than needing a manual "reload to update" prompt
 *    (acceptable for a 2-person household app checking a single Worker
 *    endpoint, not a public site with heavy traffic mid-deploy).
 *
 * 2. A navigation fallback to the precached shell for any route that isn't
 *    itself a precached URL — found necessary live (see docs/PROGRESS.md):
 *    `precacheAndRoute` alone only serves exact matches (plus `/`, via its
 *    directory-index default), so a full-page load of e.g. `/grocery` while
 *    genuinely offline had nothing to catch it and failed outright.
 *    Wrangler's `not_found_handling: "single-page-application"` (see
 *    wrangler.jsonc) does this same job online; this is that same fallback
 *    for when the server isn't reachable at all.
 *
 * 3. Read-through fallback for planned-recipe thumbnails only (the "thumb"
 *    image variant route) — **cache-first**, falling through to the network
 *    only on a miss. §8.4a follow-up: this used to be network-first with a
 *    4s bound before falling back to the `thumbs-v1` Cache Storage entry,
 *    which meant an already-cached thumbnail still paid up to 4s of network
 *    latency on a weak connection before the fallback ever got a chance to
 *    answer. Cache-first is correct here specifically because these images
 *    are content-addressed and immutable (routes/images.ts's own header: a
 *    re-photograph creates a new key, never overwrites this one) — there is
 *    no staleness to protect against by checking the network first. This SW
 *    never writes to that cache itself; only src/lib/offline/images.ts does,
 *    after a successful plan fetch, for exactly the thumbs that plan names.
 *    That's what keeps this bounded to "this week's planned recipes" rather
 *    than silently caching every thumbnail anyone ever scrolls past while
 *    browsing (§8.4: "not cached: the full 193-recipe library").
 *
 * Everything else — `/api/*` JSON, full-doc reads, the write queue — is
 * app-level logic (src/lib/api.ts, src/lib/offline/*), not this file. See
 * that layer's own headers for why: easier to test, easier to keep in sync
 * with the optimistic-patch rules than duplicating routing logic in both
 * places.
 */
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import type { PrecacheEntry } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<PrecacheEntry | string>
}

precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()

// `/api/*` and `/images/*` are real server routes, never the SPA shell —
// excluding them keeps this fallback from swallowing a genuine (if
// unreachable) API 404/network-error into a misleading "here's the app
// shell" response.
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//, /^\/images\//] }))

self.skipWaiting()
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

const THUMBS_CACHE = 'thumbs-v1'
const THUMB_PATH = /^\/images\/[^/]+\/thumb$/

/*
 * NOTE for anyone looking for font handling here: there isn't any, on
 * purpose. Blend's two faces were briefly loaded from Google Fonts, which
 * forced a bespoke fourth job in this file (a cache-first handler for the
 * two Google origins) because cross-origin assets are invisible to
 * `self.__WB_MANIFEST`. They are now self-hosted from `public/fonts/`, so
 * they are ordinary build assets: `precacheAndRoute` above already covers
 * them, correctly, on the very first offline launch. Don't reintroduce a
 * font-specific route — if fonts are ever missing offline, the bug is in
 * vite.config.ts's `globPatterns` (which must keep listing `woff2`), not
 * here.
 */
// Real-device finding (see docs/PROGRESS.md's Phase 2B addenda): a bare
// `fetch()` here can hang far longer than a plain "offline" should, tying
// up the browser's per-origin connection pool and slowing down every other
// in-flight request — this is the service-worker-side twin of the same fix
// in src/lib/offline/network-status.ts's `fetchWithTimeout`, inlined
// rather than imported since this file is intentionally isolated (its own
// WebWorker-only tsconfig — see tsconfig.sw.json). Only reached on a cache
// miss now (see the handler below) — still needed for a thumbnail that
// hasn't been warmed yet (e.g. viewing a recipe outside this week's plan).
const NETWORK_TIMEOUT_MS = 4000

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET') return

  if (!THUMB_PATH.test(url.pathname)) return

  event.respondWith(
    (async () => {
      // Cache-first: content-addressed and immutable (see this file's
      // header), so there's nothing to revalidate against — checking the
      // network first only cost latency for no correctness benefit.
      const cache = await caches.open(THUMBS_CACHE)
      const cached = await cache.match(event.request)
      if (cached) return cached

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS)
      try {
        return await fetch(event.request, { signal: controller.signal })
      } catch {
        throw new Error('Offline and this thumbnail was never warmed into the cache.')
      } finally {
        clearTimeout(timer)
      }
    })(),
  )
})
