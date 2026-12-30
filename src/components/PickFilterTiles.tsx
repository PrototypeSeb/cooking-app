import { useState, type ReactNode } from 'react'
import type { PickSlot } from '../lib/api'
import { MEAL_TYPES } from '../lib/mealTypes'
import { SLOT_LABELS, SLOT_ORDER } from '../lib/slots'
import { IconClock, IconCutlery, IconFlag } from './BlendIcons'
import { IngredientMultiSelect } from './IngredientMultiSelect'

/**
 * §6.4's filter card, redrawn as six tiles (session 9, direct user
 * request) — replacing a "NARROW IT DOWN" card whose rows of chips grew
 * tall enough to fill the whole screen. Two rows of three: Cuisine, Meal
 * Type, Time, Use Up, On Special, Avoid. Tapping a tile opens an inline
 * panel underneath the grid with that facet's control; tapping the same
 * tile again (or its panel's own close button) collapses it.
 *
 * "Meal Type" is the user's own word for what the rest of the app calls a
 * *slot* — PickCard.slot, PlanEntry.slot, the five sections Pick.tsx now
 * renders one of per slot. The label follows him rather than the schema.
 *
 * Apply semantics carried over unchanged from the card this replaces:
 * Cuisine/Meal Type/Time are chips, so picking one re-runs the board
 * immediately (the caller's onToggle/onPick handlers do that, not this
 * component). Use Up/On Special/Avoid are `IngredientMultiSelect` — typing
 * a search on every keystroke is not something to re-run a pick against —
 * so those three apply on CLOSE, via `onApplyIngredientFilters`, same as
 * the "Apply these" button the old "More options" disclosure had.
 *
 * Every glyph but the three ingredient facets reuses an existing
 * `BlendIcons` icon (Flag/Cutlery/Clock, already drawn for Recipes'
 * grouping chips and this same time row). Use Up / On Special / Avoid have
 * no existing glyph in that set, so they're inlined here rather than
 * added to BlendIcons.tsx, which this pass doesn't otherwise touch.
 */

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2'

/** The canvas's TIME row. `null` is "Any". Cook times in this library are
 * §9.3's four migrated buckets ({25, 45, 90, 150, null}), so "≤ 30 min"
 * means "the 25-minute bucket," not a measured 30. A recipe with no
 * recorded time is never filtered out. */
export const TIME_CHIPS: Array<{ label: string; value: number | null }> = [
  { label: 'Any', value: null },
  { label: '≤ 30 min', value: 30 },
  { label: '≤ 45 min', value: 45 },
  { label: '≤ 90 min', value: 90 },
]

function IconUseUp({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M4 9h16l-1.4 9.1A2 2 0 0 1 16.6 20H7.4a2 2 0 0 1-2-1.9L4 9Z" />
      <path d="M9 9V6a3 3 0 0 1 6 0v3" />
    </svg>
  )
}

function IconOnSpecial({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M12 3h6a2 2 0 0 1 2 2v6a2 2 0 0 1-.6 1.4l-8 8a2 2 0 0 1-2.8 0l-6-6a2 2 0 0 1 0-2.8l8-8A2 2 0 0 1 12 3Z" />
      <circle cx="16" cy="8" r="1.3" fill="currentColor" stroke="none" />
    </svg>
  )
}

function IconAvoid({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="9" />
      <path d="M5.8 5.8 18.2 18.2" />
    </svg>
  )
}

type Facet = 'cuisine' | 'mealType' | 'time' | 'useUp' | 'onSpecial' | 'avoid'

function chipClass(on: boolean): string {
  return `inline-flex min-h-11 items-center rounded-full px-3.5 text-[12.5px] font-bold ${on ? 'bg-sage-700 text-white hover:bg-sage-800' : 'bg-neutral-50 text-neutral-700 hover:bg-neutral-100'} ${FOCUS_RING}`
}

