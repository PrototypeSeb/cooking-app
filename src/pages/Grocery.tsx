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
import { clusterByName, groceryLocationLabel, groupByAisle, groupByStoreAndAisle, locationTint, STORE_ORDER } from '../lib/grocery-groups'
import { getCachedGroceryList, subscribeCacheChanged } from '../lib/offline/cache'
import { useVisualViewport } from '../lib/useVisualViewport'
import { useWakeLock } from '../lib/useWakeLock'
import { Link } from '../router'
import { IconCheck, IconClose, IconPlus, IconRows, IconStore } from '../components/BlendIcons'
import { QuickAdd } from '../components/QuickAdd'
import { SkeletonBlock, SkeletonText } from '../components/Skeleton'
import { IngredientDetailModal } from '../components/IngredientDetailModal'
import { Toast, useToast } from '../components/Toast'

/**
 * §6.5 the grocery list, rebuilt for Blend (2026-08-18).
 *
 * The functional model is untouched — same statuses, same skip reasons,
 * same store/aisle projections, same same-name clustering with its whole
 * regression history (see lib/grocery-groups.ts), same offline write
 * queue. What changed is the shape: white sections at a 30px radius, a
 * progress bar that answers "how much of this trip is left" at a glance,
 * and a round check control per row instead of a Bought/Skip button pair.
 *
 * TWO SUBSTANTIVE CHANGES worth naming rather than burying:
 *
 * 1. "Why is this here" (§6.5.1) moved from a modal sheet into an inline
 *    expansion on the row itself. The old `WhySheet` component is deleted.
 *    Same information — the current plan's recipes that put this line on
 *    the list, each with its own amount, plus the "About X" door into
 *    §6.9's ingredient popup — but reachable without leaving the aisle
 *    you're standing in. A modal for a one-line answer was always heavy;
 *    it's heavier one-handed with a cart.
 *
 * 2. Bought/Skip became a check circle and a ×. The check is the action
 *    that happens dozens of times per trip and it's now a 44px round
 *    target at the row's leading edge, where a thumb already is. Skip
 *    keeps its three reasons (already have it / substituting / not
 *    needed) — those are real data, not a confirmation step — behind the
 *    ×, which is the only place this screen still opens a menu.
 *
 * 3. The row's subhead line became the MEAL, not the amount — draft 3's
 *    own row builder is `meta: (MEALS_BY_ITEM[i.id] || [i.from]).join(', ')`.
 *    A standalone row's second line is now the planned recipe(s) that put
 *    it on the list, falling back to the canvas's own `i.from` strings
 *    ("A staple you may be out of" / "Added by hand") for the lines no
 *    meal is responsible for. Inside a same-name cluster the amount stays
 *    on the row instead — see `hideName`'s docblock; that exception is
 *    load-bearing rather than an inconsistency.
 *
 * A grocery item is never dropped because its quantity failed to parse
 * (CLAUDE.md): an unparsed line still renders, saying "amount not
 * specified" rather than a blank. Since the change above, for a standalone
 * row that sentence lives in the expansion rather than on the row itself —
 * see `WhyPanel`.
 */

// Both of these follow RecipeLibrary's sessionStorage pattern for the same
// reason that file documents: forgiving a tab-switch is worth it, but which
// stores you had collapsed on some unrelated past trip — or which view you
// happened to leave it in — isn't a setting that should survive as a stale
// default into next week's shop. try/catch on write, tolerant parse on
// read, spread/fallback over defaults.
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
        className="blend-rise flex w-full flex-col rounded-t-[34px] bg-neutral-50 pb-6 sm:max-w-sm sm:rounded-[34px]"
        style={{ maxHeight: viewportHeight * 0.7 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2.5 px-4 pt-4 pb-2.5">
          <h2 className="text-[20px]">Substituting with…</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cancel"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-neutral-200 text-neutral-700 hover:bg-neutral-300"
          >
            <IconClose />
          </button>
        </div>
        <div className="px-4 pb-3">
          <input
            autoFocus
            type="search"
            placeholder="Three letters is plenty…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full rounded-full border border-neutral-900/15 bg-neutral-0 px-4.5 py-3.5 text-base font-semibold outline-none focus:border-accent-600 focus:ring-2 focus:ring-accent-200"
          />
        </div>
        <ul className="flex flex-1 flex-col gap-2 overflow-y-auto px-3">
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
      </div>
    </div>
  )
}

