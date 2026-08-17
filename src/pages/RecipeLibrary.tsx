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
import { RecipeCard, RecipeListRow } from '../components/RecipeCard'
import { FilterSheet } from '../components/FilterSheet'
import { SkeletonCard, SkeletonRow } from '../components/Skeleton'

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
// Fix 3: dense list mode alongside the existing grid. Same sessionStorage
// rationale/key family as the two above — a tab-switch shouldn't lose the
// choice, but it's not a setting worth surviving into next week looking
// stale.
const VIEW_STORAGE_KEY = 'cooking-app:recipe-view'
const SORT_OPTIONS: SortOption[] = ['recent', 'leastCooked', 'mostCooked', 'az']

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

export function RecipeLibrary({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [recipes, setRecipes] = useState<RecipeSummary[] | null>(null)
  const [error, setError] = useState<'offline' | 'other' | false>(false)
  const [slow, setSlow] = useState(false)
  const [filters, setFilters] = useState<RecipeFilters>(loadStoredFilters)
  const [sortBy, setSortBy] = useState<SortOption>(loadStoredSort)
  const [viewMode, setViewMode] = useState<ViewMode>(loadStoredViewMode)
  const [sheetOpen, setSheetOpen] = useState(false)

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

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 pt-4 pb-24 sm:px-6">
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
          container's own `pt-4`, which is already the page background
          color — no visible seam, no added layout height (it's `absolute`,
          so it can't push the header down and double-space it). Same
          background token as the header so the two are indistinguishable. */}
      <div className="sticky top-[env(safe-area-inset-top)] z-10 -mx-4 flex flex-col gap-3 bg-neutral-50/95 px-4 pt-2 pb-3 backdrop-blur-sm before:absolute before:inset-x-0 before:bottom-full before:h-[env(safe-area-inset-top)] before:bg-neutral-50/95 before:backdrop-blur-sm before:content-[''] sm:-mx-6 sm:px-6">
        {/* §6.8's entry point. Deliberately NOT a sixth tab: five is already
            the limit §7.2 set, and adding a recipe is an errand, not a place
            you live in. */}
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-xl font-medium text-neutral-800">Recipes</h1>
          <button
            type="button"
            onClick={() => navigate('/add')}
            className="shrink-0 rounded-lg border border-neutral-300 bg-neutral-0 px-3 py-1.5 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
          >
            Add recipe
          </button>
        </div>
        <div className="flex gap-2">
          <input
            type="search"
            placeholder="Search recipes, ingredients, cuisine…"
            value={filters.query}
            onChange={(e) => setFilters({ ...filters, query: e.target.value })}
            className="min-w-0 flex-1 rounded-lg border border-neutral-300 bg-neutral-0 px-3 py-3 text-sm text-neutral-800 outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-200"
          />
          {/* Icon-only (design-critique follow-up, 2026-08-17): the view
              toggle that landed an hour before this shrank the search input
              to near-nothing, so "Filters" text goes away and the funnel
              glyph (three stacked lines, each shorter than the last) takes
              its place. The count badge is the only on-screen signal that
              filters are active now that the word "Filters" is gone, so it
              survives unchanged. Fixed 44×44 box (not px-3/py-3 sized to a
              text baseline) so the icon-only target still clears the 44px
              tap-target floor. Icon color is text-neutral-700 on
              neutral-0 — the same pairing already used for this button
              and the view toggle next to it, measured previously at
              ~8.5:1, well over WCAG AA's 4.5:1. */}
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            aria-label="Filters"
            className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-neutral-300 bg-neutral-0 text-neutral-700 hover:border-neutral-400"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M2 4h12M4 8h8M6 12h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            {countActiveFilters(filters) > 0 && (
              <span className="absolute -top-1.5 -right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-accent-600 text-[10px] text-white">
                {countActiveFilters(filters)}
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
              positioned with `inset-0` inside a fixed 44×44 wrapper, so its
              box comes from the wrapper, never from its own option text.
              The select sits on top (for hit-testing/the native picker) but
              is `opacity-0`; the glyph + indicator dot painted in the div
              underneath show through since there's nothing opaque above
              them. aria-label carries the live sort value ("Sort: Recently
              added", etc.) since it's no longer visible as text — that's
              the actual accessible name a screen reader announces, the
              visual glyph is aria-hidden. The small accent-600 dot is the
              visual equivalent of the Filters badge: it only appears when
              sortBy isn't the 'recent' default, so "why is my library in a
              weird order" stays answerable without reading text. accent-600
              against the neutral-0 button background measures ~6.2:1
              (same token pairing already vetted elsewhere in this codebase
              as white-on-accent-600 at 6.23:1) — clears the 3:1 floor for
              non-text UI components. */}
          <div className="relative h-11 w-11 shrink-0">
            <div
              aria-hidden="true"
              className="pointer-events-none flex h-11 w-11 items-center justify-center rounded-lg border border-neutral-300 bg-neutral-0 text-neutral-700"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path d="M4.5 2v10.5M4.5 2L2 4.5M4.5 2L7 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M11.5 14V3.5M11.5 14L9 11.5M11.5 14L14 11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            {sortBy !== 'recent' && (
              <span aria-hidden="true" className="pointer-events-none absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-accent-600" />
            )}
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              aria-label={`Sort: ${SORT_LABELS[sortBy]}`}
              className="absolute inset-0 h-11 w-11 cursor-pointer opacity-0"
            >
              {(Object.keys(SORT_LABELS) as SortOption[]).map((opt) => (
                <option key={opt} value={opt}>
                  {SORT_LABELS[opt]}
                </option>
              ))}
            </select>
          </div>
          {/* Fix 3: icon-only so it doesn't compete for width with the
              search input on this already-tight row — the label lives in
              `aria-label` instead of on-screen text. One button that flips
              between the two icons (rather than a two-button segmented
              control) to keep the footprint as small as the Filters
              button next to it. */}
          <button
            type="button"
            onClick={() => setViewMode(viewMode === 'grid' ? 'list' : 'grid')}
            aria-label={viewMode === 'grid' ? 'Switch to list view' : 'Switch to grid view'}
            className="shrink-0 rounded-lg border border-neutral-300 bg-neutral-0 p-3 text-neutral-700 hover:border-neutral-400"
          >
            {viewMode === 'grid' ? (
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M2 4h12M2 8h12M2 12h12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <rect x="2" y="2" width="5" height="5" rx="1" fill="currentColor" />
                <rect x="9" y="2" width="5" height="5" rx="1" fill="currentColor" />
                <rect x="2" y="9" width="5" height="5" rx="1" fill="currentColor" />
                <rect x="9" y="9" width="5" height="5" rx="1" fill="currentColor" />
              </svg>
            )}
          </button>
        </div>
      </div>

      {error === 'offline' && (
        <p className="py-12 text-center text-sm text-neutral-500">
          Recipe browsing needs a connection — this week's planned recipes still work offline from Home.
        </p>
      )}

      {error === 'other' && (
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          <p className="text-sm text-neutral-500">Couldn't load recipes. Check your connection and reload.</p>
          <button
            type="button"
            onClick={loadRecipes}
            className="rounded-lg border border-neutral-300 bg-neutral-0 px-4 py-2 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
          >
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
          {slow && (
            <p className="pb-2 text-center text-xs text-neutral-400">Still loading — this can take a moment on a slow connection.</p>
          )}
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
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          <p className="text-sm text-neutral-500">No recipes match these filters.</p>
          <button
            type="button"
            onClick={() => setFilters(DEFAULT_FILTERS)}
            className="rounded-lg border border-neutral-300 bg-neutral-0 px-4 py-2 text-sm font-medium text-neutral-700 hover:border-accent-400 hover:text-accent-700"
          >
            Reset filters
          </button>
        </div>
      )}

      {results.length > 0 && viewMode === 'grid' && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {results.map((recipe) => (
            <RecipeCard key={recipe.id} recipe={recipe} />
          ))}
        </div>
      )}

      {results.length > 0 && viewMode === 'list' && (
        <div className="flex flex-col gap-2">
          {results.map((recipe) => (
            <RecipeListRow key={recipe.id} recipe={recipe} />
          ))}
        </div>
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
    </div>
  )
}
