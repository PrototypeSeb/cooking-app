/**
 * The planner's in-progress board, as seen from OUTSIDE the planner.
 *
 * Pick persists its whole session to `sessionStorage` so that tapping into
 * a recipe and coming back doesn't wipe a half-built board (see Pick.tsx).
 * That worked, but only along one path: leave via the tab bar — or via the
 * desktop recipe peek, which used to dump you on Recipes — and the board
 * was still there with nothing anywhere offering to take you back to it.
 * Reported as being stranded, with the + menu's "New meal plan" the only
 * way back in, which is exactly the entry point that should mean "start
 * something", not "resume".
 *
 * Home reads this to offer the way back. It lives here rather than in
 * Pick.tsx so Home doesn't have to import the lazily-loaded planner chunk
 * just to ask one question about a storage key.
 */

// Bumped to v5 (2026-12-30) when `mealTypes` dish-style filter joined the
// session shape alongside `slots`. Pick.tsx imports this constant rather
// than declaring its own — one key, one place.
export const PICK_SESSION_STORAGE_KEY = 'cooking-app:pick-session:v5'

export interface PickSessionSummary {
  /** Recipes added to the pool during the session so far. */
  addedCount: number
  /** True when the board holds suggestions, whether or not any were added. */
  hasBoard: boolean
}

/**
 * Null when there is nothing worth going back to — no session, unreadable
 * storage (Safari private mode throws rather than returning null), or a
 * session that holds neither suggestions nor additions.
 */
export function readPickSession(): PickSessionSummary | null {
  let raw: string | null = null
  try {
    raw = sessionStorage.getItem(PICK_SESSION_STORAGE_KEY)
  } catch {
    return null
  }
  if (raw === null) return null
  try {
    const parsed = JSON.parse(raw) as { added?: unknown; result?: unknown }
    const addedCount = Array.isArray(parsed.added) ? parsed.added.length : 0
    const hasBoard = parsed.result !== null && parsed.result !== undefined
    if (!hasBoard && addedCount === 0) return null
    return { addedCount, hasBoard }
  } catch {
    return null
  }
}
