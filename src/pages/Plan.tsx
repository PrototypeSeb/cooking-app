import { useCallback, useEffect, useState } from 'react'
import {
  fetchPlan,
  rebuildGroceryList as rebuildGroceryListApi,
  submitOp,
  UnauthorizedError,
  type Plan as PlanType,
  type PlanEntry,
  type Slot,
} from '../lib/api'
import { getCachedPlan, subscribeCacheChanged } from '../lib/offline/cache'
import { navigate } from '../router'
import { IconPlus, IconRefresh } from '../components/BlendIcons'
import { PlanEntryCard, RemovedGhost, type RemovedPlanEntry } from '../components/PlanEntryCard'
import { RecipePickerSheet } from '../components/RecipePickerSheet'
import { SkeletonBlock, SkeletonText } from '../components/Skeleton'
import { Toast, useToast } from '../components/Toast'

/**
 * "This week's pool" — the screen formerly called Plan, rebuilt for Blend
 * (2026-08-18).
 *
 * THE CHANGE, stated plainly because it contradicts a shipped spec: the
 * seven-day drag-and-drop week grid is gone, along with day assignment as
 * a user-facing idea. PRD §6.5 F6 ("Week view — drag and drop recipes onto
 * days") is retired by direct user decision this session. What's left is
 * the pool the PRD always said was the real model — §6.1's own words, "a
 * *list*, not a calendar... the whole pool is visible at once so a meal can
 * be cooked out of order without re-planning" — grouped by meal type.
 *
 * Concretely retired: the `DndContext`/`useDroppable` grid, the
 * `plan.move_entry` call path (the op still exists server-side and still
 * works; nothing calls it), day chips, and `currentWeekDates` on this
 * screen. `@dnd-kit/core` is now an unused dependency — left in
 * package.json rather than removed as a side effect of a design change,
 * since removing a dependency is the user's call to make.
 *
 * The two footer actions come straight from the canvas and are the two
 * things you actually do after reviewing a pool: get more meals into it,
 * or push it through to a shopping list. "Rebuild list" is the same
 * convergent server-side rebuild the Grocery screen has always exposed —
 * moved here as well because "I changed the pool, now make the list match"
 * is the moment you want it, and that moment happens on this screen.
 */

const SLOT_ORDER: Slot[] = ['dinner', 'lunch', 'breakfast', 'batch_prep']
const SLOT_SECTION_LABELS: Record<Slot, string> = {
  dinner: 'Dinners',
  lunch: 'Lunches',
  breakfast: 'Breakfasts',
  batch_prep: 'Batch prep',
}
const SLOT_ADD_LABELS: Record<Slot, string> = {
  dinner: 'Dinner',
  lunch: 'Lunch',
  breakfast: 'Breakfast',
  batch_prep: 'Batch prep',
}

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2 focus-visible:ring-offset-neutral-50'

