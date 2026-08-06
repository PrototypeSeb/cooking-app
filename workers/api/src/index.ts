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
import type { Env } from './types'

export type { Env }

async function requireSession(request: Request, env: Env): Promise<Response | null> {
  const ok = await verifySessionCookie(request.headers.get('Cookie'), env.APP_PASSCODE)
  return ok ? null : new Response('Unauthorized', { status: 401 })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const { pathname } = url

    if (pathname === '/health') {
      return Response.json({ ok: true, service: 'cooking-app-api' })
    }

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
        return listRecipes(env.DB)
      }

      const recipeMatch = pathname.match(/^\/api\/recipes\/([^/]+)$/)
      if (recipeMatch && request.method === 'GET') {
        return getRecipeDetail(env.DB, recipeMatch[1])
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
    await runNightlyBackup(env)
  },
}
