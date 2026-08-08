import { dayChipLabel, formatAmount } from '../lib/format'
import { Link } from '../router'
import type { GroceryItem } from '../lib/api'

/**
 * §6.5.1 — "why is this item on the list." Scoped to the CURRENT plan
 * only (`grocery_item_sources`), which is the direct fix for the Notion
 * failure this section names: a relation showing every recipe in the
 * 193-recipe library that ever used an ingredient, with no way to tell a
 * one-off Tuesday need from a hypothetical one.
 *
 * The substitutes hint is rendered only when the ingredient actually
 * carries one — `substitutes[]` is empty for all 389 ingredients today
 * (R12); this block starts lighting up on its own as §6.5.2's
 * skip-substituting action logs real swaps, with no further UI work.
 *
 * §6.9 follow-up: the "About X" row at the bottom opens the ingredient
 * detail popup (IngredientDetailModal) — natural reading order is *why is
 * this here* (this sheet) then *what is this* (that modal). Only rendered
 * when the item resolved to a real master row (`ingredientId`) — a manual
 * or unmatched line has nothing to open.
 */
export function WhySheet({ item, onClose, onShowIngredient }: { item: GroceryItem; onClose: () => void; onShowIngredient?: () => void }) {
  return (
    <div className="fixed inset-0 z-30 flex flex-col justify-end bg-neutral-900/40 sm:items-center sm:justify-center" onClick={onClose}>
      <div
        className="flex max-h-[75svh] w-full flex-col rounded-t-2xl bg-neutral-0 sm:max-w-md sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-neutral-200 p-4">
          <h2 className="text-sm font-medium text-neutral-700">
            {item.name}
            {item.amountTotal !== null && (
              <span className="ml-2 font-normal text-neutral-500">
                {formatAmount(item.amountTotal)}
                {item.unit ? ` ${item.unit}` : ''}
              </span>
            )}
          </h2>
          <button type="button" onClick={onClose} className="text-sm text-neutral-500 hover:text-neutral-700">
            Close
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4">
          {item.source === 'staple' && (
            <p className="text-sm text-neutral-500">
              A staple you're usually stocked on — not tied to anything planned this week.
            </p>
          )}
          {item.source === 'manual' && <p className="text-sm text-neutral-500">Added manually.</p>}
          {item.sources.length > 0 && (
            <ul className="flex flex-col divide-y divide-neutral-100">
              {item.sources.map((s) => (
                <li key={`${s.recipeId}-${s.assignedDate}`} className="flex items-center justify-between gap-3 py-2.5">
                  <Link to={`/recipes/${s.recipeSlug}`} onClick={onClose} className="min-w-0 flex-1 truncate text-sm text-accent-700 hover:underline">
                    {s.recipeTitle}
                  </Link>
                  <span className="shrink-0 text-xs text-neutral-500">
                    {s.amount !== null ? `${formatAmount(s.amount)}${s.unit ? ` ${s.unit}` : ''}` : ''}
                  </span>
                  <span className="shrink-0 rounded-full bg-neutral-100 px-1.5 py-0.5 text-xs font-medium text-neutral-500">
                    {dayChipLabel(s.assignedDate)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {item.source !== 'staple' && item.source !== 'manual' && item.sources.length === 0 && (
            <p className="text-sm text-neutral-400">No planned recipes to show.</p>
          )}
        </div>
        {onShowIngredient && (
          <div className="border-t border-neutral-100 p-4 pt-3">
            <button type="button" onClick={onShowIngredient} className="text-sm font-medium text-accent-600 hover:underline">
              About {item.name}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
