/**
 * Deterministic slugging for recipes.
 *
 * Same base algorithm as Phase 0's scripts/seed-raw.ts (kept identical —
 * no reason to slug differently the second time around), extended for one
 * new problem the raw loader didn't have to solve: this transform can be
 * re-run against a fresh `npm run extract` snapshot (§9.4's month-long
 * parallel run implies exactly that), and Notion's row order is not
 * guaranteed stable across pulls. A `uniqueSlug()` that disambiguates
 * collisions by first-seen-wins (as seed-raw.ts did) would silently
 * reassign "bibimbap" vs "bibimbap-2" between runs for the two real
 * duplicate titles found in the live data (Bibimbap, Gochujang Beef —
 * confirmed via query, not a hypothetical). A slug is a URL — it must not
 * move. So collisions are broken by a short suffix of the Notion page id
 * itself, which is stable across every re-extraction.
 */

export function slugify(title: string, fallbackId: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return base.length > 0 ? base : `untitled-${fallbackId.slice(0, 8)}`
}

/**
 * Slugs every (title, pageId) pair in one deterministic pass. Any title
 * that collides with another gets `-<first 4 chars of its own page id>`
 * appended to every one of its occurrences (including the first) — so
 * the result never depends on array order, only on which titles collide.
 */
export function slugifyAll(items: Array<{ title: string; pageId: string }>): Map<string, string> {
  const baseCounts = new Map<string, number>()
  for (const { title, pageId } of items) {
    const base = slugify(title, pageId)
    baseCounts.set(base, (baseCounts.get(base) ?? 0) + 1)
  }

  const result = new Map<string, string>()
  for (const { title, pageId } of items) {
    const base = slugify(title, pageId)
    const slug = (baseCounts.get(base) ?? 0) > 1 ? `${base}-${pageId.slice(0, 4)}` : base
    result.set(pageId, slug)
  }
  return result
}
