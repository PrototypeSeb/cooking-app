import { useState } from 'react'
import { imageUrl, submitOp, type PlanEntry } from '../lib/api'
import { dayChipLabel } from '../lib/format'
import { Link } from '../router'

const SLOT_LABELS: Record<string, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', batch_prep: 'Batch prep' }
const WARNING_LABELS: Record<string, string> = { solo_lunch_only: 'Contains pork — usually a solo lunch dish' }

/**
 * A row in the §6.1 pool — used by both Home and Plan. Long-press isn't
 * implemented (no gesture library, and a tap target is more reliable on
 * a kitchen-counter phone anyway); the same actions are reachable through
 * an explicit "⋯" affordance instead.
 */
export function PlanEntryCard({ entry, onChanged, showSlot = false }: { entry: PlanEntry; onChanged: () => void; showSlot?: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  async function act(fn: () => Promise<boolean>) {
    setBusy(true)
    setMenuOpen(false)
    const ok = await fn()
    setBusy(false)
    if (ok) onChanged()
  }

  return (
    <div className={`relative flex items-center gap-3 rounded-lg border border-neutral-200 bg-neutral-0 p-2.5 ${busy ? 'opacity-60' : ''}`}>
      <Link to={`/recipes/${entry.recipeSlug}`} className="flex min-w-0 flex-1 items-center gap-3">
        <div className="h-12 w-12 shrink-0 overflow-hidden rounded-md bg-neutral-100">
          {entry.heroImageKey && <img src={imageUrl(entry.heroImageKey, 'thumb')} alt="" className="h-full w-full object-cover" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-neutral-800">{entry.recipeTitle}</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-neutral-500">
            <span
              className={`rounded-full px-1.5 py-0.5 font-medium ${
                entry.assignedDate ? 'bg-accent-100 text-accent-700' : 'bg-neutral-100 text-neutral-500'
              }`}
            >
              {dayChipLabel(entry.assignedDate)}
            </span>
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
          onClick={() => setMenuOpen((v) => !v)}
          className="flex h-8 w-8 items-center justify-center rounded-full text-neutral-400 hover:bg-neutral-100 hover:text-neutral-600"
        >
          ⋯
        </button>
        {menuOpen && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
            <div className="absolute top-9 right-0 z-20 flex w-44 flex-col overflow-hidden rounded-lg border border-neutral-200 bg-neutral-0 py-1 shadow-lg">
              {entry.status !== 'cooked' && (
                <button
                  type="button"
                  onClick={() => act(() => submitOp('plan.set_status', { entryId: entry.id, status: 'cooked' }))}
                  className="px-3 py-2 text-left text-sm text-neutral-700 hover:bg-neutral-50"
                >
                  Mark cooked
                </button>
              )}
              <button
                type="button"
                onClick={() => act(() => submitOp('plan.remove_entry', { entryId: entry.id }))}
                className="px-3 py-2 text-left text-sm text-red-600 hover:bg-neutral-50"
              >
                Remove from plan
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
