import { Link } from '../router'
import type { NutritionGap, RecipeNutrition } from '../lib/api'
import { IconClose } from './BlendIcons'

export interface NutritionGapsSheetProps {
  recipeTitle: string
  recipeSlug: string
  nutrition: RecipeNutrition
  components?: Array<{ slug: string; title: string }>
  onClose: () => void
}

function getGapAction(
  gap: NutritionGap,
  recipeSlug: string,
): { label: string; actionText: string; href: string } {
  switch (gap.reason) {
    case 'no_amount':
      return {
        label: 'Amount not specified',
        actionText: 'Add amount',
        href: `/recipes/${recipeSlug}/edit`,
      }
    case 'no_nutrition':
      return {
        label: 'Missing nutrition data',
        actionText: 'Add nutrition',
        href: gap.ingredientId ? `/ingredients/${gap.ingredientId}/edit` : '/cleanup',
      }
    case 'no_weight_for_unit':
      return {
        label: 'Missing unit weight',
        actionText: 'Add unit weight',
        href: gap.ingredientId ? `/ingredients/${gap.ingredientId}/edit` : '/cleanup',
      }
    case 'unlinked':
      return {
        label: 'Not linked to master ingredient',
        actionText: 'Link ingredient',
        href: '/cleanup',
      }
    case 'unparsed_unit':
      return {
        label: 'Unrecognized unit',
        actionText: 'Edit recipe',
        href: `/recipes/${recipeSlug}/edit`,
      }
  }
}

/**
 * Bottom sheet displaying recipe nutrition coverage status, missing data gaps,
 * and component exclusion notes (PRD §6.13, §3.4.2–§3.4.4, D-36).
 *
 * Principle 5 ("Never a dead end"): every missing data gap offers a direct action
 * link to the editor where that gap can be resolved.
 */
export function NutritionGapsSheet({
  recipeTitle,
  recipeSlug,
  nutrition,
  components,
  onClose,
}: NutritionGapsSheetProps) {
  const { coverage } = nutrition
  const hasGaps = coverage.gaps.length > 0
  const hasComponents = coverage.excludedComponents.length > 0

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Nutrition data and gaps"
      className="fixed inset-0 z-50 flex flex-col justify-end bg-neutral-900/50 backdrop-blur-xs sm:items-center sm:justify-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="relative flex max-h-[85vh] w-full max-w-lg flex-col rounded-t-3xl bg-neutral-0 p-5 shadow-2xl sm:rounded-3xl sm:border sm:border-neutral-200">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-neutral-100 pb-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-neutral-900">Nutrition Coverage</h2>
            <p className="truncate text-xs text-neutral-500">{recipeTitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100"
          >
            <IconClose />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="mt-3 flex-1 overflow-y-auto pr-1 text-sm">
          {/* Status badge & explanation */}
          {coverage.status === 'complete' && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 text-emerald-950">
              <div className="flex items-center gap-2">
                <span className="inline-flex rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-semibold text-white">
                  100% complete
                </span>
                <span className="text-xs font-medium">All ingredients accounted for</span>
              </div>
              <p className="mt-1.5 text-xs text-emerald-800">
                All {coverage.eligible} non-optional ingredients have verified amounts, unit weights, and USDA FoodData Central nutrition data.
              </p>
            </div>
          )}

          {coverage.status === 'partial' && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 text-amber-950">
              <div className="flex items-center gap-2">
                <span className="inline-flex rounded-full bg-amber-600 px-2 py-0.5 text-xs font-semibold text-white">
                  Partial data
                </span>
                <span className="text-xs font-medium">
                  {coverage.counted} of {coverage.eligible} ingredients counted
                </span>
              </div>
              <p className="mt-1.5 text-xs text-amber-800">
                Total and per-serving macros are approximate (indicated by ≈) because some ingredients are missing amounts, nutrition data, or unit weights.
              </p>
            </div>
          )}

          {coverage.status === 'insufficient' && (
            <div className="rounded-xl border border-neutral-200 bg-neutral-100/80 p-3.5 text-neutral-900">
              <div className="flex items-center gap-2">
                <span className="inline-flex rounded-full bg-neutral-600 px-2 py-0.5 text-xs font-semibold text-white">
                  Not enough data yet
                </span>
                <span className="text-xs font-medium">
                  {coverage.counted} of {coverage.eligible} ingredients counted
                </span>
              </div>
              <p className="mt-1.5 text-xs text-neutral-600">
                Less than half of the ingredients have complete data. Macros will appear once more lines are filled in.
              </p>
            </div>
          )}

          {/* Missing data gaps list */}
          {hasGaps && (
            <div className="mt-4 flex flex-col gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                Missing data ({coverage.gaps.length})
              </h3>
              <ul className="divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-neutral-50/50">
                {coverage.gaps.map((gap, i) => {
                  const action = getGapAction(gap, recipeSlug)
                  return (
                    <li
                      key={i}
                      className="flex items-center justify-between gap-3 p-3 text-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-neutral-900">{gap.name}</p>
                        <p className="text-xs text-neutral-500">{action.label}</p>
                      </div>
                      <Link
                        to={action.href}
                        onClick={onClose}
                        className="inline-flex shrink-0 items-center rounded-lg border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-accent-800 shadow-xs hover:border-accent-400 hover:bg-accent-50"
                      >
                        {action.actionText} →
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}

          {/* Excluded components (PRD §3.4.4) */}
          {hasComponents && (
            <div className="mt-4 flex flex-col gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                Excluded components
              </h3>
              <div className="space-y-2">
                {coverage.excludedComponents.map((title, i) => {
                  const match = components?.find((c) => c.title === title)
                  return (
                    <div
                      key={i}
                      className="flex items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-neutral-50 p-3 text-xs text-neutral-700"
                    >
                      <span>
                        Doesn&apos;t include <strong>{title}</strong>. See its own card for separate nutrition.
                      </span>
                      {match && (
                        <Link
                          to={`/recipes/${match.slug}`}
                          onClick={onClose}
                          className="shrink-0 font-medium text-accent-800 hover:underline"
                        >
                          View →
                        </Link>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {!hasGaps && !hasComponents && (
            <div className="mt-4 p-2 text-center text-xs text-neutral-500">
              No missing data gaps detected.
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="mt-4 border-t border-neutral-100 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-xl bg-neutral-900 py-2.5 text-center text-sm font-medium text-white hover:bg-neutral-800"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  )
}

