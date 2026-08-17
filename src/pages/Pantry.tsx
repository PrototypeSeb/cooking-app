import { useCallback, useEffect, useState } from 'react'
import {
  fetchPantry,
  OfflineError,
  submitOp,
  UnauthorizedError,
  type Pantry as PantryData,
  type PantryCategory,
  type PantryItem,
} from '../lib/api'
import { Link } from '../router'

/**
 * §6.6 — the pantry, as a category-by-category sweep rather than a 389-row
 * table. §4.3 is the whole argument for that shape: 308 of 389 ingredients
 * sat marked out of stock in Notion because nobody sustains a 389-row
 * manual inventory. Categories collapse by default; a whole category can be
 * swept in one action.
 *
 * "Probably out" (§6.6's last automation row) will be empty for a while —
 * it needs real purchase history, and there are 7 rows of it today. See
 * workers/api/src/pantry/staples.ts for the measured reason.
 *
 * `sourcing_type` and `manual_override` appear here, in an ingredient's own
 * expanded row, and nowhere else in the app — §6.6 is explicit that they
 * are "never visible during planning or shopping."
 */

const STATUS_LABELS: Record<PantryItem['status'], string> = {
  in_stock: 'Have it',
  low: 'Running low',
  out_of_stock: 'Out',
}

const STATUS_ORDER: PantryItem['status'][] = ['in_stock', 'low', 'out_of_stock']

/**
 * Real-use finding (screenshot attached): three text pills ("Have it" /
 * "Running low" / "Out") plus the expand affordance ate nearly the whole
 * row width, truncating ingredient names to 3–4 characters — a functional
 * failure in a 389-ingredient library where near-duplicates ("Unsweetened",
 * "Small") are told apart *by* the truncated part of the name. Replaced
 * with a fullness metaphor (filled / half / empty) that reads without a
 * legend, plus a once-per-category column header (below) so the symbols
 * are decoded once instead of guessed at per row. The status semantics,
 * STATUS_ORDER, and the submitOp payload are all unchanged.
 */
const STATUS_GLYPHS: Record<PantryItem['status'], string> = {
  in_stock: '●',
  low: '◐',
  out_of_stock: '○',
}

