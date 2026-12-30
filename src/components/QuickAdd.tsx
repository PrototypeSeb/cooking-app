import { useEffect, useRef, useState } from 'react'
import { Drawer } from '@base-ui/react/drawer'
import { formatStoreName } from '../lib/demo'
import { searchIngredients, submitOp, type IngredientSearchResult } from '../lib/api'
import { useVisualViewport } from '../lib/useVisualViewport'
import { IconClose, IconPlus } from './BlendIcons'

/**
 * F9 (§6.9) — quick ingredient lookup, now doing two jobs.
 *
 * `add` is the original: "type three characters → matching ingredients →
 * tap → on this week's list."
 *
 * `out` is new with Blend draft 3, and is the one genuinely new capability
 * the redesign adds rather than rearranges. Marking something out of stock
 * used to mean opening Pantry, finding the right category, expanding it,
 * and hunting for the ingredient among up to 76 — for the single most
 * common pantry event there is ("we just used the last of the sesame
 * oil"). Here it's a search box, and it does BOTH halves of what the user
 * actually means: sets the pantry status to out AND puts the item on the
 * next list. Two ops, one tap.
 *
 * That pairing is why `out` mode doesn't just reuse `add`. Adding to the
 * list without marking it out would leave the pantry lying; marking it out
 * without adding it to the list would make the user do the obvious second
 * step by hand. The meta line on each row says so plainly rather than
 * leaving the double effect as a surprise.
 *
 * `add` mode's empty state can create a genuinely new item now (2026-08-26
 * fix — every "add to the list" entrypoint shares this component, so this
 * one change covers PlusMenu's Quick add, Home's + and Grocery's + at
 * once). It fires `grocery.add_manual` with `ingredientId: null` and the
 * typed text as `displayName` — the same free-text, unlinked-row shape
 * Phase 8's ingredient cleanup queue already exists to work through later
 * (`ingredient.link_text` et al.), so nothing new was needed server-side.
 * The empty state used to just say "add it from the list screen," which
 * was never true — the list screen's own + opens this exact component.
 *
 * `out` mode's empty state deliberately does NOT get the same button.
 * Marking something "out of stock" writes to `pantry_state` keyed by a
 * real `ingredient_id` — there's no row to mark out for a name that isn't
 * a real ingredient yet. Its honest "add it from the list screen" message
 * stays, and now that message is true for `add` mode's own empty state,
 * even if a touch confusing to read literally in `out` mode itself.
 *
 * The `useVisualViewport` sizing is load-bearing and predates Blend: iOS
 * Safari's software keyboard shrinks only the VISUAL viewport, never the
 * layout viewport a `fixed` element is measured against, so a bottom-
 * anchored sheet with an autofocused input otherwise sits underneath the
 * keyboard covering the very field being typed into. See that file.
 */

export type QuickAddMode = 'add' | 'out'

/**
 * The search box and its results, extracted from the sheet (2026-09-14) so
 * the planner can host the same thing inline at the bottom of its board:
 * "it's natural for us to plan for other one-off items at the same time as
 * the meal plan." One implementation, so the free-text create path, the
 * three-character threshold and the op payloads can't drift between the
 * two places they're offered.
 *
 * `autoFocus` is a prop rather than unconditional because the two hosts
 * want opposite things. A sheet the user deliberately opened should focus
 * immediately; a box sitting at the bottom of a long scrolling page must
 * NOT grab focus on mount — that would throw up the keyboard and jump the
 * scroll position every time the planner loads.
 *
 * `clearOnAdd` likewise: the sheet closes on success so its state goes
 * with it, while the inline box stays open for the next item and has to
 * reset itself.
 */
