import { useEffect, useState } from 'react'
import { fetchRecipes, imageUrl, submitOp, type RecipeSummary, type Slot } from '../lib/api'
import { useVisualViewport } from '../lib/useVisualViewport'

/** Minimal recipe search for adding a meal into a specific Plan slot. */
export function RecipePickerSheet({ slot, onClose, onPicked }: { slot: Slot; onClose: () => void; onPicked: () => void }) {
  const [recipes, setRecipes] = useState<RecipeSummary[]>([])
  const [query, setQuery] = useState('')
  const [addingId, setAddingId] = useState<number | null>(null)
  // Recipe ids added this session. Keyed by recipe id (not list position) so
  // a row that scrolls out of `results` — because the query changed and it
  // no longer matches, then a later query brings it back — is still shown
  // checked. A plain "last added id" wouldn't survive that round trip.
  const [addedIds, setAddedIds] = useState<Set<number>>(new Set())
  // iOS Safari shrinks only the *visual* viewport for the keyboard, never
  // the layout viewport `fixed` is measured against — without this, the
  // keyboard covers this sheet's header/search input. See
  // src/lib/useVisualViewport.ts for the full explanation.
  const { height: viewportHeight, offsetTop: viewportOffsetTop } = useVisualViewport()

  useEffect(() => {
    fetchRecipes().then(setRecipes)
  }, [])

  const q = query.trim().toLowerCase()
  // Below the query-length-0 check: a real search still wins over the
  // recency default the instant a query exists (P3 fix — before, an empty
  // query showed nothing at all, no way to browse without already knowing
  // the exact title, a real step down from the Recipe Library it's
  // standing in for here).
  const recent = [...recipes]
    .filter((r) => !r.isComponent)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 12)
  const results = q.length === 0 ? recent : recipes.filter((r) => !r.isComponent && r.title.toLowerCase().includes(q)).slice(0, 30)

  // Multi-add (direct user feedback): tapping a row adds that recipe and
  // leaves the sheet open — search text intact — so the next recipe can be
  // found and added without re-opening the sheet from "+ dinner" each time.
  async function handleAdd(recipe: RecipeSummary) {
    if (addedIds.has(recipe.id) || addingId !== null) return
    setAddingId(recipe.id)
    const ok = await submitOp('plan.add_entry', { recipeId: recipe.id, slot, assignedDate: null })
    setAddingId(null)
    if (ok) setAddedIds((prev) => new Set(prev).add(recipe.id))
    // `ok` here only means "queued" (see api.ts's submitOp contract) — never
    // "server confirmed", and it never carries the new entry's id back. That
    // is exactly why the checkbox below is one-way: without a real entry id
    // there is nothing safe to submit `plan.remove_entry` for, and guessing
    // would risk deleting the wrong plan entry. See the row rendering below.
  }

  // "Close" while nothing was added (matches the pre-existing contract:
  // dismiss with no change). Once at least one recipe was added, dismissing
  // means "I'm done adding" — call `onPicked`, whose existing contract in
  // Plan.tsx is "close the sheet and reload the plan". `onPicked` is
  // intentionally never called per-add (that was the old one-add-and-close
  // behavior); it fires exactly once, on dismissal, iff addedIds is non-empty.
  function handleDismiss() {
    if (addedIds.size > 0) onPicked()
    else onClose()
  }

  return (
    <div
      className="fixed inset-x-0 z-30 flex flex-col justify-end bg-neutral-900/40 sm:items-center sm:justify-center"
      style={{ top: viewportOffsetTop, height: viewportHeight }}
    >
      <div
        className="flex w-full flex-col rounded-t-2xl bg-neutral-0 sm:max-w-md sm:rounded-2xl"
        style={{ maxHeight: viewportHeight * 0.8 }}
      >
        <div className="flex items-center justify-between border-b border-neutral-200 p-4">
          <h2 className="text-sm font-medium text-neutral-700">Add a recipe</h2>
          <button type="button" onClick={handleDismiss} className="text-sm font-medium text-accent-600 hover:text-accent-700">
            {addedIds.size > 0 ? `Done (${addedIds.size} added)` : 'Close'}
          </button>
        </div>
        <div className="p-4">
          <input
            type="search"
            autoFocus
            placeholder="Search recipes…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full rounded-lg border border-neutral-300 bg-neutral-0 px-3 py-2.5 text-base text-neutral-800 outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-200"
          />
        </div>
        <div className="flex-1 overflow-y-auto px-2 pb-4">
          {q.length === 0 && recent.length > 0 && (
            <p className="px-2 pt-1 pb-2 text-xs font-medium text-neutral-400">Recently added</p>
          )}
          {q.length === 0 && recent.length === 0 && (
            <p className="px-2 py-4 text-center text-sm text-neutral-400">Start typing to search.</p>
          )}
          {q.length > 0 && results.length === 0 && <p className="px-2 py-4 text-center text-sm text-neutral-500">No matches.</p>}
          {results.map((recipe) => {
            const added = addedIds.has(recipe.id)
            const busy = addingId === recipe.id
            const disabled = added || addingId !== null
            return (
              // The whole row is the checkbox — not just a small square next
              // to it — because this is a rapid-add flow: after the redesign
              // above (checking a row keeps the sheet open) the row gets
              // tapped many times per visit, and a narrow hit target would
              // turn "tap the next result" into "hunt for the checkbox". A
              // real `role="checkbox"` (not a bare styled div) with
              // `aria-checked` and the recipe title as its accessible name
              // keeps this a genuine checkbox for assistive tech even though
              // it's one element, not an <input> + label pair.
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
                className={`flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent-400 ${
                  disabled ? 'cursor-default' : 'cursor-pointer hover:bg-neutral-50'
                } ${busy ? 'opacity-50' : ''}`}
              >
                <span
                  aria-hidden="true"
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border-2 ${
                    added ? 'border-accent-600 bg-accent-600 text-white' : 'border-neutral-300 bg-neutral-0'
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
                <span className="min-w-0 flex-1 truncate text-sm text-neutral-800">{recipe.title}</span>
                {busy && <span className="shrink-0 text-xs text-neutral-400">Adding…</span>}
                {added && !busy && <span className="shrink-0 text-xs font-medium text-accent-600">Added</span>}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
