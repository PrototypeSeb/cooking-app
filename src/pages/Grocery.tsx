import { useCallback, useEffect, useRef, useState } from 'react'
import { Drawer } from '@base-ui/react/drawer'
import {
  fetchGroceryList,
  rebuildGroceryList as rebuildGroceryListApi,
  searchIngredients,
  submitOp,
  UnauthorizedError,
  type GroceryItem,
  type GroceryList,
  type GrocerySourceView,
  type IngredientSearchResult,
  type SkipReason,
} from '../lib/api'
import { formatAmount } from '../lib/format'
import { formatStoreName } from '../lib/demo'
import { groceryLocationLabel, groupByAisle, groupByStoreAndAisle, locationTint, STORE_ORDER } from '../lib/grocery-groups'
import { getCachedGroceryList, subscribeCacheChanged } from '../lib/offline/cache'
import { isMassUnit } from '../../shared/convert'
import { formatDisplayUnit, type QuantityBucket } from '../../shared/ingredients'
import { useVisualViewport } from '../lib/useVisualViewport'
import { useWakeLock } from '../lib/useWakeLock'
import { Link } from '../router'
import { AnimatedNumber } from '../components/AnimatedNumber'
import { CategoryGrid } from '../components/CategoryGrid'
import { StaplesDrawer } from '../components/StaplesDrawer'
import { IconCheck, IconClose, IconPlus, IconRows, IconStore } from '../components/BlendIcons'
import { QuickAdd } from '../components/QuickAdd'
import { SkeletonBlock, SkeletonText } from '../components/Skeleton'
import { IngredientDetailModal } from '../components/IngredientDetailModal'
import { Toast, useToast } from '../components/Toast'

/**
 * §6.5 the grocery list, streamlined with Mise benchmark (Phase E6, D-38).
 *
 * D-38 Single-Line Row Format:
 * - Left: Checkbox (44px target) + Figtree 600 Ingredient name (`neutral-900`), min height 52px.
 * - Right: Right-aligned tabular quantity pill on `accent-50` fill (`accent-800` text) + subtle trailing
 *   attribution indicator dots (one dot per contributing planned meal, max 3, then `3+`).
 * - Checkbox tap toggles checked state with smooth transitions (120ms strikethrough, 180ms fade, 200ms collapse)
 *   respecting `prefers-reduced-motion`. Repeated fast taps queue cleanly without blocking input.
 * - Row body tap opens `WhyPanel` with recipe attribution details.
 * - Pill content: Aggregate quantity. Mixed dimensions show the first line + `+1` (never cross dimensions).
 *   Unparsed lines render name only without a pill (never dropped).
 * - Same-Name Cluster Exception: Inside same-name clusters (e.g. diced vs sliced onions), keep `qty · meal`
 *   with `hideName` (2026-08-19 rule) to prevent cluster confusion.
 * - Compact category header with remaining-unchecked count badge and collapse toggle.
 * - Header wake-lock toggle (`useWakeLock(enabled && routeIsGrocery)`) with sun icon, `aria-pressed`, and device persistence.
 */

const VOLUME_UNITS = new Set(['ml', 'l', 'tsp', 'tbsp', 'cup', 'fl_oz', 'quart'])

function dimensionOf(unit: string | null | undefined): 'mass' | 'volume' | 'other' {
  if (!unit) return 'other'
  if (isMassUnit(unit)) return 'mass'
  if (VOLUME_UNITS.has(unit)) return 'volume'
  return 'other'
}

function formatBucket(b: QuantityBucket): string {
  if (b.amount === null) return b.unit ? formatDisplayUnit(b.unit, null) : ''
  const amt = formatAmount(b.amount)
  return b.unit ? `${amt} ${formatDisplayUnit(b.unit, b.amount)}` : amt
}

export function formatQuantityPill(item: GroceryItem): string | null {
  if (item.quantities && item.quantities.length > 0) {
    const quantified = item.quantities.filter((b) => b.amount !== null || (b.unit !== null && b.unit !== ''))
    const hasUnspecified = item.quantities.some((b) => b.amount === null && !b.unit)
    if (quantified.length === 0) return null

    let base: string
    if (quantified.length === 1) {
      base = formatBucket(quantified[0])
    } else if (quantified.length === 2) {
      base = `${formatBucket(quantified[0])} + ${formatBucket(quantified[1])}`
    } else {
      base = `${formatBucket(quantified[0])} + ${formatBucket(quantified[1])} +${quantified.length - 2}`
    }
    return hasUnspecified ? `${base}+` : base
  }

  // Legacy fallback for cached offline rows built before `quantities` existed.
  if (item.amountTotal === null && !item.unit) {
    return null
  }

  if (item.sources && item.sources.length > 1) {
    const nonNullSources = item.sources.filter((s) => s.amount !== null || (s.unit !== null && s.unit !== ''))
    if (nonNullSources.length > 1) {
      const dims = new Set(nonNullSources.map((s) => dimensionOf(s.unit)).filter(Boolean))
      const units = new Set(nonNullSources.map((s) => s.unit ?? ''))
      const isMixed = dims.size > 1 || (dims.size === 1 && dims.has('other') && units.size > 1)
      if (isMixed) {
        const first = nonNullSources[0]
        const firstAmt = first.amount !== null ? formatAmount(first.amount) : (item.amountTotal !== null ? formatAmount(item.amountTotal) : '')
        const firstUnit = first.unit ?? item.unit ?? ''
        const firstStr = `${firstAmt}${firstUnit ? ` ${firstUnit}` : ''}`.trim()
        return firstStr ? `${firstStr} +1` : '+1'
      }
    }
  }

  if (item.amountTotal !== null) {
    const formatted = formatAmount(item.amountTotal)
    return `${formatted}${item.unit ? ` ${formatDisplayUnit(item.unit, item.amountTotal)}` : ''}`
  }

  if (item.unit) {
    return formatDisplayUnit(item.unit, null)
  }

  return null
}

function checkReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

type GroceryViewMode = 'store' | 'section'
const VIEW_STORAGE_KEY = 'cooking-app:grocery-view'
const COLLAPSED_STORES_KEY = 'cooking-app:grocery-collapsed-stores'
const COLLAPSED_AISLES_KEY = 'cooking-app:grocery-collapsed-aisles'

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2'