/**
 * The inline "why is this here" panel (§6.5.1) that replaced the old
 * modal. Scoped to the CURRENT plan only (`grocery_item_sources`), which
 * is the direct fix for the Notion failure §6.5.1 names: a relation
 * showing every recipe in the library that ever used an ingredient, with
 * no way to tell a one-off Tuesday need from a hypothetical one.
 *
 * The day chip that used to sit on each source row is gone with day
 * assignment itself — see Plan.tsx.
 *
 * Since draft 3 this is also the ONLY place a standalone row's aggregated
 * quantity appears, the row's own subhead having become the source meal
 * (see item 3 of the file-top docblock). The leading amount line below is
 * therefore not redundant with the row, and must not be tidied away as
 * such: it is where CLAUDE.md's "never dropped because its quantity failed
 * to parse" is honoured for an unparsed line.
 */
/**
 * A line a planned meal asked for that the pantry says we already have.
 *
 * WHY THIS EXISTS AT ALL. §6.5 step 3 subtracts in-stock ingredients, and
 * until 2026-09-14 that subtraction was invisible — the line never reached
 * the list, so "we already have it" and "the app lost it" looked
 * identical. Four ingredients of a planned shawarma component went missing
 * that way. 165 ingredients still carry an `in_stock` flag inherited from
 * the Notion import that nobody has audited, so being wrong here is
 * common; being silent about it was the actual bug.
 *
 * Deliberately NOT an `ItemRow`. This is not a shopping line: it has no
 * check-off, no skip, no cart. It has exactly one action, and that action
 * is about the PANTRY, not the list — `pantry.set_status` alone, no
 * companion `grocery.add_manual`. That is the one thing to preserve if
 * this is ever rewritten: adding a manual row here would duplicate the
 * line the very next rebuild computes as needed. Instead the server
 * re-evaluates `pantryCovered` on every read (routes/grocery.ts's
 * `stillCovered`), so marking it out moves it into the real list on the
 * next load with no duplicate and no rebuild required.
 */
