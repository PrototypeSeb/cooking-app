import { useEffect, useState, type ReactNode } from 'react'
import { Drawer } from '@base-ui/react/drawer'
import {
  fetchIngredientDetail,
  searchIngredients,
  submitOp,
  UnauthorizedError,
  type IngredientDetail,
  type IngredientSearchResult,
} from '../lib/api'
import { getCachedIngredientMaster } from '../lib/offline/cache'
import { formatStoreName } from '../lib/demo'
import { STORES } from '../lib/stores'
import { useVisualViewport } from '../lib/useVisualViewport'
import { Link } from '../router'

/**
 * §6.9 — the thing Sebastian says he misses from Notion: tap an ingredient,
 * see its own record. Tappable from the grocery list (Grocery.tsx:
 * the row's inline "About X" link, and a same-name cluster's heading) and
 * from a recipe's ingredient list (RecipeDetail.tsx, matched lines only).
 *
 * Bottom sheet on phone, centered from `sm:` up — matches every other
 * overlay in the app (QuickAdd, FilterSheet, SubstitutePicker),
 * rather than the centered-at-every-size the original spec sketched.
 *
 * `sourcing_type` and `manual_override` are never in the API response this
 * reads (workers/api/src/routes/plans.ts's `getIngredientDetail`) — §6.6 is
 * explicit those stay settings-only, and this modal is reachable from the
 * grocery list. Empty fields (today: `containsAllergens`/`substitutes` for
 * every ingredient, `usageFrequency`/`cookingRoles` for most — see
 * docs/PROGRESS.md) are omitted rather than shown blank.
 *
 * Phase 8 (docs/PROGRESS.md's "Held for Phase 8"): read-only used to be the
 * whole story here. It still is by default — the view below is completely
 * unchanged, so the shopping-time use (tap an item, read about it) stays
 * exactly as fast. Editing (store, aisle, never-buy, merge-into-another)
 * lives behind an explicit "Edit" toggle in the header, and is unavailable
 * offline (no Edit button in the `offline` state) rather than silently
 * broken — the offline fallback below has never carried enough of the
 * record to safely round-trip a write anyway. `sourcing_type`/
 * `manual_override` still never appear here, in either mode.
 *
 * Session 9: edit mode also links out to the new `IngredientEditor.tsx`
 * (name/aliases/category/preferred brand/when-it-goes-on-the-list) rather
 * than growing those fields inline — see EditPanel's own comment above its
 * `Link`.
 */

const PANTRY_LABELS: Record<string, string> = {
  in_stock: 'Have it',
  low: 'Running low',
  out_of_stock: 'Out',
}

// Lightly reworded from the raw `cooking_roles` values. 0001_initial_schema.sql
// §5.2's own comment spells the salt/fat/acid one `Salt-Fat-Acid Essential`,
// but the live, transform-seeded data (verified against the real 389-row
// master) actually stores `Salt Fat Acid - Essential` — the schema comment
// wasn't the ground truth here, so this key matches what's really in the
// database rather than the doc.
const ROLE_LABELS: Record<string, string> = {
  'Salt Fat Acid - Essential': 'Essential — salt, fat, or acid',
  'Dried Flavorings': 'Dried seasoning',
  'Wet Flavoring': 'Wet flavoring',
  'Sauce Creation': 'Sauce base',
  'Meal Component': 'Meal component',
  Baking: 'Baking',
  Frying: 'For frying',
}

// Re-exports `STORES` from `../lib/stores` so `IngredientDetailModal` and
// `IngredientEditor` share the single canonical store list.
export const STORE_OPTIONS = STORES

type LoadState = 'loading' | 'ready' | 'offline' | 'error'

interface PartialIngredient {
  name: string
  defaultStore: string | null
  groceryLocation: string[]
  substituteNames: string[]
}

