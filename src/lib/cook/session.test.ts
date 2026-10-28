import { afterEach, describe, expect, it } from 'vitest'
import {
  clearCookSession,
  COOK_SESSION_TTL_MS,
  createCookSession,
  hasResumableProgress,
  loadCookSession,
  saveCookSession,
  SINGLE_PART_ID,
} from './session'

describe('CookSession storage and expiration', () => {
  afterEach(() => {
    localStorage.clear()
  })

  it('creates, saves, and loads a fresh session synchronously', () => {
    const now = 1_700_000_000_000
    const s = createCookSession('baked-ziti', SINGLE_PART_ID, now)
    s.cursors[SINGLE_PART_ID].stepIndex = 2
    saveCookSession(s)

    const loaded = loadCookSession('baked-ziti', now + 60_000)
    expect(loaded).not.toBeNull()
    expect(loaded?.cursors[SINGLE_PART_ID].stepIndex).toBe(2)
  })

  it('expires and clears a session older than 12 hours after lastInteractionAt', () => {
    const now = 1_700_000_000_000
    const s = createCookSession('baked-ziti', SINGLE_PART_ID, now)
    saveCookSession(s)

    const expired = loadCookSession('baked-ziti', now + COOK_SESSION_TTL_MS + 1)
    expect(expired).toBeNull()
    expect(localStorage.getItem('cook-session:v1:baked-ziti')).toBeNull()
  })

  it('clears a session explicitly', () => {
    const s = createCookSession('baked-ziti')
    saveCookSession(s)
    clearCookSession('baked-ziti')
    expect(loadCookSession('baked-ziti')).toBeNull()
  })

  it('reports hasResumableProgress only when past step 1 chunk 1, scaled, or with an active timer', () => {
    const s = createCookSession('baked-ziti')
    expect(hasResumableProgress(s)).toBe(false)

    s.cursors[SINGLE_PART_ID].stepIndex = 1
    expect(hasResumableProgress(s)).toBe(true)
  })
})

