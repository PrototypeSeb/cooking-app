import { describe, expect, it } from 'vitest'
import {
  buildClearSessionCookie,
  buildSessionCookie,
  issueSessionToken,
  parseCookie,
  verifyPasscode,
  verifySessionCookie,
} from './auth'

describe('verifyPasscode', () => {
  it('accepts the correct passcode', async () => {
    expect(await verifyPasscode('correct-horse', 'correct-horse')).toBe(true)
  })

  it('rejects an incorrect passcode', async () => {
    expect(await verifyPasscode('wrong', 'correct-horse')).toBe(false)
  })

  it('rejects an empty provided value', async () => {
    expect(await verifyPasscode('', 'correct-horse')).toBe(false)
  })
})

describe('issueSessionToken', () => {
  it('is deterministic for the same passcode', async () => {
    const a = await issueSessionToken('household-secret')
    const b = await issueSessionToken('household-secret')
    expect(a).toBe(b)
  })

  it('differs for a different passcode', async () => {
    const a = await issueSessionToken('household-secret')
    const b = await issueSessionToken('a-different-secret')
    expect(a).not.toBe(b)
  })
})

describe('verifySessionCookie', () => {
  it('accepts a cookie issued with the current passcode', async () => {
    const token = await issueSessionToken('household-secret')
    const result = await verifySessionCookie(`ca_session=${token}`, 'household-secret')
    expect(result).toBe(true)
  })

  it('rejects a cookie issued under a since-rotated passcode', async () => {
    const token = await issueSessionToken('old-secret')
    const result = await verifySessionCookie(`ca_session=${token}`, 'new-secret')
    expect(result).toBe(false)
  })

  it('rejects a missing cookie header', async () => {
    expect(await verifySessionCookie(null, 'household-secret')).toBe(false)
  })

  it('rejects a cookie header without the ca_session cookie', async () => {
    expect(await verifySessionCookie('other_cookie=abc', 'household-secret')).toBe(false)
  })

  it('finds ca_session among multiple cookies', async () => {
    const token = await issueSessionToken('household-secret')
    const result = await verifySessionCookie(`foo=bar; ca_session=${token}; baz=qux`, 'household-secret')
    expect(result).toBe(true)
  })
})

describe('parseCookie', () => {
  it('extracts a named cookie from a header with several', () => {
    expect(parseCookie('a=1; b=2; c=3', 'b')).toBe('2')
  })

  it('returns null when the cookie is absent', () => {
    expect(parseCookie('a=1', 'missing')).toBeNull()
  })
})

describe('buildSessionCookie', () => {
  it('includes Secure for an https request', () => {
    const header = buildSessionCookie('abc123', true)
    expect(header).toContain('Secure')
    expect(header).toContain('HttpOnly')
    expect(header).toContain('SameSite=Lax')
    expect(header).toContain('ca_session=abc123')
  })

  it('omits Secure for a plain-http request (local dev)', () => {
    const header = buildSessionCookie('abc123', false)
    expect(header).not.toContain('Secure')
    expect(header).toContain('HttpOnly')
  })

  it('rejects empty server passcode cleanly in verifySessionCookie', async () => {
    expect(await verifySessionCookie('ca_session=abc123', '')).toBe(false)
  })

  it('buildClearSessionCookie expires the cookie immediately', () => {
    const header = buildClearSessionCookie(true)
    expect(header).toContain('ca_session=')
    expect(header).toContain('Max-Age=0')
    expect(header).toContain('HttpOnly')
    expect(header).toContain('Secure')
  })
})
