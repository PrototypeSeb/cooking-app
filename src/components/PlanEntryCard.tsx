import { useState } from 'react'
import { useDraggable } from '@dnd-kit/core'
import { imageUrl, submitOp, type PlanEntry, type Slot } from '../lib/api'
import { dayChipLabel } from '../lib/format'
import { Link } from '../router'
import { RecipePlaceholderArt } from './RecipePlaceholderArt'

const SLOT_LABELS: Record<string, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', batch_prep: 'Batch prep' }
const WARNING_LABELS: Record<string, string> = { solo_lunch_only: 'Contains pork — usually a solo lunch dish' }

/** Enough to re-create the entry via `plan.add_entry` — the shape Undo
 * needs. Deliberately not the full `PlanEntry` (id/status/etc. are gone
 * the instant the row is actually deleted; a fresh add gets a new id). */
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
 * has somewhere to live. Shared by both Plan and Home. */
export function RemovedGhost({ removed, onUndo }: { removed: RemovedPlanEntry; onUndo: (removed: RemovedPlanEntry) => void }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-neutral-300 bg-neutral-50 py-3 pr-1 pl-3 text-xs text-neutral-500">
      <span className="min-w-0 truncate">Removed {removed.title}</span>
      <button
        type="button"
        onClick={() => onUndo(removed)}
        className="shrink-0 rounded-full px-3 py-2 text-xs font-medium text-accent-600 hover:bg-accent-50 hover:text-accent-700"
      >
        Undo
      </button>
    </div>
  )
}

/**
 * A row in the §6.1 pool — used by both Home and Plan. Long-press isn't
 * implemented (no gesture library, and a tap target is more reliable on
 * a kitchen-counter phone anyway); the same actions are reachable through
 * an explicit "⋯" affordance instead.
 *
 * `weekDates` and `draggable` are both opt-in and only passed from the
 * redesigned Plan screen — Home renders the same card with neither, so its
 * behavior is unchanged. `onRemoved` is also opt-in: without it, Remove
 * behaves exactly as before (immediate, no undo offered).
 */