function ItemRow({ item, onChanged }: { item: PantryItem; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [expanded, setExpanded] = useState(false)

  async function setStatus(status: PantryItem['status']) {
    setBusy(true)
    const ok = await submitOp('pantry.set_status', { ingredientId: item.ingredientId, status })
    setBusy(false)
    if (ok) onChanged()
  }

  async function toggleOverride() {
    setBusy(true)
    const ok = await submitOp('pantry.set_status', {
      ingredientId: item.ingredientId,
      status: item.status,
      manualOverride: !item.manualOverride,
    })
    setBusy(false)
    if (ok) onChanged()
  }

  return (
    <li className={`flex flex-col gap-1.5 border-t border-neutral-100 py-2 ${busy ? 'opacity-60' : ''}`}>
      <div className="flex items-center justify-between gap-2">
        {/* aria-expanded + a visible +/− glyph: this was the only path to
            store/frequency/override detail with zero signal it was
            tappable — same convention Home.tsx's slot toggles use. */}
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left text-sm text-neutral-800"
        >
          <span className="min-w-0 flex-1 truncate">
            {item.name}
            {item.probablyOut && <span className="ml-2 text-xs text-amber-700">probably out</span>}
          </span>
          <span className="shrink-0 text-neutral-400" aria-hidden>
            {expanded ? '−' : '+'}
          </span>
        </button>
        <div className="flex shrink-0 gap-1.5">
          {/* Symbol-only tri-state control. The 44×44 button box IS the
              touch target (this is still the screen's most-repeated
              interaction, three controls × every row) — real box-model
              sizing, not a pill stretched by text, so it stays constant
              regardless of label length and never overlaps its neighbors
              (44px box + 6px gap = zero overlap, so a one-handed mis-tap
              can't land on the wrong status). The *visible* glyph inside
              is a small circle, independently sized/colored from the
              button, which is what actually shrank: previously the whole
              pill was the visible element; now only a ~24px dot is.
              Selected state is never color-only: active also gets a
              ring, bold weight, and a larger dot (28px vs 24px) so it
              reads correctly in grayscale or bright glare.
              Contrast, measured against WCAG's formula:
                inactive dot: neutral-600 (#6c6459) on neutral-100
                  (#f3f1ec) = 5.16:1 — clears 4.5:1 (this is the same
                  color pairing the old pills used, already vetted after
                  a prior bug here: neutral-500 measured ~3.3:1 and
                  failed; -600 is the fix, kept).
                active dot: white on accent-600 (#4a6939) = 6.23:1 —
                  clears 4.5:1 (unchanged from the old pill's active
                  state). */}
          {STATUS_ORDER.map((status) => {
            const active = item.status === status
            return (
              <button
                key={status}
                type="button"
                onClick={() => setStatus(status)}
                aria-pressed={active}
                aria-label={`${STATUS_LABELS[status]} — ${item.name}`}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
              >
                <span
                  aria-hidden
                  className={`flex items-center justify-center rounded-full leading-none ${
                    active
                      ? 'h-7 w-7 text-sm font-bold text-white ring-2 ring-accent-800 ring-offset-1 ring-offset-neutral-0 bg-accent-600'
                      : 'h-6 w-6 border border-neutral-300 bg-neutral-100 text-xs font-normal text-neutral-600'
                  }`}
                >
                  {STATUS_GLYPHS[status]}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {expanded && (
        <div className="flex flex-col gap-1 rounded-md bg-neutral-50 px-2.5 py-2 text-xs text-neutral-500">
          {/* The collapsed row truncates long names (space-constrained next
              to three status pills) — restated in full here so a variant
              name ("Unsweetened", "Small") is never permanently lost in a
              389-ingredient library where that's exactly how near-duplicates
              are told apart. */}
          <p className="font-medium text-neutral-700">{item.name}</p>
          {item.defaultStore && <p>Usually from {item.defaultStore}</p>}
          {item.usageFrequency && <p>Used {item.usageFrequency.toLowerCase()}</p>}
          {item.lastPurchasedAt && <p>Last bought {item.lastPurchasedAt.slice(0, 10)}</p>}
          <label className="mt-1 flex items-center gap-2 text-neutral-600">
            <input type="checkbox" checked={item.manualOverride} onChange={toggleOverride} className="h-3.5 w-3.5" />
            Always put on the list
          </label>
        </div>
      )}
    </li>
  )
}

/**
 * The user's own fix for the space problem: "basic symbols above the
 * rightmost columns" — decode the three glyph columns once per category
 * instead of per row. Mirrors ItemRow's layout (a flexible spacer where
 * the name sits, then a fixed 44px-per-column group with the same 6px
 * gap) so the header cells land visually centered over the buttons below.
 */
function StatusColumnHeaders() {
  return (
    <div className="flex items-center justify-between gap-2 px-1 pb-1">
      <span className="min-w-0 flex-1" />
      <div className="flex shrink-0 gap-1.5">
        {STATUS_ORDER.map((status) => (
          <span
            key={status}
            className="w-11 shrink-0 text-center text-[9px] font-medium leading-tight text-neutral-600"
          >
            {STATUS_LABELS[status]}
          </span>
        ))}
      </div>
    </div>
  )
}

function CategoryBlock({ category, onChanged }: { category: PantryCategory; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  // "Mark all out" can silently zero out coverage for an entire category
  // (Vegetable alone is 76 items) in one tap — this is a confirm step, not
  // a second queued write, so the sweep is still the single op §6.6 wants.
  const [confirmingSweepOut, setConfirmingSweepOut] = useState(false)

  /** §6.6's "one-tap sweep": one op with one op_id, not N queued writes. */
  async function sweep(status: PantryItem['status']) {
    setBusy(true)
    setConfirmingSweepOut(false)
    const ok = await submitOp('pantry.bulk_set_status', {
      ingredientIds: category.items.map((i) => i.ingredientId),
      status,
    })
    setBusy(false)
    if (ok) onChanged()
  }

  return (
    <section className={`rounded-xl border border-neutral-200 bg-neutral-0 ${busy ? 'opacity-60' : ''}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 p-4 text-left"
      >
        <span className="text-sm font-medium text-neutral-800">{category.name}</span>
        <span className="flex shrink-0 items-center gap-2">
          {/* neutral-600, not -400: -400 measured ~2.5:1 against this
              background, under even the 3:1 non-text floor. */}
          <span className="text-xs text-neutral-600">
            {category.inStock} have · {category.outOfStock} out
            {category.probablyOut > 0 && <span className="ml-1 text-amber-700">· {category.probablyOut} probably out</span>}
          </span>
          <span className="text-neutral-400" aria-hidden>
            {open ? '−' : '+'}
          </span>
        </span>
      </button>

      {open && (
        <div className="px-4 pb-4">
          {confirmingSweepOut ? (
            <div className="mb-2 flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 sm:flex-row sm:items-center sm:justify-between">
              <p>
                Mark all {category.items.length} items in {category.name} as out? Anything actually in stock will need re-marking
                one at a time.
              </p>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmingSweepOut(false)}
                  className="rounded-md px-3 py-2.5 text-xs font-medium text-neutral-600 hover:bg-neutral-100"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => sweep('out_of_stock')}
                  className="rounded-md bg-amber-600 px-3 py-2.5 text-xs font-medium text-white hover:bg-amber-700"
                >
                  Mark all out
                </button>
              </div>
            </div>
          ) : (
            <div className="flex gap-2 pb-1">
              <button
                type="button"
                onClick={() => sweep('in_stock')}
                className="rounded-full bg-accent-50 px-3 py-3 text-xs font-medium text-accent-700 hover:bg-accent-100"
              >
                Mark all have it
              </button>
              {/* Amber, not neutral like its sibling above — this direction
                  removes coverage rather than adding it, and shouldn't be
                  visually interchangeable with the safe one. Requires the
                  confirm step above rather than firing immediately. */}
              <button
                type="button"
                onClick={() => setConfirmingSweepOut(true)}
                className="rounded-full bg-amber-50 px-3 py-3 text-xs font-medium text-amber-800 hover:bg-amber-100"
              >
                Mark all out
              </button>
            </div>
          )}
          <StatusColumnHeaders />
          <ul>
            {category.items.map((item) => (
              <ItemRow key={item.ingredientId} item={item} onChanged={onChanged} />
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

export function Pantry({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [pantry, setPantry] = useState<PantryData | undefined>(undefined)
  const [offline, setOffline] = useState(false)
  const [error, setError] = useState(false)

  const load = useCallback(() => {
    setOffline(false)
    setError(false)
    fetchPantry()
      .then(setPantry)
      .catch((err) => {
        if (err instanceof UnauthorizedError) onUnauthorized()
        else if (err instanceof OfflineError) setOffline(true)
        else setError(true)
      })
  }, [onUnauthorized])

  useEffect(load, [load])

  if (offline) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 pt-10 pb-24 text-center sm:px-6">
        <p className="text-sm text-neutral-600">The pantry needs a connection.</p>
        <p className="mt-2 text-sm text-neutral-400">Your grocery list still works offline.</p>
      </div>
    )
  }
  if (error) {
    return (
      <div className="flex flex-col items-center gap-3 p-6 text-center">
        <p className="text-sm text-neutral-500">Couldn't load the pantry.</p>
        <button
          type="button"
          onClick={load}
          className="rounded-lg border border-neutral-300 bg-neutral-0 px-4 py-2 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
        >
          Reload
        </button>
      </div>
    )
  }
  if (pantry === undefined) {
    return <p className="p-6 text-center text-sm text-neutral-400">Loading…</p>
  }

  const stockedComponents = pantry.components.filter((c) => c.inStock)
  const expiredComponents = pantry.components.filter((c) => c.expired)

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 pt-4 pb-24 sm:px-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-medium text-neutral-800">Pantry</h1>
        <Link to="/settings" className="text-sm font-medium text-accent-600 hover:underline">
          Settings
        </Link>
      </div>

      {pantry.overdue.length > 0 && (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <h2 className="text-sm font-medium text-amber-900">Probably out</h2>
          <p className="text-xs text-amber-700">Haven't been bought in a while.</p>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {pantry.overdue.map((o) => (
              <li key={o.ingredientId} className="rounded-full bg-neutral-0 px-2.5 py-1 text-xs text-amber-800">
                {o.name}
              </li>
            ))}
          </ul>
        </section>
      )}

      {(stockedComponents.length > 0 || expiredComponents.length > 0) && (
        <section className="rounded-xl border border-neutral-200 bg-neutral-0 p-4">
          <h2 className="text-sm font-medium text-neutral-800">Freezer &amp; fridge</h2>
          {stockedComponents.length > 0 ? (
            <ul className="mt-2 flex flex-col gap-1">
              {stockedComponents.map((c) => (
                <li key={c.recipeId} className="flex items-center justify-between gap-2 text-sm">
                  <Link to={`/recipes/${c.slug}`} className="truncate text-neutral-700">
                    {c.title}
                  </Link>
                  {c.expiresAt && <span className="shrink-0 text-xs text-neutral-400">keeps to {c.expiresAt}</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-sm text-neutral-400">Nothing made right now.</p>
          )}
          {/* §6.6: "component expires → auto out_of_stock, surfaced in the
              freezer strip." Shown rather than silently vanishing, so it's
              obvious why something left the list. */}
          {expiredComponents.length > 0 && (
            <p className="mt-2 text-xs text-neutral-400">
              Expired: {expiredComponents.map((c) => c.title).join(', ')}
            </p>
          )}
        </section>
      )}

      <div className="flex flex-col gap-2">
        {pantry.categories.map((category) => (
          <CategoryBlock key={category.name} category={category} onChanged={load} />
        ))}
      </div>
    </div>
  )
}
