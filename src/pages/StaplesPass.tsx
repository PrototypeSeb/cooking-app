import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchPantry, submitOp, UnauthorizedError, type Pantry, type PantryItem } from '../lib/api'
import { locationTint } from '../lib/grocery-groups'
import { Link } from '../router'
import { AnimatedNumber } from '../components/AnimatedNumber'
import { CategoryGrid } from '../components/CategoryGrid'
import { getCategoryIcon, IconRefresh } from '../components/BlendIcons'
import { SkeletonBlock, SkeletonText } from '../components/Skeleton'
import { Toast, useToast } from '../components/Toast'

/**
 * A dedicated sitting for the 181 Auto-Trigger staples nobody has audited.
 *
 * WHY IT IS ITS OWN SCREEN. Grocery's "Staples you may be out of" section
 * is 181 rows, and the household's own read of it is that "the
 * overwhelming majority are things I do not regularly have on hand". Each
 * one can already be marked from Pantry — but only by opening the right
 * category, finding the ingredient among up to 76, and tapping. For a
 * one-time pass over 181 items that is the wrong shape entirely; this is
 * one screen, grouped, with a mark-the-whole-group control.
 *
 * WHAT IT WRITES, and the thing to understand before using it. Marking a
 * staple `in_stock` does TWO things, and only one of them is obvious:
 *
 *   1. It leaves Grocery's staples section, which is the intent.
 *   2. It also becomes invisible to MEAL-DRIVEN generation — `isPantry
 *      Excluded` in grocery/generate.ts drops an in_stock ingredient from
 *      the list even when a planned recipe calls for it.
 *
 * (2) is the exact mechanism that hid four of the shawarma component's
 * ingredients and cost a real shopping trip. It is survivable now only
 * because the same session made that suppression visible: a covered line
 * still lands on the list in a collapsed "Already in your pantry" section
 * with a one-tap "Actually, I'm out". This screen and that section were
 * built together and should not be separated.
 *
 * NOT OFFERED HERE: changing `sourcing_type` from Auto-Trigger to By
 * Exception, which is arguably the more durable fix for "I don't stock
 * this, I buy it when a recipe calls for it" — it would remove the row
 * from the staples section permanently instead of until something marks it
 * out again. Left out deliberately, by direct decision, to keep the pass
 * to one tap per item. It is a second action per row whenever it is
 * wanted, and nothing here forecloses it.
 */


/** A staple, for this screen's purposes: Auto-Trigger and not in stock. */
function isUnauditedStaple(item: PantryItem): boolean {
  return item.sourcingType === 'Auto-Trigger' && item.status !== 'in_stock'
}

function StapleRow({
  item,
  busy,
  onHaveIt,
}: {
  item: PantryItem
  busy: boolean
  onHaveIt: () => void
}) {
  const meta = [item.defaultStore, item.usageFrequency].filter(Boolean).join(' · ')
  return (
    <li className="flex items-center gap-3 rounded-[22px] bg-neutral-50 py-2 pr-2 pl-3.5">
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[14px] font-bold text-neutral-800">{item.name}</span>
        {meta !== '' && <span className="truncate text-[11px] font-semibold text-neutral-600">{meta}</span>}
      </span>
      <button
        type="button"
        onClick={onHaveIt}
        disabled={busy}
        aria-label={`I have ${item.name}`}
        className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-sage-700 px-4 text-[12.5px] font-bold text-white hover:bg-sage-800 disabled:opacity-50"
      >
        I have it
      </button>
    </li>
  )
}

