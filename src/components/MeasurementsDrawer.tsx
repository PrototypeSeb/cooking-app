import { useState } from 'react'
import { Drawer } from '@base-ui/react/drawer'
import { isMassUnit, type MassDisplaySystem } from '../../shared/convert'
import {
  formatCulinaryFraction,
  formatScaledIngredient,
  formatScaleFactor,
  SCALE_PRESETS,
} from '../../shared/scale'
import type { RecipeIngredientView, RecipeNutrition } from '../lib/api'
import { AnimatedNumber } from './AnimatedNumber'

export const MASS_DISPLAY_STORAGE_KEY = 'mass-display'

export function loadStoredMassDisplay(): MassDisplaySystem {
  if (typeof localStorage === 'undefined') return 'as_written'
  try {
    const raw = localStorage.getItem(MASS_DISPLAY_STORAGE_KEY)
    if (raw === 'g' || raw === 'oz' || raw === 'as_written') return raw
  } catch {
    // Ignore storage read errors
  }
  return 'as_written'
}

export function saveStoredMassDisplay(system: MassDisplaySystem): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(MASS_DISPLAY_STORAGE_KEY, system)
  } catch {
    // Ignore storage write errors
  }
}

export function hasAnyMassIngredient(ingredients: readonly RecipeIngredientView[]): boolean {
  return ingredients.some(
    (ing) => ing.amount !== null && ing.amount > 0 && isMassUnit(ing.unit?.trim().toLowerCase()),
  )
}

export function formatServingsCount(servings: number): string {
  const rounded = Math.round(servings * 100) / 100
  if (Number.isInteger(rounded)) return `${rounded}`
  return formatCulinaryFraction(rounded).text
}

export interface MeasurementsDrawerProps {
  ingredients: RecipeIngredientView[]
  baseServings: number
  scale: number
  onScaleChange: (nextScale: number) => void
  massDisplay: MassDisplaySystem
  onMassDisplayChange: (nextSystem: MassDisplaySystem) => void
  onClose: () => void
  nutrition?: RecipeNutrition | null
}

/**
 * Measurements drawer for Cook Mode and Recipe Detail (Expansion §3.1.8, §3.2.3, §3.3.3, D-37).
 *
 * - Scales structured `recipe_ingredients` rows dynamically without touching step prose.
 * - Shows `[ oz | g ]` toggle when at least one mass row is present, plus per-row
 *   tap-to-convert between ounces and grams.
 * - Displays an undismissable prose-mismatch note whenever `scale !== 1`.
 */
