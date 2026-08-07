/**
 * Client-side slug generation for §6.8's recipe creation.
 *
 * The slug is generated on the CLIENT, not the server, because it is the
 * correlation key that makes recipe creation a single atomic batch:
 * `recipes.slug` is UNIQUE, so `create-recipe.ts`'s dependent inserts resolve
 * the new recipe's id with `(SELECT id FROM recipes WHERE slug = ?)` in the
 * same `db.batch()` as the insert itself. No round trip, no new write path.
 * See workers/api/src/import/create-recipe.ts's header.
 *
 * That also means the server rejects anything not matching /^[a-z0-9-]+$/,
 * and that a collision is a hard failure rather than a silently-renamed row —
 * hence `uniqueSlug` below.
 */

const MAX_LENGTH = 60

/**
 * Deterministic slug from a title. Always safe for the server's pattern, or
 * empty if the title contains nothing usable (emoji-only, punctuation-only)
 * — callers must handle empty rather than sending it.
 */
export function slugify(title: string): string {
  return title
    .normalize('NFKD') // "Pollo al Ajíllo" → "Pollo al Aji<combining>llo"
    .replace(/[̀-ͯ]/g, '') // …then drop the combining marks
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_LENGTH)
    .replace(/-+$/g, '') // slice() can leave a trailing hyphen
}

/**
 * `slugify` plus a short random suffix.
 *
 * Nothing server-side dedupes slugs — a collision violates the UNIQUE
 * constraint and rolls back the whole batch, losing a recipe the user just
 * confirmed. Importing the same URL twice, or two "Garlic Noodles" from
 * different sites, is entirely ordinary, so the suffix is not optional.
 *
 * A title with no usable characters still gets a valid slug from the suffix
 * alone, which keeps "never block the user on a naming technicality" true
 * without inventing a title for them.
 */
export function uniqueSlug(title: string): string {
  const suffix = Math.random().toString(36).slice(2, 6)
  const base = slugify(title)
  return base.length > 0 ? `${base}-${suffix}` : `recipe-${suffix}`
}
