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
export function RecipePlaceholderArt({ title, cuisine }: { title: string; cuisine: string | null }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-neutral-100 p-4 text-center">
      <span className="line-clamp-3 text-sm leading-snug font-medium text-neutral-500">{title}</span>
      {cuisine && <span className="text-xs text-neutral-400">{cuisine}</span>}
    </div>
  )
}
