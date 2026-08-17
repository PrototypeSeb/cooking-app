import { useCallback, useEffect, useState } from 'react'
import {
  fetchGroceryList,
  rebuildGroceryList as rebuildGroceryListApi,
  searchIngredients,
  submitOp,
  UnauthorizedError,
  type GroceryItem,
  type GroceryList,
  type IngredientSearchResult,
} from '../lib/api'
import { formatAmount } from '../lib/format'
import { clusterByName, groupByStoreAndAisle, STORE_ORDER } from '../lib/grocery-groups'
import { getCachedGroceryList, subscribeCacheChanged } from '../lib/offline/cache'
import { useVisualViewport } from '../lib/useVisualViewport'
import { Link } from '../router'
import { WhySheet } from '../components/WhySheet'
import { QuickAdd } from '../components/QuickAdd'
import { SkeletonRow, SkeletonText } from '../components/Skeleton'
import { IngredientDetailModal } from '../components/IngredientDetailModal'

// §8.1/§5.2: "exactly two hardcoded users" — no accounts, no login. The
// household's own two names, seeded in that order by migration 0001.
const SHOPPERS = [
  { id: 1, name: 'Sebastian' },
  { id: 2, name: 'Maizah' },
]

function SubstitutePicker({ onPick, onClose }: { onPick: (ingredient: IngredientSearchResult) => void; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<IngredientSearchResult[]>([])
  // Same iOS keyboard bug the Plan tab's RecipePickerSheet hit, reported
  // live: this sheet is `fixed` + bottom-anchored with an autofocused input,
  // so the software keyboard — which shrinks only the VISUAL viewport, never
  // the layout viewport `fixed` is measured against — covers the very field
  // being typed into. See useVisualViewport.ts for the full explanation.
  const { height: viewportHeight, offsetTop: viewportOffsetTop } = useVisualViewport()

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

  return (
    <div
      className="fixed inset-x-0 z-40 flex flex-col justify-end bg-neutral-900/40 sm:items-center sm:justify-center"
      style={{ top: viewportOffsetTop, height: viewportHeight }}
      onClick={onClose}
    >
      <div
        className="flex w-full flex-col rounded-t-2xl bg-neutral-0 sm:max-w-sm sm:rounded-2xl"
        style={{ maxHeight: viewportHeight * 0.7 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-neutral-200 p-4">
          <h2 className="text-sm font-medium text-neutral-700">Substituting with…</h2>
          <button type="button" onClick={onClose} className="text-sm text-neutral-500">
            Cancel
          </button>
        </div>
        <div className="p-4">
          <input
            autoFocus
            type="search"
            placeholder="Type an ingredient name…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full rounded-lg border border-neutral-300 px-3 py-2.5 text-base outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-200"
          />
        </div>
        <div className="flex-1 overflow-y-auto px-2 pb-4">
          {results.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => onPick(r)}
              className="block w-full rounded-lg px-3 py-2.5 text-left text-sm text-neutral-800 hover:bg-neutral-50"
            >
              {r.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

function ItemRow({
  item,
  shopperId,
  onChanged,
  onWhy,
  hideName,
}: {
  item: GroceryItem
  shopperId: number | null
  onChanged: () => void
  onWhy: () => void
  /**
   * True inside a same-name cluster (see `clusterByName` / the aisle render
   * loop below) — the name is already shown once as the cluster's shared
   * heading, so repeating it on every variant row is exactly what made
   * "Ginger" / "Ginger" / "Ginger" read as three duplicate items rather
   * than one ingredient with three quantity lines.
   */
  hideName?: boolean
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [substituteFor, setSubstituteFor] = useState(false)
  const [busy, setBusy] = useState(false)

  async function setStatus(status: string, extra: Record<string, unknown> = {}) {
    setBusy(true)
    setMenuOpen(false)
    const ok = await submitOp('grocery.set_status', { itemId: item.id, status, resolvedBy: shopperId, ...extra })
    setBusy(false)
    if (ok) onChanged()
  }

  const resolved = item.status !== 'needed'
  const qty = item.amountTotal !== null ? `${formatAmount(item.amountTotal)}${item.unit ? ` ${item.unit}` : ''}` : null
  const note = [
    item.skipReason === 'have_it' && 'already had it',
    item.skipReason === 'substituting' && item.substitutedIngredientName && `using ${item.substitutedIngredientName} instead`,
    item.skipReason === 'not_needed' && 'not needed',
  ]
    .filter((s): s is string => Boolean(s))
    .join(' · ')

  return (
    <li className={`flex items-center gap-2 py-2 ${busy ? 'opacity-60' : ''}`}>
      <button type="button" onClick={onWhy} className="flex min-w-0 flex-1 flex-col items-start text-left">
        {hideName ? (
          // No amount AND no unit is the genuinely-unparsed bucket (§5.3:
          // never dropped, never guessed at) — said honestly rather than
          // rendering a blank line with nothing to tap.
          // neutral-600, not -400/-500: both measured under WCAG AA's 4.5:1
          // against this background — this is quantity text a shopper needs
          // to read fast, not decoration.
          <span className={`text-sm ${resolved ? 'text-neutral-600 line-through' : 'text-neutral-700'}`}>
            {qty ?? 'amount not specified'}
            {note && <span className="text-neutral-600"> · {note}</span>}
          </span>
        ) : (
          <>
            <span className={`text-sm ${resolved ? 'text-neutral-600 line-through' : 'text-neutral-800'}`}>{item.name}</span>
            <span className="text-xs text-neutral-600">
              {qty}
              {note && ` · ${note}`}
            </span>
          </>
        )}
      </button>

      {resolved ? (
        // px-2 py-3: was a bare 30x16 underline link — the single
        // most-repeated interaction on the app's highest-stakes screen
        // needs a real tap target, not just legible text.
        <button
          type="button"
          onClick={() => setStatus('needed')}
          className="shrink-0 px-2 py-3 text-xs font-medium text-accent-600 hover:underline"
        >
          Undo
        </button>
      ) : (
        // gap-3, not -1.5: Bought/Skip sat 6px apart at 28-30px tall,
        // exactly the shape of a mis-tap one-handed with a cart.
        <div className="flex shrink-0 items-center gap-3">
          <button
            type="button"
            onClick={() => setStatus('bought')}
            className="rounded-md bg-accent-600 px-2.5 py-3 text-xs font-medium text-white hover:bg-accent-700"
          >
            Bought
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              className="rounded-md border border-neutral-300 px-2.5 py-3 text-xs font-medium text-neutral-600 hover:border-neutral-400"
            >
              Skip
            </button>
            {menuOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
                <div className="absolute top-8 right-0 z-20 flex w-48 flex-col overflow-hidden rounded-lg border border-neutral-200 bg-neutral-0 py-1 shadow-lg">
                  <button
                    type="button"
                    onClick={() => setStatus('skipped', { skipReason: 'have_it' })}
                    className="px-3 py-2 text-left text-sm text-neutral-700 hover:bg-neutral-50"
                  >
                    Already have it
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false)
                      setSubstituteFor(true)
                    }}
                    className="px-3 py-2 text-left text-sm text-neutral-700 hover:bg-neutral-50"
                  >
                    Substituting…
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatus('skipped', { skipReason: 'not_needed' })}
                    className="px-3 py-2 text-left text-sm text-neutral-700 hover:bg-neutral-50"
                  >
                    Not needed
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {substituteFor && (
        <SubstitutePicker
          onClose={() => setSubstituteFor(false)}
          onPick={(ingredient) => {
            setSubstituteFor(false)
            setStatus('skipped', { skipReason: 'substituting', substitutedIngredientId: ingredient.id })
          }}
        />
      )}
    </li>
  )
}

/**
 * Renders `items` as same-name clusters (see `clusterByName`'s header for
 * why a single-line "Ginger" and a three-line "Bell Pepper" both need to
 * render correctly from the same loop) into `<li>`s for a parent `<ul>`.
 * Shared between the aisle groups and the "My Cart" drawer below so the
 * clustering behaviour — and its regression history — lives in exactly one
 * place rather than being copy-pasted per section.
 */
function ItemCluster({
  items,
  shopperId,
  onChanged,
  onWhy,
  onShowIngredient,
}: {
  items: GroceryItem[]
  shopperId: number | null
  onChanged: () => void
  onWhy: (item: GroceryItem) => void
  onShowIngredient: (ingredientId: number | null) => void
}) {
  return (
    <>
      {clusterByName(items).map((cluster) =>
        cluster.items.length === 1 ? (
          <ItemRow
            key={cluster.items[0].id}
            item={cluster.items[0]}
            shopperId={shopperId}
            onChanged={onChanged}
            onWhy={() => onWhy(cluster.items[0])}
          />
        ) : (
          // Same ingredient, multiple lines that §5.3 forbids merging
          // (different units, or one couldn't be parsed at all) — grouped
          // under one heading so it reads as "Ginger: three amounts"
          // instead of three unrelated rows that happen to share a name.
          <li key={`${cluster.name}-${cluster.items[0].id}`} className="py-1.5">
            {cluster.items[0].ingredientId !== null ? (
              // The one place on this screen where the name is a label
              // about the *ingredient*, not about a line — sends straight
              // to §6.9's detail popup rather than the per-line WhySheet
              // the individual rows below use.
              <button
                type="button"
                onClick={() => onShowIngredient(cluster.items[0].ingredientId)}
                className="pt-0.5 pb-1 text-sm font-medium text-neutral-800 hover:underline"
              >
                {cluster.name}
              </button>
            ) : (
              <p className="pt-0.5 pb-1 text-sm font-medium text-neutral-800">{cluster.name}</p>
            )}
            <ul className="flex flex-col divide-y divide-neutral-100 border-l-2 border-neutral-100 pl-3">
              {cluster.items.map((item) => (
                <ItemRow key={item.id} item={item} shopperId={shopperId} onChanged={onChanged} onWhy={() => onWhy(item)} hideName />
              ))}
            </ul>
          </li>
        ),
      )}
    </>
  )
}

type RebuildError = 'timeout' | 'failed'

export function Grocery({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [list, setList] = useState<GroceryList | undefined>(undefined)
  const [error, setError] = useState(false)
  const [rebuilding, setRebuilding] = useState(false)
  const [rebuildError, setRebuildError] = useState<RebuildError | null>(null)
  const [whyItem, setWhyItem] = useState<GroceryItem | null>(null)
  const [ingredientModalId, setIngredientModalId] = useState<number | null>(null)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [stapleOpen, setStapleOpen] = useState(false)
  const [cartOpen, setCartOpen] = useState(false)
  const [shopModeStores, setShopModeStores] = useState<Set<string> | null>(null)
  const [shopperId, setShopperId] = useState<number | null>(null)

  const load = useCallback(() => {
    setError(false)
    fetchGroceryList()
      .then(setList)
      .catch((err) => {
        if (err instanceof UnauthorizedError) onUnauthorized()
        else setError(true)
      })
  }, [onUnauthorized])

  useEffect(() => {
    load()
    // See Home.tsx's identical subscription for why (§8.4 write-queue race
    // found live during Phase 2B verification, docs/PROGRESS.md) — reads
    // the cache directly rather than calling `load()` again, which would
    // re-trigger its own write-through and loop forever.
    return subscribeCacheChanged(async (key) => {
      if (key !== 'grocery-list') return
      const cached = await getCachedGroceryList()
      if (cached) setList(cached)
    })
  }, [load])

  async function handleRebuild() {
    setRebuilding(true)
    try {
      setList(await rebuildGroceryListApi())
      setRebuildError(null)
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized()
      // Checked by name rather than `instanceof DOMException`: DOMException
      // does not inherit from Error in every browser, and this has to be
      // right on iOS Safari specifically, where it can't be tested here.
      } else if ((err as { name?: string } | null)?.name === 'AbortError') {
        // fetchWithTimeout's abort — the rebuild is a long-running bulk
        // write (see REBUILD_TIMEOUT_MS in lib/api.ts) that can still
        // outrun even that extended bound on remote D1. The server-side
        // rebuild is convergent, so a retry converges to the correct list
        // rather than duplicating anything — worth saying, since "it
        // didn't finish" on its own reads like data loss.
        setRebuildError('timeout')
      } else {
        setRebuildError('failed')
      }
    }
    setRebuilding(false)
  }

  async function handleCompleteTrip() {
    if (!list) return
    const ok = await submitOp('grocery.complete_trip', { listId: list.listId })
    if (ok) load()
  }

  if (error) {
    return (
      <div className="flex flex-col items-center gap-3 p-6 text-center">
        <p className="text-sm text-neutral-500">Couldn't load the grocery list.</p>
        <button
          type="button"
          onClick={load}
          className="rounded-lg border border-neutral-300 bg-neutral-0 px-4 py-2 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
        >
          Reload
        </button>
      </div>
    )
  }
  if (list === undefined) {
    // §8.4a: fetchGroceryList is cache-first now (api.ts), so this is the
    // genuine cold-start case — the store screen is exactly where a
    // barely-visible "Loading…" reading as "broken" (Addendum 2) matters
    // most. Shaped like a real store/aisle grouping, not a spinner.
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 pt-4 pb-24 sm:px-6" aria-busy="true" aria-label="Loading your grocery list">
        <SkeletonText className="h-6 w-40" />
        {[0, 1].map((store) => (
          <div key={store} className="flex flex-col gap-1">
            <SkeletonText className="h-4 w-24" />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        ))}
      </div>
    )
  }

  // Deliberately computed from list.items *unfiltered by resolved status*
  // (only the store filter narrows it, and even that doesn't apply here —
  // see below). These chips answer "which stores does today's trip
  // involve," a fixed fact about the list, not "which stores still have
  // work left." Dropping a chip the instant its last item gets bought
  // would shrink this row mid-trip for no real gain — the aisle/cart split
  // below already tells the shopper what's left — and would make a row
  // that's meant to stay put jitter while everything under it changes.
  const storesPresent = [...new Set(list.items.map((i) => i.store ?? 'Other'))].sort(
    (a, b) => STORE_ORDER.indexOf(a) - STORE_ORDER.indexOf(b),
  )
  const filteredItems = shopModeStores === null ? list.items : list.items.filter((i) => shopModeStores.has(i.store ?? 'Other'))
  // Bought/skipped items leave the aisle groups entirely — they live in
  // "My Cart" below instead. groupByStoreAndAisle only ever creates a
  // store/aisle entry for items actually passed to it, so filtering to
  // `needed` first is sufficient on its own to keep an all-resolved aisle
  // or store from rendering as an empty husk — no separate "is this group
  // empty" check needed.
  const neededItems = filteredItems.filter((i) => i.status === 'needed')
  const groups = groupByStoreAndAisle(neededItems)
  const neededCount = list.items.filter((i) => i.status === 'needed').length

  // Staples were never filtered by shopModeStores before this change, so
  // resolved staples are pulled into the cart unconditionally (from
  // list.staples, not filteredItems) to keep that pre-existing behaviour.
  const neededStaples = list.staples.filter((i) => i.status === 'needed')
  const resolvedStaples = list.staples.filter((i) => i.status !== 'needed')

  // One "My Cart" drawer for the whole screen — the user explicitly asked
  // for a single drawer, not one per section. A resolved staple reads the
  // same to a shopper mid-aisle as any other resolved item: something now
  // physically in the cart. A second "done" location just for staples
  // would mean checking two places to see everything that's been bought.
  const cartItems = [...filteredItems.filter((i) => i.status !== 'needed'), ...resolvedStaples]

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 pt-4 pb-24 sm:px-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-medium text-neutral-800">
          Grocery <span className="text-sm font-normal text-neutral-600">({neededCount} needed)</span>
        </h1>
        <button
          type="button"
          onClick={handleRebuild}
          disabled={rebuilding}
          className="py-2.5 text-sm font-medium text-accent-600 hover:underline disabled:opacity-50"
        >
          {rebuilding ? 'Rebuilding…' : 'Rebuild from plan'}
        </button>
      </div>

      {rebuildError && (
        <div className="flex flex-col gap-2 rounded-xl border border-accent-200 bg-accent-50 p-3 text-sm text-accent-900 sm:flex-row sm:items-center sm:justify-between">
          <p>
            {/*
              Deliberately does NOT claim the list is unchanged. A rebuild
              that ran out of time may have partly applied server-side —
              that is exactly what a real one did — so what's shown below
              can be out of date rather than merely un-refreshed. Rebuilding
              converges to the correct list, which is the useful thing to
              say and also the true one.
            */}
            {rebuildError === 'timeout'
              ? "The rebuild ran out of time and may have only partly finished. Rebuilding again will finish it — nothing gets duplicated."
              : "The rebuild didn't go through. Try again to bring the list back in step with your plan."}
          </p>
          <div className="flex shrink-0 items-center gap-3">
            <button type="button" onClick={handleRebuild} disabled={rebuilding} className="text-sm font-medium text-accent-700 hover:underline disabled:opacity-50">
              {rebuilding ? 'Trying…' : 'Try again'}
            </button>
            <button type="button" onClick={() => setRebuildError(null)} className="text-sm text-accent-600 hover:underline">
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium tracking-wide text-neutral-500 uppercase">Shopping today:</span>
        {storesPresent.map((store) => {
          const on = shopModeStores === null ? false : shopModeStores.has(store)
          return (
            <button
              key={store}
              type="button"
              onClick={() =>
                setShopModeStores((prev) => {
                  const next = new Set(prev ?? [])
                  if (next.has(store)) next.delete(store)
                  else next.add(store)
                  return next.size === 0 ? null : next
                })
              }
              className={`rounded-full px-2.5 py-3 text-xs font-medium ${on ? 'bg-accent-600 text-white' : 'bg-neutral-100 text-neutral-600'}`}
            >
              {store}
            </button>
          )
        })}
        {shopModeStores !== null && (
          <button type="button" onClick={() => setShopModeStores(null)} className="text-xs text-neutral-400 hover:underline">
            Show all
          </button>
        )}
      </div>

      <div className="flex items-center gap-2">
        <span className="text-xs font-medium tracking-wide text-neutral-500 uppercase">Who's shopping:</span>
        {SHOPPERS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setShopperId(shopperId === s.id ? null : s.id)}
            className={`rounded-full px-2.5 py-3 text-xs font-medium ${
              shopperId === s.id ? 'bg-accent-600 text-white' : 'bg-neutral-100 text-neutral-600'
            }`}
          >
            {s.name}
          </button>
        ))}
      </div>

      {list.items.length === 0 && (
        <p className="rounded-xl border border-dashed border-neutral-300 p-5 text-center text-sm text-neutral-500">
          Nothing on the list yet —{' '}
          <Link to="/plan" className="text-accent-600 hover:underline">
            plan some meals
          </Link>
          , then rebuild.
        </p>
      )}

      {/* Everything on the list is resolved: no aisle groups, no staples
          left to check. Without this, the screen between the filter chips
          and the collapsed cart would just be blank, which reads as broken
          rather than done (CLAUDE.md: "if a screen needs explaining, it's
          a bug"). */}
      {list.items.length > 0 && groups.length === 0 && neededStaples.length === 0 && (
        <p className="rounded-xl border border-dashed border-neutral-300 p-5 text-center text-sm text-neutral-500">
          Everything's in My Cart — you're ready to check out.
        </p>
      )}

      {groups.map((storeGroup) => (
        <section key={storeGroup.store} className="flex flex-col gap-3">
          <h2 className="flex items-center gap-2 text-sm font-medium text-neutral-700">
            {storeGroup.store}
            {(storeGroup.store === 'GMart' || storeGroup.store === 'Compare Foods') && (
              <span className="rounded-full bg-accent-100 px-1.5 py-0.5 text-[10px] font-medium text-accent-700">Specialty trip</span>
            )}
          </h2>
          {storeGroup.aisleGroups.map((aisleGroup) => (
            <div key={aisleGroup.aisle}>
              {/* neutral-600, not -400: -400 on this background measured
                  ~2.36:1, under the 3:1 non-text floor. */}
              <p className="pb-1 text-xs font-medium tracking-wide text-neutral-600 uppercase">{aisleGroup.aisle}</p>
              <ul className="divide-y divide-neutral-100">
                <ItemCluster
                  items={aisleGroup.items}
                  shopperId={shopperId}
                  onChanged={load}
                  onWhy={(item) => setWhyItem(item)}
                  onShowIngredient={(id) => setIngredientModalId(id)}
                />
              </ul>
            </div>
          ))}
        </section>
      ))}

      {/* Only still-needed staples render here — a resolved staple moves
          into "My Cart" below like any other resolved item (see the
          cartItems comment above for why there's one drawer, not two). */}
      {neededStaples.length > 0 && (
        <section className="flex flex-col gap-2 rounded-xl border border-neutral-200 p-3">
          <button type="button" onClick={() => setStapleOpen((v) => !v)} className="flex items-center justify-between text-left">
            <h2 className="text-sm font-medium text-neutral-700">Staples you may be out of ({neededStaples.length})</h2>
            <span className="text-neutral-400">{stapleOpen ? '−' : '+'}</span>
          </button>
          {stapleOpen && (
            <ul className="divide-y divide-neutral-100">
              {neededStaples.map((item) => (
                <ItemRow key={item.id} item={item} shopperId={shopperId} onChanged={load} onWhy={() => setWhyItem(item)} />
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Collapsed by default, matching the staples disclosure's visual
          language above rather than inventing a second pattern. Undo
          inside here calls the same `setStatus('needed')` / onChanged=load
          path as every other row — the item just re-derives its way back
          into neededItems/neededStaples on the next render, no special
          "move it back" logic needed. */}
      {cartItems.length > 0 && (
        <section className="flex flex-col gap-2 rounded-xl border border-neutral-200 p-3">
          <button type="button" onClick={() => setCartOpen((v) => !v)} className="flex items-center justify-between text-left">
            <h2 className="text-sm font-medium text-neutral-700">My Cart ({cartItems.length})</h2>
            <span className="text-neutral-400">{cartOpen ? '−' : '+'}</span>
          </button>
          {cartOpen && (
            <ul className="divide-y divide-neutral-100">
              <ItemCluster
                items={cartItems}
                shopperId={shopperId}
                onChanged={load}
                onWhy={(item) => setWhyItem(item)}
                onShowIngredient={(id) => setIngredientModalId(id)}
              />
            </ul>
          )}
        </section>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setQuickAddOpen(true)}
          className="flex-1 rounded-lg border border-neutral-300 bg-neutral-0 px-3 py-3 text-sm font-medium text-neutral-700 hover:border-neutral-400"
        >
          Quick-add item
        </button>
        <button
          type="button"
          onClick={handleCompleteTrip}
          className="flex-1 rounded-lg bg-accent-600 px-3 py-3 text-sm font-medium text-white hover:bg-accent-700"
        >
          Complete trip
        </button>
      </div>

      {whyItem && (
        <WhySheet
          item={whyItem}
          onClose={() => setWhyItem(null)}
          onShowIngredient={
            whyItem.ingredientId !== null
              ? () => {
                  setIngredientModalId(whyItem.ingredientId)
                  setWhyItem(null)
                }
              : undefined
          }
        />
      )}
      {ingredientModalId !== null && <IngredientDetailModal ingredientId={ingredientModalId} onClose={() => setIngredientModalId(null)} />}
      {quickAddOpen && (
        <QuickAdd
          onClose={() => setQuickAddOpen(false)}
          onAdded={() => {
            setQuickAddOpen(false)
            load()
          }}
        />
      )}
    </div>
  )
}
