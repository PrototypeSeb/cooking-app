import { useEffect, useState } from 'react'
import { fetchRecipes, imageUrl, submitOp, type RecipeSummary, type Slot } from '../lib/api'
import { useVisualViewport } from '../lib/useVisualViewport'

/** Minimal recipe search for adding a meal into a specific Plan slot. */
export function RecipePickerSheet({ slot, onClose, onPicked }: { slot: Slot; onClose: () => void; onPicked: () => void }) {
  const [recipes, setRecipes] = useState<RecipeSummary[]>([])
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState<number | null>(null)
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

  async function handlePick(recipe: RecipeSummary) {
    setAdding(recipe.id)
    const ok = await submitOp('plan.add_entry', { recipeId: recipe.id, slot, assignedDate: null })
    setAdding(null)
    if (ok) onPicked()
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
          <button type="button" onClick={onClose} className="text-sm text-neutral-500 hover:text-neutral-700">
            Close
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
          {results.map((recipe) => (
            <button
              key={recipe.id}
              type="button"
              disabled={adding !== null}
              onClick={() => handlePick(recipe)}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-neutral-50 disabled:opacity-50"
            >
              <div className="h-10 w-10 shrink-0 overflow-hidden rounded-md bg-neutral-100">
                {recipe.heroImageKey && <img src={imageUrl(recipe.heroImageKey, 'thumb')} alt="" className="h-full w-full object-cover" />}
              </div>
              <span className="min-w-0 flex-1 truncate text-sm text-neutral-800">{recipe.title}</span>
              {adding === recipe.id && <span className="shrink-0 text-xs text-neutral-400">Adding…</span>}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