export function StaplesPass({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [pantry, setPantry] = useState<Pantry | undefined>(undefined)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [openCategory, setOpenCategory] = useState<string | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const { message, flash } = useToast()
  /**
   * Ids marked during THIS sitting, so a row disappears the moment it is
   * tapped instead of after a refetch — 181 rows is a long list and a
   * network round trip per tap would make it feel broken. Refetching once
   * at the end (rather than after every write) keeps the ops queued and
   * the screen responsive, which is the same instinct as Pick's
   * `addedEntries` overlay.
   */
  const [doneIds, setDoneIds] = useState<Set<number>>(new Set())
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(() => {
    setError(false)
    setRefreshing(true)
    setDoneIds(new Set())
    fetchPantry()
      .then(setPantry)
      .catch((err) => {
        if (err instanceof UnauthorizedError) onUnauthorized()
        else setError(true)
      })
      .finally(() => setRefreshing(false))
  }, [onUnauthorized])

  useEffect(load, [load])

  const groups = useMemo(() => {
    if (!pantry) return []
    return pantry.categories
      .map((c) => ({
        name: c.name,
        items: c.items
          .filter((i) => isUnauditedStaple(i) && !doneIds.has(i.ingredientId))
          .sort((a, b) => a.name.localeCompare(b.name)),
      }))
      .filter((g) => g.items.length > 0)
      .sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name))
  }, [pantry, doneIds])

  const activeGroup = groups.find((g) => g.name === openCategory) ?? null
  const remaining = groups.reduce((n, g) => n + g.items.length, 0)

  function handleSelectCategory(name: string) {
    const next = openCategory === name ? null : name
    setOpenCategory(next)
    if (next && typeof window !== 'undefined') {
      requestAnimationFrame(() => {
        panelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
      })
    }
  }

  async function markOne(item: PantryItem) {
    setBusy(true)
    const ok = await submitOp('pantry.set_status', { ingredientId: item.ingredientId, status: 'in_stock' })
    setBusy(false)
    if (ok) {
      setDoneIds((prev) => new Set(prev).add(item.ingredientId))
      flash(`${item.name} — got it`, {
        action: {
          label: 'Undo',
          onClick: () => {
            void submitOp('pantry.set_status', { ingredientId: item.ingredientId, status: 'out_of_stock' }).then((undone) => {
              if (undone) {
                setDoneIds((prev) => {
                  const next = new Set(prev)
                  next.delete(item.ingredientId)
                  return next
                })
              }
            })
          },
        },
      })
    }
  }

  async function markGroup(name: string, items: PantryItem[]) {
    const ids = items.map((i) => i.ingredientId)
    setBusy(true)
    const ok = await submitOp('pantry.bulk_set_status', {
      ingredientIds: ids,
      status: 'in_stock',
    })
    setBusy(false)
    if (ok) {
      setDoneIds((prev) => {
        const next = new Set(prev)
        for (const id of ids) next.add(id)
        return next
      })
      flash(`Marked ${items.length} in ${name}`, {
        action: {
          label: 'Undo',
          onClick: () => {
            void submitOp('pantry.bulk_set_status', { ingredientIds: ids, status: 'out_of_stock' }).then((undone) => {
              if (undone) {
                setDoneIds((prev) => {
                  const next = new Set(prev)
                  for (const id of ids) next.delete(id)
                  return next
                })
              }
            })
          },
        },
      })
    }
  }

  if (error) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-3.5 pt-2 pb-28 sm:px-6">
        <h1 className="text-[26px]">Staples pass</h1>
        <p className="rounded-[24px] bg-accent-100 px-4 py-3 text-sm font-semibold text-accent-900">
          Could not load the pantry.{' '}
          <button type="button" onClick={load} className="font-bold underline">
            Try again
          </button>
        </p>
      </div>
    )
  }

  if (!pantry) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-3.5 pt-2 pb-28 sm:px-6">
        <SkeletonText className="w-48" />
        <SkeletonBlock className="h-16" />
        <SkeletonBlock className="h-16" />
      </div>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-3.5 pt-2 pb-28 sm:px-6 lg:pt-8 lg:pb-10">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-[26px]">Staples pass</h1>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={load}
            disabled={refreshing}
            aria-label="Refresh staples"
            className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
          >
            <IconRefresh size={18} className={refreshing ? 'animate-spin text-accent-800' : ''} />
          </button>
          <Link to="/settings" className="inline-flex min-h-11 items-center text-[13px] font-bold text-accent-800 hover:text-accent-700">
            Done
          </Link>
        </div>
      </div>

      <p className="text-[13px] leading-[1.5] font-semibold text-neutral-700 tabular-nums">
        {remaining === 0 ? (
          'Nothing left — every staple has been looked at.'
        ) : (
          <>
            <AnimatedNumber value={remaining} /> staples are marked out of stock and keep appearing on the list.
          </>
        )}
      </p>

      {remaining > 0 && (
        <p className="rounded-[22px] bg-neutral-100 px-3.5 py-3 text-[12px] leading-[1.5] font-semibold text-neutral-700">
          Saying you have one also keeps it off the list when a planned meal needs it. It shows under "Already in your
          pantry" on the grocery list instead, one tap from going back on.
        </p>
      )}

      {groups.length > 0 && (
        <CategoryGrid
          ariaLabel="Staple categories"
          categories={groups.map((g) => ({ name: g.name, count: g.items.length }))}
          selected={openCategory}
          onSelect={handleSelectCategory}
        />
      )}

      <div ref={panelRef}>
        {activeGroup && (
          <section className="flex flex-col overflow-hidden rounded-[26px] bg-neutral-0 shadow-sm shadow-neutral-900/8">
            <div className="flex items-center gap-2.5 px-4 pt-4 pb-2">
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
                style={{
                  backgroundColor: `${locationTint(activeGroup.name)}20`,
                  color: locationTint(activeGroup.name),
                }}
              >
                {getCategoryIcon(activeGroup.name, { size: 17, strokeWidth: 2.2 })}
              </span>
              <h2 className="text-[17px]">
                {activeGroup.name} ({activeGroup.items.length})
              </h2>
            </div>
            <div className="flex flex-col gap-2 px-3 pb-3.5">
              <button
                type="button"
                onClick={() => markGroup(activeGroup.name, activeGroup.items)}
                disabled={busy}
                className="inline-flex min-h-11 items-center justify-center rounded-full bg-neutral-200 px-4 text-[12.5px] font-bold text-neutral-900 hover:bg-neutral-300 disabled:opacity-50"
              >
                I have all {activeGroup.items.length} of these
              </button>
              <ul className="flex flex-col gap-2">
                {activeGroup.items.map((item) => (
                  <StapleRow key={item.ingredientId} item={item} busy={busy} onHaveIt={() => markOne(item)} />
                ))}
              </ul>
            </div>
          </section>
        )}
      </div>

      {remaining === 0 && (
        <p className="rounded-[26px] bg-neutral-0 p-6 text-center text-[13px] font-semibold text-neutral-700 shadow-sm shadow-neutral-900/8">
          All caught up.
        </p>
      )}

      <Toast message={message} />
    </div>
  )
}

