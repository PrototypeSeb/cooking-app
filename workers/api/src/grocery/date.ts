/**
 * ISO Monday-start week boundary — used to find-or-create "this week's"
 * plan (§6.7's week view). Pure so it's testable without touching D1; the
 * Saturday planning ritual (§1) plans for the week ahead, but the app
 * itself doesn't care which day the ritual happens on — it just needs a
 * stable, deterministic week boundary.
 */
export function weekStartDate(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const day = d.getUTCDay() // 0 = Sunday .. 6 = Saturday
  const diffToMonday = day === 0 ? -6 : 1 - day
  d.setUTCDate(d.getUTCDate() + diffToMonday)
  return d.toISOString().slice(0, 10)
}
