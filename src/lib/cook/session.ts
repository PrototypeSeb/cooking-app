/**
 * Device-local Cook Mode session state (Expansion §2.3.2, §3.1.7, D-42).
 *
 * Stored in `localStorage['cook-session:v1:<slug>']` rather than IndexedDB so:
 * 1. Reading on mount is synchronous (no flash of step 1 before the resume
 *    prompt appears).
 * 2. The P0 offline shopping database (`src/lib/offline/idb.ts`) never needs
 *    a `DB_VERSION` bump for a Cook Mode change (§2.1).
 */

export const COOK_SESSION_TTL_MS = 12 * 60 * 60 * 1000 // 12 hours (§2.3.2)
export const SINGLE_PART_ID = 'p:_'

export interface CookTimer {
  id: string
  partId: string
  stepNumber: number
  /** Index of the detected span within the step (0-based), used to bind step chips. */
  spanIndex?: number
  /** True when the timer came from a "per side" / "on each side" span (§3.1.4). */
  perSide?: boolean
  /** Verb nearest the span ("Simmer", "Bake"), falling back to "Step N". */
  label: string
  /** Lower bound in seconds: the alarm fires here (§3.1.4). */
  minSec: number
  /** Upper bound in seconds: equals `minSec` unless the text gave a range. */
  maxSec: number
  state: 'running' | 'paused' | 'ringing' | 'done'
  /** Epoch ms while running; remaining time is ALWAYS computed from `Date.now()`. */
  endsAt: number | null
  pausedRemainingMs: number | null
  /** Original `endsAt` preserved when transitioning to `ringing` ("Done 3 min ago"). */
  finishedAt?: number | null
}

export interface CookCursor {
  stepIndex: number
  chunkIndex: number
  done: boolean
}

export interface CookSession {
  v: 1
  slug: string
  startedAt: number
  lastInteractionAt: number
  activePartId: string
  cursors: Record<string, CookCursor>
  timers: CookTimer[]
  scale: number
  massDisplay: 'as_written' | 'g' | 'oz'
}

export function cookSessionKey(slug: string): string {
  return `cook-session:v1:${slug}`
}

export function createCookSession(
  slug: string,
  activePartId: string = SINGLE_PART_ID,
  now: number = Date.now(),
): CookSession {
  return {
    v: 1,
    slug,
    startedAt: now,
    lastInteractionAt: now,
    activePartId,
    cursors: {
      [activePartId]: { stepIndex: 0, chunkIndex: 0, done: false },
    },
    timers: [],
    scale: 1,
    massDisplay: 'as_written',
  }
}

export function loadCookSession(slug: string, now: number = Date.now()): CookSession | null {
  if (typeof localStorage === 'undefined') return null
  const key = cookSessionKey(slug)
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<CookSession>
    if (
      !parsed ||
      parsed.v !== 1 ||
      parsed.slug !== slug ||
      typeof parsed.lastInteractionAt !== 'number' ||
      typeof parsed.activePartId !== 'string' ||
      typeof parsed.cursors !== 'object' ||
      parsed.cursors === null ||
      !Array.isArray(parsed.timers)
    ) {
      localStorage.removeItem(key)
      return null
    }
    if (now - parsed.lastInteractionAt > COOK_SESSION_TTL_MS) {
      localStorage.removeItem(key)
      return null
    }
    return parsed as CookSession
  } catch {
    try {
      localStorage.removeItem(key)
    } catch {
      // Ignore storage removal errors
    }
    return null
  }
}

export function saveCookSession(session: CookSession): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(cookSessionKey(session.slug), JSON.stringify(session))
  } catch {
    // Storage quota or private-browsing error — degrade silently
  }
}

export function clearCookSession(slug: string): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(cookSessionKey(slug))
  } catch {
    // Ignore storage errors
  }
}

/**
 * True when a session has meaningful progress worth offering a Resume prompt
 * for (advanced past step 1 chunk 1, completed a part, changed scale, or has
 * any non-done timer).
 */
export function hasResumableProgress(session: CookSession): boolean {
  const hasTimer = session.timers.some((t) => t.state !== 'done')
  if (hasTimer) return true
  if (session.scale !== 1) return true
  for (const cursor of Object.values(session.cursors)) {
    if (cursor.stepIndex > 0 || cursor.chunkIndex > 0 || cursor.done) return true
  }
  return false
}

