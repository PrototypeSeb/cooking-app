/**
 * §6.4.1 — breakfast: standing rotation, plus one deliberate nudge.
 *
 * Two features that pull in opposite directions on purpose. The rotation
 * exists because "breakfast today runs on a standing rotation and does not
 * need a weekly decision"; the nudge exists because the rotation is narrow
 * precisely *because* the household never stops to think about breakfast,
 * "so a system that stops asking would lock in the exact problem it's meant
 * to solve."
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THE CADENCE IS MONTHLY, NOT WEEKLY — and that is a measured decision.
 *
 * §6.4.1 shipped with its own explicit gate: "**Check this before
 * building:** if fewer than ~8 breakfasts qualify as low-effort and unused,
 * the suggestion pool is too shallow to sustain a weekly cadence, and this
 * feature should either drop to monthly or wait until the breakfast library
 * is deliberately expanded."
 *
 * Measured against the real library at the start of Phase 3:
 *
 *     breakfast recipes ................... 25
 *     with cook_time_minutes <= 20 ......... 0   <- §6.4.1's literal filter
 *     tagged `Fast` ........................ 5
 *     low-effort by any reading ............ 5   <- against a threshold of ~8
 *
 * The zero is not a data error: §9.3 migrated Notion's cook-time buckets to
 * midpoints, so no recipe anywhere in the library has a cook time under 25
 * (see types.ts's `effortTier` note). The pool is 5, the gate said ~8, and
 * monthly is the PRD's own stated fallback for exactly this outcome. A
 * 5-deep pool sustains a monthly cadence for five months without repeating
 * itself; weekly would exhaust it in five weeks and then either repeat or
 * go quiet, which is the "noise" §6.4.1's off switch exists to kill.
 *
 * `NUDGE_INTERVAL_DAYS` is the single place this lives. Flip it to 7 once
 * the breakfast library is deliberately expanded (§6.8's web import is the
 * PRD's own suggested route) — nothing else needs to change.
 * ─────────────────────────────────────────────────────────────────────────
 */
import { effortTier, type Candidate } from './types'

export const NUDGE_INTERVAL_DAYS = 30

/** How many times an accepted suggestion must be cooked before it joins the rotation (§6.4.1). */
export const PROMOTION_COOK_COUNT = 2

export interface RotationEntry {
  recipeId: number
  position: number
}

export interface SuggestionRecord {
  recipeId: number
  suggestedAt: string
  outcome: 'accepted' | 'dismissed' | null
}

/**
 * §6.4.1's "breakfasts auto-fill from the rotation, no questions asked."
 *
 * Cycles rather than sampling: a standing rotation is an ordered thing the
 * household already agreed on, so the value here is predictability, not
 * variety. Wraps when `count` exceeds the rotation length rather than
 * returning fewer — a 3-entry rotation covering 7 breakfasts is normal, not
 * a shortfall. Returns an empty list for an empty rotation, which is a
 * valid state (nothing to auto-fill yet), not an error.
 */
export function autoFillBreakfasts(rotation: RotationEntry[], count: number, offset = 0): number[] {
  if (rotation.length === 0 || count <= 0) return []
  const ordered = [...rotation].sort((a, b) => a.position - b.position || a.recipeId - b.recipeId)
  const out: number[] = []
  for (let i = 0; i < count; i++) {
    out.push(ordered[(offset + i) % ordered.length].recipeId)
  }
  return out
}

export function isNudgeDue(suggestions: SuggestionRecord[], now: Date): boolean {
  if (suggestions.length === 0) return true
  const latest = suggestions.reduce((a, b) => (Date.parse(a.suggestedAt) >= Date.parse(b.suggestedAt) ? a : b))
  const elapsedDays = (now.getTime() - Date.parse(latest.suggestedAt)) / 86_400_000
  return elapsedDays >= NUDGE_INTERVAL_DAYS
}

export interface NudgeContext {
  candidates: Candidate[]
  rotation: RotationEntry[]
  suggestions: SuggestionRecord[]
  /** Recipe ids already in this week's pool. */
  alreadyPlanned: number[]
  enabled: boolean
  now: Date
}

/**
 * The single suggested breakfast, or null.
 *
 * §6.4.1's constraints, each mapped to a line below: **one** suggestion and
 * never a list (this returns one candidate, not an array); low-effort only;
 * never cooked; and "never re-surfaces the same option twice in a row."
 *
 * That last constraint is met more strictly than its literal wording:
 * rather than only excluding the immediately-previous suggestion, this
 * prefers never-suggested recipes and otherwise falls back to the
 * least-recently-suggested. With a pool of 5 (see the file header) the
 * literal rule alone would still cycle through the same handful quickly;
 * ordering by recency costs nothing and behaves correctly as the pool grows.
 *
 * Note on "never cooked": `times_cooked` is 0 for all 232 recipes right now
 * because Phase 2A never bumped it. Phase 3 wires it (routes/ops.ts), so
 * this filter is a no-op today and becomes real as the household cooks.
 */
export function selectNudge(ctx: NudgeContext): Candidate | null {
  if (!ctx.enabled) return null
  if (!isNudgeDue(ctx.suggestions, ctx.now)) return null

  const inRotation = new Set(ctx.rotation.map((r) => r.recipeId))
  const planned = new Set(ctx.alreadyPlanned)

  const pool = ctx.candidates.filter(
    (c) =>
      c.mealType === 'Breakfast' &&
      !c.isComponent &&
      effortTier(c) === 'low' &&
      c.timesCooked === 0 &&
      !inRotation.has(c.recipeId) &&
      !planned.has(c.recipeId),
  )
  if (pool.length === 0) return null

  const lastSuggestedAt = new Map<number, number>()
  for (const s of ctx.suggestions) {
    const at = Date.parse(s.suggestedAt)
    const prev = lastSuggestedAt.get(s.recipeId)
    if (prev === undefined || at > prev) lastSuggestedAt.set(s.recipeId, at)
  }

  const sorted = [...pool].sort((a, b) => {
    const aAt = lastSuggestedAt.get(a.recipeId) ?? -Infinity // never suggested sorts first
    const bAt = lastSuggestedAt.get(b.recipeId) ?? -Infinity
    if (aAt !== bAt) return aAt - bAt
    return a.recipeId - b.recipeId
  })

  return sorted[0]
}

/**
 * §6.4.1's "a suggestion accepted and cooked twice auto-joins the standing
 * rotation. The rotation grows by use, not by administration."
 *
 * Both halves are required: an accepted suggestion that was never actually
 * cooked has proven nothing, and a recipe cooked twice that was never
 * suggested joined the household's habits some other way and is not this
 * feature's business to administer.
 */
export function shouldPromoteToRotation(
  recipeId: number,
  suggestions: SuggestionRecord[],
  timesCooked: number,
  rotation: RotationEntry[],
): boolean {
  if (rotation.some((r) => r.recipeId === recipeId)) return false
  if (timesCooked < PROMOTION_COOK_COUNT) return false
  return suggestions.some((s) => s.recipeId === recipeId && s.outcome === 'accepted')
}
