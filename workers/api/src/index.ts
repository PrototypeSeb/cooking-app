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
import {
  buildClearSessionCookie,
  buildSessionCookie,
  isHttpsRequest,
  issueSessionToken,
  verifyPasscode,
  verifySessionCookie,
} from './auth'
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
import { demoImportPreview, previewImport, previewPastedText, previewOcr, previewSocialText } from './routes/import'
import { addRecipePhoto, getRecipePhotos } from './routes/photos'
import { sweepExpiredComponents } from './pantry/expiry'
import type { Env } from './types'

export type { Env }

export function isDemoMode(env: Env): boolean {
  return env.DEMO_MODE === 'true'
}

const DEMO_ORIGIN = 'https://cooking-demo.sebastianmoronta.com'

function buildDemoManifest(): Response {
  return Response.json(
    {
      name: 'Cooking App (Live Demo)',
      short_name: 'Cooking Demo',
      description: 'Interactive public demo — meal planning, guided recipe pick, Cook Mode, and store-routed grocery lists.',
      id: `${DEMO_ORIGIN}/`,
      start_url: `${DEMO_ORIGIN}/`,
      scope: `${DEMO_ORIGIN}/`,
      display: 'standalone',
      background_color: '#f3f2f2',
      theme_color: '#f3f2f2',
      orientation: 'portrait-primary',
      icons: [
        { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8' } },
  )
}

async function requireSession(request: Request, env: Env): Promise<Response | null> {
  if (isDemoMode(env)) return null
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

const MAX_OPS_PER_BATCH = 100

const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self'",
  "connect-src 'self'",
  "media-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ')

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers)
  if (!headers.has('X-Content-Type-Options')) headers.set('X-Content-Type-Options', 'nosniff')
  if (!headers.has('X-Frame-Options')) headers.set('X-Frame-Options', 'DENY')
  if (!headers.has('Referrer-Policy')) headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  const ct = headers.get('Content-Type') ?? ''
  if (ct.includes('text/html') && !headers.has('Content-Security-Policy')) {
    headers.set('Content-Security-Policy', CSP_HEADER)
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

function safeDecodeSegment(raw: string): string | null {
  try {
    return decodeURIComponent(raw)
  } catch {
    return null
  }
}

async function handleFetch(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url)
  const { pathname } = url
  const demo = isDemoMode(env)

  if (pathname === '/health') {
    return Response.json({ ok: true, service: demo ? 'cooking-app-demo' : 'cooking-app-api', demoMode: demo })
  }

  if (demo && pathname === '/manifest.json') {
    return buildDemoManifest()
  }

  // Before everything else that serves a document, and before the auth
  // gate — an unauthenticated visitor should land on the canonical origin's
  // passcode screen, not the old one's. Skipped in DEMO_MODE so the demo
  // Worker stays independent of the household PWA origin (D-29).
  if (!demo) {
    const redirect = canonicalRedirect(request, pathname)
    if (redirect) return redirect
  }

  // Manual backup trigger — disabled completely in DEMO_MODE.
  // Uses dedicated BACKUP_SECRET when configured (falling back to APP_PASSCODE
  // until rotated) with constant-time comparison.
  if (pathname === '/internal/backup' && request.method === 'POST') {
    if (demo) return new Response('Not found', { status: 404 })
    const provided = request.headers.get('x-app-passcode') ?? ''
    const expectedSecret = env.BACKUP_SECRET || env.APP_PASSCODE
    const ok = await verifyPasscode(provided, expectedSecret)
    if (!ok) {
      return new Response('Unauthorized', { status: 401 })
    }
    const result = await runNightlyBackup(env)
    return Response.json(result)
  }

  if (pathname === '/api/session') {
    if (demo) {
      if (request.method === 'GET') {
        return Response.json({ authenticated: true, demoMode: true })
      }
      if (request.method === 'POST' || request.method === 'DELETE') {
        return Response.json({ ok: true, demoMode: true })
      }
      return new Response('Method not allowed', { status: 405 })
    }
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
      return Response.json({ authenticated, demoMode: false })
    }
    if (request.method === 'DELETE') {
      return Response.json(
        { ok: true },
        { headers: { 'Set-Cookie': buildClearSessionCookie(isHttpsRequest(request)) } },
      )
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
      const slug = safeDecodeSegment(recipeMatch[1])
      if (slug === null) return new Response('Bad request: invalid recipe slug', { status: 400 })
      return getRecipeDetail(env.DB, slug)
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
    // numeric-only `/api/ingredients/:id` regex below.
    if (pathname === '/api/ingredients/snacks' && request.method === 'GET') {
      return getSnackIngredients(env.DB)
    }

    // §6.9's ingredient detail popup.
    const ingredientMatch = pathname.match(/^\/api\/ingredients\/(\d+)$/)
    if (ingredientMatch && request.method === 'GET') {
      return getIngredientDetail(env.DB, ingredientMatch[1])
    }

    // Phase 8 (§6.9b): the ingredient-cleanup queue.
    if (pathname === '/api/cleanup/unmatched' && request.method === 'GET') {
      return getUnmatchedIngredientText(env.DB)
    }

    // Session 11 — near-duplicate ingredient MASTER rows.
    if (pathname === '/api/cleanup/duplicates' && request.method === 'GET') {
      return getDuplicateIngredients(env.DB)
    }

    if (pathname === '/api/grocery-list' && request.method === 'GET') {
      return getGroceryList(env.DB)
    }

    if (pathname === '/api/grocery-list/rebuild' && request.method === 'POST') {
      if (demo) return getGroceryList(env.DB)
      return rebuildGroceryList(env.DB)
    }

    // Phase 3 (§6.4/§6.4.1/§6.6): guided pick and the pantry surface.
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

    // Phase 4 (§6.8): web & paste import previews.
    if (pathname === '/api/import/preview' && request.method === 'POST') {
      if (demo) return demoImportPreview(env.DB, 'url')
      const body = await request.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      return previewImport(env.DB, body)
    }

    if (pathname === '/api/import/paste' && request.method === 'POST') {
      const body = await request.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      return previewPastedText(env.DB, body)
    }

    // Phase E7: OCR & Social Video / Text Extraction
    if (pathname === '/api/import/ocr' && request.method === 'POST') {
      if (demo) return demoImportPreview(env.DB, 'ocr')
      const body = await request.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      return previewOcr(env.DB, env.AI, body)
    }

    if (pathname === '/api/import/extract-text' && request.method === 'POST') {
      if (demo) return demoImportPreview(env.DB, 'social')
      const body = await request.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      return previewSocialText(env.DB, env.AI, body)
    }

    // Phase 4 (§6.3/§9.5): photo capture.
    const photoMatch = pathname.match(/^\/api\/recipes\/([^/]+)\/photos$/)
    if (photoMatch && request.method === 'POST') {
      if (demo) return Response.json({ error: 'Photo uploads are disabled in the live demo.' }, { status: 403 })
      const slug = safeDecodeSegment(photoMatch[1])
      if (slug === null) return new Response('Bad request: invalid recipe slug', { status: 400 })
      const body = await request.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      return addRecipePhoto(env.DB, env.IMAGES, slug, body)
    }
    if (photoMatch && request.method === 'GET') {
      const slug = safeDecodeSegment(photoMatch[1])
      if (slug === null) return new Response('Bad request: invalid recipe slug', { status: 400 })
      return getRecipePhotos(env.DB, slug)
    }

    if (pathname === '/api/ops' && request.method === 'POST') {
      const body = await request.json<{ ops?: OpRequest[] }>().catch((): { ops?: OpRequest[] } => ({}))
      if (!Array.isArray(body.ops)) return new Response('Bad request: expected { ops: [...] }', { status: 400 })
      if (body.ops.length > MAX_OPS_PER_BATCH) {
        return Response.json({ error: `Too many ops in one batch (max ${MAX_OPS_PER_BATCH}).` }, { status: 400 })
      }
      if (demo) {
        return Response.json({
          results: body.ops.map((op) => ({
            opId: op && typeof op === 'object' && typeof op.opId === 'string' ? op.opId : '',
            applied: true,
          })),
          demoMode: true,
        })
      }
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
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const res = await handleFetch(request, env)
      return withSecurityHeaders(res)
    } catch (err) {
      console.error('Unhandled Worker error:', err)
      return withSecurityHeaders(Response.json({ error: 'Internal server error' }, { status: 500 }))
    }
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
