import { describe, expect, it } from 'vitest'
import worker, { canonicalRedirect } from './index'
import { issueSessionToken } from './auth'
import type { Env } from './types'

/**
 * D-29. The whole point of this redirect is that it moves *documents* and
 * leaves API traffic alone — a cross-origin 301 on `/api/ops` would drop the
 * first-party session cookie and the POST body, stranding writes still
 * queued in the old origin's IndexedDB (§8.4). These tests exist to stop
 * someone "simplifying" it into a blanket origin redirect later.
 */
const WORKERS_DEV = 'https://cooking-app-api.example.workers.dev'
const CANONICAL = 'https://cooking.sebastianmoronta.com'

function navRequest(url: string): Request {
  return new Request(url, { headers: { 'Sec-Fetch-Mode': 'navigate', Accept: 'text/html' } })
}

describe('canonicalRedirect', () => {
  it('redirects a navigation on the workers.dev origin to the canonical one', () => {
    const res = canonicalRedirect(navRequest(`${WORKERS_DEV}/recipes/chicken-tikka-masala`), '/recipes/chicken-tikka-masala')
    expect(res?.status).toBe(301)
    expect(res?.headers.get('Location')).toBe(`${CANONICAL}/recipes/chicken-tikka-masala`)
  })

  it('preserves the query string', () => {
    const res = canonicalRedirect(navRequest(`${WORKERS_DEV}/recipes?q=rice`), '/recipes')
    expect(res?.headers.get('Location')).toBe(`${CANONICAL}/recipes?q=rice`)
  })

  it('redirects the manifest even though it is not a navigation', () => {
    // The manifest is what anchors a new install's identity, so it must never
    // be served from the non-canonical origin.
    const res = canonicalRedirect(new Request(`${WORKERS_DEV}/manifest.json`), '/manifest.json')
    expect(res?.status).toBe(301)
  })

  it('leaves API calls on the old origin so a stranded write queue can still flush', () => {
    const post = new Request(`${WORKERS_DEV}/api/ops`, { method: 'POST', body: '{}' })
    expect(canonicalRedirect(post, '/api/ops')).toBeNull()
  })

  it('leaves image requests alone', () => {
    expect(canonicalRedirect(new Request(`${WORKERS_DEV}/images/abc/thumb`), '/images/abc/thumb')).toBeNull()
  })

  it('leaves the operational backup endpoint alone', () => {
    const post = new Request(`${WORKERS_DEV}/internal/backup`, { method: 'POST' })
    expect(canonicalRedirect(post, '/internal/backup')).toBeNull()
  })

  it('does nothing on the canonical origin', () => {
    expect(canonicalRedirect(navRequest(`${CANONICAL}/home`), '/home')).toBeNull()
  })

  it('does nothing on localhost, so `vite dev` and `wrangler dev` are untouched', () => {
    expect(canonicalRedirect(navRequest('http://localhost:5173/home'), '/home')).toBeNull()
  })

  it('does not redirect a non-navigation asset fetch', () => {
    // A subresource request from a page already on the old origin would only
    // pay a round trip; the page itself is what needs moving.
    expect(canonicalRedirect(new Request(`${WORKERS_DEV}/assets/index-abc.js`), '/assets/index-abc.js')).toBeNull()
  })
})

describe('Worker security & session hardening', () => {
  const baseEnv = {
    APP_PASSCODE: 'household-pass',
    BACKUP_SECRET: 'backup-only-secret',
    DB: {} as D1Database,
    IMAGES: {} as R2Bucket,
    ASSETS: { fetch: async () => new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } }) } as unknown as Fetcher,
  } satisfies Env

  it('attaches security headers and CSP on HTML responses', async () => {
    const res = await worker.fetch(new Request(`${CANONICAL}/home`), baseEnv)
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(res.headers.get('X-Frame-Options')).toBe('DENY')
    expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin')
    expect(res.headers.get('Content-Security-Policy')).toContain("default-src 'self'")
  })

  it('supports DELETE /api/session to clear the session cookie', async () => {
    const res = await worker.fetch(new Request(`${CANONICAL}/api/session`, { method: 'DELETE' }), baseEnv)
    expect(res.status).toBe(200)
    expect(res.headers.get('Set-Cookie')).toContain('Max-Age=0')
  })

  it('rejects APP_PASSCODE on /internal/backup when BACKUP_SECRET is configured', async () => {
    const res = await worker.fetch(
      new Request(`${CANONICAL}/internal/backup`, {
        method: 'POST',
        headers: { 'x-app-passcode': 'household-pass' },
      }),
      baseEnv,
    )
    expect(res.status).toBe(401)
  })

  it('rejects oversized POST /api/ops batches (>100 ops) with 400', async () => {
    const token = await issueSessionToken(baseEnv.APP_PASSCODE)
    const ops = Array.from({ length: 101 }, (_, i) => ({
      opId: `op-${i}`,
      type: 'settings.set',
      payload: {},
      clientTs: new Date().toISOString(),
    }))
    const res = await worker.fetch(
      new Request(`${CANONICAL}/api/ops`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: `ca_session=${token}` },
        body: JSON.stringify({ ops }),
      }),
      baseEnv,
    )
    expect(res.status).toBe(400)
  })

  it('returns 400 instead of 500 on malformed percent-encoded slugs', async () => {
    const token = await issueSessionToken(baseEnv.APP_PASSCODE)
    const res = await worker.fetch(
      new Request(`${CANONICAL}/api/recipes/%E0%A4%A/photos`, {
        method: 'GET',
        headers: { Cookie: `ca_session=${token}` },
      }),
      baseEnv,
    )
    expect(res.status).toBe(400)
  })
})

