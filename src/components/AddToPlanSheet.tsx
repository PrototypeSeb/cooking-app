import { useState } from 'react'
import { fetchRecipes, submitOp, type RecipeComponentView, type Slot } from '../lib/api'
import { currentWeekDates, dayChipLabel } from '../lib/format'

const SLOTS: Array<{ value: Slot; label: string }> = [
  { value: 'breakfast', label: 'Breakfast' },
  { value: 'lunch', label: 'Lunch' },
  { value: 'dinner', label: 'Dinner' },
  { value: 'batch_prep', label: 'Batch prep' },
]

function inferSlot(mealType: string | null): Slot {
  if (mealType === 'Breakfast') return 'breakfast'
  return 'dinner'
}

/**
 * §6.3's "add to plan" action, absent (not stubbed) in Phase 1 because
 * there was no plan yet to add to. Slot + optional day, then — per §6.7
 * — "adding a meal that requires an out-of-stock component PROMPTS to
 * add the component to batch prep (does not silently add it)": a
 * required, not-yet-stocked component surfaces a one-tap follow-up
 * rather than being added automatically.
 */
export function AddToPlanSheet({
  recipeId,
  mealType,
  components,
  onClose,
  onAdded,
}: {
  recipeId: number
  mealType: string | null
  components: RecipeComponentView[]
  onClose: () => void
  onAdded: () => void
}) {
  const [slot, setSlot] = useState<Slot>(inferSlot(mealType))
  const [day, setDay] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [componentPrompt, setComponentPrompt] = useState<RecipeComponentView | null>(null)
  const weekDates = currentWeekDates()

  async function handleAdd() {
    setSubmitting(true)
    const ok = await submitOp('plan.add_entry', { recipeId, slot, assignedDate: day })
    setSubmitting(false)
    if (!ok) return

    const needsComponent = components.find((c) => c.isRequired && !c.inStock)
    if (needsComponent) {
      setComponentPrompt(needsComponent)
    } else {
      onAdded()
    }
  }

  async function handleAddComponent(add: boolean) {
    if (add && componentPrompt) {
      // The recipe id here is the component's own — grocery generation
      // resolves its ingredients via D4 either way; adding the plan entry
      // just makes it a real batch-prep task on the Home pool too.
      const componentRecipeId = await resolveComponentRecipeId(componentPrompt.slug)
      if (componentRecipeId !== null) {
        await submitOp('plan.add_entry', { recipeId: componentRecipeId, slot: 'batch_prep', assignedDate: day, autoAdded: true })
      }
    }
    setComponentPrompt(null)
    onAdded()
  }

  if (componentPrompt) {
    return (
      <div className="fixed inset-0 z-30 flex flex-col justify-end bg-neutral-900/40 sm:items-center sm:justify-center">
        <div className="w-full rounded-t-2xl bg-neutral-0 p-5 sm:max-w-sm sm:rounded-2xl">
          <p className="text-sm text-neutral-700">
            This recipe needs <span className="font-medium">{componentPrompt.title}</span>, which isn't in stock. Add it to batch prep too?
          </p>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => handleAddComponent(false)}
              className="flex-1 rounded-lg border border-neutral-300 px-3 py-2.5 text-sm font-medium text-neutral-600 hover:border-neutral-400"
            >
              Not now
            </button>
            <button
              type="button"
              onClick={() => handleAddComponent(true)}
              className="flex-1 rounded-lg bg-accent-600 px-3 py-2.5 text-sm font-medium text-white hover:bg-accent-700"
            >
              Add to batch prep
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-30 flex flex-col justify-end bg-neutral-900/40 sm:items-center sm:justify-center">
      <div className="w-full rounded-t-2xl bg-neutral-0 p-5 sm:max-w-sm sm:rounded-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-neutral-700">Add to plan</h2>
          <button type="button" onClick={onClose} className="text-sm text-neutral-500 hover:text-neutral-700">
            Cancel
          </button>
        </div>

        <p className="mt-4 mb-1.5 text-xs font-medium tracking-wide text-neutral-500 uppercase">Slot</p>
        <div className="flex flex-wrap gap-1.5">
          {SLOTS.map((s) => (
            <button
              key={s.value}
              type="button"
              onClick={() => setSlot(s.value)}
              className={`rounded-full px-3 py-1.5 text-sm font-medium ${
                slot === s.value ? 'bg-accent-600 text-white' : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        <p className="mt-4 mb-1.5 text-xs font-medium tracking-wide text-neutral-500 uppercase">Day (optional)</p>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setDay(null)}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${
              day === null ? 'bg-accent-600 text-white' : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
            }`}
          >
            Unassigned
          </button>
          {weekDates.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDay(d)}
              className={`rounded-full px-3 py-1.5 text-sm font-medium ${
                day === d ? 'bg-accent-600 text-white' : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
              }`}
            >
              {dayChipLabel(d)}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={submitting}
          onClick={handleAdd}
          className="mt-5 w-full rounded-lg bg-accent-600 px-3 py-2.5 text-sm font-medium text-white hover:bg-accent-700 disabled:opacity-50"
        >
          {submitting ? 'Adding…' : 'Add to plan'}
        </button>
      </div>
    </div>
  )
}

// The recipe detail payload only carries the component's slug — resolve
// its numeric id via the already-cached /api/recipes list rather than
// adding a slug-based op variant just for this one follow-up action.
// Goes through fetchRecipes() (not a raw fetch) so this gets the same
// offline-fast-fail/bounded-timeout handling as everything else — a bare
// fetch() here had no timeout at all, a real-device finding elsewhere in
// this phase (see docs/PROGRESS.md's Phase 2B addenda) that applies
// equally to any other raw fetch() left in the app.
async function resolveComponentRecipeId(slug: string): Promise<number | null> {
  try {
    const recipes = await fetchRecipes()
    return recipes.find((r) => r.slug === slug)?.id ?? null
  } catch {
    return null
  }
}