function loadStoredViewMode(): GroceryViewMode {
  const raw = sessionStorage.getItem(VIEW_STORAGE_KEY)
  return raw === 'section' ? 'section' : 'store'
}

function loadStoredCollapsedSet(key: string): Set<string> {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? new Set(parsed.filter((v): v is string => typeof v === 'string')) : new Set()
  } catch {
    return new Set()
  }
}

function SubstitutePicker({ onPick, onClose }: { onPick: (ingredient: IngredientSearchResult) => void; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<IngredientSearchResult[]>([])
  const { height: viewportHeight, offsetTop: viewportOffsetTop } = useVisualViewport()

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
            aria-label="Substituting with…"
            className="flex w-full flex-col overflow-hidden rounded-t-[30px] bg-neutral-50 pb-6 shadow-2xl shadow-neutral-900/25 outline-none transition-transform duration-200 data-[ending-style]:translate-y-full data-[starting-style]:translate-y-full sm:max-w-sm sm:rounded-[30px]"
            style={{ maxHeight: viewportHeight * 0.75 }}
          >
            <div className="flex justify-center pt-2.5 pb-1 sm:hidden" aria-hidden="true">
              <span className="h-1.5 w-10 rounded-full bg-neutral-300" />
            </div>
            <div className="flex items-center justify-between gap-2.5 px-4 pt-2 pb-2.5 sm:pt-4">
              <Drawer.Title className="font-display text-[20px] font-bold">Substituting with…</Drawer.Title>
              <Drawer.Close
                aria-label="Cancel"
                className="flex h-11 w-11 items-center justify-center rounded-full bg-neutral-200 text-neutral-700 hover:bg-neutral-300"
              >
                <IconClose />
              </Drawer.Close>
            </div>
            <div className="px-4 pb-3">
              <input
                autoFocus
                type="search"
                placeholder="Two letters is plenty…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="w-full rounded-full border border-neutral-900/15 bg-neutral-0 px-4.5 py-3.5 text-base font-semibold outline-none focus:border-accent-600 focus:ring-2 focus:ring-accent-200"
              />
            </div>
            <Drawer.Content className="flex-1 overflow-y-auto">
              <ul className="flex flex-col gap-2 px-3">
                {results.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => onPick(r)}
                      className="w-full rounded-[24px] bg-neutral-0 px-4 py-3.5 text-left text-[14.5px] font-bold hover:bg-neutral-50"
                    >
                      {r.name}
                    </button>
                  </li>
                ))}
              </ul>
            </Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  )
}

function deduplicateCoveredItems(raw: GroceryItem[]): GroceryItem[] {
  const byKey = new Map<string, GroceryItem>()
  for (const item of raw) {
    const key = item.ingredientId !== null ? `id:${item.ingredientId}` : `name:${item.name.trim().toLowerCase()}`
    const existing = byKey.get(key)
    if (!existing) {
      byKey.set(key, { ...item, sources: [...item.sources] })
    } else {
      existing.sources.push(...item.sources)
    }
  }
  return [...byKey.values()]
}

