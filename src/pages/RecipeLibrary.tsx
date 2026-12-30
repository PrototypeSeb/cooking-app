import { useEffect, useMemo, useRef, useState } from 'react'
import { fetchPlan, fetchRecipes, OfflineError, UnauthorizedError, type RecipeSummary } from '../lib/api'
import { getCachedPlan, subscribeCacheChanged } from '../lib/offline/cache'
import { useHideOnScroll } from '../lib/useHideOnScroll'
import { navigate } from '../router'
import {
  DEFAULT_FILTERS,
  distinctAttributes,
  distinctCuisines,
  distinctEquipment,
  distinctMealTypes,
  distinctOrigins,
  filterAndSort,
  type RecipeFilters,
  type SortOption,
} from '../lib/recipe-filters'
import {
  IconClock,
  IconClose,
  IconCutlery,
  IconFilter,
  IconFlag,
  IconGrid,
  IconPlus,
  IconRows,
  IconSearch,
} from '../components/BlendIcons'
import { RecipeCard, RecipeListRow } from '../components/RecipeCard'
import { RecipeControlsMenu, countActiveControls } from '../components/RecipeControlsMenu'
import { SkeletonCard, SkeletonRow } from '../components/Skeleton'
import { Toast, useToast } from '../components/Toast'

const SORT_LABELS: Record<SortOption, string> = {
  recent: 'Recently added',
  leastCooked: 'Least recently cooked',
  mostCooked: 'Most cooked',
  az: 'A–Z',
}

// This page unmounts on every non-Recipes tab (App.tsx only keeps it
// mounted across the library/detail master-detail split) — without this,
// filtering, then checking Grocery mid-thought, then coming back throws
// away all 8-9 selections. sessionStorage (not localStorage) is deliberate:
// forgiving a tab-switch is worth it, but a Saturday-planning filter set
// shouldn't survive into next Saturday looking like a stale default.
const FILTERS_STORAGE_KEY = 'cooking-app:recipe-filters'
const SORT_STORAGE_KEY = 'cooking-app:recipe-sort'
const VIEW_STORAGE_KEY = 'cooking-app:recipe-view'
const SORT_OPTIONS: SortOption[] = ['recent', 'leastCooked', 'mostCooked', 'az']
const GROUP_STORAGE_KEY = 'cooking-app:recipe-group'

/**
 * The three ways the library can be bucketed, plus off. Cuisine is the
 * default the canvas ships because it's how this household actually talks
 * about food ("something Thai"); meal type and cook time are the other two
 * questions worth asking of 232 recipes.
 */
const GROUP_MODES = [
  { key: 'cuisine', label: 'Cuisine', icon: IconFlag },
  { key: 'type', label: 'Meal Type', icon: IconCutlery },
  { key: 'time', label: 'Cook Time', icon: IconClock },
] as const
type GroupMode = (typeof GROUP_MODES)[number]['key']

/** Cook-time buckets. Chosen to line up with §9.3's four migrated
 * cook-time values ({25, 45, 90, 150, null}) rather than round numbers
 * that would leave a bucket permanently empty. */
const TIME_BUCKETS = ['20 minutes or less', '21–45 minutes', '46–90 minutes', 'Over 90 minutes'] as const
const UNKNOWN_TIME_BUCKET = 'Time unknown'

/** Meal types in menu order rather than alphabetical — a library grouped
 * by meal type should read breakfast-to-batch-prep, not alphabetically. */
const MEAL_TYPE_ORDER = ['Breakfast', 'Lunch', 'Dinner', 'Side', 'Batch prep', 'Component']

function timeBucket(minutes: number | null): string {
  if (minutes === null || minutes <= 0) return UNKNOWN_TIME_BUCKET
  if (minutes <= 20) return TIME_BUCKETS[0]
  if (minutes <= 45) return TIME_BUCKETS[1]
  if (minutes <= 90) return TIME_BUCKETS[2]
  return TIME_BUCKETS[3]
}

