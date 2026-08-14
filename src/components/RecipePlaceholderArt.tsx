/**
 * §9.5 point 3: "Anything unmatched gets a clean typographic placeholder
 * card." 146 of 232 recipes currently have no photo — this is not an
 * edge case, it's the majority of a photo-forward grid, so it has to
 * read as calm and intentional rather than a broken-image state.
 *
 * Purely typographic by design (no icon, no illustration, no per-recipe
 * hashed color) — a placeholder that tried to look "fun" per-recipe would
 * make the honest gap look like decoration instead of a to-do.
 */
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
   * still purely typographic, same neutral-100/neutral-600 pairing, no
   * icon or per-recipe color, so it reads as the same placeholder family. */
  compact?: boolean
}) {
  if (compact) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-neutral-100" aria-hidden>
        <span className="text-lg font-medium text-neutral-600">{title.trim().charAt(0).toUpperCase()}</span>
      </div>
    )
  }
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-neutral-100 p-4 text-center">
      {/* neutral-600/-700 on neutral-100, not the lighter -400/-500 this
          started as: this is the majority state of the grid (146/232 of
          the library has no photo), and it needs to read in the same
          bright kitchen/aisle light the rest of the app is built for —
          -400 on -100 measures ~2.2:1, well under WCAG AA's 4.5:1 floor. */}
      <span className="line-clamp-3 text-sm leading-snug font-medium text-neutral-700">{title}</span>
      {cuisine && <span className="text-xs text-neutral-600">{cuisine}</span>}
    </div>
  )
}
