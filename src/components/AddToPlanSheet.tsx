import { useState } from 'react'
import { fetchRecipes, submitOp, type RecipeComponentView, type Slot } from '../lib/api'
import { inferSlot, SLOT_LABELS, SLOT_ORDER } from '../lib/slots'
import { IconClose } from './BlendIcons'

/**
 * §6.3's "add to the pool" action.
 *
 * Per §6.7 — "adding a meal that requires an out-of-stock component
 * PROMPTS to add the component to batch prep (does not silently add
 * it)" — a required, not-yet-stocked component surfaces a one-tap
 * follow-up rather than being added automatically.
 *
 * BLEND (2026-08-18): the optional day picker is gone. Day assignment left
 * the app with this redesign (see Plan.tsx), so `plan.add_entry` is always
 * called with `assignedDate: null` and this sheet asks one question
 * instead of two. The slot default now comes from `lib/slots.ts` rather
 * than a local copy that only knew about Breakfast — see that file for
 * what that was quietly getting wrong.
 */
export function AddToPlanSheet({
  recipeId,
  mealType,
  isComponent = false,
  components,
  onClose,
  onAdded,
}: {
  recipeId: number
  mealType: string | null
  isComponent?: boolean
  components: RecipeComponentView[]
  onClose: () => void
  onAdded: () => void
}) {
  const [slot, setSlot] = useState<Slot>(inferSlot(mealType, isComponent))
  const [submitting, setSubmitting] = useState(false)
  const [componentPrompt, setComponentPrompt] = useState<RecipeComponentView | null>(null)

  async function handleAdd() {
    setSubmitting(true)
    const ok = await submitOp('plan.add_entry', { recipeId, slot, assignedDate: null })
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
      // just makes it a real batch-prep task in the pool too.
      const componentRecipeId = await resolveComponentRecipeId(componentPrompt.slug)
      if (componentRecipeId !== null) {
        await submitOp('plan.add_entry', { recipeId: componentRecipeId, slot: 'batch_prep', assignedDate: null, autoAdded: true })
      }
    }
    setComponentPrompt(null)
    onAdded()
  }

  if (componentPrompt) {
    return (
      <div className="fixed inset-0 z-30 flex flex-col justify-end bg-neutral-900/40 sm:items-center sm:justify-center">
        <div className="blend-rise w-full rounded-t-[34px] bg-neutral-50 p-5 pb-8 sm:max-w-sm sm:rounded-[34px]">
          <p className="text-sm leading-[1.5] font-semibold text-neutral-800">
            This recipe needs <span className="font-bold">{componentPrompt.title}</span>, which isn't in stock. Add it to batch prep too?
          </p>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => handleAddComponent(false)}
              className="flex-1 rounded-full bg-neutral-200 px-4 py-3.5 text-sm font-bold text-neutral-800"
            >
              Not now
            </button>
            <button
              type="button"
              onClick={() => handleAddComponent(true)}
              className="flex-1 rounded-full bg-accent-700 px-4 py-3.5 text-sm font-bold text-white"
            >
              Add to batch prep
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-30 flex flex-col justify-end bg-neutral-900/40 sm:items-center sm:justify-center" onClick={onClose}>
      <div className="blend-rise w-full rounded-t-[34px] bg-neutral-50 p-4 pb-8 sm:max-w-sm sm:rounded-[34px]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-2.5">
          <h2 className="text-[22px]">Add to the pool</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cancel"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-neutral-200 text-neutral-700"
          >
            <IconClose />
          </button>
        </div>

        <p className="mt-4 mb-2 text-[10.5px] font-extrabold tracking-[0.1em] text-neutral-600">WHICH MEAL</p>
        <div className="flex flex-wrap gap-2">
          {SLOT_ORDER.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={slot === value}
              onClick={() => setSlot(value)}
              className={`rounded-full px-3.5 py-3 text-[13px] font-bold ${
                slot === value ? 'bg-sage-700 text-white' : 'bg-neutral-0 text-neutral-700'
              }`}
            >
              {SLOT_LABELS[value]}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={submitting}
          onClick={handleAdd}
          className="font-display mt-5 w-full rounded-full bg-accent-700 px-4 py-4 text-[16px] text-white disabled:opacity-50"
        >
          {submitting ? 'Adding…' : 'Add to the pool'}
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