function bucketFor(recipe: RecipeSummary, mode: GroupMode): string {
  if (mode === 'cuisine') return recipe.cuisine ?? 'Other'
  if (mode === 'type') return recipe.mealType ?? 'Other'
  return timeBucket(recipe.cookTimeMinutes)
}

/** Bucket order per mode: time and meal type have a natural sequence and
 * must not be alphabetised; cuisine has none, so it sorts A–Z. "Other" and
 * "Time unknown" always sort last — they're the residue, not a category. */
function orderBuckets(names: string[], mode: GroupMode): string[] {
  const residue = (n: string) => n === 'Other' || n === UNKNOWN_TIME_BUCKET
  const known = names.filter((n) => !residue(n))
  const rest = names.filter(residue)
  if (mode === 'time') known.sort((a, b) => TIME_BUCKETS.indexOf(a as never) - TIME_BUCKETS.indexOf(b as never))
  else if (mode === 'type')
    known.sort((a, b) => {
      const ai = MEAL_TYPE_ORDER.indexOf(a)
      const bi = MEAL_TYPE_ORDER.indexOf(b)
      return (ai === -1 ? MEAL_TYPE_ORDER.length : ai) - (bi === -1 ? MEAL_TYPE_ORDER.length : bi) || a.localeCompare(b)
    })
  else known.sort((a, b) => a.localeCompare(b))
  return [...known, ...rest]
}

/** Deterministic dot color per bucket — the same rotation the grocery
 * sections use, so a colored disc next to a heading means the same kind of
 * thing everywhere in the app. */
const GROUP_DOTS = ['#7a8a5e', '#c67139', '#6f6b6b', '#8fa073', '#8c491a']

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2'

/** The grid/list body, shared by the ungrouped library and each group's
 * contents so the two can never drift apart — a group rendering a
 * different card than the flat list would be the kind of inconsistency
 * nobody notices until it looks broken. */
function RecipeResults({
  recipes,
  plannedIds,
  viewMode,
  onAdded,
}: {
  recipes: RecipeSummary[]
  plannedIds: ReadonlySet<number>
  viewMode: ViewMode
  onAdded: (message: string, recipeId?: number) => void
}) {
  if (viewMode === 'list') {
    return (
      <ul className="flex flex-col gap-2">
        {recipes.map((recipe) => (
          <RecipeListRow key={recipe.id} recipe={recipe} inPlan={plannedIds.has(recipe.id)} onAdded={onAdded} />
        ))}
      </ul>
    )
  }
  // Desktop columns (2026-08-25, superseding the same-day two-pane-era
  // note this replaced). Recipes is now a full-width library at every
  // breakpoint (App.tsx: opening a recipe on desktop layers a centered
  // peek dialog on top of the library instead of permanently squeezing it
  // into a `lg:w-[360px] xl:w-[420px]` master column) — `max-w-6xl` on the
  // outer container genuinely governs width at `lg:`/`xl:` now, the way it
  // already did at `sm:`/`md:`. `lg:grid-cols-2` from that narrow-pane era
  // is stale: verified live in the running app, at `lg:` (>=1024px browser
  // width, minus DesktopNav's 240px rail) the grid has ~700–1100px to work
  // with depending on monitor width, not the ~312–372px a 360–420px pane
  // gave it. `lg:grid-cols-3 xl:grid-cols-4` lands cards in the ~230–360px
  // range across that span — see `RecipeCard.tsx`'s `imageSizes`, updated
  // to match. Do NOT "restore" `lg:grid-cols-5` from git history either —
  // that number predates BOTH the master/detail split and this peek
  // redesign, and was never actually measured against either layout.
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4">
      {recipes.map((recipe) => (
        <RecipeCard key={recipe.id} recipe={recipe} inPlan={plannedIds.has(recipe.id)} onAdded={onAdded} />
      ))}
    </div>
  )
}

type ViewMode = 'grid' | 'list'