function PantryCoveredRow({ item, onChanged }: { item: GroceryItem; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const meals = item.sources.map((s) => s.recipeTitle).join(', ')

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
        {/* Two lines, not `truncate`: real recipe titles are long ("Sheet-Pan
            Gochujang Salmon with Broccolini") and a single clipped line hid
            the fact that a SECOND meal also wanted the item — which is the
            one thing this row is here to tell you. */}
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

function WhyPanel({ item, onShowIngredient }: { item: GroceryItem; onShowIngredient?: () => void }) {
  return (
    <div className="mt-2 flex w-full flex-col gap-1.5 rounded-[18px] bg-neutral-100 px-3 py-2.5 text-left">
      <span className="text-[10px] font-extrabold tracking-[0.12em] text-accent-800">WHY IT'S HERE</span>
      <span className="text-[12.5px] leading-[1.45] font-semibold text-neutral-800">
        {item.amountTotal !== null
          ? `${formatAmount(item.amountTotal)}${item.unit ? ` ${item.unit}` : ''}${item.sources.length > 1 ? ' in all' : ''}`
          : 'Amount not specified'}
      </span>
      {item.source === 'staple' && (
        <span className="text-[12.5px] leading-[1.45] font-semibold text-neutral-700">
          A staple you're usually stocked on — not tied to anything in your pool.
        </span>
      )}
      {item.source === 'manual' && <span className="text-[12.5px] leading-[1.45] font-semibold text-neutral-700">Added by hand.</span>}
      {item.sources.length > 0 && (
        <ul className="flex flex-col gap-1">
          {item.sources.map((s) => (
            <li key={`${s.recipeId}-${s.amount}-${s.unit}`} className="flex items-baseline justify-between gap-3">
              <Link to={`/recipes/${s.recipeSlug}`} className="min-w-0 flex-1 text-[12.5px] leading-[1.45] font-semibold text-accent-800 underline hover:text-accent-700">
                {s.recipeTitle}
              </Link>
              {s.amount !== null && (
                <span className="shrink-0 text-[12px] font-semibold text-neutral-700">
                  {formatAmount(s.amount)}
                  {s.unit ? ` ${s.unit}` : ''}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {item.source !== 'staple' && item.source !== 'manual' && item.sources.length === 0 && (
        <span className="text-[12.5px] font-semibold text-neutral-700">No planned recipes to show.</span>
      )}
      {onShowIngredient && (
        <button type="button" onClick={onShowIngredient} className="self-start pt-0.5 text-[12.5px] font-bold text-accent-800 underline hover:text-accent-700">
          About {item.name}
        </button>
      )}
    </div>
  )
}

function ItemRow({
  item,
  onChanged,
  onSkipped,
  expanded,
  onToggleExpand,
  onShowIngredient,
  hideName,
  showStore,
}: {
  item: GroceryItem
  onChanged: () => void
  onSkipped: (name: string) => void
  expanded: boolean
  onToggleExpand: () => void
  onShowIngredient: (ingredientId: number | null) => void
  /**
   * True inside a same-name cluster (see `clusterByName` / the render loop
   * below) — the name is already shown once as the cluster's shared
   * heading, so repeating it on every variant row is exactly what made
   * "Ginger" / "Ginger" / "Ginger" read as three duplicate items rather
   * than one ingredient with three quantity lines.
   *
   * Since draft 3 it also decides whether the subhead leads with the
   * amount. A standalone row's subhead is the source meal — but two lines
   * inside a cluster can legitimately share the same source meal (one
   * recipe wanting ginger in two units), so the meal name alone would not
   * tell them apart and the cluster would read as duplication again.
   * Clustered rows therefore keep `qty · meal`. Don't "make this
   * consistent" with the standalone case.
   */
  hideName?: boolean
  /**
   * True only in By Section view, where a row's aisle group can span
   * stores. The store is a quiet secondary label here, not a decision the
   * shopper needs made for them — they've deliberately left the store walk
   * order behind for this trip, but still want to know where the item
   * normally comes from. "Quiet" means smaller and appended, never
   * under-contrast: it takes the same neutral-600 as the qty line.
   */
  showStore?: boolean
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [substituteFor, setSubstituteFor] = useState(false)
  const [busy, setBusy] = useState(false)

  async function setStatus(status: string, extra: Record<string, unknown> = {}) {
    setBusy(true)
    setMenuOpen(false)
    // `resolvedBy` still exists server-side (workers/api/src/routes/ops.ts
    // destructures it with a `= null` default) but is deliberately no
    // longer populated from the client — the "who's shopping" selector it
    // fed was removed as useless. Don't re-add it as a "missing" field.
    const ok = await submitOp('grocery.set_status', { itemId: item.id, status, ...extra })
    setBusy(false)
    if (ok) onChanged()
  }

  const resolved = item.status !== 'needed'
  // No amount AND no unit is the genuinely-unparsed bucket (§5.3: never
  // dropped, never guessed at) — said honestly rather than rendering a
  // blank line with nothing to read.
  const qty = item.amountTotal !== null ? `${formatAmount(item.amountTotal)}${item.unit ? ` ${item.unit}` : ''}` : 'amount not specified'
  const note = [
    item.skipReason === 'have_it' && 'already had it',
    item.skipReason === 'substituting' && item.substitutedIngredientName && `using ${item.substitutedIngredientName} instead`,
    item.skipReason === 'not_needed' && 'not needed',
  ]
    .filter((s): s is string => Boolean(s))
    .join(' · ')
  // Blend draft 3: the row's subhead answers "what is this for", not "how
  // much". The canvas builds it as `(MEALS_BY_ITEM[i.id] || [i.from]).join(', ')`
  // and joins every meal; ours is bounded at two names because the canvas's
  // demo titles are hand-shortened ("Gochujang Salmon") and the real library's
  // are not ("Sheet-Pan Gochujang Salmon with Broccolini"). The full list is
  // one tap away in the panel below.
  const MEAL_NAMES_SHOWN = 2
  const mealNames = item.sources.map((s) => s.recipeTitle)
  const meals =
    mealNames.length === 0
      ? null
      : mealNames.length <= MEAL_NAMES_SHOWN
        ? mealNames.join(', ')
        : `${mealNames.slice(0, MEAL_NAMES_SHOWN).join(', ')} +${mealNames.length - MEAL_NAMES_SHOWN} more`

  // The canvas's own `i.from` fallbacks, for the lines no planned meal put
  // here. (Its third string, "Marked out of stock", has no counterpart in our
  // data: QuickAdd's out mode fires `grocery.add_manual`, so those arrive
  // indistinguishable from a hand-added line.)
  const origin =
    meals ??
    (item.source === 'staple'
      ? 'A staple you may be out of'
      : item.source === 'manual'
        ? 'Added by hand'
        : 'Not tied to a planned meal')

  const meta = [hideName ? qty : null, origin, note, showStore ? `usually ${groceryLocationLabel(item.store)}` : null]
    .filter(Boolean)
    .join(' · ')

  return (
    <li
      className={`rounded-[22px] py-2.5 pr-2.5 pl-3 transition-colors ${
        resolved ? 'bg-neutral-100' : 'bg-neutral-50'
      } ${busy ? 'opacity-60' : ''}`}
    >
      {/* The row proper. The expansion below is deliberately OUTSIDE this
          div and outside the expand button: WhyPanel contains a recipe link
          and an "About X" button, and nesting an anchor and a button inside
          the button that toggles them open is invalid HTML — React warns,
          the inner controls are unreachable on some mobile browsers, and a
          tap on the recipe link would collapse the panel out from under
          itself. Full width is the better shape for it anyway: the panel no
          longer starts at the item name's indent. */}
      <div className="flex items-start gap-2.5">
        <button
          type="button"
          onClick={() => setStatus(resolved ? 'needed' : 'bought')}
          aria-label={`${resolved ? 'Put back' : 'Got it'} — ${item.name}`}
          aria-pressed={resolved}
          // The single most-repeated interaction in the app. 44px round, at
          // the leading edge where a thumb already rests. Checked state is
          // never color-only — an outline becomes a filled circle with a
          // tick, and pops once so a tap registers peripherally while you're
          // looking at the shelf, not the phone.
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${FOCUS_RING} ${
            resolved
              ? 'blend-pop bg-sage-600 text-white hover:bg-sage-700'
              : 'border-[2.5px] border-neutral-500 bg-neutral-0 text-transparent hover:bg-neutral-50'
          }`}
        >
          <IconCheck size={20} />
        </button>

        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={expanded}
          className={`flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-xl py-1 text-left ${resolved ? 'hover:bg-neutral-200' : 'hover:bg-neutral-100'} ${FOCUS_RING}`}
        >
          {!hideName && (
            <span
              className={`text-[15.5px] leading-[1.3] font-bold text-pretty ${resolved ? 'text-neutral-600 line-through' : 'text-neutral-900'}`}
            >
              {item.name}
            </span>
          )}
          {/* Session 9's `ingredients.preferred_brand`, in the one place it
              is worth anything: standing in the aisle. "When we add Lay's to
              the list we want to know to get the Barbecue." Its own line
              rather than folded into `meta`, because `meta` answers "what is
              this for" (the source meal) and this answers "which one do I
              pick up" — running them together with a `·` would read as one
              sentence made of two unrelated facts. Suppressed inside a
              same-name cluster along with the name it qualifies. */}
          {!hideName && item.preferredBrand !== null && item.preferredBrand !== '' && (
            <span className={`text-left text-[12.5px] font-semibold text-accent-800 ${resolved ? 'line-through opacity-70' : ''}`}>
              {item.preferredBrand}
            </span>
          )}
          <span className={`text-left text-[12.5px] font-semibold text-neutral-600 ${hideName && resolved ? 'line-through' : ''}`}>{meta}</span>
        </button>

        {!resolved && (
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label={`Skip ${item.name}`}
              aria-expanded={menuOpen}
              className={`flex h-11 w-11 items-center justify-center rounded-full bg-neutral-100 text-neutral-600 hover:bg-neutral-200 ${FOCUS_RING}`}
            >
              <IconClose size={16} />
            </button>
            {menuOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
                <div className="absolute top-12 right-0 z-20 flex w-52 flex-col overflow-hidden rounded-[22px] bg-neutral-0 py-1.5 shadow-lg shadow-neutral-900/20">
                  <button
                    type="button"
                    onClick={() => {
                      setStatus('skipped', { skipReason: 'have_it' })
                      onSkipped(item.name)
                    }}
                    className="px-4 py-3 text-left text-sm font-semibold hover:bg-neutral-50"
                  >
                    Already have it
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false)
                      setSubstituteFor(true)
                    }}
                    className="px-4 py-3 text-left text-sm font-semibold hover:bg-neutral-50"
                  >
                    Substituting…
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStatus('skipped', { skipReason: 'not_needed' })
                      onSkipped(item.name)
                    }}
                    className="px-4 py-3 text-left text-sm font-semibold hover:bg-neutral-50"
                  >
                    Not needed
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {resolved && (
          <button
            type="button"
            onClick={() => setStatus('needed')}
            className={`inline-flex min-h-11 shrink-0 items-center rounded-full bg-neutral-0 px-3.5 text-xs font-bold text-accent-800 hover:bg-neutral-50 ${FOCUS_RING}`}
          >
            Undo
          </button>
        )}
      </div>

      {expanded && <WhyPanel item={item} onShowIngredient={item.ingredientId !== null ? () => onShowIngredient(item.ingredientId) : undefined} />}

      {substituteFor && (
        <SubstitutePicker
          onClose={() => setSubstituteFor(false)}
          onPick={(ingredient) => {
            setSubstituteFor(false)
            setStatus('skipped', { skipReason: 'substituting', substitutedIngredientId: ingredient.id })
            onSkipped(item.name)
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
 * Shared between the aisle groups and the cart drawer below so the
 * clustering behaviour — and its regression history — lives in exactly one
 * place rather than being copy-pasted per section.
 */
function ItemCluster({
  items,
  onChanged,
  onSkipped,
  expandedId,
  onToggleExpand,
  onShowIngredient,
  showStore,
}: {
  items: GroceryItem[]
  onChanged: () => void
  onSkipped: (name: string) => void
  expandedId: number | null
  onToggleExpand: (id: number) => void
  onShowIngredient: (ingredientId: number | null) => void
  /** Forwarded to every `ItemRow` — see that prop's docblock. Only ever
   * true for By Section aisle groups, which are the one place on this
   * screen where a cluster's items can legitimately come from different
   * stores (see `clusterByName`'s Phase 7 addendum in grocery-groups.ts). */
  showStore?: boolean
}) {
  return (
    <>
      {clusterByName(items).map((cluster) =>
        cluster.items.length === 1 ? (
          <ItemRow
            key={cluster.items[0].id}
            item={cluster.items[0]}
            onChanged={onChanged}
            onSkipped={onSkipped}
            expanded={expandedId === cluster.items[0].id}
            onToggleExpand={() => onToggleExpand(cluster.items[0].id)}
            onShowIngredient={onShowIngredient}
            showStore={showStore}
          />
        ) : (
          // Same ingredient, multiple lines that §5.3 forbids merging
          // (different units, or one couldn't be parsed at all) — grouped
          // under one heading so it reads as "Ginger: three amounts"
          // instead of three unrelated rows that happen to share a name.
          <li key={`${cluster.name}-${cluster.items[0].id}`} className="rounded-[22px] bg-neutral-50 px-3 py-2.5">
            {cluster.items[0].ingredientId !== null ? (
              // The one place on this screen where the name is a label
              // about the *ingredient*, not about a line — sends straight
              // to §6.9's detail popup rather than the per-line expansion
              // the individual rows below use.
              <button
                type="button"
                onClick={() => onShowIngredient(cluster.items[0].ingredientId)}
                className="pb-1 text-left text-[15.5px] leading-[1.3] font-bold text-pretty underline hover:text-accent-700"
              >
                {cluster.name}
              </button>
            ) : (
              <p className="pb-1 text-[15.5px] leading-[1.3] font-bold text-pretty">{cluster.name}</p>
            )}
            <ul className="flex flex-col gap-1.5">
              {cluster.items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  onChanged={onChanged}
                  onSkipped={onSkipped}
                  expanded={expandedId === item.id}
                  onToggleExpand={() => onToggleExpand(item.id)}
                  onShowIngredient={onShowIngredient}
                  hideName
                  showStore={showStore}
                />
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
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const [ingredientModalId, setIngredientModalId] = useState<number | null>(null)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [stapleOpen, setStapleOpen] = useState(false)
  const [coveredOpen, setCoveredOpen] = useState(false)
  const [cartOpen, setCartOpen] = useState(false)
  const [shopModeStores, setShopModeStores] = useState<Set<string> | null>(null)
  const [viewMode, setViewMode] = useState<GroceryViewMode>(loadStoredViewMode)
  // Two independent collapse spaces, not one shared "collapsed sections"
  // set: which stores are collapsed in By Store view and which aisles are
  // collapsed in By Section view are different questions with different
  // keys ("Food Lion" vs. "Produce" aren't even guaranteed disjoint
  // strings), and keeping them separate means switching views back and
  // forth doesn't clobber either one's collapsed state.
  const [collapsedStores, setCollapsedStores] = useState<Set<string>>(() => loadStoredCollapsedSet(COLLAPSED_STORES_KEY))
  const [collapsedAisles, setCollapsedAisles] = useState<Set<string>>(() => loadStoredCollapsedSet(COLLAPSED_AISLES_KEY))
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

  useEffect(() => {
    try {
      sessionStorage.setItem(VIEW_STORAGE_KEY, viewMode)
    } catch {
      // Best-effort — private-mode/quota storage failures shouldn't surface
      // as an error; losing the view preference is a minor regression, not
      // a broken screen.
    }
  }, [viewMode])

  useEffect(() => {
    try {
      sessionStorage.setItem(COLLAPSED_STORES_KEY, JSON.stringify([...collapsedStores]))
    } catch {
      // Same tradeoff as above.
    }
  }, [collapsedStores])

  useEffect(() => {
    try {
      sessionStorage.setItem(COLLAPSED_AISLES_KEY, JSON.stringify([...collapsedAisles]))
    } catch {
      // Same tradeoff as above.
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
    // §8.4a: fetchGroceryList is cache-first now (api.ts), so this is the
    // genuine cold-start case — the store screen is exactly where a
    // barely-visible "Loading…" reading as "broken" (Addendum 2) matters
    // most. Shaped like real sections, not a spinner.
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

  // Deliberately computed from list.items *unfiltered by resolved status*.
  // These chips answer "which stores does today's trip involve," a fixed
  // fact about the list, not "which stores still have work left." Dropping
  // a chip the instant its last item gets bought would shrink this row
  // mid-trip for no real gain — the section/cart split below already tells
  // the shopper what's left — and would make a row that's meant to stay
  // put jitter while everything under it changes.
  const storesPresent = [...new Set(list.items.map((i) => groceryLocationLabel(i.store)))].sort(
    (a, b) => STORE_ORDER.indexOf(a) - STORE_ORDER.indexOf(b),
  )
  const filteredItems = shopModeStores === null ? list.items : list.items.filter((i) => shopModeStores.has(groceryLocationLabel(i.store)))
  // Bought/skipped items leave the sections entirely — they live in the
  // cart drawer below instead. groupByStoreAndAisle only ever creates a
  // store/aisle entry for items actually passed to it, so filtering to
  // `needed` first is sufficient on its own to keep an all-resolved aisle
  // or store from rendering as an empty husk.
  const neededItems = filteredItems.filter((i) => i.status === 'needed')
  // The two views are just two projections of the same `neededItems` — no
  // separate fetch, no separate filtering. By Store is the store→aisle
  // walk; By Section (direct user feedback: "the sorting by store gets in
  // the way" of deliberately buying something at whichever store you're
  // actually standing in) is aisle→(all stores).
  const storeGroups = viewMode === 'store' ? groupByStoreAndAisle(neededItems) : null
  const aisleGroups = viewMode === 'section' ? groupByAisle(neededItems) : null
  const hasNeededGroups = viewMode === 'store' ? (storeGroups?.length ?? 0) > 0 : (aisleGroups?.length ?? 0) > 0
  const neededCount = list.items.filter((i) => i.status === 'needed').length

  // Staples were never filtered by shopModeStores, so resolved staples are
  // pulled into the cart unconditionally (from list.staples, not
  // filteredItems) to keep that pre-existing behaviour.
  // `?? []` because a list cached by an older build (IndexedDB survives a
  // deploy) has no such key at all.
  const coveredItems = list.pantryCovered ?? []
  const unbuiltMeals = list.unbuiltMeals ?? []

  const neededStaples = list.staples.filter((i) => i.status === 'needed')
  const resolvedStaples = list.staples.filter((i) => i.status !== 'needed')

  // ONE cart drawer for the whole screen — the user explicitly asked for a
  // single drawer, not one per section. A resolved staple reads the same
  // to a shopper mid-aisle as any other resolved item: something now
  // physically in the cart. A second "done" location just for staples
  // would mean checking two places to see everything that's been bought.
  const cartItems = [...filteredItems.filter((i) => i.status !== 'needed'), ...resolvedStaples]

  // Header counter is meal-driven items only — staples are deliberately
  // excluded from both halves ("only count items actually on the list").
  // This means the header and the cart drawer's own count below can
  // legitimately disagree once a staple is checked off: the drawer counts
  // what's physically in it (cartItems, staples included), the header
  // counts progress through the trip. That's intentional, not a bug — do
  // not "fix" the mismatch by folding staples back in here. Matches
  // useGroceryNeededCount (src/lib/useGroceryCount.ts), which already
  // counts list.items only for the tab badge.
  const totalTracked = filteredItems.length
  const doneCount = filteredItems.filter((i) => i.status !== 'needed').length
  const progressPct = totalTracked === 0 ? 0 : Math.round((doneCount / totalTracked) * 100)
  // Still gated on staples too — "is there anything left anywhere," not
  // just the trip counter above. Considered, not missed: the bar can
  // legitimately read 100% while a labelled staples section is still on
  // screen and this banner hasn't fired yet.
  const allDone = list.items.length > 0 && neededCount === 0 && neededStaples.length === 0

  const segOn = 'flex min-h-11 items-center gap-1.5 rounded-full bg-sage-700 px-4 text-[13px] font-bold text-white hover:bg-sage-800'
  const segOff = 'flex min-h-11 items-center gap-1.5 rounded-full bg-neutral-0 px-4 text-[13px] font-bold text-neutral-700 shadow-sm shadow-neutral-900/8 hover:bg-neutral-50'

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3.5 px-3.5 pt-1.5 pb-28 sm:px-6 lg:max-w-4xl lg:pt-8 lg:pb-10">
      <div className="flex items-center justify-between gap-2.5">
        <div className="min-w-0">
          <h1 className="text-[27px] leading-[1.05]">Grocery list</h1>
          <p className="mt-1 text-[13px] font-semibold text-neutral-700">
            {doneCount} of {totalTracked} in the cart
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

      {/* The one number a shopper checks without reading anything: how much
          of this trip is behind them. `aria-hidden` on the bar itself
          because the line above already states it in words — a progressbar
          role here would announce the same fact twice. */}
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
              {store}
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
            {/*
              Deliberately does NOT claim the list is unchanged. A rebuild
              that ran out of time may have partly applied server-side —
              that is exactly what a real one did — so what's shown below
              can be out of date rather than merely un-refreshed. Rebuilding
              converges to the correct list, which is the useful thing to
              say and also the true one.
            */}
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

      {/* No op regenerates the list — `rebuildGroceryList` is reachable only
          from this screen's own button and Plan's. That is deliberate (a
          rebuild is slow and deletes every `needed` row), but it means
          adding a meal and not pressing Rebuild silently leaves it off the
          list, which is half of what was reported as missing items. Naming
          the meals rather than saying "the list may be out of date": the
          specific titles are what make it obvious whether it matters right
          now. Not shown while a rebuild is in flight, and not shown at all
          once the trip is finished. */}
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

      {/* Everything on the list is resolved. Without this the screen
          between the chips and the collapsed cart would just be blank,
          which reads as broken rather than done (CLAUDE.md: "if a screen
          needs explaining, it's a bug"). */}
      {allDone && (
        <div className="blend-rise flex items-center gap-3.5 rounded-[30px] bg-sage-700 px-4 py-5 text-white">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-neutral-0 text-sage-800">
            <IconCheck size={26} />
          </span>
          <span>
            <span className="font-display block text-[22px] leading-[1.1]">Cart's full!</span>
            {/* sage-100 on sage-700 measures 8.4:1 — a secondary line in a
                colored panel is still a line someone has to read. */}
            <span className="mt-1 block text-[13px] font-semibold text-sage-100">Nothing left on this trip. Go home and cook.</span>
          </span>
        </div>
      )}

      {viewMode === 'store' &&
        storeGroups!.map((storeGroup) => {
          const collapsed = collapsedStores.has(storeGroup.store)
          return (
            <section key={storeGroup.store} className="flex flex-col gap-2.5 rounded-[30px] bg-neutral-0 px-3 pt-3.5 pb-3 shadow-sm shadow-neutral-900/8">
              <button
                type="button"
                onClick={() => toggleCollapsed(setCollapsedStores, storeGroup.store)}
                aria-expanded={!collapsed}
                // Explicit aria-label rather than relying on inferred text:
                // the "Shopping today" chips above render this same store
                // name as their own button text, and without a distinct
                // accessible name a screen reader (and testing-library's
                // role query) can't tell "filter to Food Lion" from
                // "collapse Food Lion's section".
                aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${storeGroup.store}${collapsed ? `, ${storeGroup.items.length} needed` : ''}`}
                className="flex min-h-11 items-center justify-between gap-2 rounded-2xl px-1 text-left hover:bg-neutral-50"
              >
                <h2 className="flex items-center gap-2.5 text-[19px]">
                  <span aria-hidden className="h-[13px] w-[13px] shrink-0 rounded-full" style={{ background: locationTint(storeGroup.store) }} />
                  {storeGroup.store}
                  {(storeGroup.store === 'GMart' || storeGroup.store === 'Compare Foods') && (
                    <span className="rounded-full bg-accent-100 px-2 py-0.5 text-[10px] font-bold text-accent-800">Specialty trip</span>
                  )}
                </h2>
                <span className="flex shrink-0 items-center gap-2.5">
                  <span className="text-xs font-bold text-neutral-600">{storeGroup.items.length} to get</span>
                  <span aria-hidden className="text-[17px] text-neutral-700">
                    {collapsed ? '+' : '−'}
                  </span>
                </span>
              </button>
              {!collapsed &&
                storeGroup.aisleGroups.map((aisleGroup) => (
                  <div key={aisleGroup.aisle} className="flex flex-col gap-2">
                    <p className="px-1 text-[10.5px] font-extrabold tracking-[0.1em] text-neutral-600">{aisleGroup.aisle.toUpperCase()}</p>
                    <ul className="flex flex-col gap-2">
                      <ItemCluster
                        items={aisleGroup.items}
                        onChanged={load}
                        onSkipped={(name) => flash(`Skipped ${name}`)}
                        expandedId={expandedId}
                        onToggleExpand={toggleExpand}
                        onShowIngredient={(id) => setIngredientModalId(id)}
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
                <span className="flex shrink-0 items-center gap-2.5">
                  <span className="text-xs font-bold text-neutral-600">{aisleGroup.items.length} to get</span>
                  <span aria-hidden className="text-[17px] text-neutral-700">
                    {collapsed ? '+' : '−'}
                  </span>
                </span>
              </button>
              {!collapsed && (
                <ul className="flex flex-col gap-2">
                  <ItemCluster
                    items={aisleGroup.items}
                    onChanged={load}
                    onSkipped={(name) => flash(`Skipped ${name}`)}
                    expandedId={expandedId}
                    onToggleExpand={toggleExpand}
                    onShowIngredient={(id) => setIngredientModalId(id)}
                    showStore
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

      {/* Only still-needed staples render here — a resolved staple moves
          into the cart below like any other resolved item (see the
          cartItems comment above for why there's one drawer, not two). */}
      {neededStaples.length > 0 && (
        <section className="flex flex-col overflow-hidden rounded-[30px] bg-neutral-0 shadow-sm shadow-neutral-900/8">
          <button
            type="button"
            onClick={() => setStapleOpen((v) => !v)}
            aria-expanded={stapleOpen}
            className="flex items-center justify-between gap-2 px-4 py-4 text-left text-[18px] hover:bg-neutral-50"
          >
            <h2 className="text-[18px]">Staples you may be out of ({neededStaples.length})</h2>
            <span aria-hidden className="text-[17px] text-neutral-700">
              {stapleOpen ? '−' : '+'}
            </span>
          </button>
          {stapleOpen && (
            <ul className="flex flex-col gap-2 px-3 pb-3.5">
              {neededStaples.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  onChanged={load}
                  onSkipped={(name) => flash(`Skipped ${name}`)}
                  expanded={expandedId === item.id}
                  onToggleExpand={() => toggleExpand(item.id)}
                  onShowIngredient={(id) => setIngredientModalId(id)}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Collapsed by default and placed AFTER the staples block, because
          it is the least urgent thing on the screen — a reference for "why
          isn't X here", not a shopping list. Counted separately and
          excluded from the header counter, the cart and `allDone` for the
          same reason staples are: this is not the trip. */}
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

      {/* Collapsed by default, same disclosure language as the staples
          block above rather than a second pattern. Undo inside here calls
          the same `setStatus('needed')` path as every other row — the item
          just re-derives its way back into the sections on the next
          render, no special "move it back" logic needed. */}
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
              <ItemCluster
                items={cartItems}
                onChanged={load}
                onSkipped={(name) => flash(`Skipped ${name}`)}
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