export function MeasurementsDrawer({
  ingredients,
  baseServings,
  scale,
  onScaleChange,
  massDisplay,
  onMassDisplayChange,
  onClose,
  nutrition,
}: MeasurementsDrawerProps) {
  const safeBaseServings = baseServings > 0 ? baseServings : 2
  const targetServings = safeBaseServings * scale
  const formattedTargetServings = formatServingsCount(targetServings)
  const isScaled = Math.abs(scale - 1) > 0.005
  const showMassToggle = hasAnyMassIngredient(ingredients)

  // Per-row tap-to-convert overrides (§3.2.3), cleared when the global toggle changes
  const [rowOverrides, setRowOverrides] = useState<Record<number, 'g' | 'oz'>>({})

  function handlePresetClick(preset: number) {
    onScaleChange(preset)
  }

  function handleDecrementServings() {
    const nextServings = Math.max(1, Math.ceil(targetServings - 0.01) - 1)
    onScaleChange(nextServings / safeBaseServings)
  }

  function handleIncrementServings() {
    const nextServings = Math.floor(targetServings + 0.01) + 1
    onScaleChange(nextServings / safeBaseServings)
  }

  function handleGlobalMassSelect(system: 'oz' | 'g') {
    setRowOverrides({})
    const next: MassDisplaySystem = massDisplay === system ? 'as_written' : system
    saveStoredMassDisplay(next)
    onMassDisplayChange(next)
  }

  function handleRowMassFlip(rowIndex: number, currentEffective: 'g' | 'oz') {
    const flipped: 'g' | 'oz' = currentEffective === 'g' ? 'oz' : 'g'
    setRowOverrides((prev) => ({ ...prev, [rowIndex]: flipped }))
  }

  const roundedTargetServings = Math.round(targetServings * 100) / 100
  const isIntegerTargetServings = Number.isInteger(roundedTargetServings)

  return (
    <Drawer.Root
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose()
      }}
      swipeDirection="down"
    >
      <Drawer.Portal>
        <Drawer.Backdrop className="fixed inset-0 z-50 bg-neutral-900/40 backdrop-blur-[1px] transition-opacity duration-200 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Drawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center">
          <Drawer.Popup
            aria-label="Amounts"
            className="mx-auto flex max-h-[82vh] w-full max-w-2xl flex-col rounded-t-[30px] bg-neutral-0 px-5 pt-2.5 pb-[calc(env(safe-area-inset-bottom)+20px)] shadow-xl outline-none transition-transform duration-200 data-[ending-style]:translate-y-full data-[starting-style]:translate-y-full"
          >
            <div className="mx-auto mb-2 h-1.5 w-10 shrink-0 rounded-full bg-neutral-300" aria-hidden="true" />

            <div className="flex items-center justify-between border-b border-neutral-200 pb-3">
              <Drawer.Title className="text-base font-semibold text-neutral-900">Amounts</Drawer.Title>
              <Drawer.Close
                aria-label="Close amounts"
                className="min-h-11 rounded-lg px-3 py-2 text-sm font-medium text-neutral-600 hover:bg-neutral-100"
              >
                Close
              </Drawer.Close>
            </div>

        {/* Scale & weight controls (§3.3.1, §3.3.3) */}
        <div className="flex flex-col gap-3 border-b border-neutral-200 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5" role="group" aria-label="Scale multiplier">
              <span className="mr-1 text-xs font-medium text-neutral-600">For</span>
              {SCALE_PRESETS.map((preset) => {
                const active = Math.abs(scale - preset) < 0.01
                const label = preset === 0.5 ? '½×' : `${preset}×`
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handlePresetClick(preset)}
                    className={`min-h-11 min-w-11 rounded-lg border px-2.5 py-1.5 text-sm font-semibold tabular-nums transition-colors ${
                      active
                        ? 'border-accent-700 bg-accent-700 text-white'
                        : 'border-neutral-300 bg-neutral-0 text-neutral-700 hover:bg-neutral-100'
                    }`}
                  >
                    {label}
                  </button>
                )
              })}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Decrease servings"
                disabled={targetServings <= 1}
                onClick={handleDecrementServings}
                className="flex h-11 w-11 items-center justify-center rounded-lg border border-neutral-300 bg-neutral-0 text-base font-semibold text-neutral-700 hover:bg-neutral-100 disabled:opacity-40"
              >
                –
              </button>
              <span className="min-w-22 text-center text-sm font-medium text-neutral-800 tabular-nums">
                {isIntegerTargetServings ? <AnimatedNumber value={roundedTargetServings} /> : formattedTargetServings}{' '}
                {Math.abs(targetServings - 1) < 0.01 ? 'serving' : 'servings'}
              </span>
              <button
                type="button"
                aria-label="Increase servings"
                onClick={handleIncrementServings}
                className="flex h-11 w-11 items-center justify-center rounded-lg border border-neutral-300 bg-neutral-0 text-base font-semibold text-neutral-700 hover:bg-neutral-100"
              >
                +
              </button>
            </div>
          </div>

          {showMassToggle && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-neutral-600">Weights</span>
              <div
                role="group"
                aria-label="Weight unit system"
                className="inline-flex rounded-lg border border-neutral-300 bg-neutral-50 p-0.5"
              >
                {(['oz', 'g'] as const).map((sys) => {
                  const active = massDisplay === sys
                  return (
                    <button
                      key={sys}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleGlobalMassSelect(sys)}
                      className={`min-h-11 min-w-12 rounded-md px-3 py-1.5 text-sm font-semibold tabular-nums transition-colors ${
                        active
                          ? 'bg-accent-700 text-white'
                          : 'text-neutral-700 hover:bg-neutral-100'
                      }`}
                    >
                      {sys}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        {/* Flat ingredient list in display_order (§3.3.3) */}
        <Drawer.Content className="flex-1 overflow-y-auto">
        <ul className="divide-y divide-neutral-100 py-1">
          {ingredients.map((ing, idx) => {
            const override = rowOverrides[idx] ?? null
            const scaled = formatScaledIngredient(
              { amount: ing.amount, unit: ing.unit },
              scale,
              massDisplay,
              override,
            )

            return (
              <li
                key={idx}
                className="flex min-h-12 items-baseline justify-between gap-4 py-2.5 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-medium text-neutral-900">{ing.name}</span>
                  {ing.prepNote && (
                    <span className="ml-1.5 text-xs text-neutral-600">({ing.prepNote})</span>
                  )}
                  {ing.isOptional && (
                    <span className="ml-1.5 text-xs text-neutral-600">optional</span>
                  )}
                </div>

                {scaled.isMass && scaled.effectiveMassSystem ? (
                  <button
                    type="button"
                    onClick={() => handleRowMassFlip(idx, scaled.effectiveMassSystem!)}
                    aria-label={`Convert ${ing.name} weight (${scaled.text})`}
                    className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1 font-semibold text-accent-800 tabular-nums hover:border-accent-400 hover:bg-accent-50"
                  >
                    {scaled.text}
                  </button>
                ) : (
                  <span
                    className={`shrink-0 tabular-nums ${
                      scaled.isUnspecified
                        ? 'text-xs text-neutral-600'
                        : 'font-semibold text-neutral-800'
                    }`}
                  >
                    {scaled.text}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
        </Drawer.Content>

        {/* Undismissable prose-mismatch note while scale !== 1x (§3.3.3, RE-5) */}
        {isScaled && (
          <div
            role="note"
            className="mt-2 rounded-xl border border-accent-300 bg-accent-50 px-3.5 py-2.5 text-xs font-medium text-accent-900 tabular-nums"
          >
            ⓘ Steps still show amounts for {safeBaseServings}{' '}
            {safeBaseServings === 1 ? 'serving' : 'servings'}. Use these for{' '}
            {formattedTargetServings}.
          </div>
        )}

        {/* Scaled whole-dish total in drawer footer (§6.13, D-36) */}
        {nutrition && nutrition.coverage.status !== 'insufficient' && (
          <div className="mt-3 border-t border-neutral-100 pt-3 text-xs text-neutral-600">
            <span className="tabular-nums font-medium text-neutral-700">
              Whole dish{isScaled ? ` at ${formatScaleFactor(scale)}` : ''}:{' '}
              {nutrition.coverage.status === 'partial' ? '≈ ' : ''}
              {Math.round(nutrition.total.kcal * scale).toLocaleString()} kcal
            </span>
          </div>
        )}
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  )
}