function loadStoredFilters(): RecipeFilters {
  try {
    const raw = sessionStorage.getItem(FILTERS_STORAGE_KEY)
    if (!raw) return DEFAULT_FILTERS
    const parsed = JSON.parse(raw) as Partial<RecipeFilters> & { mealType?: string | null }
    const migratedMealTypes = Array.isArray(parsed.mealTypes)
      ? parsed.mealTypes
      : typeof parsed.mealType === 'string' && parsed.mealType
        ? [parsed.mealType]
        : []
    // Spread over DEFAULT_FILTERS, not just the parsed value — a future
    // field added to RecipeFilters shouldn't crash on a stale stored shape.
    return { ...DEFAULT_FILTERS, ...parsed, mealTypes: migratedMealTypes }
  } catch {
    return DEFAULT_FILTERS
  }
}

function loadStoredSort(): SortOption {
  const raw = sessionStorage.getItem(SORT_STORAGE_KEY)
  return (SORT_OPTIONS as string[]).includes(raw ?? '') ? (raw as SortOption) : 'recent'
}

function loadStoredViewMode(): ViewMode {
  const raw = sessionStorage.getItem(VIEW_STORAGE_KEY)
  return raw === 'list' ? 'list' : 'grid'
}

/** Null means ungrouped — a real, chooseable state, so it has to survive
 * a tab switch like the other three preferences. 'cuisine' is the default
 * on a first visit. */
function loadStoredGroup(): GroupMode | null {
  const raw = sessionStorage.getItem(GROUP_STORAGE_KEY)
  if (raw === 'none') return null
  return GROUP_MODES.some((m) => m.key === raw) ? (raw as GroupMode) : 'cuisine'
}

/**
 * §6.2 the recipe library, restyled for Blend (2026-08-18). The controls
 * are unchanged in behaviour — search, a filter sheet, a native sort
 * select, a grid/list toggle — and each keeps the specific fix that put it
 * in its current form; those comments are preserved at their call sites
 * below because every one of them documents a real bug.
 *
 * What Blend adds is the row of round white controls and the pill search
 * field. The sort control has been icon-only since the Phase 7 width fix,
 * with the value living only in an `aria-label` — a sighted user who
 * cycled it gets a dot and no word on screen, which is a known gap, not
 * something this pass silently fixed.
 */
