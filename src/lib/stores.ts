/**
 * The five stores the household actually shops, plus Online.
 *
 * Mirrors the `ingredients.default_store` CHECK constraint exactly
 * (`workers/api/migrations/0001_initial_schema.sql`), and the server
 * re-validates against the same list — a client that sends anything else
 * gets rejected rather than silently writing a store that breaks the
 * grocery list's walk order.
 *
 * PRD §3 calls these "five stores with deliberate lanes": Food Lion is the
 * catch-all, GMart is Asian and forty minutes away, Aldi is cost, Compare
 * Foods is Latin, Sam's Club is bulk. That distance is why `is_specialty`
 * is a generated column over GMart and Compare Foods — a trip to either is
 * a decision, not an errand.
 *
 * Extracted from `IngredientDetailModal`'s file-local `STORE_OPTIONS` once
 * a third and fourth surface needed it (the ingredient editor and the
 * cleanup queue's create-new form). Same reasoning as `lib/mealTypes.ts`.
 */
export const STORES = ['Food Lion', 'GMart', 'Aldi', 'Compare Foods', "Sam's Club", 'Online'] as const

export type Store = (typeof STORES)[number]

export function isKnownStore(value: string | null): value is Store {
  return value !== null && (STORES as readonly string[]).includes(value)
}
