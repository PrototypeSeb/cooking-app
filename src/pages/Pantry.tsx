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
        <button type="button" onClick={() => setExpanded((e) => !e)} className="min-w-0 flex-1 truncate text-left text-sm text-neutral-800">
          {item.name}
          {item.probablyOut && <span className="ml-2 text-xs text-amber-700">probably out</span>}
        </button>
        <div className="flex shrink-0 gap-1">
          {STATUS_ORDER.map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setStatus(status)}
              className={`rounded-full px-2 py-1 text-[11px] font-medium ${
                item.status === status ? 'bg-accent-600 text-white' : 'bg-neutral-100 text-neutral-500 hover:bg-neutral-200'
              }`}
            >
              {STATUS_LABELS[status]}
            </button>
          ))}
        </div>
      </div>

      {expanded && (
        <div className="flex flex-col gap-1 rounded-md bg-neutral-50 px-2.5 py-2 text-xs text-neutral-500">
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

function CategoryBlock({ category, onChanged }: { category: PantryCategory; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  /** §6.6's "one-tap sweep": one op with one op_id, not N queued writes. */
  async function sweep(status: PantryItem['status']) {
    setBusy(true)
    const ok = await submitOp('pantry.bulk_set_status', {
      ingredientIds: category.items.map((i) => i.ingredientId),
      status,
    })
    setBusy(false)
    if (ok) onChanged()
  }

  return (
    <section className={`rounded-xl border border-neutral-200 bg-neutral-0 ${busy ? 'opacity-60' : ''}`}>
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between gap-3 p-4 text-left">
        <span className="text-sm font-medium text-neutral-800">{category.name}</span>
        <span className="text-xs text-neutral-400">
          {category.inStock} have · {category.outOfStock} out
          {category.probablyOut > 0 && <span className="ml-1 text-amber-700">· {category.probablyOut} probably out</span>}
        </span>
      </button>

      {open && (
        <div className="px-4 pb-4">
          <div className="flex gap-2 pb-1">
            <button type="button" onClick={() => sweep('in_stock')} className="rounded-full bg-neutral-100 px-3 py-1.5 text-xs font-medium text-neutral-600 hover:bg-neutral-200">
              Mark all have it
            </button>
            <button type="button" onClick={() => sweep('out_of_stock')} className="rounded-full bg-neutral-100 px-3 py-1.5 text-xs font-medium text-neutral-600 hover:bg-neutral-200">
              Mark all out
            </button>
          </div>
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
    return <p className="p-6 text-center text-sm text-neutral-500">Couldn't load the pantry. Check your connection and reload.</p>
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