export function RecipeLibrary({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [recipes, setRecipes] = useState<RecipeSummary[] | null>(null)
  const [error, setError] = useState<'offline' | 'other' | false>(false)
  const [slow, setSlow] = useState(false)
  const [filters, setFilters] = useState<RecipeFilters>(loadStoredFilters)
  const [sortBy, setSortBy] = useState<SortOption>(loadStoredSort)
  const [viewMode, setViewMode] = useState<ViewMode>(loadStoredViewMode)
  const [groupBy, setGroupBy] = useState<GroupMode | null>(loadStoredGroup)
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})
  const [menuOpen, setMenuOpen] = useState(false)
  const [plannedIds, setPlannedIds] = useState<Set<number>>(() => new Set())
  const { message, flash } = useToast()

  function handleRecipeAdded(msg: string, recipeId?: number) {
    if (recipeId !== undefined) {
      setPlannedIds((prev) => {
        if (prev.has(recipeId)) return prev
        const next = new Set(prev)
        next.add(recipeId)
        return next
      })
    }
    flash(msg)
  }

  function loadRecipes() {
    setError(false)
    fetchRecipes()
      .then(setRecipes)
      .catch((err) => {
        if (err instanceof UnauthorizedError) onUnauthorized()
        // §8.4 deliberately doesn't cache the full library — offline here
        // is expected, not a failure, so it gets an honest message instead
        // of "check your connection" implying something's broken.
        else if (err instanceof OfflineError) setError('offline')
        else setError('other')
      })
  }

  useEffect(loadRecipes, [onUnauthorized])

  useEffect(() => {
    let cancelled = false
    fetchPlan()
      .then((plan) => {
        if (cancelled) return
        setPlannedIds(new Set((plan.entries ?? []).filter((e) => e.status === 'planned').map((e) => e.recipeId)))
      })
      .catch(() => {
        // Best-effort badge state — never blocks browsing the library.
      })
    const unsub = subscribeCacheChanged(async (key) => {
      if (key !== 'plan' || cancelled) return
      const cached = await getCachedPlan()
      if (cached && !cancelled) {
        setPlannedIds(new Set((cached.entries ?? []).filter((e) => e.status === 'planned').map((e) => e.recipeId)))
      }
    })
    return () => {
      cancelled = true
      unsub()
    }
  }, [])

  useEffect(() => {
    try {
      sessionStorage.setItem(FILTERS_STORAGE_KEY, JSON.stringify(filters))
    } catch {
      // Best-effort — private-mode/quota storage failures shouldn't surface
      // as an error; losing filter persistence is a minor regression, not
      // a broken screen.
    }
  }, [filters])

  useEffect(() => {
    try {
      sessionStorage.setItem(SORT_STORAGE_KEY, sortBy)
    } catch {
      // Same tradeoff as above.
    }
  }, [sortBy])

  useEffect(() => {
    try {
      sessionStorage.setItem(VIEW_STORAGE_KEY, viewMode)
    } catch {
      // Same tradeoff as above.
    }
  }, [viewMode])

  useEffect(() => {
    try {
      sessionStorage.setItem(GROUP_STORAGE_KEY, groupBy ?? 'none')
    } catch {
      // Same tradeoff as above.
    }
  }, [groupBy])

  // §8.4a: this read has no cache to fail fast into (fetchRecipes now waits
  // up to SLOW_READ_TIMEOUT_MS, 12s, rather than the old 4s), so a slow-but-
  // working connection can leave the skeleton up for a while. Past the point
  // where the old bound would have given up, say so rather than leaving the
  // skeleton looking identical at 1s and at 10s.
  useEffect(() => {
    if (recipes !== null || error) return
    const timer = setTimeout(() => setSlow(true), 4000)
    return () => clearTimeout(timer)
  }, [recipes, error])

  const filterOptions = useMemo(
    () =>
      recipes
        ? {
            mealTypes: distinctMealTypes(recipes),
            cuisines: distinctCuisines(recipes),
            attributes: distinctAttributes(recipes),
            equipment: distinctEquipment(recipes),
            origins: distinctOrigins(recipes),
          }
        : { mealTypes: [], cuisines: [], attributes: [], equipment: [], origins: [] },
    [recipes],
  )

  const results = useMemo(() => (recipes ? filterAndSort(recipes, filters, sortBy) : []), [recipes, filters, sortBy])

  const headerRef = useRef<HTMLDivElement>(null)
  const { hidden: headerHidden } = useHideOnScroll(headerRef)
  // Counts sort and grouping alongside filters: collapsing three visible
  // controls into one button would otherwise hide state. `query` stays
  // uncounted — the search box is right next to the badge.
  const activeControls = countActiveControls(filters, sortBy, groupBy !== null)

  /** Groups are derived from the ALREADY filtered-and-sorted results, so
   * grouping never reorders within a bucket and never resurrects a recipe
   * the filters excluded — it only decides where the section breaks fall. */
  const groups = useMemo(() => {
    if (groupBy === null) return []
    const byBucket = new Map<string, RecipeSummary[]>()
    for (const recipe of results) {
      const key = bucketFor(recipe, groupBy)
      if (!byBucket.has(key)) byBucket.set(key, [])
      byBucket.get(key)!.push(recipe)
    }
    return orderBuckets([...byBucket.keys()], groupBy).map((name, i) => ({
      name,
      items: byBucket.get(name)!,
      dot: GROUP_DOTS[i % GROUP_DOTS.length],
    }))
  }, [results, groupBy])

  /** First group open, the rest closed, until the user says otherwise —
   * an all-closed library looks empty, and an all-open one is the
   * ungrouped list with extra headings in it. */
  const isGroupOpen = (name: string, index: number) => openGroups[name] ?? index === 0
  const toggleGroup = (name: string, index: number) =>
    setOpenGroups((prev) => ({ ...prev, [name]: !(prev[name] ?? index === 0) }))

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-3.5 px-3.5 pt-1.5 pb-28 sm:px-6 lg:pt-8 lg:pb-10">
      {/* `top-0` alone is a real-device bug, not just a style choice: `body`'s
          safe-area padding (index.css) only fixes this header's UNSTUCK
          position — `position: sticky` re-anchors to the raw viewport edge
          the moment it actually sticks, ignoring any ancestor's padding. On
          notched iPhones that meant the header slid back under the status
          bar on scroll even after the initial-load fix. The
          `top-[env(safe-area-inset-top)]` class below sticks at the
          safe-area boundary instead, consistently. (Note for future edits:
          don't shorten that class name with an ellipsis in a comment —
          Tailwind's content scanner is regex-based and doesn't know this is
          a comment, so a truncated arbitrary-value-shaped fragment gets
          read as its own class and produces a harmless but noisy invalid
          CSS build warning.)

          Follow-up real-device finding: sticking the header AT the safe-area
          boundary (instead of at 0) fixed the header's own position, but it
          opened a new gap — nothing was painting the band from the true
          viewport top down to that boundary. Once stuck, that's a
          `safe-area-inset-top`-tall strip with no background of its own;
          `body`'s padding-top covers the *unstuck* layout position, but that
          padding scrolls away with the rest of the document, so scrolled
          card titles passed straight through the strip and rendered under
          the status bar / Dynamic Island. Fixed by growing the sticky
          element's own paint area upward with a `::before` rather than
          moving `top` again: `position: sticky` is itself a positioned
          element, so it already establishes the containing block an
          `absolute` pseudo-element needs — no extra `relative` required.
          The pseudo sits immediately above the header (`bottom-full`) and
          is exactly `env(safe-area-inset-top)` tall, so in the stuck state
          it lines up flush with the viewport's true top edge, and in the
          unstuck state it just paints an extra sliver inside this
          container's own top padding, which is already the page background
          color — no visible seam, no added layout height (it's `absolute`,
          so it can't push the header down and double-space it). Same
          background token as the header so the two are indistinguishable.

          Auto-hide (useHideOnScroll): scrolling down slides this bar out of
          view via `translateY`, not `display`/`height`, so it keeps its
          layout box and the list below never reflows under the user's
          thumb. It only comes back after TWO separate upward flicks, not
          one — a single-flick reveal was tried and makes the bar flicker
          in and out during ordinary reading (a small upward correction
          mid-scroll pops it right back), which defeats the point of
          hiding it. The offset has to clear the safe-area strip above,
          not just the header's own height: the header is `z-10` and the
          `::before` strip is `z-index: 9`, so `-100%` alone would still
          leave the header's own paint sitting in that band, visible
          through the strip. `pointer-events-none` while hidden stops a
          tap from landing on a control that's mid-transition-out.
          Deliberately no `aria-hidden` here — the bar holds focusable
          controls, and `aria-hidden` over focusable content is a
          violation; the hook's own "never hide while focus is inside"
          rule is what keeps keyboard/AT users covered instead. */}
      <div
        ref={headerRef}
        style={{ transform: headerHidden ? 'translateY(calc(-100% - env(safe-area-inset-top)))' : 'translateY(0)' }}
        className={`sticky top-[env(safe-area-inset-top)] z-10 -mx-3.5 flex flex-col gap-3 bg-neutral-50/95 px-3.5 pt-2 pb-3 backdrop-blur-sm transition-transform duration-200 ease-out motion-reduce:transition-none before:absolute before:inset-x-0 before:bottom-full before:h-[env(safe-area-inset-top)] before:bg-neutral-50/95 before:backdrop-blur-sm before:content-[''] sm:-mx-6 sm:px-6 ${headerHidden ? 'pointer-events-none' : ''}`}
      >
        {/* §6.8's entry point. Deliberately NOT a sixth tab: five is already
            the limit §7.2 set, and adding a recipe is an errand, not a place
            you live in. */}
        <div className="flex items-end justify-between gap-2.5">
          <div className="min-w-0">
            <h1 className="text-[27px] leading-[1.05]">Recipes</h1>
          </div>
          <button
            type="button"
            onClick={() => navigate('/add')}
            aria-label="Add a recipe"
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-accent-700 text-white hover:bg-accent-800 ${FOCUS_RING}`}
          >
            <IconPlus size={24} />
          </button>
        </div>

        <div className="flex gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2.5 rounded-full bg-neutral-0 py-2 pr-3 pl-4 shadow-sm shadow-neutral-900/8 focus-within:ring-2 focus-within:ring-accent-400">
            <span className="shrink-0 text-neutral-600">
              <IconSearch size={17} />
            </span>
            <input
              type="search"
              placeholder="Search"
              value={filters.query}
              onChange={(e) => setFilters({ ...filters, query: e.target.value })}
              aria-label="Search recipes, ingredients, cuisine"
              // text-base, not smaller: iOS Safari zooms the whole page when
              // a focused input's font-size is under 16px.
              className="min-w-0 flex-1 bg-transparent py-1.5 text-base font-semibold outline-none placeholder:text-neutral-600"
            />
            {filters.query.length > 0 && (
              <button
                type="button"
                onClick={() => setFilters({ ...filters, query: '' })}
                aria-label="Clear search"
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-neutral-600 hover:bg-neutral-100 hover:text-neutral-800 ${FOCUS_RING}`}
              >
                <IconClose size={15} />
              </button>
            )}
          </div>


          {/* Search, view toggle, and one controls button.

              This used to be two rows: filter / sort / view here, and a
              count disc plus three group-by chips underneath. On a real
              phone that wrapped onto a third line and ate the space above
              the list. Sort, grouping and filters all moved into
              `RecipeControlsMenu`.

              The count disc went with them (2026-09-10). It survived the
              first pass on the argument that "how much survived what I just
              typed" is worth reading at a glance — but once the row was
              down to one line, Sebastian's read was that it was taking
              space the search box wanted more. He is right: the result
              count is inferable from the list itself, whereas a search box
              you can actually read your query in is not. The count still
              appears on the menu's footer CTA ("Show N recipes"), which is
              where it matters — at the moment you are deciding whether the
              filters you just set are too tight. */}

          {/* The view toggle stays out of the menu: it is a view, not a
              setting, and it is one tap that changes what you are looking
              at immediately. Burying it behind a dialog would cost two taps
              for something people flip constantly. */}
          <button
            type="button"
            onClick={() => setViewMode(viewMode === 'grid' ? 'list' : 'grid')}
            aria-label={viewMode === 'grid' ? 'Switch to list view' : 'Switch to grid view'}
            className={`flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-neutral-0 text-neutral-700 shadow-sm shadow-neutral-900/8 hover:bg-neutral-50 ${FOCUS_RING}`}
          >
            {viewMode === 'grid' ? <IconRows size={18} /> : <IconGrid size={18} />}
          </button>

          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label={activeControls > 0 ? `Sort, group and filter — ${activeControls} active` : 'Sort, group and filter'}
            className={`relative flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-neutral-0 text-neutral-700 shadow-sm shadow-neutral-900/8 hover:bg-neutral-50 ${FOCUS_RING}`}
          >
            <IconFilter size={18} />
            {activeControls > 0 && (
              <span className="absolute -top-0.5 -right-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-accent-700 text-[10px] font-extrabold text-white">
                {activeControls}
              </span>
            )}
          </button>
        </div>
      </div>

      {error === 'offline' && (
        <p className="py-12 text-center text-sm font-semibold text-neutral-700">
          Recipe browsing needs a connection — your pool still works offline from Home.
        </p>
      )}

      {error === 'other' && (
        <div className="flex flex-col items-center gap-4 py-12 text-center">
          <p className="text-sm font-semibold text-neutral-700">Couldn't load recipes. Check your connection and reload.</p>
          <button type="button" onClick={loadRecipes} className="rounded-full bg-neutral-200 px-5 py-3 text-sm font-bold text-neutral-800 hover:bg-neutral-300">
            Reload
          </button>
        </div>
      )}

      {!error && recipes === null && (
        // §8.4a: this page has no offline cache by design (§8.4: "not
        // cached: the full library"), so it hits this state on every visit
        // — exactly the screen Addendum 2's "barely-visible Loading… reads
        // as blank" finding was about. Grid-shaped, not a spinner.
        <>
          {slow && <p className="pb-2 text-center text-xs font-semibold text-neutral-600">Still loading — this can take a moment on a slow connection.</p>}
          {viewMode === 'grid' ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4" aria-busy="true" aria-label="Loading recipes">
              {Array.from({ length: 10 }, (_, i) => (
                <SkeletonCard key={i} />
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading recipes">
              {Array.from({ length: 10 }, (_, i) => (
                <SkeletonRow key={i} />
              ))}
            </div>
          )}
        </>
      )}

      {!error && recipes !== null && results.length === 0 && (
        <div className="flex flex-col items-center gap-4 py-12 text-center">
          <p className="text-sm font-semibold text-neutral-700">No recipes match these filters.</p>
          <button
            type="button"
            onClick={() => setFilters(DEFAULT_FILTERS)}
            className="rounded-full bg-neutral-200 px-5 py-3 text-sm font-bold text-neutral-800 hover:bg-neutral-300"
          >
            Reset filters
          </button>
        </div>
      )}

      {results.length > 0 && groupBy === null && (
        <RecipeResults recipes={results} plannedIds={plannedIds} viewMode={viewMode} onAdded={handleRecipeAdded} />
      )}

      {results.length > 0 &&
        groupBy !== null &&
        groups.map((group, i) => {
          const open = isGroupOpen(group.name, i)
          return (
            <section key={group.name} className="flex flex-col overflow-hidden rounded-[30px] bg-neutral-0 shadow-sm shadow-neutral-900/8">
              <button
                type="button"
                onClick={() => toggleGroup(group.name, i)}
                aria-expanded={open}
                className="flex items-center justify-between gap-2.5 px-4 py-4 text-left hover:bg-neutral-50"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span aria-hidden className="h-[13px] w-[13px] shrink-0 rounded-full" style={{ background: group.dot }} />
                  <h2 className="text-[18px]">{group.name}</h2>
                </span>
                <span className="flex shrink-0 items-center gap-2.5">
                  <span className="text-[11.5px] font-bold text-neutral-600">
                    {group.items.length} {group.items.length === 1 ? 'recipe' : 'recipes'}
                  </span>
                  <span aria-hidden className="text-[17px] text-neutral-700">
                    {open ? '−' : '+'}
                  </span>
                </span>
              </button>
              {open && (
                <div className="px-3 pb-3.5">
                  <RecipeResults recipes={group.items} plannedIds={plannedIds} viewMode={viewMode} onAdded={handleRecipeAdded} />
                </div>
              )}
            </section>
          )
        })}

      <RecipeControlsMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        filters={filters}
        onFiltersChange={setFilters}
        sortBy={sortBy}
        onSortChange={setSortBy}
        sortLabels={SORT_LABELS}
        groupBy={groupBy}
        onGroupChange={setGroupBy}
        groupModes={GROUP_MODES}
        onReset={() => {
          setFilters(DEFAULT_FILTERS)
          setSortBy('recent')
          setGroupBy(null)
        }}
        resultCount={results.length}
        {...filterOptions}
      />
      <Toast message={message} />
    </div>
  )
}