export function QuickAddSearch({
  mode = 'add',
  autoFocus = false,
  clearOnAdd = false,
  onAdded,
}: {
  mode?: QuickAddMode
  autoFocus?: boolean
  clearOnAdd?: boolean
  onAdded: (message: string) => void
}) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<IngredientSearchResult[]>([])
  const [busyId, setBusyId] = useState<number | null>(null)
  const [creatingNew, setCreatingNew] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const outMode = mode === 'out'

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus()
  }, [autoFocus])

  useEffect(() => {
    if (query.trim().length < 2) {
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

  async function handlePick(ingredient: IngredientSearchResult) {
    setBusyId(ingredient.id)
    if (outMode) {
      // Order matters only for what the user sees if the second op fails
      // offline: the status write is the one they asked for by name, so it
      // goes first. Both are queued through the same offline path, so
      // "fails" here means "queued and applied later," not "lost."
      await submitOp('pantry.set_status', { ingredientId: ingredient.id, status: 'out_of_stock' })
    }
    // listId is resolved server-side against the current active list —
    // grocery.add_manual only needs the ingredient reference.
    const ok = await submitOp('grocery.add_manual', { listId: null, ingredientId: ingredient.id })
    setBusyId(null)
    if (ok) {
      if (clearOnAdd) setQuery('')
      onAdded(outMode ? `${ingredient.name} marked out — on the next list` : `Popped ${ingredient.name} on the list`)
    }
  }

  // `add` mode only — see the file-top docblock for why `out` mode can't
  // offer this. `displayName`-only, `ingredientId: null` is the same
  // free-text row shape `groceryAddManual` already accepts server-side
  // (workers/api/src/routes/ops.ts) for the "Added by hand" case; nothing
  // new needed on that end.
  async function handleCreateNew() {
    const name = query.trim()
    if (!name) return
    setCreatingNew(true)
    const ok = await submitOp('grocery.add_manual', { listId: null, ingredientId: null, displayName: name })
    setCreatingNew(false)
    if (ok) {
      if (clearOnAdd) setQuery('')
      onAdded(`Popped ${name} on the list`)
    }
  }

  const typed = query.trim().length
  const metaFor = (i: IngredientSearchResult) =>
    outMode ? 'MARK OUT · ADD TO NEXT LIST' : [i.defaultStore ? formatStoreName(i.defaultStore) : null, i.groceryLocation[0]].filter(Boolean).join(' · ').toUpperCase()

  return (
    <>
      <div className="px-4 pb-3">
        <input
          ref={inputRef}
          type="search"
          placeholder="Two letters is plenty…"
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
        {typed > 0 && typed < 2 && <li className="px-3 py-4 text-sm font-semibold text-neutral-600">Keep typing…</li>}
        {typed >= 2 && results.length === 0 && outMode && (
          <li className="px-3 py-4 text-sm font-semibold text-neutral-700">
            Nothing by that name yet — no bother, add it from the list screen.
          </li>
        )}
        {typed >= 2 && results.length === 0 && !outMode && (
          <li className="flex flex-col gap-2.5 rounded-[24px] bg-neutral-0 px-4 py-3.5">
            <span className="text-sm font-semibold text-neutral-700">Nothing by that name yet.</span>
            <button
              type="button"
              disabled={creatingNew}
              onClick={handleCreateNew}
              className="flex min-h-11 items-center justify-between gap-2.5 rounded-full bg-accent-700 px-4 text-left text-[14.5px] font-bold text-white disabled:opacity-50"
            >
              <span className="min-w-0 flex-1 text-pretty">{creatingNew ? 'Adding…' : `Add "${query.trim()}" to the list`}</span>
              {!creatingNew && <IconPlus size={19} />}
            </button>
          </li>
        )}
        {results.map((ingredient) => (
          <li key={ingredient.id}>
            <button
              type="button"
              disabled={busyId !== null}
              onClick={() => handlePick(ingredient)}
              className="flex w-full items-center justify-between gap-2.5 rounded-[24px] bg-neutral-0 py-3 pr-3 pl-4 text-left disabled:opacity-50"
            >
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="font-display text-[14.5px] leading-[1.3] font-semibold text-pretty">{ingredient.name}</span>
                <span className="text-[11px] font-bold tracking-[0.04em] text-neutral-600">
                  {busyId === ingredient.id ? 'SAVING…' : metaFor(ingredient)}
                </span>
              </span>
              <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full bg-accent-700 text-white">
                <IconPlus size={19} />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

export function QuickAdd({
  mode = 'add',
  onClose,
  onAdded,
}: {
  mode?: QuickAddMode
  onClose: () => void
  /** Receives a ready-made confirmation line — the sheet closes on success,
   * so without this the confirmation would vanish with the thing that
   * caused it. The wording differs by mode, which is why the sheet builds
   * it rather than the caller. */
  onAdded: (message: string) => void
}) {
  const { height: viewportHeight, offsetTop: viewportOffsetTop } = useVisualViewport()
  const outMode = mode === 'out'

  return (
    <Drawer.Root
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose()
      }}
      swipeDirection="down"
    >
      <Drawer.Portal>
        <Drawer.Backdrop className="fixed inset-0 z-40 bg-neutral-900/40 backdrop-blur-[1px] transition-opacity duration-200 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Drawer.Viewport
          className="fixed inset-x-0 z-50 flex items-end justify-center sm:items-center"
          style={{ top: viewportOffsetTop, height: viewportHeight }}
        >
          <Drawer.Popup
            aria-label={outMode ? 'Mark out of stock' : 'Quick add'}
            className="flex w-full flex-col overflow-hidden rounded-t-[30px] bg-neutral-50 pb-6 shadow-2xl shadow-neutral-900/25 outline-none transition-transform duration-200 data-[ending-style]:translate-y-full data-[starting-style]:translate-y-full sm:max-w-md sm:rounded-[30px]"
            style={{ maxHeight: viewportHeight * 0.85 }}
          >
            <div className="flex justify-center pt-2.5 pb-1 sm:hidden" aria-hidden="true">
              <span className="h-1.5 w-10 rounded-full bg-neutral-300" />
            </div>
            <div className="flex items-center justify-between gap-2.5 px-4 pt-2 pb-2.5 sm:pt-4">
              <Drawer.Title className="font-display text-[22px] font-bold">
                {outMode ? 'Mark out of stock' : 'Quick add'}
              </Drawer.Title>
              <Drawer.Close
                aria-label="Close"
                className="flex h-11 w-11 items-center justify-center rounded-full bg-neutral-200 text-neutral-700 hover:bg-neutral-300"
              >
                <IconClose />
              </Drawer.Close>
            </div>
            <QuickAddSearch mode={mode} autoFocus onAdded={onAdded} />
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  )
}
