import { useCallback, useEffect, useState } from 'react'
import { fetchPlan, imageUrl, submitOp, UnauthorizedError, type Plan as PlanType, type PlanEntry, type Slot } from '../lib/api'
import { getCachedPlan, subscribeCacheChanged } from '../lib/offline/cache'
import { currentWeekDates, dayChipLabel } from '../lib/format'
import { Link } from '../router'
import { RecipePickerSheet } from '../components/RecipePickerSheet'
import { SkeletonRow, SkeletonText } from '../components/Skeleton'

const SLOTS: Array<{ value: Slot; label: string }> = [
  { value: 'breakfast', label: 'Breakfast' },
  { value: 'lunch', label: 'Lunch' },
  { value: 'dinner', label: 'Dinner' },
  { value: 'batch_prep', label: 'Batch prep' },
]

const WARNING_LABELS: Record<string, string> = { solo_lunch_only: 'Pork — usually a solo lunch dish, not a shared dinner' }

/**
 * §6.7 — week view across all four slots. Tap-to-assign is the primary
 * interaction on every breakpoint this pass (not just phone): real
 * HTML5 drag-and-drop at `lg`+ was the first thing flagged as cuttable if
 * the session ran long (see docs/PROGRESS.md), and it did. A day-chip row
 * per entry is the whole interaction — tap a day to assign, tap the same
 * day again to unassign back into the pool.
 */
function EntryRow({ entry, weekDates, onChanged }: { entry: PlanEntry; weekDates: string[]; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)

  async function setDay(day: string | null) {
    setBusy(true)
    const ok = await submitOp('plan.move_entry', { entryId: entry.id, assignedDate: day })
    setBusy(false)
    if (ok) onChanged()
  }

  async function remove() {
    setBusy(true)
    const ok = await submitOp('plan.remove_entry', { entryId: entry.id })
    setBusy(false)
    if (ok) onChanged()
  }

  return (
    <div className={`flex flex-col gap-2 rounded-lg border border-neutral-200 bg-neutral-0 p-2.5 ${busy ? 'opacity-60' : ''}`}>
      <div className="flex items-center gap-3">
        <Link to={`/recipes/${entry.recipeSlug}`} className="flex min-w-0 flex-1 items-center gap-3">
          <div className="h-10 w-10 shrink-0 overflow-hidden rounded-md bg-neutral-100">
            {entry.heroImageKey && <img src={imageUrl(entry.heroImageKey, 'thumb')} alt="" className="h-full w-full object-cover" />}
          </div>
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-neutral-800">{entry.recipeTitle}</span>
        </Link>
        <button type="button" onClick={remove} aria-label="Remove from plan" className="shrink-0 text-neutral-400 hover:text-red-600">
          ✕
        </button>
      </div>
      {entry.warnings.length > 0 && (
        <p className="text-xs text-amber-700">⚠ {entry.warnings.map((w) => WARNING_LABELS[w] ?? w).join('; ')}</p>
      )}
      <div className="flex flex-wrap gap-1">
        <button
          type="button"
          onClick={() => setDay(null)}
          className={`rounded-full px-2 py-1 text-xs font-medium ${
            entry.assignedDate === null ? 'bg-accent-600 text-white' : 'bg-neutral-100 text-neutral-500 hover:bg-neutral-200'
          }`}
        >
          Unassigned
        </button>
        {weekDates.map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => setDay(entry.assignedDate === d ? null : d)}
            className={`rounded-full px-2 py-1 text-xs font-medium ${
              entry.assignedDate === d ? 'bg-accent-600 text-white' : 'bg-neutral-100 text-neutral-500 hover:bg-neutral-200'
            }`}
          >
            {dayChipLabel(d)}
          </button>
        ))}
      </div>
    </div>
  )
}

export function Plan({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [plan, setPlan] = useState<PlanType | undefined>(undefined)
  const [error, setError] = useState(false)
  const [pickerSlot, setPickerSlot] = useState<Slot | null>(null)
  const weekDates = currentWeekDates()

  const load = useCallback(() => {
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

  if (error) {
    return <p className="p-6 text-center text-sm text-neutral-500">Couldn't load your plan. Check your connection and reload.</p>
  }
  if (plan === undefined) {
    // §8.4a: fetchPlan is cache-first now (api.ts) — this is the genuine
    // cold-start case. Shaped like the day-chip + slot layout rather than a
    // spinner (Addendum 2: a barely-visible "Loading…" read as "broken").
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 pt-4 pb-24 sm:px-6" aria-busy="true" aria-label="Loading your plan">
        <SkeletonText className="h-6 w-24" />
        {[0, 1, 2].map((slot) => (
          <div key={slot} className="flex flex-col gap-1">
            <SkeletonText className="h-4 w-32" />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        ))}
      </div>
    )
  }

  const bySlot = new Map<Slot, PlanEntry[]>()
  for (const entry of plan.entries) {
    if (!bySlot.has(entry.slot)) bySlot.set(entry.slot, [])
    bySlot.get(entry.slot)!.push(entry)
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pt-4 pb-24 sm:px-6">
      <div>
        <h1 className="text-xl font-medium text-neutral-800">Plan</h1>
        <p className="text-sm text-neutral-500">Week of {plan.startDate}</p>
      </div>

      {SLOTS.map(({ value: slot, label }) => (
        <section key={slot} className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-neutral-700">{label}</h2>
            <button type="button" onClick={() => setPickerSlot(slot)} className="text-sm font-medium text-accent-600 hover:underline">
              + Add
            </button>
          </div>
          <div className="flex flex-col gap-2">
            {(bySlot.get(slot) ?? []).map((entry) => (
              <EntryRow key={entry.id} entry={entry} weekDates={weekDates} onChanged={load} />
            ))}
            {(bySlot.get(slot) ?? []).length === 0 && <p className="text-sm text-neutral-400">Nothing here yet.</p>}
          </div>
        </section>
      ))}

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
    </div>
  )
}
