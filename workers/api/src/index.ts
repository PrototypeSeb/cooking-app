/**
 * cooking-app-api — Cloudflare Worker.
 *
 * Phase 0: just the skeleton + bindings + the nightly backup cron (§8.5).
 * Real API routes (recipes, planning, grocery, pantry) are Phase 1+.
 * No passcode gate yet — deferred until there's an actual API surface to
 * protect (see docs/PROGRESS.md).
 */
import { runNightlyBackup } from './backup'
import type { Env } from './types'

export type { Env }

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname === '/health') {
      return Response.json({ ok: true, service: 'cooking-app-api' })
    }

    // Manual backup trigger — local/dev proof only. Real Cron Triggers
    // can't be hand-fired without a deploy, which is out of scope this
    // session (§8.5's restore proof runs against this locally instead).
    // No real auth system exists yet (deferred to Phase 1+), but this
    // still shouldn't be a bare unauthenticated write trigger once
    // deployed, so it's gated on the household passcode as a shared secret.
    if (url.pathname === '/internal/backup' && request.method === 'POST') {
      const provided = request.headers.get('x-app-passcode')
      if (!provided || !env.APP_PASSCODE || provided !== env.APP_PASSCODE) {
        return new Response('Unauthorized', { status: 401 })
      }
      const result = await runNightlyBackup(env)
      return Response.json(result)
    }

    return new Response('Not found', { status: 404 })
  },

  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    await runNightlyBackup(env)
  },
}
