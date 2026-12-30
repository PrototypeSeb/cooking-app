import { useState, type ComponentType } from 'react'
import { IconCheck, IconClose } from './BlendIcons'
import type { RecipeFilters, SortOption } from '../lib/recipe-filters'

/**
 * Every way of narrowing the Recipes library, in one pop-up.
 *
 * Replaces two rows of header chrome that wrapped onto a third line on a
 * real phone: a filter button, an icon-only sort control, and a row of
 * three group-by chips beside the count disc. Sebastian's report was that
 * they "take up too much space", and that all three belonged in a single
 * sub-menu next to the search bar.
 *
 * A pop-up, not a bottom sheet, at his explicit direction — the rest of
 * the app standardized on bottom sheets, and he called out that this one
 * shouldn't. It is the right call for a different reason too: this content
 * is tall (three sections plus progressive disclosure), and a bottom sheet
 * that covers 85% of the screen while you tune filters hides the very
 * result count you are tuning them against. The count lives in the header
 * behind the backdrop, and on `sm:` and up the centered card leaves it
 * visible.
 *
 * Three behaviours carried over from the controls this replaces, each of
 * which was a deliberate fix and not an accident:
 *
 *  - **Tapping the active group chip ungroups.** Grouping is a three-way
 *    choice *plus off*, not a mandatory mode.
 *  - **The trigger's badge counts sort and grouping too**, not just
 *    filters. Collapsing three visible controls into one button hides
 *    state; the badge is what stops that from being a regression.
 *  - **`query` is never counted.** The search box is its own visible
 *    control sitting right next to the badge, so counting it would double-
 *    report something the user can already see.
 *
 * The old sort control was a native `<select>` at `opacity-0` layered over
 * a glyph, because a bare `<select>` sizes to its widest option ("Least
 * recently cooked") and crushed the search input to one character. That
 * constraint is gone in here — nothing competes for width inside a
 * pop-up — so sort is plain rows and the hack is deleted rather than
 * carried forward.
 */

const COOK_TIME_STEPS = [15, 30, 45, 60, 90, 120]

export interface GroupModeOption<K extends string> {
  key: K
  label: string
  icon: ComponentType<{ size?: number }>
}

/** Filters only — the trigger badge adds sort and grouping on top. */
export function countActiveFilters(f: RecipeFilters): number {
  let n = 0
  if (f.mealTypes.length > 0) n += f.mealTypes.length
  if (f.cuisine) n++
  if (f.maxCookTime !== null) n++
  if (f.attributes.length > 0) n++
  if (f.equipment.length > 0) n++
  if (f.hasPhotoOnly) n++
  if (f.showComponents) n++
  if (f.origin) n++
  return n
}

/**
 * What the collapsed trigger has to account for. `query` is excluded — see
 * the file header.
 */
export function countActiveControls(f: RecipeFilters, sortBy: SortOption, grouped: boolean): number {
  return countActiveFilters(f) + (sortBy === 'recent' ? 0 : 1) + (grouped ? 1 : 0)
}

/** Everything below meal type / cuisine / cook time — the controls not
 * reached for on every visit. Kept behind progressive disclosure rather
 * than flattened, same as the sheet this replaces. */
function countAdvancedActive(f: RecipeFilters): number {
  let n = 0
  if (f.attributes.length > 0) n++
  if (f.equipment.length > 0) n++
  if (f.hasPhotoOnly) n++
  if (f.showComponents) n++
  if (f.origin) n++
  return n
}

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400'

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="text-[11px] font-extrabold tracking-[0.09em] text-neutral-700 uppercase">{title}</h3>
      {children}
    </section>
  )
}

