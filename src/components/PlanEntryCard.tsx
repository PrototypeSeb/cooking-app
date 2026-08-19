import { useState } from 'react'
import { submitOp, type PlanEntry, type Slot } from '../lib/api'
import { Link } from '../router'
import { IconCheck, IconClose } from './BlendIcons'
import { RecipeBlob } from './RecipePlaceholderArt'

/**
 * A row in the §6.1 pool, rebuilt for Blend (2026-08-18).
 *
 * WHAT LEFT, and why it isn't an oversight. Day assignment is gone from
 * the app entirely at the user's explicit direction — the pool is the
 * whole model now — so with it went this component's drag handle
 * (`useDraggable`, and with it the last client-side use of `@dnd-kit`),
 * its `weekDates` prop, its "Move to day…" submenu, and its day chip. The
 * `plan.move_entry` op still exists server-side and still works; nothing
 * in the client calls it. See docs/PROGRESS.md.
 *
 * WHAT STAYED, and why it isn't clutter. The canvas's pool row ends in a
 * single × (remove). Marking a meal cooked isn't drawn anywhere in the
 * canvas, but it is real and load-bearing: `plan.set_status` is what feeds
 * `times_cooked`, which the recommender's staleness signal scores against
 * (workers/api/src/pick/score.ts). Dropping the only control that writes
 * it would have quietly degraded guided pick a few weeks later, in a way
 * that would have been very hard to trace back to a redesign. So the row
 * carries two round controls rather than one — a cooked toggle and a
 * remove — and the cooked one is a toggle rather than a menu item because
 * that's what it is: a two-state fact about the meal, not a command.
 */

const SLOT_LABELS: Record<string, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', batch_prep: 'Batch prep' }
const WARNING_LABELS: Record<string, string> = { solo_lunch_only: 'Contains pork — usually a solo lunch dish' }

/** Enough to re-create the entry via `plan.add_entry` — the shape Undo
 * needs. Deliberately not the full `PlanEntry` (id/status/etc. are gone
 * the instant the row is actually deleted; a fresh add gets a new id).
 * `assignedDate` is still carried so an undo restores the entry exactly as
 * it was, including a date set before the redesign retired day assignment. */
export interface RemovedPlanEntry {
  recipeId: number
  slug: string
  title: string
  heroImageKey: string | null
  slot: Slot
  assignedDate: string | null
}

/** Removed-but-undoable entries render as a dashed "ghost" row in the same
 * section they were removed from — the parent (not `PlanEntryCard` itself,
 * which unmounts the instant its entry is gone) has to carry this so Undo
 * has somewhere to live. */
export function RemovedGhost({ removed, onUndo }: { removed: RemovedPlanEntry; onUndo: (removed: RemovedPlanEntry) => void }) {
  return (
    <li className="flex items-center justify-between gap-2 rounded-[22px] border border-dashed border-neutral-400 py-2.5 pr-2 pl-4 text-[13px] font-semibold text-neutral-700">
      <span className="min-w-0 truncate">Removed {removed.title}</span>
      <button
        type="button"
        onClick={() => onUndo(removed)}
        className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-neutral-0 px-3.5 text-xs font-bold text-accent-800"
      >
        Undo
      </button>
    </li>
  )
}

export function PlanEntryCard({
  entry,
  onChanged,
  onRemoved,
}: {
  entry: PlanEntry
  onChanged: () => void
  /** Called after a successful remove so the parent can offer Undo — the
   * row itself is about to unmount, so it can't hold that state itself. */
  onRemoved?: (removed: RemovedPlanEntry) => void
}) {
  const [busy, setBusy] = useState(false)
  const cooked = entry.status === 'cooked'

  async function toggleCooked() {
    setBusy(true)
    const ok = await submitOp('plan.set_status', { entryId: entry.id, status: cooked ? 'planned' : 'cooked' })
    setBusy(false)
    if (ok) onChanged()
  }

  async function handleRemove() {
    setBusy(true)
    const removed: RemovedPlanEntry = {
      recipeId: entry.recipeId,
      slug: entry.recipeSlug,
      title: entry.recipeTitle,
      heroImageKey: entry.heroImageKey,
      slot: entry.slot,
      assignedDate: entry.assignedDate,
    }
    const ok = await submitOp('plan.remove_entry', { entryId: entry.id })
    setBusy(false)
    if (ok) {
      onRemoved?.(removed)
      onChanged()
    }
  }

  const meta = [entry.cuisine, SLOT_LABELS[entry.slot], entry.cookTimeMinutes ? `${entry.cookTimeMinutes} min` : null]
    .filter(Boolean)
    .join(' · ')

  return (
    <li className={`flex items-center gap-2.5 rounded-[22px] bg-neutral-50 py-2 pr-2 pl-3 ${busy ? 'opacity-60' : ''}`}>
      <Link to={`/recipes/${entry.recipeSlug}`} className="flex min-w-0 flex-1 items-center gap-3">
        <RecipeBlob title={entry.recipeTitle} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={`text-[14.5px] leading-[1.3] font-bold text-pretty ${cooked ? 'text-neutral-600' : ''}`}>
            {entry.recipeTitle}
          </span>
          <span className="text-[11.5px] font-semibold text-neutral-600">{meta}</span>
          {entry.warnings.length > 0 && (
            <span className="text-[11.5px] font-semibold text-accent-800">
              ⚠ {entry.warnings.map((w) => WARNING_LABELS[w] ?? w).join('; ')}
            </span>
          )}
        </span>
      </Link>

      <button
        type="button"
        onClick={toggleCooked}
        aria-pressed={cooked}
        aria-label={cooked ? `Mark ${entry.recipeTitle} not cooked yet` : `Mark ${entry.recipeTitle} cooked`}
        // Selected state is never color-only: cooked also swaps the outline
        // for a fill and animates once, so it reads in grayscale and in
        // glare. sage-600 is a fill under a stroked glyph here (3.73:1,
        // over WCAG's 3:1 graphical floor); neutral-700 on neutral-0 for
        // the unselected outline measures 6.52:1.
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${
          cooked ? 'blend-pop bg-sage-600 text-white' : 'bg-neutral-0 text-neutral-700'
        }`}
      >
        <IconCheck size={17} />
      </button>
      <button
        type="button"
        onClick={handleRemove}
        aria-label={`Take ${entry.recipeTitle} out of the pool`}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-neutral-0 text-neutral-600"
      >
        <IconClose size={16} />
      </button>
    </li>
  )
}
