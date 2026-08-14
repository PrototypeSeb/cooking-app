/**
 * Parses the 65 non-empty page bodies extracted by `pages.retrieveMarkdown`
 * (see scripts/extract.ts) into structured recipe content.
 *
 * Bodies come in two shapes, verified across all 65 before writing this:
 *
 * 1. **Cookbook-sourced** (52 meals + 7 components — the header citation
 *    plus `## Ingredients` / `## Directions` / optional `## Notes`
 *    headings, e.g.:
 *
 *      > The Wok, p. 322 — Yield: Serves 4 · Active: 10 min · Total: 10 min
 *      ## Ingredients
 *      ### Pizza Dough          ← optional group subheading
 *      - ¼ cup (60 ml) dashi
 *      ## Directions
 *      1. Whisk together …
 *      ## Notes
 *
 *    This is real structured content: `parseCookbookBody` returns
 *    ingredient groups and numbered steps for these.
 *
 * 2. **Free text** (13 `Original`-origin meals) — no headings at all,
 *    just prose. These are NOT pretended into steps; the whole body goes
 *    to `recipes.notes` and `hasStructuredContent` is false so the
 *    transform doesn't fabricate a step list from something that isn't one.
 *
 * One real edge case, found while building this rather than assumed away:
 * one component body ("Shredded Chicken Filling", The Dominican Kitchen
 * p. 46) has the cookbook heading shape but placeholder content — the page
 * was never photographed, so both sections literally read "Not captured."
 * A line matching /^not captured\b/i is recognized as a placeholder, not
 * real content, and dropped rather than becoming a fake single-item
 * ingredient list or a one-step recipe that says "Not captured."
 */

import { parseIngredientLine } from './units.ts'

const PLACEHOLDER_LINE = /^not captured\b/i

