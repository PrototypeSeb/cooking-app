/**
 * §9.5 point 3: "Anything unmatched gets a clean typographic placeholder
 * card." 146 of 232 recipes currently have no photo — this is not an
 * edge case, it's the majority of a photo-forward grid, so it has to
 * read as calm and intentional rather than a broken-image state.
 *
 * ORIGINAL DIRECTION (kept for the record — it's being reversed below, not
 * silently dropped): purely typographic, no icon, no illustration, no
 * per-recipe hashed color, on the reasoning that "a placeholder that tried
 * to look 'fun' per-recipe would make the honest gap look like decoration
 * instead of a to-do."
 *
 * REVERSED on direct user feedback (2026-08-17): "using the recipes page
 * without images is becoming a little tiresome... I will find trouble
 * using this easily if I don't have images associated with the meals."
 * With 146/232 tiles sharing one flat neutral-100 rectangle, the grid
 * wasn't scannable — every placeholder looked identical, so a phone that's
 * mostly placeholders (the majority state, not the edge case) had nothing
 * for the eye to land on while scrolling. In practice, scannability wins
 * over "don't decorate the gap." Each photo-less recipe now gets a small,
 * deterministic visual identity: a hash of its own title selects one of
 * five tints, all drawn from the existing warm-neutral/sage tokens in
 * index.css's `@theme` block — no new colors, nothing outside that
 * palette, no randomness. Same recipe, same tint, every render. Still no
 * icon or illustration and the title is still the dominant element — the
 * "honest gap, not decoration" spirit survives as "vary the background,
 * don't invent imagery."
 *
 * Contrast (WCAG AA, 4.5:1 floor): this file has a real history of
 * shipping combos that measured well under that floor on real hardware
 * (see the git-blame'd fixes this comment used to sit next to — -400/-500
 * text on -100 backgrounds measured ~2.2–2.5:1). Every {background, text}
 * pair below was computed from the actual hex values behind these tokens,
 * not eyeballed, and all clear the floor with margin:
 *   neutral-100 bg / neutral-800 title → 11.09:1   neutral-600 secondary → 5.16:1
 *   accent-50   bg / accent-800  title →  9.48:1   accent-600  secondary → 5.66:1
 *   accent-100  bg / accent-800  title →  8.38:1   accent-700  secondary → 6.66:1
 *   accent-200  bg / accent-900  title →  7.72:1   accent-800  secondary → 6.61:1
 *   neutral-200 bg / neutral-800 title →  9.77:1   neutral-700 secondary → 6.71:1
 */

interface PlaceholderVariant {
  bg: string
  title: string
  secondary: string
}

// Five tints across the two token families already in the palette — enough
// spread that adjacent grid cards are visually distinguishable at a
// glance, not so many that the grid starts to look like a rainbow.
const VARIANTS: PlaceholderVariant[] = [
  { bg: 'bg-neutral-100', title: 'text-neutral-800', secondary: 'text-neutral-600' },
  { bg: 'bg-accent-50', title: 'text-accent-800', secondary: 'text-accent-600' },
  { bg: 'bg-accent-100', title: 'text-accent-800', secondary: 'text-accent-700' },
  { bg: 'bg-accent-200', title: 'text-accent-900', secondary: 'text-accent-800' },
  { bg: 'bg-neutral-200', title: 'text-neutral-800', secondary: 'text-neutral-700' },
]

/** Deterministic djb2-style string hash — not cryptographic, doesn't need
 * to be, just needs to always land on the same variant for the same title
 * so a recipe's placeholder never changes between renders, page loads, or
 * grid positions. */
function hashTitle(title: string): number {
  let hash = 5381
  for (let i = 0; i < title.length; i++) {
    hash = (hash * 33) ^ title.charCodeAt(i)
  }
  return hash >>> 0
}

function variantFor(title: string): PlaceholderVariant {
  return VARIANTS[hashTitle(title) % VARIANTS.length]
}

export function RecipePlaceholderArt({
  title,
  cuisine,
  compact = false,
}: {
  title: string
  cuisine: string | null
  /** Small square thumbnail contexts (PlanEntryCard, FreezerStrip — 48-56px)
   * where the full title/cuisine text can't render legibly. Falls back to a
   * single typographic initial rather than shrinking text past reading —
   * still purely typographic, no icon or illustration, and takes the same
   * deterministic per-recipe tint as the full-size variant so a recipe
   * reads as the same placeholder wherever it's shown compact. */
  compact?: boolean
}) {
  const variant = variantFor(title)

  if (compact) {
    return (
      <div className={`flex h-full w-full items-center justify-center ${variant.bg}`} aria-hidden>
        <span className={`text-lg font-medium ${variant.title}`}>{title.trim().charAt(0).toUpperCase()}</span>
      </div>
    )
  }
  return (
    <div className={`flex h-full w-full flex-col items-center justify-center gap-1 p-4 text-center ${variant.bg}`}>
      <span className={`line-clamp-3 text-sm leading-snug font-medium ${variant.title}`}>{title}</span>
      {cuisine && <span className={`text-xs ${variant.secondary}`}>{cuisine}</span>}
    </div>
  )
}