function PantryCoveredRow({ item, onChanged }: { item: GroceryItem; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const meals = [...new Set(item.sources.map((s) => s.recipeTitle))].join(', ')

  async function markOut() {
    if (item.ingredientId === null) return
    setBusy(true)
    await submitOp('pantry.set_status', { ingredientId: item.ingredientId, status: 'out_of_stock' })
    onChanged()
  }

  return (
    <li className="flex items-center gap-3 rounded-[22px] bg-neutral-50 px-3.5 py-2.5">
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[14px] font-bold text-neutral-800">{item.name}</span>
        {meals !== '' && <span className="line-clamp-2 text-[11.5px] font-semibold text-neutral-600">for {meals}</span>}
      </span>
      <button
        type="button"
        onClick={markOut}
        disabled={busy || item.ingredientId === null}
        className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-neutral-0 px-3.5 text-[12px] font-bold text-accent-800 hover:bg-accent-50 disabled:opacity-50"
      >
        {busy ? 'Adding…' : "Actually, I'm out"}
      </button>
    </li>
  )
}

function AttributionDots({ sources }: { sources: GrocerySourceView[] }) {
  const count = new Set((sources ?? []).map((s) => s.recipeId)).size
  if (count === 0) return null

  return (
    <span
      className="inline-flex items-center gap-1 text-neutral-400 shrink-0"
      aria-label={`${count} contributing planned meal${count === 1 ? '' : 's'}`}
      title={`${count} contributing planned meal${count === 1 ? '' : 's'}`}
    >
      {count <= 3 ? (
        Array.from({ length: count }, (_, i) => (
          <span key={i} className="h-1.5 w-1.5 rounded-full bg-neutral-400 shrink-0" aria-hidden="true" />
        ))
      ) : (
        <span className="text-[11px] font-bold text-neutral-500 tabular-nums shrink-0" aria-hidden="true">
          3+
        </span>
      )}
    </span>
  )
}

function WhyPanel({
  item,
  onShowIngredient,
  onSkip,
  onStartSubstitute,
}: {
  item: GroceryItem
  onShowIngredient?: () => void
  onSkip?: (reason: SkipReason) => void
  onStartSubstitute?: () => void
}) {
  const uniqueRecipeCount = new Set(item.sources.map((s) => s.recipeId)).size
  const pill = formatQuantityPill(item)
  const aggregateQty =
    item.quantities && item.quantities.length > 0
      ? pill
        ? uniqueRecipeCount > 1 && !pill.endsWith('+')
          ? `${pill} in all`
          : pill
        : 'Amount not specified'
      : item.amountTotal !== null
        ? `${formatAmount(item.amountTotal)}${item.unit ? ` ${formatDisplayUnit(item.unit, item.amountTotal)}` : ''}${item.sources.length > 1 ? ' in all' : ''}`
        : 'Amount not specified'

  return (
    <div className="mt-2 flex w-full flex-col gap-2 rounded-[18px] bg-neutral-100 p-3 text-left">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-extrabold tracking-[0.12em] text-accent-800">WHY IT'S HERE</span>
        <span className="inline-flex items-center rounded-full bg-neutral-200/80 px-2.5 py-0.5 text-[11.5px] font-bold tabular-nums text-neutral-800">
          {aggregateQty}
        </span>
      </div>
      {item.source === 'staple' && (
        <p className="text-[12.5px] leading-[1.45] font-semibold text-neutral-700">
          A staple you may be out of — not tied to anything in your pool.
        </p>
      )}
      {item.source === 'manual' && (
        <p className="text-[12.5px] leading-[1.45] font-semibold text-neutral-700">Added by hand.</p>
      )}
      {item.sources.length > 0 && (
        <ul className="flex flex-col gap-1.5 pt-0.5">
          {item.sources.map((s, idx) => (
            <li
              key={`${s.recipeId}-${s.amount}-${s.unit}-${idx}`}
              className="flex items-baseline justify-between gap-3 text-[12.5px] leading-[1.45] font-semibold"
            >
              <Link
                to={`/recipes/${s.recipeSlug}`}
                className="min-w-0 flex-1 truncate text-accent-800 underline hover:text-accent-700"
              >
                {s.recipeTitle}
              </Link>
              <span className="shrink-0 text-[12px] font-semibold tabular-nums text-neutral-700">
                {s.amount !== null
                  ? `${formatAmount(s.amount)}${s.unit ? ` ${formatDisplayUnit(s.unit, s.amount)}` : ''}`
                  : 'amount not specified'}
              </span>
            </li>
          ))}
        </ul>
      )}
      {item.source !== 'staple' && item.source !== 'manual' && item.sources.length === 0 && (
        <p className="text-[12.5px] font-semibold text-neutral-700">No planned recipes to show.</p>
      )}
      {onShowIngredient && (
        <button
          type="button"
          onClick={onShowIngredient}
          className="self-start pt-0.5 text-[12.5px] font-bold text-accent-800 underline hover:text-accent-700"
        >
          About {item.name}
        </button>
      )}
      {onSkip && onStartSubstitute && item.status === 'needed' && (
        <div className="mt-1 flex flex-wrap items-center gap-1.5 border-t border-neutral-200/80 pt-2">
          <span className="mr-1 text-[10px] font-extrabold tracking-[0.1em] text-neutral-500">SKIP</span>
          <button
            type="button"
            onClick={() => onSkip('have_it')}
            className="rounded-full bg-neutral-0 px-3 py-1 text-xs font-semibold text-neutral-700 shadow-sm hover:bg-neutral-50"
          >
            Already have it
          </button>
          <button
            type="button"
            onClick={onStartSubstitute}
            className="rounded-full bg-neutral-0 px-3 py-1 text-xs font-semibold text-neutral-700 shadow-sm hover:bg-neutral-50"
          >
            Substituting…
          </button>
          <button
            type="button"
            onClick={() => onSkip('not_needed')}
            className="rounded-full bg-neutral-0 px-3 py-1 text-xs font-semibold text-neutral-700 shadow-sm hover:bg-neutral-50"
          >
            Not needed
          </button>
        </div>
      )}
    </div>
  )
}

function ItemRow({
  item,
  onCheckOff,
  onUncheck,
  onSkipped,
  expanded,
  onToggleExpand,
  onShowIngredient,
  showStore,
  animationPhase,
}: {
  item: GroceryItem
  onCheckOff: (item: GroceryItem) => void
  onUncheck: (item: GroceryItem) => void
  onSkipped: (name: string, reason: SkipReason, extra?: Record<string, unknown>) => void
  expanded: boolean
  onToggleExpand: () => void
  onShowIngredient: (ingredientId: number | null) => void
  showStore?: boolean
  animationPhase?: 'striking' | 'fading' | 'collapsing'
}) {
  const [substituteFor, setSubstituteFor] = useState(false)
  const resolved = item.status !== 'needed'

  const qtyPill = formatQuantityPill(item)

  const note = [
    item.skipReason === 'have_it' && 'already had it',
    item.skipReason === 'substituting' && item.substitutedIngredientName && `using ${item.substitutedIngredientName} instead`,
    item.skipReason === 'not_needed' && 'not needed',
  ]
    .filter((s): s is string => Boolean(s))
    .join(' · ')

  const isCheckedVisual = resolved || Boolean(animationPhase)
  const isLineThrough = resolved || Boolean(animationPhase)

  let animationClass = ''
  if (animationPhase === 'collapsing') {
    animationClass = 'opacity-0 max-h-0 py-0 my-0 overflow-hidden pointer-events-none transition-all duration-[200ms] ease-out'
  } else if (animationPhase === 'fading') {
    animationClass = 'opacity-0 transition-opacity duration-[180ms] ease-out'
  } else if (animationPhase === 'striking') {
    animationClass = 'transition-colors duration-[120ms]'
  }

  return (
    <li
      className={`rounded-[22px] min-h-[52px] transition-colors ${
        resolved ? 'bg-neutral-100' : 'bg-neutral-50'
      } ${animationClass}`}
    >
      <div className="flex min-h-[52px] items-center gap-2.5 px-3 py-1">
        <button
          type="button"
          onClick={() => {
            if (resolved) {
              onUncheck(item)
            } else {
              onCheckOff(item)
            }
          }}
          aria-label={`${resolved ? 'Put back' : 'Got it'} — ${item.name}`}
          aria-pressed={isCheckedVisual}
          className={`flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full ${FOCUS_RING}`}
        >
          <span
            className={`flex h-6 w-6 items-center justify-center rounded-full transition-colors ${
              isCheckedVisual
                ? 'blend-pop bg-sage-600 text-white'
                : 'border-[2px] border-neutral-500 bg-neutral-0 text-transparent hover:border-neutral-600'
            }`}
          >
            <IconCheck size={14} strokeWidth={3} />
          </span>
        </button>

        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={expanded}
          className={`flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-2 rounded-xl py-1 text-left ${
            resolved ? 'hover:bg-neutral-200' : 'hover:bg-neutral-100'
          } ${FOCUS_RING}`}
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5 flex-wrap sm:flex-nowrap">
            <span
              className={`text-[15.5px] leading-[1.3] font-semibold text-pretty ${
                isLineThrough ? 'text-neutral-500 line-through' : 'text-neutral-900'
              }`}
            >
              {item.name}
            </span>
            {item.preferredBrand && (
              <span
                className={`text-[12.5px] font-semibold text-accent-800 shrink-0 ${
                  isLineThrough ? 'line-through opacity-70' : ''
                }`}
              >
                {item.preferredBrand}
              </span>
            )}
            {resolved && note && (
              <span className="text-[12px] font-semibold text-neutral-600">
                · {note}
              </span>
            )}
            {showStore && (
              <span className="text-[12px] font-semibold text-neutral-500">
                · usually {formatStoreName(groceryLocationLabel(item.store))}
              </span>
            )}
          </div>

          {!resolved && !animationPhase && (
            <span className="flex shrink-0 items-center gap-2 ml-2">
              {qtyPill && (
                <span className="inline-flex items-center rounded-full bg-accent-50 px-2.5 py-0.5 text-[12px] font-bold tabular-nums text-accent-800">
                  {qtyPill}
                </span>
              )}
              <AttributionDots sources={item.sources} />
            </span>
          )}
        </button>

        {resolved && (
          <button
            type="button"
            onClick={() => onUncheck(item)}
            className={`inline-flex min-h-11 shrink-0 items-center rounded-full bg-neutral-0 px-3.5 text-xs font-bold text-accent-800 hover:bg-neutral-50 ${FOCUS_RING}`}
          >
            Undo
          </button>
        )}
      </div>

      {expanded && (
        <div className="px-3 pb-2.5">
          <WhyPanel
            item={item}
            onShowIngredient={item.ingredientId !== null ? () => onShowIngredient(item.ingredientId) : undefined}
            onSkip={(reason) => {
              void submitOp('grocery.set_status', { itemId: item.id, status: 'skipped', skipReason: reason })
              onSkipped(item.name, reason)
            }}
            onStartSubstitute={() => setSubstituteFor(true)}
          />
        </div>
      )}

      {substituteFor && (
        <SubstitutePicker
          onClose={() => setSubstituteFor(false)}
          onPick={(ingredient) => {
            setSubstituteFor(false)
            void submitOp('grocery.set_status', {
              itemId: item.id,
              status: 'skipped',
              skipReason: 'substituting',
              substitutedIngredientId: ingredient.id,
            })
            onSkipped(item.name, 'substituting', { substitutedIngredientId: ingredient.id })
          }}
        />
      )}
    </li>
  )
}

function ItemList({
  items,
  onCheckOff,
  onUncheck,
  onSkipped,
  expandedId,
  onToggleExpand,
  onShowIngredient,
  showStore,
  animatingIds,
}: {
  items: GroceryItem[]
  onCheckOff: (item: GroceryItem) => void
  onUncheck: (item: GroceryItem) => void
  onSkipped: (name: string, reason: SkipReason, extra?: Record<string, unknown>) => void
  expandedId: number | null
  onToggleExpand: (id: number) => void
  onShowIngredient: (ingredientId: number | null) => void
  showStore?: boolean
  animatingIds?: Map<number, 'striking' | 'fading' | 'collapsing'>
}) {
  return (
    <>
      {items.map((item) => (
        <ItemRow
          key={item.id}
          item={item}
          onCheckOff={onCheckOff}
          onUncheck={onUncheck}
          onSkipped={onSkipped}
          expanded={expandedId === item.id}
          onToggleExpand={() => onToggleExpand(item.id)}
          onShowIngredient={onShowIngredient}
          showStore={showStore}
          animationPhase={animatingIds?.get(item.id)}
        />
      ))}
    </>
  )
}

type RebuildError = 'timeout' | 'failed'

export function Grocery({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [list, setList] = useState<GroceryList | undefined>(undefined)
  const [error, setError] = useState(false)
  const [rebuilding, setRebuilding] = useState(false)
  const [rebuildError, setRebuildError] = useState<RebuildError | null>(null)
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const [ingredientModalId, setIngredientModalId] = useState<number | null>(null)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [stapleOpen, setStapleOpen] = useState(false)
  const [openStapleCategory, setOpenStapleCategory] = useState<string | null>(null)
  const [coveredOpen, setCoveredOpen] = useState(false)
  const [cartOpen, setCartOpen] = useState(false)
  const [shopModeStores, setShopModeStores] = useState<Set<string> | null>(null)
  const [viewMode, setViewMode] = useState<GroceryViewMode>(loadStoredViewMode)
  const [collapsedStores, setCollapsedStores] = useState<Set<string>>(() => loadStoredCollapsedSet(COLLAPSED_STORES_KEY))
  const [collapsedAisles, setCollapsedAisles] = useState<Set<string>>(() => loadStoredCollapsedSet(COLLAPSED_AISLES_KEY))
  const [animatingIds, setAnimatingIds] = useState<Map<number, 'striking' | 'fading' | 'collapsing'>>(new Map())
  const checkOffTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set())

  const [keepScreenOn, setKeepScreenOn] = useState<boolean>(() => {
    try {
      return localStorage.getItem('grocery-keep-screen-on') === '1'
    } catch {
      return false
    }
  })
  const [wakeLabelSeen, setWakeLabelSeen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('grocery-wake-label-seen') === '1'
    } catch {
      return false
    }
  })
  const wakeLock = useWakeLock(keepScreenOn)
  const { message, flash } = useToast()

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
    return subscribeCacheChanged(async (key) => {
      if (key !== 'grocery-list') return
      const cached = await getCachedGroceryList()
      if (cached) setList(cached)
    })
  }, [load])

  useEffect(() => {
    const timers = checkOffTimersRef.current
    return () => {
      timers.forEach((t) => clearTimeout(t))
      timers.clear()
    }
  }, [])

  useEffect(() => {
    try {
      sessionStorage.setItem(VIEW_STORAGE_KEY, viewMode)
    } catch {
      // Best-effort session storage
    }
  }, [viewMode])

  useEffect(() => {
    try {
      sessionStorage.setItem(COLLAPSED_STORES_KEY, JSON.stringify([...collapsedStores]))
    } catch {
      // Best-effort session storage
    }
  }, [collapsedStores])

  useEffect(() => {
    try {
      sessionStorage.setItem(COLLAPSED_AISLES_KEY, JSON.stringify([...collapsedAisles]))
    } catch {
      // Best-effort session storage
    }
  }, [collapsedAisles])

  function toggleCollapsed(setter: typeof setCollapsedStores, key: string) {
    setter((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function toggleExpand(id: number) {
    setExpandedId((prev) => (prev === id ? null : id))
  }

  const handleCheckOff = useCallback(
    (item: GroceryItem) => {
      if (checkReducedMotion()) {
        void submitOp('grocery.set_status', { itemId: item.id, status: 'bought' }).then((ok) => {
          if (ok) load()
        })
        return
      }

      const opPromise = submitOp('grocery.set_status', { itemId: item.id, status: 'bought' })

      // Phase 1: Strike through (120ms)
      setAnimatingIds((prev) => new Map(prev).set(item.id, 'striking'))

      // Phase 2: Fade (180ms, starts at 120ms)
      const t1 = setTimeout(() => {
        checkOffTimersRef.current.delete(t1)
        setAnimatingIds((prev) => {
          if (!prev.has(item.id)) return prev
          return new Map(prev).set(item.id, 'fading')
        })
      }, 120)
      checkOffTimersRef.current.add(t1)

      // Phase 3: Collapse height (200ms, starts at 300ms)
      const t2 = setTimeout(() => {
        checkOffTimersRef.current.delete(t2)
        setAnimatingIds((prev) => {
          if (!prev.has(item.id)) return prev
          return new Map(prev).set(item.id, 'collapsing')
        })
      }, 300)
      checkOffTimersRef.current.add(t2)

      // Complete at 500ms
      const t3 = setTimeout(() => {
        checkOffTimersRef.current.delete(t3)
        setAnimatingIds((prev) => {
          if (!prev.has(item.id)) return prev
          const next = new Map(prev)
          next.delete(item.id)
          return next
        })
        setList((prev) => {
          if (!prev) return prev
          const markBought = (row: GroceryItem) =>
            row.id === item.id ? { ...row, status: 'bought' as const } : row
          return {
            ...prev,
            items: prev.items.map(markBought),
            staples: prev.staples.map(markBought),
          }
        })
        if (checkOffTimersRef.current.size === 0) {
          void opPromise.then((ok) => {
            if (ok && checkOffTimersRef.current.size === 0) load()
          })
        }
      }, 500)
      checkOffTimersRef.current.add(t3)
    },
    [load],
  )

  const handleUncheck = useCallback(
    async (item: GroceryItem) => {
      setAnimatingIds((prev) => {
        if (!prev.has(item.id)) return prev
        const next = new Map(prev)
        next.delete(item.id)
        return next
      })
      const ok = await submitOp('grocery.set_status', { itemId: item.id, status: 'needed' })
      if (ok) load()
    },
    [load],
  )

  const handleSkipped = useCallback(
    (_name: string, _reason: SkipReason) => {
      flash(`Skipped ${_name}`)
      load()
    },
    [flash, load],
  )

  async function handleRebuild() {
    setRebuilding(true)
    try {
      setList(await rebuildGroceryListApi())
      setRebuildError(null)
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onUnauthorized()
      } else if ((err as { name?: string } | null)?.name === 'AbortError') {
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
    if (ok) {
      flash('Trip filed')
      load()
    }
  }

  if (error) {
    return (
      <div className="flex flex-col items-center gap-4 p-8 text-center">
        <p className="text-sm font-semibold text-neutral-700">Couldn't load the grocery list.</p>
        <button type="button" onClick={load} className="rounded-full bg-neutral-200 px-5 py-3 text-sm font-bold text-neutral-800 hover:bg-neutral-300">
          Reload
        </button>
      </div>
    )
  }

  if (list === undefined) {
    return (
      <div
        className="mx-auto flex w-full max-w-3xl flex-col gap-3.5 px-3.5 pt-1.5 pb-28 sm:px-6 lg:max-w-4xl lg:pt-8 lg:pb-10"
        aria-busy="true"
        aria-label="Loading your grocery list"
      >
        <SkeletonText className="h-8 w-44" />
        <SkeletonBlock className="h-3 w-full rounded-full" />
        <SkeletonBlock className="h-52 w-full" />
        <SkeletonBlock className="h-40 w-full" />
      </div>
    )
  }

  const storesPresent = [...new Set(list.items.map((i) => groceryLocationLabel(i.store)))].sort(
    (a, b) => STORE_ORDER.indexOf(a) - STORE_ORDER.indexOf(b),
  )
  const filteredItems = shopModeStores === null ? list.items : list.items.filter((i) => shopModeStores.has(groceryLocationLabel(i.store)))
  const neededItems = filteredItems.filter((i) => i.status === 'needed' || animatingIds.has(i.id))
  const storeGroups = viewMode === 'store' ? groupByStoreAndAisle(neededItems) : null
  const aisleGroups = viewMode === 'section' ? groupByAisle(neededItems) : null
  const hasNeededGroups = viewMode === 'store' ? (storeGroups?.length ?? 0) > 0 : (aisleGroups?.length ?? 0) > 0
  const neededCount = list.items.filter((i) => i.status === 'needed' && !animatingIds.has(i.id)).length

  const coveredItems = deduplicateCoveredItems(list.pantryCovered ?? [])
  const unbuiltMeals = list.unbuiltMeals ?? []

  const neededStaples = list.staples.filter((i) => i.status === 'needed' || animatingIds.has(i.id))
  const resolvedStaples = list.staples.filter((i) => i.status !== 'needed' && !animatingIds.has(i.id))
  const activeNeededStaples = neededStaples.filter((i) => !animatingIds.has(i.id))

  const staplesByCategory = new Map<string, GroceryItem[]>()
  for (const staple of activeNeededStaples) {
    const cat = staple.ingredientType ?? staple.aisle ?? 'Other'
    if (!staplesByCategory.has(cat)) staplesByCategory.set(cat, [])
    staplesByCategory.get(cat)!.push(staple)
  }
  const stapleCategoryItems = [...staplesByCategory.entries()].map(([name, catItems]) => ({
    name,
    count: catItems.length,
  }))
  const openStapleItems = openStapleCategory ? (staplesByCategory.get(openStapleCategory) ?? []) : []

  const handleStapleHaveIt = (item: GroceryItem) => {
    void submitOp('grocery.set_status', {
      itemId: item.id,
      status: 'skipped',
      skipReason: 'have_it',
    }).then((ok) => {
      if (ok) {
        if (openStapleCategory && (staplesByCategory.get(openStapleCategory)?.length ?? 0) <= 1) {
          setOpenStapleCategory(null)
        }
        flash(`${item.name} marked have it`, {
          action: {
            label: 'Undo',
            onClick: () => {
              void Promise.all([
                submitOp('grocery.set_status', { itemId: item.id, status: 'needed' }),
                item.ingredientId !== null
                  ? submitOp('pantry.set_status', { ingredientId: item.ingredientId, status: 'out_of_stock' })
                  : Promise.resolve(true),
              ]).then(() => load())
            },
          },
        })
        load()
      }
    })
  }

  const cartItems = [
    ...filteredItems.filter((i) => i.status !== 'needed' && !animatingIds.has(i.id)),
    ...resolvedStaples,
  ]

  const totalTracked = filteredItems.length
  const doneCount = filteredItems.filter((i) => i.status !== 'needed' || animatingIds.has(i.id)).length
  const progressPct = totalTracked === 0 ? 0 : Math.round((doneCount / totalTracked) * 100)
  const allDone = list.items.length > 0 && neededCount === 0 && neededStaples.filter((i) => !animatingIds.has(i.id)).length === 0

  const segOn = 'flex min-h-11 items-center gap-1.5 rounded-full bg-sage-700 px-4 text-[13px] font-bold text-white hover:bg-sage-800'
  const segOff = 'flex min-h-11 items-center gap-1.5 rounded-full bg-neutral-0 px-4 text-[13px] font-bold text-neutral-700 shadow-sm shadow-neutral-900/8 hover:bg-neutral-50'

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3.5 px-3.5 pt-1.5 pb-28 sm:px-6 lg:max-w-4xl lg:pt-8 lg:pb-10">
      <div className="flex items-center justify-between gap-2.5">
        <div className="min-w-0">
          <h1 className="text-[27px] leading-[1.05]">Grocery list</h1>
          <p className="mt-1 text-[13px] font-semibold text-neutral-700 tabular-nums">
            <AnimatedNumber value={doneCount} /> of <AnimatedNumber value={totalTracked} /> in the cart
          </p>
          {keepScreenOn && wakeLock.status === 'held' && (
            <p className="mt-0.5 text-[11.5px] font-semibold text-neutral-600">Screen stays on</p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {wakeLock.supported && (
            <button
              type="button"
              aria-pressed={keepScreenOn}
              aria-label="Keep screen on"
              onClick={() => {
                const next = !keepScreenOn
                setKeepScreenOn(next)
                setWakeLabelSeen(true)
                try {
                  localStorage.setItem('grocery-keep-screen-on', next ? '1' : '0')
                  localStorage.setItem('grocery-wake-label-seen', '1')
                } catch {
                  // Ignore storage errors
                }
              }}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-bold transition-colors ${
                keepScreenOn
                  ? 'bg-accent-700 text-white hover:bg-accent-800'
                  : 'bg-neutral-0 text-neutral-700 shadow-sm shadow-neutral-900/8 hover:bg-neutral-50'
              } ${FOCUS_RING}`}
            >
              <svg
                width={18}
                height={18}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2.5v2.5M12 19v2.5M4.7 4.7l1.8 1.8M17.5 17.5l1.8 1.8M2.5 12H5M19 12h2.5M4.7 19.3l1.8-1.8M17.5 6.5l1.8-1.8" />
              </svg>
              {!wakeLabelSeen && <span>Keep screen on</span>}
            </button>
          )}
          <button
            type="button"
            onClick={() => setQuickAddOpen(true)}
            aria-label="Quick-add an item"
            className={`flex h-13 w-13 shrink-0 items-center justify-center rounded-full bg-accent-700 text-white shadow-md shadow-neutral-900/15 hover:bg-accent-800 ${FOCUS_RING}`}
          >
            <IconPlus size={27} />
          </button>
        </div>
      </div>

      <div aria-hidden className="h-3 overflow-hidden rounded-full bg-neutral-300">
        <div className="h-full rounded-full bg-sage-600 transition-[width] duration-300" style={{ width: `${progressPct}%` }} />
      </div>

      <div className="flex gap-2">
        <button type="button" onClick={() => setViewMode('store')} aria-pressed={viewMode === 'store'} className={viewMode === 'store' ? segOn : segOff}>
          <IconStore size={15} />
          By store
        </button>
        <button
          type="button"
          onClick={() => setViewMode('section')}
          aria-pressed={viewMode === 'section'}
          className={viewMode === 'section' ? segOn : segOff}
        >
          <IconRows size={15} />
          By section
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[10.5px] font-extrabold tracking-[0.1em] text-neutral-600">SHOPPING TODAY</span>
        {storesPresent.map((store) => {
          const on = shopModeStores === null ? false : shopModeStores.has(store)
          return (
            <button
              key={store}
              type="button"
              aria-pressed={on}
              onClick={() =>
                setShopModeStores((prev) => {
                  const next = new Set(prev ?? [])
                  if (next.has(store)) next.delete(store)
                  else next.add(store)
                  return next.size === 0 ? null : next
                })
              }
              className={`inline-flex min-h-11 items-center rounded-full px-3.5 text-[12.5px] font-bold ${on ? 'bg-sage-700 text-white hover:bg-sage-800' : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'}`}
            >
              {formatStoreName(store)}
            </button>
          )
        })}
        {shopModeStores !== null && (
          <button type="button" onClick={() => setShopModeStores(null)} className="inline-flex min-h-11 items-center px-2 text-xs font-bold text-accent-800 underline hover:text-accent-700">
            Show all
          </button>
        )}
      </div>

      {rebuildError && (
        <div className="flex flex-col gap-2 rounded-[26px] bg-accent-100 p-4 text-[13px] font-semibold text-accent-900">
          <p>
            {rebuildError === 'timeout'
              ? 'The rebuild ran out of time and may have only partly finished. Rebuilding again will finish it — nothing gets duplicated.'
              : "The rebuild didn't go through. Try again to bring the list back in step with your pool."}
          </p>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={handleRebuild}
              disabled={rebuilding}
              className="inline-flex min-h-11 items-center rounded-full bg-neutral-0 px-3.5 text-xs font-bold text-accent-800 hover:bg-neutral-50 disabled:opacity-50"
            >
              {rebuilding ? 'Trying…' : 'Try again'}
            </button>
            <button type="button" onClick={() => setRebuildError(null)} className="inline-flex min-h-11 items-center px-2 text-xs font-bold text-accent-800 underline hover:text-accent-700">
              Dismiss
            </button>
          </div>
        </div>
      )}

      {unbuiltMeals.length > 0 && !rebuilding && list.completedAt === null && (
        <div className="flex flex-col gap-2 rounded-[26px] bg-sage-100 p-4 text-[13px] font-semibold text-sage-900">
          <p className="leading-[1.5]">
            {unbuiltMeals.length === 1
              ? `${unbuiltMeals[0]} is in your pool but isn't on this list yet.`
              : `${unbuiltMeals.length} meals in your pool aren't on this list yet: ${unbuiltMeals.slice(0, 3).join(', ')}${
                  unbuiltMeals.length > 3 ? `, and ${unbuiltMeals.length - 3} more` : ''
                }.`}
          </p>
          <button
            type="button"
            onClick={handleRebuild}
            className="inline-flex min-h-11 w-fit items-center rounded-full bg-neutral-0 px-3.5 text-xs font-bold text-sage-900 hover:bg-sage-50"
          >
            Rebuild the list
          </button>
        </div>
      )}

      {list.items.length === 0 && (
        <p className="rounded-[30px] bg-neutral-0 p-6 text-center text-[13px] font-semibold text-neutral-700 shadow-sm shadow-neutral-900/8">
          Nothing on the list yet —{' '}
          <Link to="/plan" className="font-bold text-accent-800 underline hover:text-accent-700">
            fill the pool
          </Link>
          , then rebuild.
        </p>
      )}

      {allDone && (
        <div className="blend-rise flex items-center gap-3.5 rounded-[30px] bg-sage-700 px-4 py-5 text-white">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-neutral-0 text-sage-800">
            <IconCheck size={26} />
          </span>
          <span>
            <span className="font-display block text-[22px] leading-[1.1]">Cart's full!</span>
            <span className="mt-1 block text-[13px] font-semibold text-sage-100">Nothing left on this trip. Go home and cook.</span>
          </span>
        </div>
      )}

      {viewMode === 'store' &&
        storeGroups!.map((storeGroup) => {
          const collapsed = collapsedStores.has(storeGroup.store)
          const uncheckedStoreCount = storeGroup.items.filter((i) => !animatingIds.has(i.id)).length
          return (
            <section key={storeGroup.store} className="flex flex-col gap-2.5 rounded-[30px] bg-neutral-0 px-3 pt-3.5 pb-3 shadow-sm shadow-neutral-900/8">
              <button
                type="button"
                onClick={() => toggleCollapsed(setCollapsedStores, storeGroup.store)}
                aria-expanded={!collapsed}
                aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${formatStoreName(storeGroup.store)}${collapsed ? `, ${storeGroup.items.length} needed` : ''}`}
                className="flex min-h-11 items-center justify-between gap-2 rounded-2xl px-1 text-left hover:bg-neutral-50"
              >
                <h2 className="flex items-center gap-2.5 text-[19px]">
                  <span aria-hidden className="h-[13px] w-[13px] shrink-0 rounded-full" style={{ background: locationTint(storeGroup.store) }} />
                  {formatStoreName(storeGroup.store)}
                  {(storeGroup.store === 'GMart' || storeGroup.store === 'Compare Foods') && (
                    <span className="rounded-full bg-accent-100 px-2 py-0.5 text-[10px] font-bold text-accent-800">Specialty trip</span>
                  )}
                </h2>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="inline-flex min-w-[22px] items-center justify-center rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-bold tabular-nums text-neutral-700">
                    <AnimatedNumber value={uncheckedStoreCount} />
                  </span>
                  <span aria-hidden className="text-[17px] text-neutral-700">
                    {collapsed ? '+' : '−'}
                  </span>
                </span>
              </button>
              {!collapsed &&
                storeGroup.aisleGroups.map((aisleGroup) => (
                  <div key={aisleGroup.aisle} className="flex flex-col gap-2">
                    <div className="flex items-center justify-between px-1">
                      <p className="text-[10.5px] font-extrabold tracking-[0.1em] text-neutral-600">{aisleGroup.aisle.toUpperCase()}</p>
                      <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-neutral-100 px-1.5 py-0.2 text-[10.5px] font-bold tabular-nums text-neutral-600">
                        <AnimatedNumber value={aisleGroup.items.filter((i) => !animatingIds.has(i.id)).length} />
                      </span>
                    </div>
                    <ul className="flex flex-col gap-2">
                      <ItemList
                        items={aisleGroup.items}
                        onCheckOff={handleCheckOff}
                        onUncheck={handleUncheck}
                        onSkipped={handleSkipped}
                        expandedId={expandedId}
                        onToggleExpand={toggleExpand}
                        onShowIngredient={(id) => setIngredientModalId(id)}
                        animatingIds={animatingIds}
                      />
                    </ul>
                  </div>
                ))}
            </section>
          )
        })}

      {viewMode === 'section' &&
        aisleGroups!.map((aisleGroup) => {
          const collapsed = collapsedAisles.has(aisleGroup.aisle)
          const uncheckedAisleCount = aisleGroup.items.filter((i) => !animatingIds.has(i.id)).length
          return (
            <section key={aisleGroup.aisle} className="flex flex-col gap-2.5 rounded-[30px] bg-neutral-0 px-3 pt-3.5 pb-3 shadow-sm shadow-neutral-900/8">
              <button
                type="button"
                onClick={() => toggleCollapsed(setCollapsedAisles, aisleGroup.aisle)}
                aria-expanded={!collapsed}
                aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${aisleGroup.aisle}${collapsed ? `, ${aisleGroup.items.length} needed` : ''}`}
                className="flex min-h-11 items-center justify-between gap-2 rounded-2xl px-1 text-left hover:bg-neutral-50"
              >
                <h2 className="flex items-center gap-2.5 text-[19px]">
                  <span aria-hidden className="h-[13px] w-[13px] shrink-0 rounded-full" style={{ background: locationTint(aisleGroup.aisle) }} />
                  {aisleGroup.aisle}
                </h2>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="inline-flex min-w-[22px] items-center justify-center rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-bold tabular-nums text-neutral-700">
                    <AnimatedNumber value={uncheckedAisleCount} />
                  </span>
                  <span aria-hidden className="text-[17px] text-neutral-700">
                    {collapsed ? '+' : '−'}
                  </span>
                </span>
              </button>
              {!collapsed && (
                <ul className="flex flex-col gap-2">
                  <ItemList
                    items={aisleGroup.items}
                    onCheckOff={handleCheckOff}
                    onUncheck={handleUncheck}
                    onSkipped={handleSkipped}
                    expandedId={expandedId}
                    onToggleExpand={toggleExpand}
                    onShowIngredient={(id) => setIngredientModalId(id)}
                    showStore
                    animatingIds={animatingIds}
                  />
                </ul>
              )}
            </section>
          )
        })}

      {list.items.length > 0 && !hasNeededGroups && neededStaples.length === 0 && !allDone && (
        <p className="rounded-[30px] bg-neutral-0 p-6 text-center text-[13px] font-semibold text-neutral-700 shadow-sm shadow-neutral-900/8">
          Everything's in the cart for the stores you're shopping today.
        </p>
      )}

      {neededStaples.length > 0 && (
        <section className="flex flex-col overflow-hidden rounded-[30px] bg-neutral-0 shadow-sm shadow-neutral-900/8">
          <button
            type="button"
            onClick={() => setStapleOpen((v) => !v)}
            aria-expanded={stapleOpen}
            className="flex min-h-11 items-center justify-between gap-2 px-4 py-4 text-left text-[18px] hover:bg-neutral-50"
          >
            <h2 className="text-[18px]">Staples you may be out of ({activeNeededStaples.length})</h2>
            <span aria-hidden className="text-[17px] text-neutral-700">
              {stapleOpen ? '−' : '+'}
            </span>
          </button>
          {stapleOpen && (
            <div className="flex flex-col gap-3 px-3 pb-3.5">
              <CategoryGrid
                ariaLabel="Staple categories"
                categories={stapleCategoryItems}
                selected={openStapleCategory}
                onSelect={(name) => setOpenStapleCategory(name)}
              />
              <div className="flex items-center justify-between px-1 pt-0.5">
                <p className="text-[12px] font-semibold text-neutral-600">
                  Tap a category to check off or mark items you already have.
                </p>
                <Link to="/staples" className="shrink-0 text-[12px] font-bold text-accent-800 hover:underline">
                  Full audit →
                </Link>
              </div>
            </div>
          )}
        </section>
      )}

      <StaplesDrawer
        categoryName={openStapleCategory}
        items={openStapleItems}
        onClose={() => setOpenStapleCategory(null)}
        onCheckOff={(item) => {
          if (openStapleCategory && openStapleItems.length <= 1) {
            setOpenStapleCategory(null)
          }
          handleCheckOff(item)
        }}
        onHaveIt={handleStapleHaveIt}
        onShowIngredient={(id) => {
          setOpenStapleCategory(null)
          setIngredientModalId(id)
        }}
      />

      {coveredItems.length > 0 && (
        <section className="flex flex-col overflow-hidden rounded-[30px] bg-neutral-0 shadow-sm shadow-neutral-900/8">
          <button
            type="button"
            onClick={() => setCoveredOpen((v) => !v)}
            aria-expanded={coveredOpen}
            className="flex items-center justify-between gap-2 px-4 py-4 text-left text-[18px] hover:bg-neutral-50"
          >
            <h2 className="text-[18px]">Already in your pantry ({coveredItems.length})</h2>
            <span aria-hidden className="text-[17px] text-neutral-700">
              {coveredOpen ? '−' : '+'}
            </span>
          </button>
          {coveredOpen && (
            <div className="flex flex-col gap-2 px-3 pb-3.5">
              <p className="px-1 text-[12px] leading-[1.45] font-semibold text-neutral-700">
                Your planned meals need these, but the pantry says you have them — so they're not on the list.
              </p>
              <ul className="flex flex-col gap-2">
                {coveredItems.map((item) => (
                  <PantryCoveredRow key={item.id} item={item} onChanged={load} />
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {cartItems.length > 0 && (
        <section className="flex flex-col overflow-hidden rounded-[30px] bg-neutral-0 shadow-sm shadow-neutral-900/8">
          <button
            type="button"
            onClick={() => setCartOpen((v) => !v)}
            aria-expanded={cartOpen}
            className="flex items-center justify-between gap-2 px-4 py-4 text-left hover:bg-neutral-50"
          >
            <h2 className="flex items-center gap-2.5 text-[18px]">
              <span className="text-sage-700">
                <IconCheck size={19} />
              </span>
              In the cart ({cartItems.length})
            </h2>
            <span aria-hidden className="text-[17px] text-neutral-700">
              {cartOpen ? '−' : '+'}
            </span>
          </button>
          {cartOpen && (
            <ul className="flex flex-col gap-2 px-3 pb-3.5">
              <ItemList
                items={cartItems}
                onCheckOff={handleCheckOff}
                onUncheck={handleUncheck}
                onSkipped={handleSkipped}
                expandedId={expandedId}
                onToggleExpand={toggleExpand}
                onShowIngredient={(id) => setIngredientModalId(id)}
              />
            </ul>
          )}
        </section>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={handleRebuild}
          disabled={rebuilding}
          className={`font-display flex flex-1 items-center justify-center rounded-full bg-neutral-200 px-4 py-4 text-[15px] text-neutral-900 hover:bg-neutral-300 disabled:opacity-50 ${FOCUS_RING}`}
        >
          {rebuilding ? 'Rebuilding…' : 'Rebuild from pool'}
        </button>
        <button
          type="button"
          onClick={handleCompleteTrip}
          className={`font-display flex flex-1 items-center justify-center gap-2 rounded-full bg-sage-700 px-4 py-4 text-[15px] text-white hover:bg-sage-800 ${FOCUS_RING}`}
        >
          Finish the trip
          <IconCheck size={19} />
        </button>
      </div>

      {ingredientModalId !== null && <IngredientDetailModal ingredientId={ingredientModalId} onClose={() => setIngredientModalId(null)} />}
      {quickAddOpen && (
        <QuickAdd
          onClose={() => setQuickAddOpen(false)}
          onAdded={(name) => {
            setQuickAddOpen(false)
            flash(`Popped ${name} on the list`)
            load()
          }}
        />
      )}
      <Toast message={message} />
    </div>
  )
}
