import { useCallback, useEffect, useState } from 'react'
import { fetchGroceryList, fetchPlan, imageUrl, submitOp, UnauthorizedError, type FreezerItem, type Plan, type PlanEntry, type Slot } from '../lib/api'
import { getCachedGroceryList, getCachedPlan, subscribeCacheChanged } from '../lib/offline/cache'
import { isToday } from '../lib/format'
import { Link, navigate } from '../router'
import { PlanEntryCard, RemovedGhost, type RemovedPlanEntry } from '../components/PlanEntryCard'
import { QuickAdd } from '../components/QuickAdd'
import { RecipePlaceholderArt } from '../components/RecipePlaceholderArt'
import { SkeletonBlock, SkeletonCard, SkeletonText } from '../components/Skeleton'

const SLOT_ORDER: Slot[] = ['dinner', 'breakfast', 'lunch', 'batch_prep']
const SLOT_LABELS: Record<Slot, string> = { breakfast: 'Breakfasts', lunch: 'Lunches', dinner: "This week's dinners", batch_prep: 'Batch prep' }
// Keyboard-focus indicator for Home's own buttons/links — the app has no
// existing button-focus convention (only text inputs do), so this borrows
// the same accent-ring language inputs already use.
const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300 focus-visible:ring-offset-1'

function FreezerStrip({ items }: { items: FreezerItem[] }) {
  if (items.length === 0) {
    return <p className="text-sm text-neutral-400">Nothing in the freezer or fridge right now.</p>
  }
  return (
    <div className="flex gap-2.5 overflow-x-auto pb-1">
      {items.map((c) => (
        <Link
          key={c.recipeId}
          to={`/recipes/${c.slug}`}
          className={`flex w-24 shrink-0 flex-col items-center gap-1.5 rounded-lg border border-neutral-200 p-2 text-center ${FOCUS_RING}`}
        >
          <div className="h-14 w-14 shrink-0 overflow-hidden rounded-md bg-neutral-100">
            {c.heroImageKey ? (
              <img src={imageUrl(c.heroImageKey, 'thumb')} alt="" className="h-full w-full object-cover" />
            ) : (
              <RecipePlaceholderArt title={c.title} cuisine={null} compact />
            )}
          </div>
          <span className="line-clamp-2 text-xs leading-snug text-neutral-700">{c.title}</span>
        </Link>
      ))}
    </div>
  )
}

