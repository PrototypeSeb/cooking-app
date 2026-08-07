/**
 * §6.6's last unwired row: "weekly staple not purchased in 3× its frequency
 * window → auto-flagged **'probably out'**."
 *
 * ─────────────────────────────────────────────────────────────────────────
 * EXPECT THIS TO PRODUCE NOTHING FOR SEVERAL WEEKS. That is correct, not
 * broken. Measured against the real data at the start of Phase 3:
 *
 *     ingredients with a usage_frequency ....... 170 / 389
 *     ingredients with a last_purchased_at ....... 7 / 389
 *
 * `last_purchased_at` only starts filling in as real shopping trips are
 * completed — Phase 2A wired `bought` and `skip — have it` to write it
 * (§6.5.2), and those 7 rows are the entire purchase history the household
 * has. The rule needs both fields, so it is near-silent today and becomes
 * genuinely useful after a month or two of trips. Shipping the mechanism
 * now, with honest output, beats faking a signal that does not exist.
 * ─────────────────────────────────────────────────────────────────────────
 *
 * A staple with NO purchase history is deliberately NOT flagged. Flagging
 * on a missing `last_purchased_at` would fire for all 382 unpurchased
 * ingredients the first time this ran — a wall of "probably out" that says
 * nothing, on a screen whose entire premise (§4.3) is that the household
 * will not maintain a 389-row inventory. The rule needs a baseline to
 * measure staleness against; absent one, it says nothing.
 */

/** §5.2's `usage_frequency` values, as days between expected purchases. */
const FREQUENCY_WINDOW_DAYS: Record<string, number> = {
  Daily: 1,
  Weekly: 7,
  Biweekly: 14,
  Monthly: 30,
  Rare: 180,
}

/** §6.6's multiplier: not overdue until 3 windows have passed without a purchase. */
export const OVERDUE_MULTIPLIER = 3

export interface StapleCandidate {
  ingredientId: number
  name: string
  /** §5.2's hidden default. Only `Auto-Trigger` ingredients are staples (§6.5 step 4). */
  sourcingType: string | null
  usageFrequency: string | null
  lastPurchasedAt: string | null
  status: 'in_stock' | 'out_of_stock' | 'low'
}

export interface OverdueStaple {
  ingredientId: number
  name: string
  daysSincePurchase: number
  expectedWithinDays: number
}

export function overdueThresholdDays(usageFrequency: string | null): number | null {
  if (usageFrequency === null) return null
  const window = FREQUENCY_WINDOW_DAYS[usageFrequency]
  if (window === undefined) return null
  return window * OVERDUE_MULTIPLIER
}

export function isOverdue(staple: StapleCandidate, now: Date): boolean {
  if (staple.sourcingType !== 'Auto-Trigger') return false
  // Already known to be out — "probably out" adds nothing but noise.
  if (staple.status === 'out_of_stock') return false
  if (staple.lastPurchasedAt === null) return false // no baseline; see file header

  const threshold = overdueThresholdDays(staple.usageFrequency)
  if (threshold === null) return false

  const purchased = Date.parse(staple.lastPurchasedAt)
  if (Number.isNaN(purchased)) return false

  const days = (now.getTime() - purchased) / 86_400_000
  return days > threshold
}

export function findOverdueStaples(staples: StapleCandidate[], now: Date): OverdueStaple[] {
  return staples
    .filter((s) => isOverdue(s, now))
    .map((s) => ({
      ingredientId: s.ingredientId,
      name: s.name,
      daysSincePurchase: Math.floor((now.getTime() - Date.parse(s.lastPurchasedAt!)) / 86_400_000),
      expectedWithinDays: overdueThresholdDays(s.usageFrequency)!,
    }))
    .sort((a, b) => b.daysSincePurchase - a.daysSincePurchase)
}