/** A Blend pill. `min-h-11` keeps every option clear of the 44px floor. */
function Pill({
  on,
  onClick,
  children,
  label,
}: {
  on: boolean
  onClick: () => void
  children: React.ReactNode
  label?: string
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      onClick={onClick}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm transition-colors ${
        on ? 'bg-sage-700 font-bold text-white' : 'bg-neutral-0 text-neutral-800 shadow-sm shadow-neutral-900/8 hover:bg-neutral-100'
      } ${FOCUS_RING}`}
    >
      {children}
    </button>
  )
}

function FacetGroup({
  label,
  options,
  selected,
  onToggle,
}: {
  label: string
  options: string[]
  selected: string[]
  onToggle: (value: string) => void
}) {
  if (options.length === 0) return null
  return (
    <Section title={label}>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <Pill key={option} on={selected.includes(option)} onClick={() => onToggle(option)}>
            {option}
          </Pill>
        ))}
      </div>
    </Section>
  )
}

interface RecipeControlsMenuProps<K extends string> {
  open: boolean
  onClose: () => void

  filters: RecipeFilters
  onFiltersChange: (filters: RecipeFilters) => void

  sortBy: SortOption
  onSortChange: (sort: SortOption) => void
  sortLabels: Record<SortOption, string>

  groupBy: K | null
  onGroupChange: (group: K | null) => void
  groupModes: readonly GroupModeOption<K>[]

  onReset: () => void

  mealTypes: string[]
  cuisines: string[]
  attributes: string[]
  equipment: string[]
  origins: string[]
  resultCount: number
}

export function RecipeControlsMenu<K extends string>({
  open,
  onClose,
  filters,
  onFiltersChange,
  sortBy,
  onSortChange,
  sortLabels,
  groupBy,
  onGroupChange,
  groupModes,
  onReset,
  mealTypes,
  cuisines,
  attributes,
  equipment,
  origins,
  resultCount,
}: RecipeControlsMenuProps<K>) {
  // Lazy initializer only, deliberately not resynced: if filters were
  // restored from storage with an advanced selection already active (say
  // `showComponents`), the section explaining it should be open on first
  // sight rather than making someone hunt for why the list looks odd.
  const [advancedOpen, setAdvancedOpen] = useState(() => countAdvancedActive(filters) > 0)

  if (!open) return null

  function toggleInArray(key: 'attributes' | 'equipment', value: string) {
    const current = filters[key]
    const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value]
    onFiltersChange({ ...filters, [key]: next })
  }

  const advanced = countAdvancedActive(filters)

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center p-3.5">
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-neutral-900/35 backdrop-blur-[2px]" />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Recipe controls"
        className="relative flex max-h-[86svh] w-full flex-col overflow-hidden rounded-[28px] bg-neutral-50 shadow-xl shadow-neutral-900/20 sm:max-w-lg"
      >
        <div className="flex items-center justify-between gap-3 border-b border-neutral-300 px-5 py-3.5">
          <h2 className="font-display text-[19px] leading-none">Show me…</h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onReset}
              className={`inline-flex min-h-11 items-center rounded-full px-3 text-sm font-bold text-accent-800 hover:bg-neutral-100 ${FOCUS_RING}`}
            >
              Reset
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-neutral-700 hover:bg-neutral-100 ${FOCUS_RING}`}
            >
              <IconClose size={18} />
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-6 overflow-y-auto px-5 py-5">
          <Section title="Sort by">
            <div className="flex flex-col gap-1">
              {(Object.keys(sortLabels) as SortOption[]).map((opt) => {
                const on = sortBy === opt
                return (
                  <button
                    key={opt}
                    type="button"
                    aria-pressed={on}
                    onClick={() => onSortChange(opt)}
                    className={`flex min-h-11 items-center justify-between gap-3 rounded-2xl px-4 text-left text-sm transition-colors ${
                      on ? 'bg-sage-100 font-bold text-sage-900' : 'text-neutral-800 hover:bg-neutral-100'
                    } ${FOCUS_RING}`}
                  >
                    {sortLabels[opt]}
                    {on && (
                      <span aria-hidden className="text-sage-800">
                        <IconCheck size={17} />
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </Section>

          <Section title="Group by">
            <div className="flex flex-wrap gap-2">
              {groupModes.map((m) => {
                const Icon = m.icon
                const on = groupBy === m.key
                return (
                  <Pill
                    key={m.key}
                    on={on}
                    // Tapping the active chip ungroups — a three-way choice
                    // plus off, not a mandatory mode.
                    onClick={() => onGroupChange(on ? null : m.key)}
                  >
                    <Icon size={16} />
                    {m.label}
                  </Pill>
                )
              })}
            </div>
            <p className="text-xs text-neutral-700">{groupBy === null ? 'Not grouped.' : 'Tap again to ungroup.'}</p>
          </Section>

          {mealTypes.length > 0 && (
            <Section title="Meal type">
              <div className="flex flex-wrap gap-2">
                <Pill on={filters.mealTypes.length === 0} onClick={() => onFiltersChange({ ...filters, mealTypes: [] })}>
                  Any
                </Pill>
                {mealTypes.map((mt) => {
                  const on = filters.mealTypes.includes(mt)
                  return (
                    <Pill
                      key={mt}
                      on={on}
                      onClick={() =>
                        onFiltersChange({
                          ...filters,
                          mealTypes: on ? filters.mealTypes.filter((v) => v !== mt) : [...filters.mealTypes, mt],
                        })
                      }
                    >
                      {mt}
                    </Pill>
                  )
                })}
              </div>
            </Section>
          )}

          {cuisines.length > 0 && (
            <Section title="Cuisine">
              <div className="flex flex-wrap gap-2">
                <Pill on={filters.cuisine === null} onClick={() => onFiltersChange({ ...filters, cuisine: null })}>
                  Any
                </Pill>
                {cuisines.map((c) => (
                  <Pill
                    key={c}
                    on={filters.cuisine === c}
                    onClick={() => onFiltersChange({ ...filters, cuisine: filters.cuisine === c ? null : c })}
                  >
                    {c}
                  </Pill>
                ))}
              </div>
            </Section>
          )}

          {/* Discrete chips, not the range slider this replaces. The slider
              indexed into these same six steps, so nothing is lost — but a
              slider implies a continuum the data does not have: §9.3
              migrated four Notion buckets, so every cook time in the
              library is one of {25, 45, 90, 150, null}. Chips are also a
              far bigger tap target than a range thumb. */}
          <Section title="Cook time">
            <div className="flex flex-wrap gap-2">
              <Pill on={filters.maxCookTime === null} onClick={() => onFiltersChange({ ...filters, maxCookTime: null })}>
                Any
              </Pill>
              {COOK_TIME_STEPS.map((step) => (
                <Pill
                  key={step}
                  on={filters.maxCookTime === step}
                  onClick={() => onFiltersChange({ ...filters, maxCookTime: filters.maxCookTime === step ? null : step })}
                  label={`Up to ${step} minutes`}
                >
                  ≤ {step} min
                </Pill>
              ))}
            </div>
            {filters.maxCookTime !== null && (
              <label className="flex min-h-11 items-center gap-2.5 text-sm text-neutral-800">
                <input
                  type="checkbox"
                  checked={filters.includeUnknownTime}
                  onChange={(e) => onFiltersChange({ ...filters, includeUnknownTime: e.target.checked })}
                  className="h-5 w-5 accent-accent-700"
                />
                Include recipes with an unknown cook time
              </label>
            )}
          </Section>

          <details
            open={advancedOpen}
            onToggle={(e) => setAdvancedOpen(e.currentTarget.open)}
            className="border-t border-neutral-300 pt-4"
          >
            <summary className={`min-h-11 cursor-pointer list-none text-sm font-bold text-accent-800 ${FOCUS_RING}`}>
              More filters{advanced > 0 ? ` (${advanced})` : ''}
            </summary>
            <div className="mt-4 flex flex-col gap-6">
              <FacetGroup label="Attributes" options={attributes} selected={filters.attributes} onToggle={(v) => toggleInArray('attributes', v)} />
              <FacetGroup label="Equipment" options={equipment} selected={filters.equipment} onToggle={(v) => toggleInArray('equipment', v)} />

              {origins.length > 0 && (
                <Section title="Source">
                  <div className="flex flex-wrap gap-2">
                    <Pill on={filters.origin === null} onClick={() => onFiltersChange({ ...filters, origin: null })}>
                      Any
                    </Pill>
                    {origins.map((o) => (
                      <Pill
                        key={o}
                        on={filters.origin === o}
                        onClick={() => onFiltersChange({ ...filters, origin: filters.origin === o ? null : o })}
                      >
                        {o}
                      </Pill>
                    ))}
                  </div>
                </Section>
              )}

              <div className="flex flex-col gap-1">
                <label className="flex min-h-11 items-center gap-2.5 text-sm text-neutral-800">
                  <input
                    type="checkbox"
                    checked={filters.hasPhotoOnly}
                    onChange={(e) => onFiltersChange({ ...filters, hasPhotoOnly: e.target.checked })}
                    className="h-5 w-5 accent-accent-700"
                  />
                  Has a photo
                </label>
                <label className="flex min-h-11 items-center gap-2.5 text-sm text-neutral-800">
                  <input
                    type="checkbox"
                    checked={filters.showComponents}
                    onChange={(e) => onFiltersChange({ ...filters, showComponents: e.target.checked })}
                    className="h-5 w-5 accent-accent-700"
                  />
                  Show components (sauces, marinades, sides made ahead)
                </label>
              </div>
            </div>
          </details>
        </div>

        <div className="border-t border-neutral-300 p-3.5">
          <button
            type="button"
            onClick={onClose}
            className={`min-h-12 w-full rounded-full bg-accent-700 px-4 text-base font-bold text-white hover:bg-accent-800 ${FOCUS_RING}`}
          >
            Show {resultCount} recipe{resultCount === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </div>
  )
}
