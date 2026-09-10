import { describe, expect, it } from 'vitest'
import { canonicalRedirect } from './index'

/**
 * D-29. The whole point of this redirect is that it moves *documents* and
 * leaves API traffic alone — a cross-origin 301 on `/api/ops` would drop the
 * first-party session cookie and the POST body, stranding writes still
 * queued in the old origin's IndexedDB (§8.4). These tests exist to stop
 * someone "simplifying" it into a blanket origin redirect later.
 */
const WORKERS_DEV = 'https://cooking-app-api.smorontablanco.workers.dev'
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
