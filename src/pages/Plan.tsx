import { useCallback, useEffect, useMemo, useState } from 'react'
import { DndContext, KeyboardSensor, PointerSensor, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { fetchPlan, submitOp, UnauthorizedError, type Plan as PlanType, type PlanEntry, type Slot } from '../lib/api'
import { getCachedPlan, subscribeCacheChanged } from '../lib/offline/cache'
import { currentWeekDates, dayChipLabel, isToday } from '../lib/format'
import { RecipePickerSheet } from '../components/RecipePickerSheet'
import { PlanEntryCard, RemovedGhost, type RemovedPlanEntry } from '../components/PlanEntryCard'
import { SkeletonBlock, SkeletonRow, SkeletonText } from '../components/Skeleton'

const SLOTS: Array<{ value: Slot; label: string }> = [
  { value: 'breakfast', label: 'Breakfast' },
  { value: 'lunch', label: 'Lunch' },
  { value: 'dinner', label: 'Dinner' },
  { value: 'batch_prep', label: 'Batch prep' },
]

/** dnd-kit droppable id for the unassigned pool — a real date string never
 * collides with this, so `over.id === POOL_ID` is an unambiguous test. */
const POOL_ID = 'pool'

function DropSection({
  id,
  label,
  highlight,
  entries,
  removed,
  weekDates,
  onChanged,
  onRemoved,
  onUndo,
}: {
  id: string
  label: string
  highlight: boolean
  entries: PlanEntry[]
  removed: RemovedPlanEntry[]
  weekDates: string[]
  onChanged: () => void
  onRemoved: (removed: RemovedPlanEntry) => void
  onUndo: (removed: RemovedPlanEntry) => void
}) {
  const { setNodeRef, isOver } = useDroppable({ id })
  const empty = entries.length === 0 && removed.length === 0

  return (
    <div
      ref={setNodeRef}
      // A shorter minimum on phone (single-column stack, full width already
      // makes a fine drop target) than on the sm:+ grid, where a column is
      // narrow and benefits from more vertical room to actually hit while
      // dragging. Otherwise 7 always-rendered day boxes — several typically
      // empty on any given week — eat real scroll budget on the one
      // viewport this redesign most needed to shorten.
      className={`flex min-h-14 flex-col gap-1.5 rounded-xl border p-2 transition-colors sm:min-h-24 ${
        highlight ? 'border-accent-300 bg-accent-50/40' : 'border-neutral-200 bg-neutral-50/60'
      } ${isOver ? 'ring-2 ring-accent-400' : ''}`}
    >
      <span className={`px-1 text-xs font-medium ${highlight ? 'text-accent-700' : 'text-neutral-500'}`}>{label}</span>
      <div className="flex flex-col gap-1.5">
        {entries.map((entry) => (
          <PlanEntryCard
            key={entry.id}
            entry={entry}
            onChanged={onChanged}
            showSlot
            draggable
            weekDates={weekDates}
            onRemoved={onRemoved}
            // Every DropSection here — the pool and each of the 7 day
            // columns — already labels itself with exactly what the day
            // chip would repeat ("Unassigned", "Tue", …), so the chip is
            // dropped for all of them. The "✓ cooked" marker and slot
            // label are independent flags inside PlanEntryCard and keep
            // rendering unchanged.
            showDayChip={false}
          />
        ))}
        {removed.map((r) => (
          <RemovedGhost key={`${r.recipeId}-${r.slot}-${r.assignedDate}`} removed={r} onUndo={onUndo} />
        ))}
        {empty && <p className="px-1 py-1 text-xs text-neutral-400">Nothing here yet.</p>}
      </div>
    </div>
  )
}

export function Plan({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [plan, setPlan] = useState<PlanType | undefined>(undefined)
  const [error, setError] = useState(false)
  const [pickerSlot, setPickerSlot] = useState<Slot | null>(null)
  // Deliberately not per-entry local state (PlanEntryCard.tsx's own
  // comment explains why: the row that triggers a remove is the row about
  // to unmount). Cleared implicitly on unmount — Undo is available for the
  // rest of this visit to Plan, matching Grocery's no-expiry convention,
  // but doesn't try to survive a full reload.
  const [removedUndo, setRemovedUndo] = useState<RemovedPlanEntry[]>([])
  const weekDates = useMemo(() => currentWeekDates(), [])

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

  // distance: 8 — short enough to feel immediate, long enough that tapping
  // a card's Link/menu (PlanEntryCard's own concern) never gets mistaken
  // for a drag start. KeyboardSensor is a real but secondary path here:
  // the "Move to day…" menu on every card is the actual accessibility
  // guarantee (identical outcome, no distance-guessing required); this is
  // included because dnd-kit recommends it regardless, not because it's
  // been tuned as the primary keyboard flow.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }), useSensor(KeyboardSensor))

  function handleDragEnd(event: DragEndEvent) {
    if (!plan) return
    const { active, over } = event
    if (!over) return
    const entryId = Number(String(active.id).replace('plan-entry-', ''))
    const entry = plan.entries.find((e) => e.id === entryId)
    if (!entry) return
    const targetDate = over.id === POOL_ID ? null : String(over.id)
    if (entry.assignedDate === targetDate) return // dropped back where it started
    submitOp('plan.move_entry', { entryId, assignedDate: targetDate }).then((ok) => {
      if (ok) load()
    })
  }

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
    // §8.4a: fetchPlan is cache-first now (api.ts) — this is the genuine
    // cold-start case. Shaped like the pool + week-grid layout rather than
    // a spinner (Addendum 2: a barely-visible "Loading…" read as "broken").
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 pt-4 pb-24 sm:px-6" aria-busy="true" aria-label="Loading your plan">
        <SkeletonText className="h-6 w-24" />
        <div className="flex flex-col gap-1.5">
          <SkeletonRow />
          <SkeletonRow />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-7">
          {Array.from({ length: 7 }, (_, i) => (
            <SkeletonBlock key={i} className="h-24" />
          ))}
        </div>
      </div>
    )
  }

  const unassigned = plan.entries.filter((e) => e.assignedDate === null)
  const byDate = new Map<string, PlanEntry[]>(weekDates.map((d) => [d, []]))
  for (const entry of plan.entries) {
    if (entry.assignedDate && byDate.has(entry.assignedDate)) byDate.get(entry.assignedDate)!.push(entry)
  }

  const removedInPool = removedUndo.filter((r) => r.assignedDate === null)
  const removedByDate = new Map<string, RemovedPlanEntry[]>(weekDates.map((d) => [d, []]))
  for (const r of removedUndo) {
    if (r.assignedDate && removedByDate.has(r.assignedDate)) removedByDate.get(r.assignedDate)!.push(r)
  }

  return (
    <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 pt-4 pb-24 sm:px-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-medium text-neutral-800">Plan</h1>
            <p className="text-sm text-neutral-500">Week of {plan.startDate}</p>
          </div>
          <div className="flex flex-wrap justify-end gap-1.5">
            {SLOTS.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                onClick={() => setPickerSlot(value)}
                className="rounded-full border border-neutral-200 px-3 py-3.5 text-xs font-medium text-accent-600 hover:bg-accent-50"
              >
                + {label}
              </button>
            ))}
          </div>
        </div>

        {/* The unassigned pool — everything not yet on a day, all in one
            place, drag (or "Move to day…") to assign. Replaces the old
            layout's per-slot sections, each entry carrying its own
            8-button day-chip row — the whole week used to need ~1900px of
            scroll to review; this and the grid below fit in a fraction of
            that. */}
        <DropSection
          id={POOL_ID}
          label={`Unassigned${unassigned.length > 0 ? ` (${unassigned.length})` : ''}`}
          highlight={false}
          entries={unassigned}
          removed={removedInPool}
          weekDates={weekDates}
          onChanged={load}
          onRemoved={handleRemoved}
          onUndo={undoRemove}
        />

        {/* Week grid — a real day-of-week layout at `sm:`+ (the desktop/
            iPad Saturday-ritual surface PRD §7.3 names), one stacked
            column per day on phone. */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-7">
          {weekDates.map((date) => (
            <DropSection
              key={date}
              id={date}
              label={isToday(date) ? `${dayChipLabel(date)} · today` : dayChipLabel(date)}
              highlight={isToday(date)}
              entries={byDate.get(date) ?? []}
              removed={removedByDate.get(date) ?? []}
              weekDates={weekDates}
              onChanged={load}
              onRemoved={handleRemoved}
              onUndo={undoRemove}
            />
          ))}
        </div>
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
    </DndContext>
  )
}