// D6 / CLAUDE.md: "No peanuts, ever." Found while validating this parser
// against the real bodies, not anticipated up front — two Wok recipes
// mark a peanut garnish with markdown strikethrough specifically because
// the household has a peanut allergy: e.g.
//   "~~Crushed roasted peanuts~~ (omitted — peanut allergy)"
// The source is telling us this ingredient is explicitly NOT used. A
// naive parse would still create a row for it (garbled with `~~`, but
// still literally named "peanut" on a real recipe) — the opposite of
// what the line means and a direct contradiction of the hard rule. Any
// struck-through or "(omitted ...)" line is dropped, not parsed.
const OMITTED_LINE = /~~.*~~|\(omitted\b/i

// Design-critique finding (2026-08-09, `.impeccable/critique/`): live-
// confirmed on Greek Pizza Night's real body — "Reserved flour" and
// "Reserved water" as their own bullet lines, meaning "use some of the
// flour/water already measured out earlier in THIS recipe," not a
// separate thing to buy. There's no amount attached (nothing would be
// lost by dropping them) and no ingredient in the 389-row master could
// ever legitimately match "Reserved flour" as a name, so unmatched it
// became a literal, unpurchasable grocery-list line — the exact "internal
// fragment reaching the shopper's screen" the critique flagged. Same
// treatment as `PLACEHOLDER_LINE`/`OMITTED_LINE`: recognized and dropped
// at parse time, not stored as content that was never really an
// ingredient.
const RESERVED_LINE = /^reserved\s/i

// The Wok's standard neutral-oil ingredient line lists peanut oil as one
// of several interchangeable options — "peanut, rice bran, or other
// neutral oil" — appearing 25 times across the extracted bodies. This is
// NOT a peanut ingredient; it's generic frying-oil guidance, and every
// one of these recipes is in fact linked (in Notion) to a generic oil
// ingredient, never a peanut-specific one (confirmed: no ingredient named
// after peanut exists anywhere in the 389-row master — and "Vegetable
// Oil" is the master's only generic, non-varietal oil entry, confirmed
// against the real 389 rows). Left alone, this phrase's naive first-comma
// split would still produce a bare "peanut" descriptor — so it's
// normalized *before* that split happens, the same way the struck-through
// lines above are handled: the word "peanut" must never survive into a
// stored ingredient line for any reason.
//
// Design-critique finding (2026-08-09): normalizing to the vaguer
// "neutral oil" (rather than the master's actual name) meant this text
// never matched anything — live-confirmed as a duplicate "Vegetable Oil"
// line on Recipe Detail (one bare, one carrying the real quantity under
// the unmatched "neutral oil" text). Normalizing straight to "vegetable
// oil" lets the ordinary exact-match tier in `matchDescriptorToIngredient`
// resolve it like any other ingredient, instead of relying on generic
// substring matching to bridge a gap it was never going to close.
const PEANUT_OIL_ALTERNATIVE = /peanut,\s*(?:rice bran,\s*)?or\s+other\s+neutral\s+oil/gi

function normalizeIngredientLine(raw: string): string {
  return raw.replace(PEANUT_OIL_ALTERNATIVE, 'vegetable oil')
}

export interface ParsedIngredientBullet {
  raw: string
  group: string | null
  amount: number | null
  unit: string | null
  descriptor: string
  prepNote: string | null
}

export interface ParsedCookbookBody {
  hasStructuredContent: boolean
  servings: number | null
  prepMinutes: number | null
  ingredients: ParsedIngredientBullet[]
  steps: string[]
  notes: string | null
}

/** "12 servings" / "10-12 servings" / "Serves 4" / "Serves 4 as a side" / "1 serving" → 12 | 10 | 4 | 4 | 1 */
function parseServings(headerLine: string): number | null {
  const m = headerLine.match(/Yield:\s*(?:Serves\s*)?(\d+)/i)
  return m ? Number(m[1]) : null
}

/** "Prep: 15 minutes" / "Prep: 1 hour" / "Active: 10 min" → minutes */
function parsePrepMinutes(headerLine: string): number | null {
  const m = headerLine.match(/(?:Prep|Active):\s*(\d+)\s*(hour|hr|min)/i)
  if (!m) return null
  const value = Number(m[1])
  return /hour|hr/i.test(m[2]) ? value * 60 : value
}

export function parseCookbookBody(markdown: string): ParsedCookbookBody {
  const lines = markdown.split('\n')
  const headerLine = lines[0] ?? ''

  const servings = parseServings(headerLine)
  const prepMinutes = parsePrepMinutes(headerLine)

  let section: 'ingredients' | 'directions' | 'notes' | null = null
  let group: string | null = null
  const ingredients: ParsedIngredientBullet[] = []
  const stepLines: string[] = []
  const noteLines: string[] = []

  for (const line of lines.slice(1)) {
    const h2 = line.match(/^##\s+(.*)/)
    if (h2) {
      const heading = h2[1].trim().toLowerCase()
      section = heading === 'ingredients' ? 'ingredients' : heading === 'directions' ? 'directions' : heading === 'notes' ? 'notes' : null
      group = null
      continue
    }
    const h3 = line.match(/^###\s+(.*)/)
    if (h3 && section === 'ingredients') {
      group = h3[1].trim()
      continue
    }

    if (section === 'ingredients') {
      const bullet = line.match(/^\s*[-*]\s+(.*)/)
      if (!bullet) continue
      const raw = bullet[1].trim()
      if (PLACEHOLDER_LINE.test(raw) || OMITTED_LINE.test(raw) || RESERVED_LINE.test(raw)) continue
      const parsed = parseIngredientLine(normalizeIngredientLine(raw))
      ingredients.push({ raw, group, ...parsed })
    } else if (section === 'directions') {
      const step = line.match(/^\s*(?:\d+\.|[-*])\s+(.*)/)
      if (!step) continue
      const text = step[1].trim()
      if (PLACEHOLDER_LINE.test(text)) continue
      stepLines.push(text)
    } else if (section === 'notes') {
      const bullet = line.match(/^\s*[-*]\s+(.*)/)
      const text = (bullet ? bullet[1] : line).trim()
      if (text.length > 0) noteLines.push(text)
    }
  }

  return {
    hasStructuredContent: ingredients.length > 0 || stepLines.length > 0,
    servings,
    prepMinutes,
    ingredients,
    steps: stepLines,
    notes: noteLines.length > 0 ? noteLines.join('\n') : null,
  }
}