export function PickFilterTiles({
  cuisineOptions,
  cuisines,
  onToggleCuisine,
  mealTypeOptions = [],
  mealTypes = [],
  onToggleMealType,
  slots,
  onToggleSlot,
  maxCookTime,
  onPickTime,
  useUp,
  onChangeUseUp,
  onSpecial,
  onChangeOnSpecial,
  avoid,
  onChangeAvoid,
  onApplyIngredientFilters,
}: {
  cuisineOptions: { name: string; count: number }[]
  cuisines: string[]
  onToggleCuisine: (name: string) => void
  mealTypeOptions?: { name: string; count: number }[]
  mealTypes?: string[]
  onToggleMealType?: (name: string) => void
  slots: PickSlot[]
  onToggleSlot: (slot: PickSlot) => void
  maxCookTime: number | null
  onPickTime: (value: number | null) => void
  useUp: number[]
  onChangeUseUp: (ids: number[]) => void
  onSpecial: number[]
  onChangeOnSpecial: (ids: number[]) => void
  avoid: number[]
  onChangeAvoid: (ids: number[]) => void
  /** Fired when the Use Up / On Special / Avoid panel closes — the one
   * moment those three facets should re-run the board. */
  onApplyIngredientFilters: () => void
}) {
  const [open, setOpen] = useState<Facet | null>(null)

  const dishStyleOptions =
    mealTypeOptions.length > 0 ? mealTypeOptions : MEAL_TYPES.map((name) => ({ name, count: 0 }))

  const tiles: Array<{ key: Facet; label: string; icon: ReactNode; count: number }> = [
    { key: 'cuisine', label: 'Cuisine', icon: <IconFlag size={20} />, count: cuisines.length },
    { key: 'mealType', label: 'Meal Type', icon: <IconCutlery size={20} />, count: slots.length + mealTypes.length },
    { key: 'time', label: 'Time', icon: <IconClock size={20} />, count: maxCookTime !== null ? 1 : 0 },
    { key: 'useUp', label: 'Use Up', icon: <IconUseUp size={20} />, count: useUp.length },
    { key: 'onSpecial', label: 'On Special', icon: <IconOnSpecial size={20} />, count: onSpecial.length },
    { key: 'avoid', label: 'Avoid', icon: <IconAvoid size={20} />, count: avoid.length },
  ]

  const isIngredientFacet = (key: Facet) => key === 'useUp' || key === 'onSpecial' || key === 'avoid'

  function toggleOpen(key: Facet) {
    const closingIngredientFacet = open === key && isIngredientFacet(key)
    setOpen((prev) => (prev === key ? null : key))
    if (closingIngredientFacet) onApplyIngredientFilters()
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="grid grid-cols-3 gap-2">
        {tiles.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => toggleOpen(t.key)}
            aria-pressed={open === t.key}
            aria-label={t.count > 0 ? `${t.label} — ${t.count} selected` : t.label}
            className={`relative flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-[20px] px-2 py-2.5 text-[11.5px] font-bold ${
              open === t.key ? 'bg-sage-700 text-white' : t.count > 0 ? 'bg-sage-100 text-sage-900' : 'bg-neutral-50 text-neutral-700 hover:bg-neutral-100'
            } ${FOCUS_RING}`}
          >
            {t.icon}
            {t.label}
            {t.count > 0 && (
              <span
                aria-hidden="true"
                className={`absolute top-1.5 right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[10px] font-extrabold ${
                  open === t.key ? 'bg-neutral-0 text-sage-800' : 'bg-sage-700 text-white'
                }`}
              >
                {t.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {open && (
        <div className="flex flex-col gap-3 rounded-[22px] bg-neutral-50 p-3">
          {open === 'cuisine' && (
            <div className="flex flex-wrap gap-1.5">
              {cuisineOptions.length === 0 && <p className="text-[12.5px] font-semibold text-neutral-600">No cuisines yet.</p>}
              {cuisineOptions.map((c) => (
                <button key={c.name} type="button" aria-pressed={cuisines.includes(c.name)} onClick={() => onToggleCuisine(c.name)} className={chipClass(cuisines.includes(c.name))}>
                  {c.name}
                </button>
              ))}
            </div>
          )}

          {open === 'mealType' && (
            <div className="flex flex-col gap-3">
              {onToggleMealType && (
                <div className="flex flex-col gap-1.5">
                  <span className="px-0.5 text-[10px] font-extrabold tracking-[0.1em] text-neutral-600">DISH STYLE</span>
                  <div className="flex flex-wrap gap-1.5">
                    {dishStyleOptions.map((mt) => {
                      const on = mealTypes.includes(mt.name)
                      return (
                        <button
                          key={mt.name}
                          type="button"
                          aria-pressed={on}
                          onClick={() => onToggleMealType(mt.name)}
                          className={chipClass(on)}
                        >
                          <span>{mt.name}</span>
                          {mt.count > 0 && (
                            <span
                              className={`ml-1.5 text-[11px] font-bold tabular-nums ${
                                on ? 'text-sage-100' : 'text-neutral-600'
                              }`}
                            >
                              {mt.count}
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
              <div className="flex flex-col gap-1.5">
                <span className="px-0.5 text-[10px] font-extrabold tracking-[0.1em] text-neutral-600">MEAL SLOT</span>
                <div className="flex flex-wrap gap-1.5">
                  {SLOT_ORDER.map((slot) => (
                    <button key={slot} type="button" aria-pressed={slots.includes(slot)} onClick={() => onToggleSlot(slot)} className={chipClass(slots.includes(slot))}>
                      {SLOT_LABELS[slot]}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {open === 'time' && (
            <div className="flex flex-wrap gap-1.5">
              {TIME_CHIPS.map((t) => (
                <button key={t.label} type="button" aria-pressed={maxCookTime === t.value} onClick={() => onPickTime(t.value)} className={chipClass(maxCookTime === t.value)}>
                  {t.label}
                </button>
              ))}
            </div>
          )}

          {open === 'useUp' && <IngredientMultiSelect label="Use up" hint="Leftovers you'd like to cook through" selected={useUp} onChange={onChangeUseUp} />}
          {open === 'onSpecial' && <IngredientMultiSelect label="On special this week" selected={onSpecial} onChange={onChangeOnSpecial} />}
          {open === 'avoid' && <IngredientMultiSelect label="Avoid this week" selected={avoid} onChange={onChangeAvoid} />}

          <button
            type="button"
            onClick={() => open && toggleOpen(open)}
            className={`inline-flex min-h-11 items-center self-end rounded-full bg-neutral-200 px-4 text-[12.5px] font-bold text-neutral-900 hover:bg-neutral-300 ${FOCUS_RING}`}
          >
            {isIngredientFacet(open) ? 'Apply these' : 'Done'}
          </button>
        </div>
      )}
    </div>
  )
}
