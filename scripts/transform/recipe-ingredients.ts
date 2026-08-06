/**
 * Builds `recipe_ingredients` rows for one recipe from two inputs: the
 * ingredients Notion already links to it (always present, never has
 * amounts) and, for the 59 recipes with a parsed cookbook body, the
 * amount/unit/group data extracted from that body's `## Ingredients`
 * bullets.
 *
 * The matching is deliberately scoped to *this recipe's own* linked
 * ingredients (~10-15 candidates), never the full 389-row master — that's
 * what keeps `matchDescriptorToIngredient` (units.ts) precise enough to
 * trust instead of just guessing at the closest name in a much bigger
 * haystack.
 */
import type { ParsedCookbookBody } from './cookbook-parser.ts'
import { matchDescriptorToIngredient, type MatchCandidate } from './units.ts'

export interface RecipeIngredientRow {
  ingredientId: number | null
  displayText: string | null
  amount: number | null
  unit: string | null
  prepNote: string | null
  ingredientGroup: string | null
  isOptional: boolean
  displayOrder: number
}

export function buildRecipeIngredientRows(
  linked: MatchCandidate[],
  parsed: ParsedCookbookBody | null,
): RecipeIngredientRow[] {
  // No structured body (either no body at all, or a free-text one) —
  // one unenriched row per linked ingredient, exactly what Phase 0's
  // raw loader would have produced, ordered as Notion returned them.
  if (parsed === null || !parsed.hasStructuredContent) {
    return linked.map((ingredient, i) => ({
      ingredientId: ingredient.id,
      displayText: null,
      amount: null,
      unit: null,
      prepNote: null,
      ingredientGroup: null,
      isOptional: false,
      displayOrder: i,
    }))
  }

  const unmatchedLinked = [...linked]
  const rows: RecipeIngredientRow[] = []
  let order = 0

  for (const line of parsed.ingredients) {
    const match = matchDescriptorToIngredient(line.descriptor, unmatchedLinked)
    if (match) {
      rows.push({
        ingredientId: match.id,
        displayText: null,
        amount: line.amount,
        unit: line.unit,
        prepNote: line.prepNote,
        ingredientGroup: line.group,
        isOptional: false,
        displayOrder: order++,
      })
      unmatchedLinked.splice(unmatchedLinked.findIndex((c) => c.id === match.id), 1)
    } else {
      // Falls back to the full original bullet when the amount/unit
      // parse consumed everything and left an empty descriptor (§5.3:
      // never a blank line — show the source text rather than nothing).
      const displayText = line.descriptor.trim().length > 0 ? line.descriptor : line.raw
      rows.push({
        ingredientId: null,
        displayText,
        amount: line.amount,
        unit: line.unit,
        prepNote: line.prepNote,
        ingredientGroup: line.group,
        isOptional: false,
        displayOrder: order++,
      })
    }
  }

  // Linked ingredients Notion has but the body text never mentioned by
  // name (rare — happens when a line's phrasing didn't match) still get
  // a row, just without amount/unit, appended after the body-derived ones.
  for (const ingredient of unmatchedLinked) {
    rows.push({
      ingredientId: ingredient.id,
      displayText: null,
      amount: null,
      unit: null,
      prepNote: null,
      ingredientGroup: null,
      isOptional: false,
      displayOrder: order++,
    })
  }

  return rows
}
