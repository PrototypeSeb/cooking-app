/**
 * cooking-app-api — Cloudflare Worker.
 *
 * Phase 1: real routes land for the first time. One Worker serves the
 * built SPA (via the `ASSETS` binding, see wrangler.jsonc) *and* the API
 * from a single origin — same-origin is what lets the household passcode
 * be a first-party cookie and lets a plain `<img src="/images/...">` tag
 * carry auth (neither works cleanly cross-origin; see wrangler.jsonc's
 * comment for why).
 *
 * Auth (§8.1's shared household passcode) gates every `/api/*` route
 * except session issuance itself, plus every `/images/*` route. `/health`
 * and `/internal/backup` are unchanged from Phase 0.
 */
import { runNightlyBackup } from './backup'
import { buildSessionCookie, isHttpsRequest, issueSessionToken, verifyPasscode, verifySessionCookie } from './auth'
import { getImage } from './routes/images'
import { getRecipeDetail, listRecipes } from './routes/recipes'
import { getAllIngredients, getIngredientDetail, getPlan, getSnackIngredients, searchIngredients } from './routes/plans'
import { getUnmatchedIngredientText } from './routes/cleanup'
import { getDuplicateIngredients } from './routes/duplicates'
import { getRecipeGaps } from './routes/gaps'
import { getGroceryList, rebuildGroceryList } from './routes/grocery'
import { getPickOptions, postPick } from './routes/pick'
import { getPantry, getSettings } from './routes/pantry'
import { applyOps, type OpRequest } from './routes/ops'
import { previewImport, previewPastedText, previewOcr, previewSocialText } from './routes/import'
import { addRecipePhoto, getRecipePhotos } from './routes/photos'
import { sweepExpiredComponents } from './pantry/expiry'
import type { Env } from './types'

export type { Env }

async function requireSession(request: Request, env: Env): Promise<Response | null> {
  const ok = await verifySessionCookie(request.headers.get('Cookie'), env.APP_PASSCODE)
  return ok ? null : new Response('Unauthorized', { status: 401 })
}

/**
 * D-29: one canonical origin.
 *
 * This Worker is bound to two hostnames — the custom domain and the
 * `*.workers.dev` subdomain it was first deployed to (verified live: same
 * Worker, identical ETags). That is what broke the installed PWA. A web app
 * manifest with no `id` makes iOS derive app identity from origin +
 * `start_url`, so an install anchored to one hostname, opened on the other,
 * is a *different* app: it loses standalone and paints Safari's chrome over
 * the top and bottom of every screen. `public/manifest.json` now pins an
 * absolute `id`/`start_url`/`scope`, and this makes the other hostname stop
 * serving documents at all.
 *
 * Deliberately **navigations only**, not `/api/*`. A cross-origin redirect
 * on an API call drops the first-party session cookie and, on a POST, the
 * body — which would strand any write still sitting in an offline queue on
 * the old origin (§8.4's queue is per-origin IndexedDB). Those requests keep
 * working on workers.dev until their client is retired; only the HTML that
 * would anchor a *new* install gets moved.
 */
const CANONICAL_ORIGIN = 'https://cooking.sebastianmoronta.com'