export function Plan({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [plan, setPlan] = useState<PlanType | undefined>(undefined)
  const [error, setError] = useState(false)
  const [pickerSlot, setPickerSlot] = useState<Slot | null>(null)
  const [rebuilding, setRebuilding] = useState(false)
  // Deliberately not per-entry local state (PlanEntryCard.tsx's own comment
  // explains why: the row that triggers a remove is the row about to
  // unmount). Cleared implicitly on unmount — Undo is available for the
  // rest of this visit, matching Grocery's no-expiry convention, but
  // doesn't try to survive a full reload.
  const [removedUndo, setRemovedUndo] = useState<RemovedPlanEntry[]>([])
  const { message, flash } = useToast()

  const load = useCallback(() => {
    setError(false)
    fetchPlan()
      .then(setPlan)
      .catch((err) => {
        if (err instanceof UnauthorizedError) onUnauthorized()
        else setError(true)
      })
  }, [onUnauthorized])

  useEffect(() => {
    load()
    // See Home.tsx's identical subscription for why — a background
    // reconcile or another screen's write can correct the cache after this
    // page's own `load()` already rendered stale data. Reads the cache
    // directly (not `load()` again) to avoid re-triggering its own
    // write-through in a loop.
    return subscribeCacheChanged(async (key) => {
      if (key !== 'plan') return
      const cached = await getCachedPlan()
      if (cached) setPlan(cached)
    })
  }, [load])

  function handleRemoved(removed: RemovedPlanEntry) {
    setRemovedUndo((prev) => [...prev, removed])
    flash(`Took ${removed.title} out of the pool`)
  }

  async function undoRemove(removed: RemovedPlanEntry) {
    setRemovedUndo((prev) => prev.filter((r) => r !== removed))
    const ok = await submitOp('plan.add_entry', { recipeId: removed.recipeId, slot: removed.slot, assignedDate: removed.assignedDate })
    if (ok) load()
  }

  async function handleRebuild() {
    setRebuilding(true)
    try {
      await rebuildGroceryListApi()
      flash('Grocery list rebuilt from the pool')
      navigate('/grocery')
    } catch (err) {
      if (err instanceof UnauthorizedError) onUnauthorized()
      // The rebuild is convergent server-side (see Grocery.tsx's fuller
      // handling of the same call): a retry finishes it rather than
      // duplicating anything, which is the useful thing to say and also
      // the true one.
      else flash("The rebuild didn't finish — try again from the grocery list")
    }
    setRebuilding(false)
  }

  if (error) {
    return (
      <div className="flex flex-col items-center gap-4 p-8 text-center">
        <p className="text-sm font-semibold text-neutral-700">Couldn't load your pool.</p>
        <button type="button" onClick={load} className={`rounded-full bg-neutral-200 px-5 py-3 text-sm font-bold text-neutral-800 ${FOCUS_RING}`}>
          Reload
        </button>
      </div>
    )
  }

  if (plan === undefined) {
    // §8.4a: fetchPlan is cache-first now (api.ts) — this is the genuine
    // cold-start case. Shaped like the real sections rather than a spinner
    // (Addendum 2: a barely-visible "Loading…" read as "broken").
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3.5 px-3.5 pt-1.5 pb-28 sm:px-6" aria-busy="true" aria-label="Loading your pool">
        <SkeletonText className="h-8 w-52" />
        <SkeletonBlock className="h-44 w-full" />
        <SkeletonBlock className="h-32 w-full" />
      </div>
    )
  }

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

  const total = plan.entries.length
  const summary =
    total === 0 ? 'Nothing in the pool yet' : `${total} meal${total === 1 ? '' : 's'} ready to cook · cook them in any order`

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3.5 px-3.5 pt-1.5 pb-28 sm:px-6">
      <div>
        <h1 className="text-[27px] leading-[1.05]">This week's pool</h1>
        <p className="mt-1 text-[13px] font-semibold text-neutral-700">{summary}</p>
      </div>

      {/* One "+ <slot>" control per meal type. These were a tight row of
          four pills before Blend; at 44px tall in a wrapping row they're
          real targets, and the label says exactly which section the picker
          will drop the recipe into. */}
      <div className="flex flex-wrap gap-2">
        {SLOT_ORDER.map((slot) => (
          <button
            key={slot}
            type="button"
            onClick={() => setPickerSlot(slot)}
            className={`flex min-h-11 items-center gap-1.5 rounded-full bg-neutral-0 px-3.5 text-[12.5px] font-bold text-accent-800 shadow-sm shadow-neutral-900/8 ${FOCUS_RING}`}
          >
            <IconPlus size={14} strokeWidth={3.4} />
            {SLOT_ADD_LABELS[slot]}
          </button>
        ))}
      </div>

      {SLOT_ORDER.map((slot) => {
        const entries = bySlot.get(slot) ?? []
        const removed = removedBySlot.get(slot) ?? []
        if (entries.length === 0 && removed.length === 0) return null
        return (
          <section key={slot} className="flex flex-col gap-2.5 rounded-[30px] bg-neutral-0 px-3 pt-3.5 pb-3 shadow-sm shadow-neutral-900/8">
            <div className="flex items-center justify-between gap-2 px-1">
              <h2 className="text-[19px]">{SLOT_SECTION_LABELS[slot]}</h2>
              <span className="text-xs font-bold text-neutral-600">
                {entries.length} in the pool
              </span>
            </div>
            <ul className="flex flex-col gap-2">
              {entries.map((entry) => (
                <PlanEntryCard key={entry.id} entry={entry} onChanged={load} onRemoved={handleRemoved} />
              ))}
              {removed.map((r) => (
                <RemovedGhost key={`${r.recipeId}-${r.slot}`} removed={r} onUndo={undoRemove} />
              ))}
            </ul>
          </section>
        )
      })}

      {total === 0 && removedUndo.length === 0 && (
        <p className="rounded-[30px] bg-neutral-0 p-6 text-center text-[13px] font-semibold text-neutral-700 shadow-sm shadow-neutral-900/8">
          Nothing in the pool yet. "Add more" below walks you through a week's worth.
        </p>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => navigate('/pick')}
          className={`font-display flex flex-1 items-center justify-center gap-2 rounded-full bg-neutral-200 px-4 py-3.5 text-[15px] text-neutral-900 ${FOCUS_RING}`}
        >
          Add more
          <IconPlus size={17} />
        </button>
        <button
          type="button"
          onClick={handleRebuild}
          disabled={rebuilding}
          className={`font-display flex flex-1 items-center justify-center gap-2 rounded-full bg-accent-700 px-4 py-3.5 text-[15px] text-white disabled:opacity-50 ${FOCUS_RING}`}
        >
          {rebuilding ? 'Rebuilding…' : 'Rebuild list'}
          <IconRefresh size={17} />
        </button>
      </div>

      {pickerSlot && (
        <RecipePickerSheet
          slot={pickerSlot}
          onClose={() => setPickerSlot(null)}
          onPicked={() => {
            setPickerSlot(null)
            load()
          }}
        />
      )}
      <Toast message={message} />
    </div>
  )
}