export function Home({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [plan, setPlan] = useState<Plan | undefined>(undefined)
  const [neededCount, setNeededCount] = useState<number | null>(null)
  const [error, setError] = useState(false)
  const [expanded, setExpanded] = useState<Record<Slot, boolean>>({ dinner: true, breakfast: false, lunch: false, batch_prep: false })
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  // Same convention as Plan.tsx's identical state: not per-entry, since the
  // row that triggers a remove is the row about to unmount. Undo is
  // available for the rest of this visit, not persisted across a reload.
  const [removedUndo, setRemovedUndo] = useState<RemovedPlanEntry[]>([])

  const load = useCallback(() => {
    setError(false)
    Promise.all([fetchPlan(), fetchGroceryList()])
      .then(([p, g]) => {
        setPlan(p)
        setNeededCount(g.items.filter((i) => i.status === 'needed').length)
      })
      .catch((err) => {
        if (err instanceof UnauthorizedError) onUnauthorized()
        else setError(true)
      })
  }, [onUnauthorized])

  useEffect(() => {
    load()
    // §8.4 write-queue race, found live during Phase 2B verification (see
    // docs/PROGRESS.md): a background reconcile (queue.ts, after the
    // outbox drains) or another screen's write can update the cache after
    // THIS page's own `load()` already ran and lost the race. Reads
    // straight from the cache here (not `load()` again, which would
    // re-trigger its own write-through and loop forever) so a correction
    // that lands anywhere reaches every mounted page.
    return subscribeCacheChanged(async (key) => {
      if (key === 'plan') {
        const cached = await getCachedPlan()
        if (cached) setPlan(cached)
      }
      if (key === 'grocery-list') {
        const cached = await getCachedGroceryList()
        if (cached) setNeededCount(cached.items.filter((i) => i.status === 'needed').length)
      }
    })
  }, [load])

  function handleRemoved(removed: RemovedPlanEntry) {
    setRemovedUndo((prev) => [...prev, removed])
  }

  async function undoRemove(removed: RemovedPlanEntry) {
    setRemovedUndo((prev) => prev.filter((r) => r !== removed))
    const ok = await submitOp('plan.add_entry', { recipeId: removed.recipeId, slot: removed.slot, assignedDate: removed.assignedDate })
    if (ok) load()
  }

  if (error) {
    return (
      <div className="flex flex-col items-center gap-3 p-6 text-center">
        <p className="text-sm text-neutral-500">Couldn't load your plan.</p>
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
  if (plan === undefined) {
    // §8.4a: with fetchPlan/fetchGroceryList now cache-first (see api.ts),
    // this only shows on a genuine cold start — but that's exactly when a
    // barely-visible "Loading…" reads worst (Addendum 2). Shaped like the
    // real page rather than a spinner, so it reads as "arriving," not "broken."
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pt-4 pb-24 sm:px-6" aria-busy="true" aria-label="Loading your plan">
        <SkeletonText className="h-6 w-28" />
        <SkeletonBlock className="h-20 w-full" />
        <div className="flex flex-col gap-3">
          <SkeletonText className="h-5 w-40" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
        </div>
      </div>
    )
  }

  // §6.1: "Tonight" means dinner specifically — without the slot check this
  // matched the first entry dated today regardless of slot, so a lunch or
  // batch-prep task dated today would surface under a label that
  // unambiguously reads as dinner.
  const tonight = plan.entries.find((e) => e.slot === 'dinner' && isToday(e.assignedDate))
  const bySlot = new Map<Slot, PlanEntry[]>()
  for (const entry of plan.entries) {
    if (!bySlot.has(entry.slot)) bySlot.set(entry.slot, [])
    bySlot.get(entry.slot)!.push(entry)
  }
  const removedBySlot = new Map<Slot, RemovedPlanEntry[]>()
  for (const r of removedUndo) {
    if (!removedBySlot.has(r.slot)) removedBySlot.set(r.slot, [])
    removedBySlot.get(r.slot)!.push(r)
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pt-4 pb-24 sm:px-6">
      <h1 className="text-xl font-medium text-neutral-800">Home</h1>

      {tonight && (
        <section className="rounded-xl bg-accent-50 p-4">
          <p className="text-xs font-medium tracking-wide text-accent-700 uppercase">Tonight</p>
          <Link to={`/recipes/${tonight.recipeSlug}`} className="mt-1 block text-lg font-medium text-neutral-800 hover:underline">
            {tonight.recipeTitle}
          </Link>
        </section>
      )}

      <Link
        to="/grocery"
        className={`flex items-center justify-between rounded-xl border border-neutral-200 bg-neutral-0 p-4 hover:border-neutral-300 ${FOCUS_RING}`}
      >
        <span className="text-sm font-medium text-neutral-700">Grocery list</span>
        {/* neutral-600, not -500: -500 on neutral-0 measures ~3.7:1, under
            WCAG AA's 4.5:1 — this is the most decision-relevant number on
            the screen, not decorative. */}
        <span className="text-sm text-neutral-600">
          {neededCount === null ? '…' : neededCount === 0 ? 'All set' : `${neededCount} item${neededCount === 1 ? '' : 's'} needed`}
        </span>
      </Link>

      {/* Moved up from below "Pick this week's meals" per direct feedback:
          these two are used far more casually/often than the weekly pick
          ritual, and sat low enough on the page to need a scroll on a
          real phone. Right under the grocery summary is the first thing
          seen on open. */}
      <section className="flex gap-2">
        <button
          type="button"
          onClick={() => navigate('/recipes')}
          className={`flex-1 rounded-lg border border-neutral-300 bg-neutral-0 px-3 py-3 text-sm font-medium text-neutral-700 hover:border-neutral-400 ${FOCUS_RING}`}
        >
          Add a meal
        </button>
        <button
          type="button"
          onClick={() => setQuickAddOpen(true)}
          className={`flex-1 rounded-lg border border-neutral-300 bg-neutral-0 px-3 py-3 text-sm font-medium text-neutral-700 hover:border-neutral-400 ${FOCUS_RING}`}
        >
          Quick-add item
        </button>
      </section>

      {/* §6.4 guided pick — the Saturday ritual, and the phase's exit
          criterion ("Sebastian stops opening Notion to choose meals"), so it
          gets the primary action rather than sitting among the secondary
          quick actions above. Moved up above "Freezer & fridge" (and ahead
          of the per-slot sections below it) per direct user feedback: this
          button and the week's picked meals must be referenceable at the
          top of the screen, without scrolling. */}
      <button
        type="button"
        onClick={() => navigate('/pick')}
        className={`rounded-lg bg-accent-600 px-4 py-3 text-sm font-medium text-white hover:bg-accent-700 ${FOCUS_RING}`}
      >
        Pick this week's meals
      </button>

      {/* Moved up above "Freezer & fridge" alongside the pick button above,
          same direct feedback: "This Week's Meals" needs to be easy to
          reference at the very top of the screen. */}
      <section className="flex flex-col gap-3">
        {SLOT_ORDER.map((slot) => {
          const entries = bySlot.get(slot) ?? []
          const removed = removedBySlot.get(slot) ?? []
          if (entries.length === 0 && removed.length === 0) return null
          const isExpanded = expanded[slot]
          return (
            <div key={slot} className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => setExpanded((prev) => ({ ...prev, [slot]: !prev[slot] }))}
                aria-expanded={isExpanded}
                className={`flex w-full items-center justify-between rounded-lg py-2.5 text-left ${FOCUS_RING}`}
              >
                <h2 className="text-sm font-medium text-neutral-700">
                  {SLOT_LABELS[slot]} <span className="text-neutral-600">({entries.length})</span>
                </h2>
                <span className="text-neutral-600" aria-hidden>
                  {isExpanded ? '−' : '+'}
                </span>
              </button>
              {isExpanded && (
                <div className="flex flex-col gap-2">
                  {entries.map((entry) => (
                    <PlanEntryCard key={entry.id} entry={entry} onChanged={load} showSlot={false} onRemoved={handleRemoved} />
                  ))}
                  {removed.map((r) => (
                    <RemovedGhost key={`${r.recipeId}-${r.slot}-${r.assignedDate}`} removed={r} onUndo={undoRemove} />
                  ))}
                </div>
              )}
            </div>
          )
        })}
        {plan.entries.length === 0 && removedUndo.length === 0 && (
          <p className="rounded-xl border border-dashed border-neutral-300 p-5 text-center text-sm text-neutral-500">
            Nothing planned yet.{' '}
            <Link to="/pick" className="text-accent-600 hover:underline">
              Pick this week's meals
            </Link>{' '}
            to get started.
          </p>
        )}
      </section>

      {/* Freezer & fridge moved down below the week's picked meals per
          direct user feedback (see comments above): the plan is what needs
          to be referenceable without scrolling, not this. */}
      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-neutral-700">Freezer &amp; fridge</h2>
        <FreezerStrip items={plan.freezer} />
      </section>

      {quickAddOpen && (
        <QuickAdd
          onClose={() => setQuickAddOpen(false)}
          onAdded={() => {
            setQuickAddOpen(false)
            load()
          }}
        />
      )}
    </div>
  )
}