export function canonicalRedirect(request: Request, pathname: string): Response | null {
  const url = new URL(request.url)
  if (url.origin === CANONICAL_ORIGIN) return null
  if (!url.hostname.endsWith('.workers.dev')) return null
  if (pathname.startsWith('/api/') || pathname.startsWith('/images/') || pathname.startsWith('/internal/')) return null

  // `Sec-Fetch-Mode: navigate` is the honest signal; the Accept sniff is the
  // fallback for clients that don't send Fetch Metadata (older Safari).
  const navigating =
    request.headers.get('Sec-Fetch-Mode') === 'navigate' ||
    (request.headers.get('Accept') ?? '').includes('text/html') ||
    pathname === '/manifest.json'
  if (!navigating) return null

  return Response.redirect(`${CANONICAL_ORIGIN}${pathname}${url.search}`, 301)
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const { pathname } = url

    if (pathname === '/health') {
      return Response.json({ ok: true, service: 'cooking-app-api' })
    }

    // Before everything else that serves a document, and before the auth
    // gate — an unauthenticated visitor should land on the canonical origin's
    // passcode screen, not the old one's.
    const redirect = canonicalRedirect(request, pathname)
    if (redirect) return redirect

    // Manual backup trigger — see Phase 0's note in docs/PROGRESS.md.
    // Gated on the raw passcode as a shared secret, independent of the
    // session-cookie auth below (this is an operational endpoint, not a
    // browser-facing one).
    if (pathname === '/internal/backup' && request.method === 'POST') {
      const provided = request.headers.get('x-app-passcode')
      if (!provided || !env.APP_PASSCODE || provided !== env.APP_PASSCODE) {
        return new Response('Unauthorized', { status: 401 })
      }
      const result = await runNightlyBackup(env)
      return Response.json(result)
    }

    if (pathname === '/api/session') {
      if (request.method === 'POST') {
        const body = await request.json<{ passcode?: string }>().catch((): { passcode?: string } => ({}))
        const ok = await verifyPasscode(body.passcode ?? '', env.APP_PASSCODE)
        if (!ok) return new Response('Unauthorized', { status: 401 })
        const token = await issueSessionToken(env.APP_PASSCODE)
        return Response.json(
          { ok: true },
          { headers: { 'Set-Cookie': buildSessionCookie(token, isHttpsRequest(request)) } },
        )
      }
      if (request.method === 'GET') {
        const authenticated = await verifySessionCookie(request.headers.get('Cookie'), env.APP_PASSCODE)
        return Response.json({ authenticated })
      }
      return new Response('Method not allowed', { status: 405 })
    }

    if (pathname.startsWith('/api/') || pathname.startsWith('/images/')) {
      const denied = await requireSession(request, env)
      if (denied) return denied

      if (pathname === '/api/recipes' && request.method === 'GET') {
        return listRecipes(env.DB, request.headers.get('If-None-Match'))
      }

      // Session 11 — Settings' "what's missing" hub. Declared BEFORE the
      // /api/recipes/:slug matcher below, which would otherwise capture
      // "gaps" as a slug and 404.
      if (pathname === '/api/recipes/gaps' && request.method === 'GET') {
        return getRecipeGaps(env.DB)
      }

      const recipeMatch = pathname.match(/^\/api\/recipes\/([^/]+)$/)
      if (recipeMatch && request.method === 'GET') {
        return getRecipeDetail(env.DB, recipeMatch[1])
      }

      // Phase 2A: plan, grocery list, and the single idempotent ops
      // endpoint (docs/PROGRESS.md's Phase 2A note explains the design).
      if (pathname === '/api/plan' && request.method === 'GET') {
        return getPlan(env.DB)
      }

      // Phase 2B (§8.4): the full ingredient master, for offline caching —
      // checked before the search route below since it's a distinct path,
      // not a query-param variant of it (searchIngredients has a 3-char
      // minimum and a 20-row cap, neither of which fit "cache the master").
      if (pathname === '/api/ingredients/all' && request.method === 'GET') {
        return getAllIngredients(env.DB)
      }

      if (pathname === '/api/ingredients' && request.method === 'GET') {
        return searchIngredients(env.DB, url.searchParams.get('q') ?? '')
      }

      // Session 9's Snacks & Extras section. Registered here, before the
      // numeric-only `/api/ingredients/:id` regex below, for the same
      // reason `/api/ingredients/all` is — a non-numeric exact-string match
      // checked early, even though the regex's `\d+` would never actually
      // match the literal "snacks" either way. Belt and suspenders: the
      // ordering convention this file uses for every `/api/ingredients/*`
      // route should stay legible on its own, not rely on a reader noticing
      // the regex happens to be safe here.
      if (pathname === '/api/ingredients/snacks' && request.method === 'GET') {
        return getSnackIngredients(env.DB)
      }

      // §6.9's ingredient detail popup. Registered AFTER the `/all` and bare
      // `/api/ingredients` checks above — both are exact-string matches
      // that return early, but this regex would otherwise also match
      // `/api/ingredients/all` if it were checked first. Numeric-only is
      // extra insurance on top of ordering, not a substitute for it.
      const ingredientMatch = pathname.match(/^\/api\/ingredients\/(\d+)$/)
      if (ingredientMatch && request.method === 'GET') {
        return getIngredientDetail(env.DB, ingredientMatch[1])
      }

      // Phase 8 (§6.9b): the ingredient-cleanup queue — see routes/cleanup.ts
      // for why this is one unpaginated request.
      if (pathname === '/api/cleanup/unmatched' && request.method === 'GET') {
        return getUnmatchedIngredientText(env.DB)
      }

      // Session 11 — near-duplicate ingredient MASTER rows, which is a
      // different question from the unmatched-text queue above. See
      // routes/duplicates.ts.
      if (pathname === '/api/cleanup/duplicates' && request.method === 'GET') {
        return getDuplicateIngredients(env.DB)
      }

      if (pathname === '/api/grocery-list' && request.method === 'GET') {
        return getGroceryList(env.DB)
      }

      if (pathname === '/api/grocery-list/rebuild' && request.method === 'POST') {
        return rebuildGroceryList(env.DB)
      }

      // Phase 3 (§6.4/§6.4.1/§6.6): guided pick and the pantry surface.
      // `/api/pick` is a POST because its inputs are a structured body, not
      // because it writes — it writes nothing at all (see routes/pick.ts).
      if (pathname === '/api/pick/options' && request.method === 'GET') {
        return getPickOptions(env.DB)
      }

      if (pathname === '/api/pick' && request.method === 'POST') {
        const body = await request.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
        return postPick(env.DB, body)
      }

      if (pathname === '/api/pantry' && request.method === 'GET') {
        return getPantry(env.DB)
      }

      if (pathname === '/api/settings' && request.method === 'GET') {
        return getSettings(env.DB)
      }

      // Phase 4 (§6.8): both of these are READS despite being POSTs — the
      // body is a structured input, and "nothing is written until confirmed"
      // is the section's own wording. The confirmed draft is written later
      // as an ordinary `recipe.create` op through /api/ops below, so import
      // adds no new write path.
      if (pathname === '/api/import/preview' && request.method === 'POST') {
        const body = await request.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
        return previewImport(env.DB, body)
      }

      if (pathname === '/api/import/paste' && request.method === 'POST') {
        const body = await request.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
        return previewPastedText(env.DB, body)
      }

      // Phase E7: OCR & Social Video / Text Extraction
      if (pathname === '/api/import/ocr' && request.method === 'POST') {
        const body = await request.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
        return previewOcr(env.DB, env.AI, body)
      }

      if (pathname === '/api/import/extract-text' && request.method === 'POST') {
        const body = await request.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
        return previewSocialText(env.DB, env.AI, body)
      }

      // Phase 4 (§6.3/§9.5): photo capture. The upload is deliberately not
      // an op — image bytes don't belong in the offline write queue; see
      // routes/photos.ts. Promoting one to hero IS an op.
      const photoMatch = pathname.match(/^\/api\/recipes\/([^/]+)\/photos$/)
      if (photoMatch && request.method === 'POST') {
        const body = await request.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
        return addRecipePhoto(env.DB, env.IMAGES, decodeURIComponent(photoMatch[1]), body)
      }
      if (photoMatch && request.method === 'GET') {
        return getRecipePhotos(env.DB, decodeURIComponent(photoMatch[1]))
      }

      if (pathname === '/api/ops' && request.method === 'POST') {
        const body = await request.json<{ ops?: OpRequest[] }>().catch((): { ops?: OpRequest[] } => ({}))
        if (!Array.isArray(body.ops)) return new Response('Bad request: expected { ops: [...] }', { status: 400 })
        return applyOps(env.DB, body.ops)
      }

      const imageMatch = pathname.match(/^\/images\/([^/]+)\/([^/]+)$/)
      if (imageMatch && request.method === 'GET') {
        return getImage(env.IMAGES, imageMatch[1], imageMatch[2])
      }

      return new Response('Not found', { status: 404 })
    }

    // Everything else — the built SPA and its static assets, with
    // client-side routing handled by `not_found_handling:
    // "single-page-application"` in wrangler.jsonc.
    return env.ASSETS.fetch(request)
  },

  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    // §6.6's "component expires → auto out_of_stock". Bookkeeping only —
    // every read path derives expiry from `expires_at` via
    // pantry/expiry.ts, so correctness never depends on this having run.
    // Ordered before the backup so the snapshot records the swept state.
    await sweepExpiredComponents(env.DB, new Date())
    await runNightlyBackup(env)
  },
}
