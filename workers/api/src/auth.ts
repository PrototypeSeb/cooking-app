/**
 * Session auth (§8.1: "one shared household passcode, no accounts").
 * Lands the auth item Phase 0's roadmap listed but had no API surface to
 * protect yet (see docs/PROGRESS.md) — this phase is the first with real
 * routes worth gating.
 *
 * There are no per-user accounts and no session store — the cookie value
 * IS the proof of knowledge, not a lookup key. It's an HMAC of a fixed
 * string, keyed by `APP_PASSCODE`:
 *
 *   token = HMAC-SHA256(key: APP_PASSCODE, message: SESSION_CLAIM)
 *
 * This gives session invalidation for free: if the household passcode is
 * ever rotated, every previously-issued cookie stops verifying the
 * moment `APP_PASSCODE` changes, with no session table to clean up.
 *
 * `Secure` is only added to the Set-Cookie header when the request
 * actually arrived over https — `wrangler dev` serves plain http on
 * localhost, and a browser silently refuses to store or send a `Secure`
 * cookie over http, which would otherwise break local dev entirely while
 * looking like a passcode bug. Production (Cloudflare-served) is always
 * https, so this never weakens anything that matters.
 */

const COOKIE_NAME = 'ca_session'
const SESSION_CLAIM = 'cooking-app-session-v1'
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365

async function hmac(key: string, message: string): Promise<string> {
  const keyBytes = new TextEncoder().encode(key)
  const cryptoKey = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(message))
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function issueSessionToken(passcode: string): Promise<string> {
  return hmac(passcode, SESSION_CLAIM)
}

/** Constant-time-ish string compare. This is not defending a banking
 * credential against a nation-state timing attack — it's one household's
 * shared passcode — but there's no reason to use `===` when a same-length
 * loop is just as easy to write. A length mismatch still short-circuits
 * (there's no secret-dependent branch left to leak once lengths already
 * differ, since the comparison below can't run on mismatched lengths at
 * all), so this covers the case that actually matters: never bailing out
 * early on a byte-by-byte mismatch of two same-length strings. */
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export async function verifyPasscode(provided: string, expected: string): Promise<boolean> {
  if (!provided || !expected) return false
  return constantTimeEqual(provided, expected)
}

export async function verifySessionCookie(cookieHeader: string | null, passcode: string): Promise<boolean> {
  if (!cookieHeader || !passcode) return false
  const token = parseCookie(cookieHeader, COOKIE_NAME)
  if (!token) return false
  const expected = await issueSessionToken(passcode)
  return constantTimeEqual(token, expected)
}

export function parseCookie(cookieHeader: string, name: string): string | null {
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim()
  }
  return null
}

export function buildSessionCookie(token: string, isHttps: boolean): string {
  const attrs = [`${COOKIE_NAME}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${ONE_YEAR_SECONDS}`]
  if (isHttps) attrs.push('Secure')
  return attrs.join('; ')
}

export function buildClearSessionCookie(isHttps: boolean): string {
  const attrs = [`${COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0']
  if (isHttps) attrs.push('Secure')
  return attrs.join('; ')
}

export function isHttpsRequest(request: Request): boolean {
  return new URL(request.url).protocol === 'https:'
}
