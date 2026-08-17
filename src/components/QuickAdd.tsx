import { useEffect, useRef, useState } from 'react'
import { searchIngredients, submitOp, type IngredientSearchResult } from '../lib/api'
import { useVisualViewport } from '../lib/useVisualViewport'

/**
 * F9 (§6.9) — quick ingredient lookup & add. "Type three characters →
 * matching ingredients → tap → on this week's list." Inline creation for
 * a genuinely unknown item is deliberately not built this pass (flagged
 * in docs/PROGRESS.md as the first thing cut if the session ran long) —
 * search-and-add against the 389-row master covers the common case.
 */
export function QuickAdd({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<IngredientSearchResult[]>([])
  const [adding, setAdding] = useState<number | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // Same fixed-overlay-under-the-keyboard bug as RecipePickerSheet — see
  // src/lib/useVisualViewport.ts.
  const { height: viewportHeight, offsetTop: viewportOffsetTop } = useVisualViewport()

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    if (query.trim().length < 3) {
      setResults([])
      return
    }
    let cancelled = false
    searchIngredients(query).then((r) => {
      if (!cancelled) setResults(r)
    })
    return () => {
      cancelled = true
    }
  }, [query])

  async function handleAdd(ingredient: IngredientSearchResult) {
    setAdding(ingredient.id)
    // listId is resolved server-side against the current active list —
    // grocery.add_manual only needs the ingredient reference.
    const ok = await submitOp('grocery.add_manual', { listId: null, ingredientId: ingredient.id })
    setAdding(null)
    if (ok) onAdded()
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
          <h2 className="text-sm font-medium text-neutral-700">Quick add</h2>
          <button type="button" onClick={onClose} className="text-sm text-neutral-500 hover:text-neutral-700">
            Close
          </button>
        </div>
        <div className="p-4">
          <input
            ref={inputRef}
            type="search"
            placeholder="Type an ingredient name…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full rounded-lg border border-neutral-300 bg-neutral-0 px-3 py-2.5 text-base text-neutral-800 outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-200"
          />
        </div>
        <div className="flex-1 overflow-y-auto px-2 pb-4">
          {query.trim().length > 0 && query.trim().length < 3 && (
            <p className="px-2 py-4 text-center text-sm text-neutral-400">Keep typing…</p>
          )}
          {query.trim().length >= 3 && results.length === 0 && (
            <p className="px-2 py-4 text-center text-sm text-neutral-500">No matching ingredients.</p>
          )}
          {results.map((ingredient) => (
            <button
              key={ingredient.id}
              type="button"
              disabled={adding !== null}
              onClick={() => handleAdd(ingredient)}
              className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm text-neutral-800 hover:bg-neutral-50 disabled:opacity-50"
            >
              <span>{ingredient.name}</span>
              <span className="text-xs text-neutral-400">{adding === ingredient.id ? 'Adding…' : ingredient.defaultStore ?? ''}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
