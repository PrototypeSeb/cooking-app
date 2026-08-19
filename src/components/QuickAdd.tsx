import { useEffect, useRef, useState } from 'react'
import { searchIngredients, submitOp, type IngredientSearchResult } from '../lib/api'
import { useVisualViewport } from '../lib/useVisualViewport'
import { IconClose, IconPlus } from './BlendIcons'

/**
 * F9 (§6.9) — quick ingredient lookup & add. "Type three characters →
 * matching ingredients → tap → on this week's list." Inline creation for a
 * genuinely unknown item is deliberately still not built (flagged in
 * docs/PROGRESS.md as the first thing cut if a session ran long) —
 * search-and-add against the 389-row master covers the common case, and
 * the empty state below says so honestly rather than pretending.
 *
 * Blend gives this its sheet form: a 34px-radius panel rising from the
 * bottom edge, a pill search field, and results as full-width white rows
 * each ending in a round terracotta add button. `onAdded` now reports the
 * name that was added so the calling screen can confirm it in a toast —
 * this sheet closes on success, so without that the confirmation would
 * disappear along with the thing that caused it.
 *
 * The `useVisualViewport` sizing is load-bearing and predates Blend: iOS
 * Safari's software keyboard shrinks only the VISUAL viewport, never the
 * layout viewport a `fixed` element is measured against, so a bottom-
 * anchored sheet with an autofocused input otherwise sits underneath the
 * keyboard covering the very field being typed into. See that file.
 */
export function QuickAdd({ onClose, onAdded }: { onClose: () => void; onAdded: (name: string) => void }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<IngredientSearchResult[]>([])
  const [adding, setAdding] = useState<number | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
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
    if (ok) onAdded(ingredient.name)
  }

  const typing = query.trim().length
  const meta = (i: IngredientSearchResult) =>
    [i.defaultStore, i.groceryLocation[0]].filter(Boolean).join(' · ').toUpperCase()

  return (
    <div
      className="fixed inset-x-0 z-30 flex flex-col justify-end bg-neutral-900/40 sm:items-center sm:justify-center"
      style={{ top: viewportOffsetTop, height: viewportHeight }}
      onClick={onClose}
    >
      <div
        className="blend-rise flex w-full flex-col rounded-t-[34px] bg-neutral-50 pb-6 sm:max-w-md sm:rounded-[34px]"
        style={{ maxHeight: viewportHeight * 0.8 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2.5 px-4 pt-4 pb-2.5">
          <h2 className="text-[22px]">Quick add</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-neutral-200 text-neutral-700"
          >
            <IconClose />
          </button>
        </div>
        <div className="px-4 pb-3">
          <input
            ref={inputRef}
            type="search"
            placeholder="Three letters is plenty…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            // text-base, not smaller: iOS Safari zooms the whole page when
            // a focused input's font-size is under 16px, which on a
            // bottom-anchored sheet throws the layout the visual-viewport
            // sizing above just corrected.
            className="w-full rounded-full border border-neutral-900/15 bg-neutral-0 px-4.5 py-3.5 text-base font-semibold text-neutral-900 outline-none focus:border-accent-600 focus:ring-2 focus:ring-accent-200"
          />
        </div>
        <ul className="flex flex-1 flex-col gap-2 overflow-y-auto px-3">
          {typing > 0 && typing < 3 && <li className="px-3 py-4 text-sm font-semibold text-neutral-600">Keep typing…</li>}
          {typing >= 3 && results.length === 0 && (
            <li className="px-3 py-4 text-sm font-semibold text-neutral-700">
              Nothing by that name yet — no bother, add it from the list screen.
            </li>
          )}
          {results.map((ingredient) => (
            <li key={ingredient.id}>
              <button
                type="button"
                disabled={adding !== null}
                onClick={() => handleAdd(ingredient)}
                className="flex w-full items-center justify-between gap-2.5 rounded-[24px] bg-neutral-0 py-3 pr-3 pl-4 text-left disabled:opacity-50"
              >
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[14.5px] leading-[1.3] font-bold text-pretty">{ingredient.name}</span>
                  <span className="text-[11px] font-bold tracking-[0.04em] text-neutral-600">
                    {adding === ingredient.id ? 'ADDING…' : meta(ingredient)}
                  </span>
                </span>
                <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full bg-accent-700 text-white">
                  <IconPlus size={19} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
