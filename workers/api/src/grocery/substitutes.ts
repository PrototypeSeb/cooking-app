/**
 * §6.5.2: "Skip — substituting ... logs the swap to strengthen
 * substitutes[] over time." `ingredients.substitutes[]` is empty for all
 * 389 ingredients today (R12) — this is the mechanism that starts filling
 * it in from real shopping decisions, independent of §9.2 ever running.
 * A logged swap is recorded on BOTH ingredients (PRD's own example is
 * symmetric: "Red Onion ⇄ White Onion ⇄ Shallot").
 */
export function addSubstitute(existing: number[], newId: number): number[] {
  if (existing.includes(newId)) return existing
  return [...existing, newId].sort((a, b) => a - b)
}
