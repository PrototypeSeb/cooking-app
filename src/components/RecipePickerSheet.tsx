import { useEffect, useState } from 'react'
import { fetchRecipes, imageUrl, submitOp, type RecipeSummary, type Slot } from '../lib/api'
import { inferSlot, SLOT_SECTION_LABELS } from '../lib/slots'

/**
 * Inline recipe search-and-add for Pick's "Search" section (session 9,
 * direct user request: "search for and add recipes by typing them in
 * directly"). This component used to be a bottom-sheet modal opened from a
 * "+ dinner"-style button on the pre-Blend day-grid Plan screen — a fixed
 * backdrop sized off the visual viewport (`useVisualViewport`), a single
 * `slot` prop applied to every add, `onClose`/`onPicked` callbacks for
 * dismissing it. That call site died with the Blend redesign and nothing
 * replaced it; this file has had no caller anywhere but its own test since.
 *
 * What changed reviving it as an inline, always-on section instead of a
 * sheet:
 *   - No backdrop, no `fixed` positioning, no viewport-based sizing at
 *     all. An element in normal document flow never sits under the iOS
 *     keyboard the way a `fixed`, bottom-anchored sheet does — the page
 *     just scrolls, so `useVisualViewport` (still needed by Grocery's
 *     SubstitutePicker, which IS still a real fixed sheet) doesn't apply
 *     here and was dropped rather than carried over unused.
 *   - No fixed `slot` prop. The old sheet was opened from a specific
 *     slot's own "+" button, so every add in that sheet used that slot.
 *     Pick's board now has a section per slot, so each result picks its
 *     OWN destination via `inferSlot(recipe.mealType, recipe.isComponent)`
 *     — the same function every other one-tap "add to the pool" entry
 *     point in the app already uses (RecipeLibrary's card, AddToPlanSheet).
 *   - `onAdded(recipe, slot)` replaces `onClose`/`onPicked`: there is
 *     nothing here to close, so Pick just needs to know what landed where,
 *     to flash a toast and overlay it onto "Current plan" immediately (see
 *     Pick.tsx's own comment on why that overlay exists).
 *
 * What's unchanged: `fetchRecipes()` on mount, a 12-item "recently added"
 * default before any query (P3 fix from the sheet era — an empty query
 * used to show nothing, a real step down from Recipe Library), a real
 * query overriding that the instant it's non-empty, results capped at 30,
 * components excluded, multi-add that never removes a row from the list
 * (checking one just marks it and moves on), and the one-way
 * `role="checkbox"` row — see `handleAdd`'s comment for why unchecking
 * can't safely undo the add.
 */
