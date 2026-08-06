import type { RecipeFilters } from '../lib/recipe-filters'

const COOK_TIME_STEPS = [15, 30, 45, 60, 90, 120]

interface FilterSheetProps {
  open: boolean
  onClose: () => void
  filters: RecipeFilters
  onChange: (filters: RecipeFilters) => void
  onReset: () => void
  mealTypes: string[]
  cuisines: string[]
  attributes: string[]
  equipment: string[]
  resultCount: number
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
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium text-neutral-700">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => {
          const isSelected = selected.includes(option)
          return (
            <button
              key={option}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onToggle(option)}
              className={`rounded-full border px-3 py-1.5 text-sm transition-colors ${
                isSelected
                  ? 'border-accent-600 bg-accent-600 text-white'
                  : 'border-neutral-300 bg-neutral-0 text-neutral-700 hover:border-neutral-400'
              }`}
            >
              {option}
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}

export function FilterSheet({
  open,
  onClose,
  filters,
  onChange,
  onReset,
  mealTypes,
  cuisines,
  attributes,
  equipment,
  resultCount,
}: FilterSheetProps) {
  if (!open) return null

  function toggleInArray(key: 'attributes' | 'equipment', value: string) {
    const current = filters[key]
    const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value]
    onChange({ ...filters, [key]: next })
  }

  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center sm:items-center">
      <button
        type="button"
        aria-label="Close filters"
        onClick={onClose}
        className="absolute inset-0 bg-neutral-900/30"
      />
      <div className="relative flex max-h-[85svh] w-full flex-col overflow-y-auto rounded-t-2xl bg-neutral-0 p-5 sm:max-w-lg sm:rounded-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-medium text-neutral-800">Filters</h2>
          <button type="button" onClick={onReset} className="text-sm text-accent-600 hover:text-accent-700">
            Reset
          </button>
        </div>

        <div className="flex flex-col gap-5">
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium text-neutral-700">Meal type</legend>
            <select
              value={filters.mealType ?? ''}
              onChange={(e) => onChange({ ...filters, mealType: e.target.value || null })}
              className="rounded-lg border border-neutral-300 bg-neutral-0 px-3 py-2 text-sm text-neutral-800"
            >
              <option value="">Any</option>
              {mealTypes.map((mt) => (
                <option key={mt} value={mt}>
                  {mt}
                </option>
              ))}
            </select>
          </fieldset>

          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium text-neutral-700">Cuisine</legend>
            <select
              value={filters.cuisine ?? ''}
              onChange={(e) => onChange({ ...filters, cuisine: e.target.value || null })}
              className="rounded-lg border border-neutral-300 bg-neutral-0 px-3 py-2 text-sm text-neutral-800"
            >
              <option value="">Any</option>
              {cuisines.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </fieldset>

          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium text-neutral-700">
              Cook time {filters.maxCookTime !== null ? `— up to ${filters.maxCookTime} min` : '— any'}
            </legend>
            <input
              type="range"
              min={0}
              max={COOK_TIME_STEPS.length}
              step={1}
              value={filters.maxCookTime === null ? 0 : COOK_TIME_STEPS.indexOf(filters.maxCookTime) + 1}
              onChange={(e) => {
                const idx = Number(e.target.value)
                onChange({ ...filters, maxCookTime: idx === 0 ? null : COOK_TIME_STEPS[idx - 1] })
              }}
              className="accent-accent-600"
            />
            {filters.maxCookTime !== null && (
              <label className="flex items-center gap-2 text-sm text-neutral-600">
                <input
                  type="checkbox"
                  checked={filters.includeUnknownTime}
                  onChange={(e) => onChange({ ...filters, includeUnknownTime: e.target.checked })}
                  className="accent-accent-600"
                />
                Include recipes with an unknown cook time
              </label>
            )}
          </fieldset>

          <FacetGroup label="Attributes" options={attributes} selected={filters.attributes} onToggle={(v) => toggleInArray('attributes', v)} />
          <FacetGroup label="Equipment" options={equipment} selected={filters.equipment} onToggle={(v) => toggleInArray('equipment', v)} />

          <div className="flex flex-col gap-2">
            <label className="flex items-center gap-2 text-sm text-neutral-700">
              <input
                type="checkbox"
                checked={filters.hasPhotoOnly}
                onChange={(e) => onChange({ ...filters, hasPhotoOnly: e.target.checked })}
                className="accent-accent-600"
              />
              Has a photo
            </label>
            <label className="flex items-center gap-2 text-sm text-neutral-700">
              <input
                type="checkbox"
                checked={filters.verifiedOnly}
                onChange={(e) => onChange({ ...filters, verifiedOnly: e.target.checked })}
                className="accent-accent-600"
              />
              Verified recipes only
            </label>
            <label className="flex items-center gap-2 text-sm text-neutral-700">
              <input
                type="checkbox"
                checked={filters.showComponents}
                onChange={(e) => onChange({ ...filters, showComponents: e.target.checked })}
                className="accent-accent-600"
              />
              Show components (sauces, marinades, sides made ahead)
            </label>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-6 w-full rounded-lg bg-accent-600 px-4 py-3 text-base font-medium text-white hover:bg-accent-700"
        >
          Show {resultCount} recipe{resultCount === 1 ? '' : 's'}
        </button>
      </div>
    </div>
  )
}
