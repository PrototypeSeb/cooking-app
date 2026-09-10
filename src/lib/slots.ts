import type { Slot } from './api'

export const SLOT_ORDER: Slot[] = ['dinner', 'lunch', 'breakfast', 'snack', 'batch_prep']

/** Singular, for a control that adds one meal to this slot. */
export const SLOT_LABELS: Record<Slot, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
  batch_prep: 'Batch prep',
}

/** Plural, for a section heading over several meals. */
export const SLOT_SECTION_LABELS: Record<Slot, string> = {
  breakfast: 'Breakfasts',
  lunch: 'Lunches',
  dinner: 'Dinners',
  // Not "Snacks" — the section also carries desserts and sides, which are
  // the two meal types the recommender could previously propose for no slot
  // at all. See pick/constraints.ts's SLOT_MEAL_TYPES.
  snack: 'Snacks & Extras',
  batch_prep: 'Batch prep',
}

/**
 * Which slot a recipe lands in when nobody has been asked.
 *
 * §6.5's rule is that "slot eligibility is driven by `meal_type` —
 * Breakfast-type recipes default to the breakfast slot — but any recipe
 * can be dragged into any slot. Breakfast for dinner is a feature, not an
 * error." This is only the *default*; nothing here constrains anything.
 *
 * Extracted from AddToPlanSheet with the Blend redesign because the
 * library's one-tap "Add to the pool" needs the same answer, and the
 * version living inside that sheet only handled Breakfast — everything
 * else, lunches and batch prep included, silently became dinner. A lunch
 * dish added from the library would have landed under "Dinners" on the
 * pool screen with no way to move it, which is exactly the kind of quiet
 * wrongness that makes someone stop trusting a list.
 *
 * `isComponent` wins over `mealType` deliberately: a component is a thing
 * you make in advance to use later, which is what the batch-prep slot is
 * for, regardless of what meal it eventually ends up in.
 *
 * The `'Lunch'`, `'Batch prep'`, `'Batch Prep'` and `'Component'` cases this
 * used to carry were dead: none of them is a value `recipes.meal_type`
 * accepts (see MEAL_TYPES in lib/mealTypes.ts, and the schema CHECK it
 * mirrors), so they could never match and only made the mapping look richer
 * than it was. Removed rather than left as decoration.
 */
export function inferSlot(mealType: string | null, isComponent = false): Slot {
  if (isComponent) return 'batch_prep'
  switch (mealType) {
    case 'Breakfast':
      return 'breakfast'
    case 'Snack':
      return 'snack'
    default:
      return 'dinner'
  }
}
