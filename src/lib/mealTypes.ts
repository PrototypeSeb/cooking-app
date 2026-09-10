/**
 * The `recipes.meal_type` taxonomy, mirroring the schema's CHECK constraint
 * exactly (`workers/api/migrations/0009_snacks_and_authoring.sql`).
 *
 * This used to be a file-local const inside `EditRecipe.tsx`, which was fine
 * while the meal-type dropdown was the only thing that needed it. Three
 * surfaces need it now — the recipe editor, the Recipes controls menu's
 * group-by, and the planner's snack section — so it lives here instead of
 * being copied twice more.
 *
 * Still a client-side constant rather than something the server serves, for
 * the same reason `ALLERGENS` is: it is a schema CHECK, so it changes only
 * when a migration changes it, and a round trip to learn a list that is
 * pinned in SQL buys nothing. **It must be edited in lockstep with that
 * CHECK** — and with `SLOT_MEAL_TYPES` in
 * `workers/api/src/pick/constraints.ts`, which decides which of these the
 * recommender may propose for which slot.
 *
 * Deliberately a *form* taxonomy — the shape of the dish — not a slot
 * taxonomy. 'Main' is not "dinner"; a Main is eligible for both lunch and
 * dinner, and Breakfast-for-dinner stays a feature rather than an error
 * (§6.7). `inferSlot` in `lib/slots.ts` is the one place that maps between
 * the two, and only as a default.
 */
export const MEAL_TYPES = [
  'Breakfast',
  'Sandwich/Wrap',
  'Pasta/Noodle',
  'Soup',
  'Salad',
  'Bowl',
  'Pizza',
  'Main',
  'Side',
  'Dessert',
  'Snack',
] as const

export type MealType = (typeof MEAL_TYPES)[number]

/**
 * True for a value the schema would accept. A recipe carrying something
 * outside the taxonomy (drift from an old import) is shown as its own extra
 * option rather than silently blanked — see EditRecipe's meal-type select.
 */
export function isKnownMealType(value: string | null): value is MealType {
  return value !== null && (MEAL_TYPES as readonly string[]).includes(value)
}
