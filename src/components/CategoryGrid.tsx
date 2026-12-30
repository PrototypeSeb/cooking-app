import { locationTint } from '../lib/grocery-groups'
import { getCategoryIcon } from './BlendIcons'
import { AnimatedNumber } from './AnimatedNumber'

/**
 * Kitchen-zone ordering so fresh produce sits beside protein/dairy/bakery
 * rather than scattering alphabetically. Unknown categories sort after
 * Snack and before Other.
 */
export const CATEGORY_ORDER = [
  'Vegetable',
  'Fruit',
  'Protein',
  'Dairy',
  'Bakery',
  'Starch',
  'Flavors',
  'Spices',
  'Store',
  'Beverage',
  'Snack',
  'Other',
] as const

export function sortCategoriesByZone<T extends { name: string }>(categories: T[]): T[] {
  const rank = (name: string): number => {
    const idx = CATEGORY_ORDER.indexOf(name as (typeof CATEGORY_ORDER)[number])
    if (idx !== -1) return idx
    return CATEGORY_ORDER.length - 1.5
  }
  return [...categories].sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))
}

export interface CategoryGridItem {
  name: string
  count: number
  /** Optional subtle caption (e.g. "2 out"). */
  sublabel?: string
}

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2'

/**
 * Shared category selector used across Pantry, Grocery Staples, and
 * Staples Pass. Replaces the horizontal scrolling pill strip (which hid
 * ~9 of 12 categories off-screen on mobile) with a 3-column grid where
 * every category's icon, color coding, and count are visible at a glance.
 *
 * Color is strictly paired with crisp icon + text label on a light surface
 * so contrast always clears WCAG AA across all 11 category hues.
 */
export function CategoryGrid({
  categories,
  selected,
  onSelect,
  ariaLabel = 'Categories',
}: {
  categories: CategoryGridItem[]
  selected: string | null
  onSelect: (name: string) => void
  ariaLabel?: string
}) {
  const ordered = sortCategoriesByZone(categories)

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6"
    >
      {ordered.map((cat) => {
        const active = selected === cat.name
        const tint = locationTint(cat.name)

        return (
          <button
            key={cat.name}
            type="button"
            onClick={() => onSelect(cat.name)}
            aria-pressed={active}
            aria-expanded={active}
            className={`relative flex min-h-[84px] flex-col items-center justify-center gap-1.5 rounded-[20px] px-2 py-2.5 text-center transition-all ${FOCUS_RING} ${
              active
                ? 'border-2 shadow-sm'
                : 'border border-neutral-200/80 bg-neutral-0 shadow-sm shadow-neutral-900/6 hover:bg-neutral-50'
            }`}
            style={
              active
                ? {
                    borderColor: tint,
                    backgroundColor: `${tint}14`,
                  }
                : undefined
            }
          >
            <span
              className="absolute top-1.5 right-1.5 inline-flex h-[20px] min-w-[20px] items-center justify-center rounded-full px-1.5 text-[10.5px] font-extrabold tabular-nums transition-colors"
              style={
                active
                  ? { backgroundColor: tint, color: '#ffffff' }
                  : { backgroundColor: 'var(--color-neutral-100)', color: 'var(--color-neutral-700)' }
              }
            >
              <AnimatedNumber value={cat.count} />
            </span>

            <span
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors"
              style={
                active
                  ? { backgroundColor: tint, color: '#ffffff' }
                  : { backgroundColor: `${tint}20`, color: tint }
              }
            >
              {getCategoryIcon(cat.name, { size: 19, strokeWidth: 2.2 })}
            </span>

            <span className="line-clamp-1 w-full text-[12px] leading-tight font-bold text-neutral-900">
              {cat.name}
            </span>

            {cat.sublabel && (
              <span className="text-[10px] leading-none font-semibold text-neutral-600">
                {cat.sublabel}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
