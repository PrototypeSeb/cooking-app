import { useEffect, useMemo, useState } from 'react'
import { fetchRecipes, OfflineError, UnauthorizedError, type RecipeSummary } from '../lib/api'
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
import { IconFilter, IconGrid, IconPlus, IconRows, IconSearch, IconSort } from '../components/BlendIcons'
import { RecipeCard, RecipeListRow } from '../components/RecipeCard'
import { FilterSheet } from '../components/FilterSheet'
import { SkeletonCard, SkeletonRow } from '../components/Skeleton'
import { Toast, useToast } from '../components/Toast'

const SORT_LABELS: Record<SortOption, string> = {
  recent: 'Recently added',
  leastCooked: 'Least recently cooked',
  mostCooked: 'Most cooked',
  az: 'A–Z',
}

function countActiveFilters(f: RecipeFilters): number {
  let n = 0
  if (f.mealType) n++
  if (f.cuisine) n++
  if (f.maxCookTime !== null) n++
  if (f.attributes.length > 0) n++
  if (f.equipment.length > 0) n++
  if (f.hasPhotoOnly) n++
  if (f.showComponents) n++
  if (f.origin) n++
  return n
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

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2'

type ViewMode = 'grid' | 'list'

function loadStoredFilters(): RecipeFilters {
  try {
    const raw = sessionStorage.getItem(FILTERS_STORAGE_KEY)
    if (!raw) return DEFAULT_FILTERS
    // Spread over DEFAULT_FILTERS, not just the parsed value — a future
    // field added to RecipeFilters shouldn't crash on a stale stored shape.
    return { ...DEFAULT_FILTERS, ...JSON.parse(raw) }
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

/**
 * §6.2 the recipe library, restyled for Blend (2026-08-18). The controls
 * are unchanged in behaviour — search, a filter sheet, a native sort
 * select, a grid/list toggle — and each keeps the specific fix that put it
 * in its current form; those comments are preserved at their call sites
 * below because every one of them documents a real bug.
 *
 * What Blend adds is the row of round white controls, the pill search
 * field, and a visible "SORTED BY …" line. That last one is new: the sort
 * control has been icon-only since the Phase 7 width fix, with the value
 * living only in an `aria-label`, so a sighted user who cycled it had a
 * dot and no word. The canvas puts the answer on screen.
 */
export function RecipeLibrary({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [recipes, setRecipes] = useState<RecipeSummary[] | null>(null)
  const [error, setError] = useState<'offline' | 'other' | false>(false)
  const [slow, setSlow] = useState(false)
  const [filters, setFilters] = useState<RecipeFilters>(loadStoredFilters)
  const [sortBy, setSortBy] = useState<SortOption>(loadStoredSort)
  const [viewMode, setViewMode] = useState<ViewMode>(loadStoredViewMode)
  const [sheetOpen, setSheetOpen] = useState(false)
  const { message, flash } = useToast()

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
  const activeFilters = countActiveFilters(filters)

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-3.5 px-3.5 pt-1.5 pb-28 sm:px-6">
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
          background token as the header so the two are indistinguishable. */}
      <div className="sticky top-[env(safe-area-inset-top)] z-10 -mx-3.5 flex flex-col gap-3 bg-neutral-50/95 px-3.5 pt-2 pb-3 backdrop-blur-sm before:absolute before:inset-x-0 before:bottom-full before:h-[env(safe-area-inset-top)] before:bg-neutral-50/95 before:backdrop-blur-sm before:content-[''] sm:-mx-6 sm:px-6">
        {/* §6.8's entry point. Deliberately NOT a sixth tab: five is already
            the limit §7.2 set, and adding a recipe is an errand, not a place
            you live in. */}
        <div className="flex items-end justify-between gap-2.5">
          <div className="min-w-0">
            <h1 className="text-[27px] leading-[1.05]">Recipes</h1>
            <p className="mt-1 text-[13px] font-semibold text-neutral-700">
              {recipes === null ? 'Loading your library…' : `${recipes.length} dishes you two actually cook`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/add')}
            aria-label="Add a recipe"
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-accent-700 text-white ${FOCUS_RING}`}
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
              placeholder="Search recipes"
              value={filters.query}
              onChange={(e) => setFilters({ ...filters, query: e.target.value })}
              aria-label="Search recipes, ingredients, cuisine"
              // text-base, not smaller: iOS Safari zooms the whole page when
              // a focused input's font-size is under 16px.
              className="min-w-0 flex-1 bg-transparent py-1.5 text-base font-semibold outline-none placeholder:text-neutral-600"
            />
          </div>

          {/* Icon-only (design-critique follow-up, 2026-08-17): the view
              toggle that landed an hour before this shrank the search input
              to near-nothing, so "Filters" text goes away and the funnel
              glyph takes its place. The count badge is the only on-screen
              signal that filters are active now that the word "Filters" is
              gone, so it survives unchanged. Fixed 46x46 box so the
              icon-only target clears the 44px tap-target floor. */}
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            aria-label={activeFilters > 0 ? `Filters — ${activeFilters} active` : 'Filters'}
            className={`relative flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-neutral-0 text-neutral-700 shadow-sm shadow-neutral-900/8 ${FOCUS_RING}`}
          >
            <IconFilter size={18} />
            {activeFilters > 0 && (
              <span className="absolute -top-0.5 -right-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-accent-700 text-[10px] font-extrabold text-white">
                {activeFilters}
              </span>
            )}
          </button>

          {/* Icon-only sort control, same follow-up. The old bug (comment
              this replaces): a bare `shrink-0` <select> never yields width
              to its flex siblings — native selects size to their content's
              intrinsic width, and "Least recently cooked" was wide enough
              to squeeze the search input to one visible character. That bug
              can't come back here even though the <select> itself is still
              a real, fully-functional native control (kept per spec so iOS
              gets the OS picker, not a hand-rolled menu) — it's absolutely
              positioned with `inset-0` inside a fixed 46x46 wrapper, so its
              box comes from the wrapper, never from its own option text.
              The select sits on top (for hit-testing/the native picker) but
              is `opacity-0`; the glyph + indicator dot painted underneath
              show through since there's nothing opaque above them.
              aria-label carries the live sort value since it's no longer
              visible ON the control — though Blend does now print it as a
              line below the row, which is what the dot used to stand in for. */}
          <div className="relative h-[46px] w-[46px] shrink-0">
            <div
              aria-hidden="true"
              className="pointer-events-none flex h-[46px] w-[46px] items-center justify-center rounded-full bg-neutral-0 text-neutral-700 shadow-sm shadow-neutral-900/8"
            >
              <IconSort size={18} />
            </div>
            {sortBy !== 'recent' && (
              <span aria-hidden="true" className="pointer-events-none absolute top-0 right-0 h-[11px] w-[11px] rounded-full bg-accent-700" />
            )}
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              aria-label={`Sort: ${SORT_LABELS[sortBy]}`}
              className="absolute inset-0 h-[46px] w-[46px] cursor-pointer opacity-0"
            >
              {(Object.keys(SORT_LABELS) as SortOption[]).map((opt) => (
                <option key={opt} value={opt}>
                  {SORT_LABELS[opt]}
                </option>
              ))}
            </select>
          </div>

          {/* Icon-only so it doesn't compete for width with the search
              input on this already-tight row — the label lives in
              `aria-label`. One button that flips between the two icons
              (rather than a two-button segmented control) to keep the
              footprint as small as the Filters button next to it. */}
          <button
            type="button"
            onClick={() => setViewMode(viewMode === 'grid' ? 'list' : 'grid')}
            aria-label={viewMode === 'grid' ? 'Switch to list view' : 'Switch to grid view'}
            className={`flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-neutral-0 text-neutral-700 shadow-sm shadow-neutral-900/8 ${FOCUS_RING}`}
          >
            {viewMode === 'grid' ? <IconRows size={18} /> : <IconGrid size={18} />}
          </button>
        </div>

        <p className="px-1 text-[11px] font-extrabold tracking-[0.08em] text-neutral-600">
          SORTED BY {SORT_LABELS[sortBy].toUpperCase()}
        </p>
      </div>

      {error === 'offline' && (
        <p className="py-12 text-center text-sm font-semibold text-neutral-700">
          Recipe browsing needs a connection — this week's pool still works offline from Home.
        </p>
      )}

      {error === 'other' && (
        <div className="flex flex-col items-center gap-4 py-12 text-center">
          <p className="text-sm font-semibold text-neutral-700">Couldn't load recipes. Check your connection and reload.</p>
          <button type="button" onClick={loadRecipes} className="rounded-full bg-neutral-200 px-5 py-3 text-sm font-bold text-neutral-800">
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
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5" aria-busy="true" aria-label="Loading recipes">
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
            className="rounded-full bg-neutral-200 px-5 py-3 text-sm font-bold text-neutral-800"
          >
            Reset filters
          </button>
        </div>
      )}

      {results.length > 0 && viewMode === 'grid' && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {results.map((recipe) => (
            <RecipeCard key={recipe.id} recipe={recipe} onAdded={flash} />
          ))}
        </div>
      )}

      {results.length > 0 && viewMode === 'list' && (
        <ul className="flex flex-col gap-2">
          {results.map((recipe) => (
            <RecipeListRow key={recipe.id} recipe={recipe} onAdded={flash} />
          ))}
        </ul>
      )}

      <FilterSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        filters={filters}
        onChange={setFilters}
        onReset={() => setFilters(DEFAULT_FILTERS)}
        resultCount={results.length}
        {...filterOptions}
      />
      <Toast message={message} />
    </div>
  )
}