export function PlanEntryCard({
  entry,
  onChanged,
  showSlot = false,
  weekDates,
  draggable = false,
  onRemoved,
  showDayChip = true,
}: {
  entry: PlanEntry
  onChanged: () => void
  showSlot?: boolean
  /** Passing this enables a "Move to day…" menu item. */
  weekDates?: string[]
  /** Renders a drag handle wired to the surrounding DndContext (Plan only). */
  draggable?: boolean
  /** Called after a successful remove so the parent can offer Undo — the
   * row itself is about to unmount, so it can't hold that state itself. */
  onRemoved?: (removed: RemovedPlanEntry) => void
  /** Default true so Home (which groups by slot, not by assignment, and has
   * no section of its own already saying the day) is unchanged. Plan's own
   * DropSections pass false: whether a row sits in the "Unassigned" pool or
   * under a "Tue" day heading, the section label already says exactly what
   * the chip would repeat — see Plan.tsx's DropSection call sites. */
  showDayChip?: boolean
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [movePickerOpen, setMovePickerOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  // Rules of Hooks means this is always called; `disabled` is dnd-kit's own
  // documented way to make a draggable inert without conditionally calling
  // the hook. Safe to use outside a DndContext too (Home never wraps one) —
  // it just falls back to dnd-kit's default context and does nothing.
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `plan-entry-${entry.id}`,
    disabled: !draggable,
  })

  function closeMenus() {
    setMenuOpen(false)
    setMovePickerOpen(false)
  }

  async function act(fn: () => Promise<boolean>) {
    setBusy(true)
    closeMenus()
    const ok = await fn()
    setBusy(false)
    if (ok) onChanged()
  }

  async function handleRemove() {
    setBusy(true)
    closeMenus()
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

  const dragStyle = transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined

  return (
    <div
      ref={draggable ? setNodeRef : undefined}
      style={dragStyle}
      className={`relative flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-neutral-0 p-2.5 ${busy ? 'opacity-60' : ''} ${
        isDragging ? 'z-30 opacity-50 shadow-lg' : ''
      }`}
    >
      {draggable && (
        // touch-none: without it, a touch-drag here also scrolls the page
        // underneath it — dnd-kit needs the browser's own touch scrolling
        // out of the way on the handle itself.
        <button
          type="button"
          aria-label={`Drag to move ${entry.recipeTitle}`}
          // Height stays the full 44px (the surrounding row is 44px+ tall
          // and a drag affordance benefits from vertical reach); only the
          // width is trimmed — the complaint was horizontal crowding on a
          // one-column phone layout, not the target's height.
          // text-neutral-500, not -300: -300 on neutral-0 measures ~1.6:1;
          // -500 on neutral-0 measures ~3.7:1, clearing WCAG 1.4.11's 3:1
          // non-text-contrast floor for a graphical/icon control (the
          // aria-label, not this glyph, carries the accessible name).
          className="flex h-11 w-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-50 hover:text-neutral-700 active:cursor-grabbing"
          {...listeners}
          {...attributes}
        >
          <span aria-hidden className="text-xs leading-none">
            ⠿
          </span>
        </button>
      )}

      <Link to={`/recipes/${entry.recipeSlug}`} className="flex min-w-0 flex-1 items-center gap-3">
        <div className="h-12 w-12 shrink-0 overflow-hidden rounded-md bg-neutral-100">
          {entry.heroImageKey ? (
            <img src={imageUrl(entry.heroImageKey, 'thumb')} alt="" className="h-full w-full object-cover" />
          ) : (
            <RecipePlaceholderArt title={entry.recipeTitle} cuisine={null} compact />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-neutral-800">{entry.recipeTitle}</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-neutral-500">
            {showDayChip && (
              <span
                className={`rounded-full px-1.5 py-0.5 font-medium ${
                  // neutral-600, not -500: -500 on neutral-100 measures ~3.3:1,
                  // under WCAG AA's 4.5:1 — this is the exact signal telling a
                  // user a meal still needs a day, not decorative.
                  entry.assignedDate ? 'bg-accent-100 text-accent-700' : 'bg-neutral-100 text-neutral-600'
                }`}
              >
                {dayChipLabel(entry.assignedDate)}
              </span>
            )}
            {showSlot && <span>{SLOT_LABELS[entry.slot]}</span>}
            {entry.status === 'cooked' && <span className="text-accent-600">✓ cooked</span>}
          </div>
          {entry.warnings.length > 0 && (
            <p className="mt-0.5 text-xs text-amber-700">⚠ {entry.warnings.map((w) => WARNING_LABELS[w] ?? w).join('; ')}</p>
          )}
        </div>
      </Link>

      <div className="relative shrink-0">
        <button
          type="button"
          aria-label="More actions"
          onClick={() => (menuOpen ? closeMenus() : setMenuOpen(true))}
          className="flex h-11 w-11 items-center justify-center rounded-full text-neutral-400 hover:bg-neutral-100 hover:text-neutral-600"
        >
          ⋯
        </button>

        {menuOpen && !movePickerOpen && (
          <>
            <div className="fixed inset-0 z-10" onClick={closeMenus} />
            <div className="absolute top-11 right-0 z-20 flex w-48 flex-col overflow-hidden rounded-lg border border-neutral-200 bg-neutral-0 py-1 shadow-lg">
              {entry.status !== 'cooked' && (
                <button
                  type="button"
                  onClick={() => act(() => submitOp('plan.set_status', { entryId: entry.id, status: 'cooked' }))}
                  className="px-3 py-3 text-left text-sm text-neutral-700 hover:bg-neutral-50"
                >
                  Mark cooked
                </button>
              )}
              {weekDates && (
                <button
                  type="button"
                  onClick={() => setMovePickerOpen(true)}
                  className="px-3 py-3 text-left text-sm text-neutral-700 hover:bg-neutral-50"
                >
                  Move to day…
                </button>
              )}
              <button type="button" onClick={handleRemove} className="px-3 py-3 text-left text-sm text-red-600 hover:bg-neutral-50">
                Remove from plan
              </button>
            </div>
          </>
        )}

        {/* The tap/keyboard-accessible twin of drag-and-drop — everything
            reachable by dragging is reachable here too, sized properly
            (unlike the old always-visible 8-chip row this replaces). */}
        {menuOpen && movePickerOpen && weekDates && (
          <>
            <div className="fixed inset-0 z-10" onClick={closeMenus} />
            <div className="absolute top-11 right-0 z-20 flex max-h-72 w-44 flex-col overflow-y-auto rounded-lg border border-neutral-200 bg-neutral-0 py-1 shadow-lg">
              <button
                type="button"
                onClick={() => act(() => submitOp('plan.move_entry', { entryId: entry.id, assignedDate: null }))}
                className={`px-3 py-3 text-left text-sm hover:bg-neutral-50 ${
                  entry.assignedDate === null ? 'font-medium text-accent-600' : 'text-neutral-700'
                }`}
              >
                Unassigned
              </button>
              {weekDates.map((d) => (
                <button
                  type="button"
                  key={d}
                  onClick={() => act(() => submitOp('plan.move_entry', { entryId: entry.id, assignedDate: d }))}
                  className={`px-3 py-3 text-left text-sm hover:bg-neutral-50 ${
                    entry.assignedDate === d ? 'font-medium text-accent-600' : 'text-neutral-700'
                  }`}
                >
                  {dayChipLabel(d)}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