export function RecipePickerSheet({ onAdded }: { onAdded: (recipe: RecipeSummary, slot: Slot) => void }) {
  const [recipes, setRecipes] = useState<RecipeSummary[]>([])
  const [query, setQuery] = useState('')
  const [addingId, setAddingId] = useState<number | null>(null)
  // Recipe ids added this visit. Keyed by recipe id (not list position) so
  // a row that scrolls out of `results` — because the query changed and it
  // no longer matches, then a later query brings it back — is still shown
  // checked.
  const [addedIds, setAddedIds] = useState<Set<number>>(new Set())

  useEffect(() => {
    fetchRecipes().then(setRecipes)
  }, [])

  const q = query.trim().toLowerCase()
  // Empty query shows nothing (2026-09-10). This used to fall back to the
  // twelve most recently added recipes under a "Recently added" heading —
  // a sensible default for the sheet this component used to be, and dead
  // weight now that it is the first section of the planner. Sebastian's
  // read: it is not what he came to this box for. The section exists for
  // "I already know I want X", so until he types there is nothing to show,
  // and twelve rows of chrome above "Current plan" only pushed the rest of
  // the page down.
  const results = q.length === 0 ? [] : recipes.filter((r) => !r.isComponent && r.title.toLowerCase().includes(q)).slice(0, 30)

  async function handleAdd(recipe: RecipeSummary) {
    if (addedIds.has(recipe.id) || addingId !== null) return
    const slot = inferSlot(recipe.mealType, recipe.isComponent)
    setAddingId(recipe.id)
    const ok = await submitOp('plan.add_entry', { recipeId: recipe.id, slot, assignedDate: null })
    setAddingId(null)
    if (ok) {
      setAddedIds((prev) => new Set(prev).add(recipe.id))
      onAdded(recipe, slot)
    }
    // `ok` here only means "queued" (see api.ts's submitOp contract) — never
    // "server confirmed", and it never carries the new entry's id back. That
    // is exactly why the checkbox is one-way: without a real entry id there
    // is nothing safe to submit `plan.remove_entry` for, and guessing would
    // risk deleting the wrong plan entry.
  }

  return (
    <section className="flex flex-col gap-2 rounded-[26px] bg-neutral-0 p-3 shadow-sm shadow-neutral-900/8">
      <span className="px-1 text-[10.5px] font-extrabold tracking-[0.1em] text-neutral-600">SEARCH</span>
      <input
        type="search"
        placeholder="Search recipes to add…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="w-full rounded-full border border-neutral-300 bg-neutral-0 px-4 py-3 text-base text-neutral-800 outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-200"
      />
      <div className="flex max-h-64 flex-col gap-0.5 overflow-y-auto">
        {q.length === 0 && <p className="px-2 py-3 text-center text-sm font-semibold text-neutral-600">Type a recipe you already want.</p>}
        {q.length > 0 && results.length === 0 && <p className="px-2 py-4 text-center text-sm font-semibold text-neutral-700">No matches.</p>}
        {results.map((recipe) => {
          const added = addedIds.has(recipe.id)
          const busy = addingId === recipe.id
          const disabled = added || addingId !== null
          return (
            // The whole row is the checkbox, not just a small square beside
            // it — this is a rapid-add flow, so a narrow hit target would
            // turn "tap the next result" into "hunt for the checkbox". A
            // real `role="checkbox"` (not a bare styled div), `aria-checked`
            // and the title as its accessible name keep this a genuine
            // checkbox for assistive tech even though it's one element.
            <div
              key={recipe.id}
              role="checkbox"
              aria-checked={added}
              aria-label={recipe.title}
              aria-disabled={disabled || undefined}
              tabIndex={0}
              onClick={() => handleAdd(recipe)}
              onKeyDown={(e) => {
                if (e.key === ' ' || e.key === 'Enter') {
                  e.preventDefault()
                  handleAdd(recipe)
                }
              }}
              className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent-400 ${
                disabled ? 'cursor-default' : 'cursor-pointer hover:bg-neutral-50'
              } ${busy ? 'opacity-50' : ''}`}
            >
              <span
                aria-hidden="true"
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border-2 ${
                  added ? 'border-accent-600 bg-accent-700 text-white' : 'border-neutral-300 bg-neutral-0'
                }`}
              >
                {added && (
                  <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <path d="M3 8.5L6.5 12L13 4.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </span>
              <div className="h-10 w-10 shrink-0 overflow-hidden rounded-md bg-neutral-100">
                {recipe.heroImageKey && <img src={imageUrl(recipe.heroImageKey, 'thumb')} alt="" className="h-full w-full object-cover" />}
              </div>
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-neutral-800">{recipe.title}</span>
              <span className="shrink-0 text-[11px] font-bold text-neutral-600">{SLOT_SECTION_LABELS[inferSlot(recipe.mealType, recipe.isComponent)]}</span>
              {busy && <span className="shrink-0 text-xs text-neutral-600">Adding…</span>}
              {added && !busy && <span className="shrink-0 text-xs font-bold text-accent-800">Added</span>}
            </div>
          )
        })}
      </div>
    </section>
  )
}
