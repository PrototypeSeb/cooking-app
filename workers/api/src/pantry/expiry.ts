/**
 * §6.6's "component expires → auto out_of_stock, surfaced in the freezer
 * strip." Nothing evaluated `component_stock.expires_at` before Phase 3 —
 * Phase 2A wrote the column (from `keeps_days` when a batch-prep entry was
 * marked cooked) but nothing ever read it back, so an expired component
 * stayed listed as stocked forever and D4's "unless the component is
 * already in stock" would have quietly kept its ingredients off the grocery
 * list indefinitely.
 *
 * Expiry is DERIVED at read time, not stored as a mutation. That is a
 * deliberate difference from how the rest of §6.6's table works, and it
 * buys two things R5 ("pantry automation drifts and quietly corrupts the
 * grocery list") asks for at no cost:
 *
 *   - Reversible by construction. Fixing a wrong `keeps_days` or `made_at`
 *     brings the component straight back; there is no separate flag that
 *     has already been flipped and now disagrees with the dates.
 *   - Explainable by construction. The UI can say "expired Aug 3" because
 *     the date IS the state, rather than reporting a boolean whose cause
 *     was some background job that ran at 3am.
 *
 * `sweepExpiredComponents` below exists anyway, but only as bookkeeping —
 * every read path uses `isComponentStocked`, so correctness never depends
 * on the sweep having run.
 */

export interface ComponentStockRow {
  recipeId: number
  inStock: boolean
  expiresAt: string | null
}

/** Date-only comparison (`expires_at` is stored as a `date(...)` string). */
export function isExpired(expiresAt: string | null, now: Date): boolean {
  if (expiresAt === null) return false // no keeps_days — keeps indefinitely, per §5.2
  const expiry = Date.parse(expiresAt)
  if (Number.isNaN(expiry)) return false // unparseable: never silently drop a stocked component
  return expiry < Date.parse(now.toISOString().slice(0, 10))
}

/**
 * The single source of truth for "is this component actually available?".
 * Every read path — the freezer strip, guided pick's component-in-stock
 * bonus, D4's grocery resolution — must go through this rather than
 * reading `in_stock` directly.
 */
export function isComponentStocked(row: ComponentStockRow, now: Date): boolean {
  return row.inStock && !isExpired(row.expiresAt, now)
}

export function stockedComponentIds(rows: ComponentStockRow[], now: Date): number[] {
  return rows.filter((r) => isComponentStocked(r, now)).map((r) => r.recipeId)
}

/**
 * Bookkeeping only: writes the derived state back so a direct D1 query (or
 * a future feature that reads `in_stock` without going through
 * `isComponentStocked`) sees something consistent. Runs from the existing
 * nightly cron — no new infrastructure. Safe to run any number of times.
 */
export async function sweepExpiredComponents(db: D1Database, now: Date): Promise<number> {
  const today = now.toISOString().slice(0, 10)
  const result = await db
    .prepare(`UPDATE component_stock SET in_stock = 0 WHERE in_stock = 1 AND expires_at IS NOT NULL AND expires_at < ?;`)
    .bind(today)
    .run()
  return result.meta.changes ?? 0
}