describe('Worker DEMO_MODE (Option B2 public sandbox)', () => {
  const emptyMasterDb = {
    prepare: () => ({
      all: async () => ({ results: [] }),
      bind: () => ({ all: async () => ({ results: [] }), first: async () => null }),
    }),
  } as unknown as D1Database

  const demoEnv: Env = {
    APP_PASSCODE: 'demo-unused',
    DEMO_MODE: 'true',
    DB: emptyMasterDb,
    IMAGES: {} as R2Bucket,
    ASSETS: { fetch: async () => new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } }) } as unknown as Fetcher,
  }

  const DEMO_ORIGIN = 'https://cooking-demo.sebastianmoronta.com'

  it('auto-authenticates GET /api/session with demoMode: true and requires no cookie', async () => {
    const res = await worker.fetch(new Request(`${DEMO_ORIGIN}/api/session`), demoEnv)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ authenticated: true, demoMode: true })
  })

  it('serves a demo-origin manifest pointing to cooking-demo.sebastianmoronta.com', async () => {
    const res = await worker.fetch(new Request(`${DEMO_ORIGIN}/manifest.json`), demoEnv)
    expect(res.status).toBe(200)
    const manifest = (await res.json()) as { start_url: string; name: string }
    expect(manifest.start_url).toBe(`${DEMO_ORIGIN}/`)
    expect(manifest.name).toContain('Demo')
  })

  it('treats POST /api/ops as a read-only no-op without touching D1', async () => {
    const res = await worker.fetch(
      new Request(`${DEMO_ORIGIN}/api/ops`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ops: [{ opId: 'demo-1', type: 'recipe.delete', payload: { recipeId: 1 }, clientTs: '2026-12-14T12:00:00Z' }] }),
      }),
      demoEnv,
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as { results: Array<{ opId: string; applied: boolean }>; demoMode: boolean }
    expect(body.demoMode).toBe(true)
    expect(body.results).toEqual([{ opId: 'demo-1', applied: true }])
  })

  it('blocks /internal/backup (404) and photo uploads (403) in DEMO_MODE', async () => {
    const backupRes = await worker.fetch(
      new Request(`${DEMO_ORIGIN}/internal/backup`, { method: 'POST', headers: { 'x-app-passcode': 'demo-unused' } }),
      demoEnv,
    )
    expect(backupRes.status).toBe(404)

    const photoRes = await worker.fetch(
      new Request(`${DEMO_ORIGIN}/api/recipes/beef-with-broccoli/photos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageUrl: 'https://example.com/a.jpg' }),
      }),
      demoEnv,
    )
    expect(photoRes.status).toBe(403)
  })

  it('returns canned sample drafts for URL, OCR, and social imports without calling AI or external fetch', async () => {
    for (const path of ['/api/import/preview', '/api/import/ocr', '/api/import/extract-text']) {
      const res = await worker.fetch(
        new Request(`${DEMO_ORIGIN}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: 'https://example.com', text: 'test', image: 'AAAA' }),
        }),
        demoEnv,
      )
      expect(res.status).toBe(200)
      const body = (await res.json()) as { draft: { title: string }; lines: unknown[]; steps: unknown[] }
      expect(body.draft.title.length).toBeGreaterThan(0)
      expect(body.lines.length).toBeGreaterThan(0)
      expect(body.steps.length).toBeGreaterThan(0)
    }
  })
})