function Chip({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'warning' }) {
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
        tone === 'warning' ? 'bg-accent-100 text-accent-800' : 'bg-neutral-100 text-neutral-600'
      }`}
    >
      {children}
    </span>
  )
}

/** Edit mode's own panel — store, aisle, never-buy, and merge-into-another. */
function EditPanel({
  detail,
  onSaved,
  onMerged,
  onClose,
}: {
  detail: IngredientDetail
  onSaved: () => void
  onMerged: () => void
  onClose: () => void
}) {
  const [editStore, setEditStore] = useState(detail.defaultStore ?? '')
  const [editAisles, setEditAisles] = useState<string[]>(detail.groceryLocation)
  const [aisleInput, setAisleInput] = useState('')
  const [neverPurchase, setNeverPurchase] = useState(detail.neverPurchase)
  const [saving, setSaving] = useState(false)

  const [mergeQuery, setMergeQuery] = useState('')
  const [mergeResults, setMergeResults] = useState<IngredientSearchResult[]>([])
  const [mergeTarget, setMergeTarget] = useState<IngredientSearchResult | null>(null)
  const [merging, setMerging] = useState(false)

  useEffect(() => {
    if (mergeQuery.trim().length < 3) {
      setMergeResults([])
      return
    }
    let cancelled = false
    searchIngredients(mergeQuery).then((results) => {
      if (!cancelled) setMergeResults(results.filter((r) => r.id !== detail.id))
    })
    return () => {
      cancelled = true
    }
  }, [mergeQuery, detail.id])

  function addAisle() {
    const value = aisleInput.trim()
    if (value && !editAisles.includes(value)) setEditAisles((prev) => [...prev, value])
    setAisleInput('')
  }

  async function saveEdits() {
    setSaving(true)
    await submitOp('ingredient.update', {
      ingredientId: detail.id,
      defaultStore: editStore || null,
      groceryLocation: editAisles,
    })
    if (neverPurchase !== detail.neverPurchase) {
      await submitOp('ingredient.set_never_purchase', { ingredientId: detail.id, neverPurchase })
    }
    setSaving(false)
    onSaved()
  }

  async function confirmMerge() {
    if (!mergeTarget) return
    setMerging(true)
    const ok = await submitOp('ingredient.merge', { sourceId: detail.id, targetId: mergeTarget.id })
    setMerging(false)
    if (ok) onMerged()
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Session 9: this panel's quick store/aisle/never-buy edit stays
          exactly as it was — it's the fast path for the grocery-list-
          reachable case this modal exists for, and the merge flow below it
          is untouched too. IngredientEditor.tsx is the NEW, fuller surface
          (name, aliases, category, preferred brand, when it goes on the
          list) reached from Pantry and the + menu — linked to here rather
          than duplicated inline, so this modal doesn't grow fields that
          have nothing to do with why someone opened it from the grocery
          list or a recipe. */}
      <Link
        to={`/ingredients/${detail.id}/edit`}
        onClick={onClose}
        className="self-start text-xs font-medium text-accent-800 hover:underline"
      >
        Open the full ingredient editor (brand, category, restocking) →
      </Link>

      <label className="flex flex-col gap-1 text-sm text-neutral-700">
        Default store
        <select
          value={editStore}
          onChange={(e) => setEditStore(e.target.value)}
          className="rounded-lg border border-neutral-300 bg-neutral-0 px-3 py-2.5 text-sm text-neutral-800 outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-200"
        >
          <option value="">No usual store</option>
          {STORE_OPTIONS.map((store) => (
            <option key={store} value={store}>
              {store}
            </option>
          ))}
        </select>
      </label>

      <div className="flex flex-col gap-2">
        <p className="text-sm text-neutral-700">Aisle</p>
        {editAisles.length > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {editAisles.map((aisle) => (
              <li key={aisle} className="flex items-center gap-1 rounded-full bg-neutral-100 py-1 pr-1 pl-2.5 text-xs text-neutral-700">
                {aisle}
                <button
                  type="button"
                  onClick={() => setEditAisles((prev) => prev.filter((a) => a !== aisle))}
                  aria-label={`Remove ${aisle} from aisles`}
                  className="flex h-6 w-6 items-center justify-center rounded-full text-neutral-700 hover:bg-neutral-200"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex gap-2">
          <input
            type="text"
            value={aisleInput}
            onChange={(e) => setAisleInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addAisle()
              }
            }}
            placeholder="Add an aisle…"
            className="min-w-0 flex-1 rounded-lg border border-neutral-300 bg-neutral-0 px-3 py-2.5 text-sm text-neutral-800 outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-200"
          />
          <button
            type="button"
            onClick={addAisle}
            className="shrink-0 rounded-lg border border-neutral-300 px-3 py-2.5 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
          >
            Add
          </button>
        </div>
      </div>

      <label className="flex items-start gap-2.5">
        <input
          type="checkbox"
          checked={neverPurchase}
          onChange={(e) => setNeverPurchase(e.target.checked)}
          className="mt-0.5 h-4 w-4"
        />
        <span className="text-sm text-neutral-700">
          Never buy this
          <span className="block text-xs text-neutral-600">Drops it from grocery lists and hides it from the Pantry screen.</span>
        </span>
      </label>

      <button
        type="button"
        onClick={saveEdits}
        disabled={saving}
        className="self-start rounded-lg bg-accent-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-800 disabled:opacity-50"
      >
        {saving ? 'Saving…' : 'Save changes'}
      </button>

      <div className="flex flex-col gap-2 border-t border-neutral-100 pt-4">
        <p className="text-sm font-medium text-neutral-700">Merge into another ingredient</p>
        <p className="text-xs text-neutral-600">
          Deletes "{detail.name}" and repoints its recipes onto the ingredient you pick. Can't be undone.
        </p>
        {!mergeTarget ? (
          <>
            <input
              type="search"
              value={mergeQuery}
              onChange={(e) => setMergeQuery(e.target.value)}
              placeholder="Search for an ingredient…"
              className="w-full rounded-lg border border-neutral-300 bg-neutral-0 px-3 py-2.5 text-sm text-neutral-800 outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-200"
            />
            {mergeQuery.trim().length > 0 && mergeQuery.trim().length < 3 && (
              <p className="text-xs text-neutral-600">Keep typing…</p>
            )}
            {mergeResults.length > 0 && (
              <ul className="flex flex-col divide-y divide-neutral-100">
                {mergeResults.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => setMergeTarget(r)}
                      className="block w-full py-2 text-left text-sm text-neutral-800 hover:bg-neutral-50"
                    >
                      {r.name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          // Second, explicit confirm step — picking a target above never
          // submits anything by itself. The merge is a hard delete with no
          // undo (the same informed override already recorded for
          // `recipe.delete`, confirmed again for this case specifically),
          // so this has to name both ingredients and say so plainly rather
          // than a generic "Are you sure?".
          <div className="flex flex-col gap-2 rounded-lg border border-accent-200 bg-accent-50 p-3 text-xs text-accent-800">
            <p>
              Merge "{detail.name}" into "{mergeTarget.name}"? Recipes using {detail.name} keep their amounts but will show "
              {mergeTarget.name}" instead. This can't be undone.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setMergeTarget(null)}
                className="rounded-md px-3 py-2.5 text-xs font-medium text-neutral-600 hover:bg-neutral-100"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={merging}
                onClick={confirmMerge}
                className="rounded-md bg-accent-700 px-3 py-2.5 text-xs font-medium text-white hover:bg-accent-800 disabled:opacity-50"
              >
                {merging ? 'Merging…' : "Merge — can't be undone"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export function IngredientDetailModal({ ingredientId, onClose }: { ingredientId: number; onClose: () => void }) {
  const [detail, setDetail] = useState<IngredientDetail | null>(null)
  const [partial, setPartial] = useState<PartialIngredient | null>(null)
  const [status, setStatus] = useState<LoadState>('loading')
  const [showAllUsedIn, setShowAllUsedIn] = useState(false)
  const [editing, setEditing] = useState(false)
  // A text input (aisle add, merge search) can appear in this bottom sheet
  // once editing is open — see src/lib/useVisualViewport.ts's header for
  // why a `fixed` bottom sheet has to size against the visual viewport, not
  // the layout one, once the iOS keyboard is up.
  const { height: viewportHeight, offsetTop: viewportOffsetTop } = useVisualViewport()

  useEffect(() => {
    let cancelled = false
    setStatus('loading')
    setDetail(null)
    setPartial(null)
    setShowAllUsedIn(false)
    setEditing(false)

    fetchIngredientDetail(ingredientId)
      .then((d) => {
        if (cancelled) return
        setDetail(d)
        setStatus('ready')
      })
      .catch(async (err) => {
        if (cancelled) return
        // A session expiring mid-modal is rare and already handled by
        // whichever primary screen (Grocery/RecipeDetail) owns
        // `onUnauthorized` — this modal doesn't need its own copy of that
        // wiring, just a plain error state rather than pretending it's an
        // offline-cache situation.
        if (err instanceof UnauthorizedError) {
          setStatus('error')
          return
        }
        // Offline (or any other network failure): fall back to whatever the
        // ingredient master cache already has (§8.4's existing offline set —
        // name/store/aisle/substitute ids) rather than a blank error.
        const master = await getCachedIngredientMaster()
        const found = master?.find((m) => m.id === ingredientId)
        if (cancelled) return
        if (found) {
          setPartial({
            name: found.name,
            defaultStore: found.defaultStore,
            groceryLocation: found.groceryLocation,
            substituteNames: found.substitutes.map((id) => master?.find((m) => m.id === id)?.name).filter((n): n is string => Boolean(n)),
          })
          setStatus('offline')
        } else {
          setStatus('error')
        }
      })

    return () => {
      cancelled = true
    }
  }, [ingredientId])

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  function refetchDetail() {
    fetchIngredientDetail(ingredientId)
      .then((d) => setDetail(d))
      .catch(() => {
        // A refetch failure right after a successful write leaves the
        // stale-but-still-basically-correct `detail` on screen rather than
        // bouncing to an error state — the write itself already succeeded.
      })
  }

  function handleSaved() {
    setEditing(false)
    refetchDetail()
  }

  // The merged-away ingredient (this modal's own `ingredientId`) no longer
  // exists after a successful merge — there's nothing left here to
  // re-fetch or keep editing, so the modal closes itself.
  function handleMerged() {
    onClose()
  }

  const title = detail?.name ?? partial?.name ?? 'Ingredient'
  const usedInRecipes = detail?.usedIn.recipes ?? []
  const visibleUsedIn = showAllUsedIn ? usedInRecipes : usedInRecipes.slice(0, 6)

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
            aria-label={`${title} details`}
            className="flex w-full flex-col overflow-hidden rounded-t-[30px] bg-neutral-0 pb-[env(safe-area-inset-bottom)] shadow-2xl shadow-neutral-900/25 outline-none transition-transform duration-200 data-[ending-style]:translate-y-full data-[starting-style]:translate-y-full sm:max-w-md sm:rounded-[30px] sm:pb-0"
            style={{ maxHeight: viewportHeight * 0.85 }}
          >
            <div className="flex justify-center pt-2.5 pb-1 sm:hidden" aria-hidden="true">
              <span className="h-1.5 w-10 rounded-full bg-neutral-300" />
            </div>
            <div className="flex items-center justify-between border-b border-neutral-200 px-4 pt-2 pb-3 sm:pt-4">
              <Drawer.Title className="text-base font-medium text-neutral-800">{title}</Drawer.Title>
              <div className="flex items-center gap-2">
                {status === 'ready' &&
                  (editing ? (
                    <button type="button" onClick={() => setEditing(false)} className="inline-flex min-h-11 items-center px-2 text-sm text-neutral-700 hover:text-neutral-700">
                      Cancel
                    </button>
                  ) : (
                    <button type="button" onClick={() => setEditing(true)} className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-accent-800 hover:underline">
                      Edit
                    </button>
                  ))}
                <Drawer.Close className="inline-flex min-h-11 items-center px-2 text-sm text-neutral-700 hover:text-neutral-900">
                  Close
                </Drawer.Close>
              </div>
            </div>

            <Drawer.Content className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
          {editing && detail ? (
            <EditPanel detail={detail} onSaved={handleSaved} onMerged={handleMerged} onClose={onClose} />
          ) : (
            <>
              {status === 'loading' && <p className="text-sm text-neutral-600">Loading…</p>}

              {status === 'error' && <p className="text-sm text-neutral-700">Couldn't load this ingredient. Check your connection and try again.</p>}

              {status === 'offline' && partial && (
                <>
                  {partial.defaultStore && <p className="text-sm text-neutral-700">Usually from {formatStoreName(partial.defaultStore)}</p>}
                  {partial.groceryLocation.length > 0 && <p className="text-sm text-neutral-700">Aisle: {partial.groceryLocation.join(', ')}</p>}
                  {partial.substituteNames.length > 0 && (
                    <p className="text-sm text-neutral-700">Can swap for: {partial.substituteNames.join(' · ')}</p>
                  )}
                  <p className="text-xs text-neutral-600">The rest needs a connection.</p>
                </>
              )}

              {status === 'ready' && detail && (
                <>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {detail.ingredientType && <Chip>{detail.ingredientType}</Chip>}
                    {detail.isSpecialtyStore && <Chip>Specialty trip</Chip>}
                  </div>

                  {detail.defaultStore && <p className="text-sm text-neutral-700">Usually from {formatStoreName(detail.defaultStore)}</p>}
                  {detail.groceryLocation.length > 0 && <p className="text-sm text-neutral-700">Aisle: {detail.groceryLocation.join(', ')}</p>}

                  {(detail.pantry.status || detail.pantry.lastPurchasedAt) && (
                    <p className="text-sm text-neutral-700">
                      {detail.pantry.status && (PANTRY_LABELS[detail.pantry.status] ?? detail.pantry.status)}
                      {detail.pantry.status && detail.pantry.lastPurchasedAt && ' — '}
                      {detail.pantry.lastPurchasedAt && `Last bought ${detail.pantry.lastPurchasedAt.slice(0, 10)}`}
                    </p>
                  )}

                  {detail.usageFrequency && <p className="text-sm text-neutral-700">Used {detail.usageFrequency.toLowerCase()}</p>}

                  {detail.cookingRoles.length > 0 && (
                    <div className="flex flex-col gap-1">
                      <p className="text-xs font-medium tracking-wide text-neutral-600 uppercase">What it's for</p>
                      <div className="flex flex-wrap gap-1.5">
                        {detail.cookingRoles.map((role) => (
                          <Chip key={role}>{ROLE_LABELS[role] ?? role}</Chip>
                        ))}
                      </div>
                    </div>
                  )}

                  {detail.containsAllergens.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {detail.containsAllergens.map((a) => (
                        <Chip key={a} tone="warning">
                          Contains {a}
                        </Chip>
                      ))}
                    </div>
                  )}

                  {detail.substitutes.length > 0 && (
                    <p className="text-sm text-neutral-700">
                      Can swap for:{' '}
                      {detail.substitutes
                        .map((s) => `${s.name}${s.pantryStatus === 'in_stock' ? ' (in stock)' : ''}`)
                        .join(' · ')}
                    </p>
                  )}

                  <div className="flex flex-col gap-1 border-t border-neutral-100 pt-3">
                    <p className="text-sm font-medium text-neutral-700">
                      {detail.usedIn.count === 0 ? 'Not used in any saved recipe yet' : `Used in ${detail.usedIn.count} recipe${detail.usedIn.count === 1 ? '' : 's'}`}
                    </p>
                    {visibleUsedIn.length > 0 && (
                      <ul className="flex flex-col divide-y divide-neutral-100">
                        {visibleUsedIn.map((r) => (
                          <li key={r.slug}>
                            <Link to={`/recipes/${r.slug}`} onClick={onClose} className="block truncate py-1.5 text-sm text-accent-700 hover:underline">
                              {r.title}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                    {!showAllUsedIn && detail.usedIn.count > visibleUsedIn.length && (
                      <button type="button" onClick={() => setShowAllUsedIn(true)} className="self-start text-xs font-medium text-accent-800 hover:underline">
                        Show all {detail.usedIn.count}
                      </button>
                    )}
                  </div>
                </>
              )}
            </>
          )}
            </Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  )
}
