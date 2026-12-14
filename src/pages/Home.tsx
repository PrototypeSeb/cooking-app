import { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchGroceryList, fetchPlan, UnauthorizedError, type FreezerItem, type Plan } from '../lib/api'
import { getCachedGroceryList, getCachedPlan, subscribeCacheChanged } from '../lib/offline/cache'
import { shortDateLabel } from '../lib/format'
import { isDemoMode } from '../lib/demo'
import { locationTint } from '../lib/grocery-groups'
import { readPickSession } from '../lib/pickSession'
import { Link, navigate } from '../router'
import { IconArrowRight, IconPlus, IconSettings } from '../components/BlendIcons'
import { PoolBucketList } from '../components/PoolBucketList'
import { QuickAdd } from '../components/QuickAdd'
import { RecipeBlob } from '../components/RecipePlaceholderArt'
import { SkeletonBlock, SkeletonText } from '../components/Skeleton'
import { Toast, useToast } from '../components/Toast'

/**
 * §6.1 Home, rebuilt for Blend draft 3.
 *
 * Three sections, in this order: the meal pool, the grocery list, then
 * fridge & freezer. That order is the redesign's argument in one screen —
 * what the household is eating this week is the reason the app exists.
 *
 * WHAT THE POOL SECTION IS NOW. One white card holding a heading, a
 * three-way bucket switch (Dinners / Other Meals / Batch Prep), and a
 * short LIST of rows. Two earlier shapes were tried and dropped:
 *
 *  - Per-slot collapsible sections (pre-Blend). Four headings, most of
 *    them collapsed, so the week's meals were mostly invisible on open.
 *  - A 2-up grid of artwork cards (Blend draft 2). Handsome, but six
 *    dinners cost three rows of tiles and pushed grocery below the fold on
 *    a phone — and the artwork is decoration here, not identification: you
 *    already know what "Coconut Chicken Curry" is.
 *
 * The bucket switch is what makes a list work: dinners are what you
 * actually scan for, and lunches/batch prep are a tap away rather than
 * interleaved. A cap keeps each bucket from growing unbounded and shoving
 * the rest of the screen down; "Manage" goes to the full pool.
 *
 * Session 9: the card itself (bucket switch, row shape, cap, "Manage")
 * moved out to `components/PoolBucketList.tsx` so Pick's new "Current
 * plan" section could show the exact same live view without a second copy
 * to drift from this one. Home just supplies the entries and, implicitly
 * via that component's default, the "Your pool" heading.
 *
 * WHAT LEFT, and why none of it is an oversight:
 *  - The "Tonight" callout. Day assignment is gone from the app entirely.
 *  - The big "Pick this week's meals" button — it's the first entry in the
 *    tab bar's + menu now, reachable from every screen rather than one.
 *  - Recipe artwork tiles, per above.
 */

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2 focus-visible:ring-offset-neutral-0'

/**
 * Blend's greeting. Time-of-day rather than a fixed "Home" title, and
 * addressed to both of them — §5.2's "exactly two hardcoded users" is what
 * makes "you two" safe to say rather than presumptuous.
 */
function greeting(now: Date): string {
  const hour = now.getHours()
  if (isDemoMode()) {
    if (hour < 12) return 'Good morning'
    if (hour < 17) return 'Good afternoon'
    return 'Good evening'
  }
  if (hour < 12) return 'Morning, you two'
  if (hour < 17) return 'Afternoon, you two'
  return 'Evening, you two'
}

/** "SATURDAY, 18 AUGUST" — the canvas's eyebrow. `toLocaleDateString`
 * rather than a hand-rolled month table so it stays right in whatever
 * locale the phone is set to. */
function dateLine(now: Date): string {
  return now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase()
}

function FreezerCard({ item }: { item: FreezerItem }) {
  return (
    <Link
      to={`/recipes/${item.slug}`}
      className={`flex items-start gap-3 rounded-[24px] bg-neutral-0 p-3 shadow-sm shadow-neutral-900/8 hover:bg-neutral-50 ${FOCUS_RING}`}
    >
      <RecipeBlob title={item.title} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[13px] leading-[1.28] font-bold text-pretty">{item.title}</span>
        {item.expiresAt && <span className="text-[11px] font-semibold text-neutral-600">keeps to {shortDateLabel(item.expiresAt)}</span>}
      </span>
    </Link>
  )
}

export function Home({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [plan, setPlan] = useState<Plan | undefined>(undefined)
  const [neededCount, setNeededCount] = useState<number | null>(null)
  const [preview, setPreview] = useState<Array<{ id: number; name: string; aisle: string | null }>>([])
  const [error, setError] = useState(false)
  /**
   * Purely so the retry button can acknowledge the tap. Reported as "a
   * Reload button that doesn't do anything": when the underlying request
   * is failing persistently — a 500, say — `load()` clears the error,
   * re-requests, and sets it straight back, all within one frame. Nothing
   * on screen changed, so the button read as dead when it was in fact
   * working exactly as written and reporting the truth.
   */
  const [retrying, setRetrying] = useState(false)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  // Lazy initialiser, not an effect: this decides whether a row renders at
  // all, and reading it a tick late would pop the row in after paint.
  const [pickSession] = useState(readPickSession)
  const { message, flash } = useToast()
  const now = useMemo(() => new Date(), [])

  const load = useCallback(() => {
    // `error` is deliberately NOT cleared here. Clearing it up front drops
    // straight to the loading skeleton, and when the request is failing
    // persistently the whole cycle finishes inside a frame — so the error
    // card flashed to a skeleton and back and the retry button read as
    // dead. Keeping the card up, with the button saying "Trying…", means
    // the tap is visibly acknowledged whether or not it succeeds.
    setRetrying(true)
    Promise.all([fetchPlan(), fetchGroceryList()])
      .then(([p, g]) => {
        setError(false)
        setPlan(p)
        const needed = g.items.filter((i) => i.status === 'needed')
        setNeededCount(needed.length)
        setPreview(needed.slice(0, 3).map((i) => ({ id: i.id, name: i.name, aisle: i.aisle })))
      })
      .catch((err) => {
        if (err instanceof UnauthorizedError) onUnauthorized()
        else setError(true)
      })
      .finally(() => setRetrying(false))
  }, [onUnauthorized])

  useEffect(() => {
    load()
    // §8.4 write-queue race, found live during Phase 2B verification (see
    // docs/PROGRESS.md): a background reconcile (queue.ts, after the
    // outbox drains) or another screen's write can update the cache after
    // THIS page's own `load()` already ran and lost the race. Reads
    // straight from the cache here (not `load()` again, which would
    // re-trigger its own write-through and loop forever) so a correction
    // that lands anywhere reaches every mounted page.
    return subscribeCacheChanged(async (key) => {
      if (key === 'plan') {
        const cached = await getCachedPlan()
        if (cached) setPlan(cached)
      }
      if (key === 'grocery-list') {
        const cached = await getCachedGroceryList()
        if (cached) {
          const needed = cached.items.filter((i) => i.status === 'needed')
          setNeededCount(needed.length)
          setPreview(needed.slice(0, 3).map((i) => ({ id: i.id, name: i.name, aisle: i.aisle })))
        }
      }
    })
  }, [load])

  if (error) {
    return (
      <div className="flex flex-col items-center gap-4 p-8 text-center">
        {/* "your week" was stale copy — the pool has not been scoped to a
            week since Session 10. */}
        <p className="text-sm font-semibold text-neutral-700">Couldn't load your pool.</p>
        <button
          type="button"
          onClick={load}
          disabled={retrying}
          className="min-h-11 rounded-full bg-neutral-200 px-5 py-3 text-sm font-bold text-neutral-800 hover:bg-neutral-300 disabled:opacity-60"
        >
          {retrying ? 'Trying…' : 'Try again'}
        </button>
        <p className="max-w-xs text-xs leading-[1.5] font-semibold text-neutral-600">
          If this keeps happening, your pool and grocery list are safe on the server — nothing here is stored only on this
          device.
        </p>
      </div>
    )
  }

  if (plan === undefined) {
    // §8.4a: with fetchPlan/fetchGroceryList cache-first (see api.ts), this
    // only shows on a genuine cold start — but that's exactly when a
    // barely-visible "Loading…" reads worst (Addendum 2). Shaped like the
    // real page rather than a spinner, so it reads as "arriving," not
    // "broken."
    return (
      <div
        className="mx-auto flex w-full max-w-3xl flex-col gap-[18px] px-3.5 pt-1.5 pb-28 sm:px-6 lg:max-w-4xl lg:pt-8 lg:pb-10"
        aria-busy="true"
        aria-label="Loading your pool"
      >
        <SkeletonText className="h-8 w-56" />
        <SkeletonBlock className="h-64 w-full" />
        <SkeletonBlock className="h-44 w-full" />
      </div>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-[18px] px-3.5 pt-1.5 pb-28 sm:px-6 lg:max-w-4xl lg:pt-8 lg:pb-10">
      <header className="flex items-center justify-between gap-2.5">
        <div className="min-w-0">
          <p className="text-[11.5px] font-bold tracking-[0.1em] text-neutral-600">{dateLine(now)}</p>
          <h1 className="mt-0.5 text-[26px] leading-[1.15]">{greeting(now)}</h1>
        </div>
        <Link
          to="/settings"
          aria-label="Settings"
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-neutral-200 text-neutral-700 hover:bg-neutral-300 lg:hidden ${FOCUS_RING}`}
        >
          <IconSettings />
        </Link>
      </header>

      {/* The way back into a half-built planner board (2026-09-14). Pick
          already persisted its session across navigation, but nothing
          outside Pick offered to return to it — leave via the tab bar and
          the board was still there, unreachable, with the + menu's "New
          meal plan" the only route back in. That entry point should mean
          "start something", not "resume", which is why resuming gets its
          own control here instead.

          Read once on mount rather than subscribed: sessionStorage fires
          no events in the tab that wrote it, and Home remounts on every
          visit anyway (App renders one route at a time). */}
      {pickSession && (
        <button
          type="button"
          onClick={() => navigate('/pick')}
          className={`flex items-center justify-between gap-3 rounded-[24px] bg-sage-100 px-4 py-3 text-left hover:bg-sage-200 ${FOCUS_RING}`}
        >
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="font-display text-[15px] font-semibold">Back to planning</span>
            <span className="text-[11.5px] font-semibold text-neutral-700">
              {pickSession.addedCount === 0
                ? 'Your suggestions are still there'
                : `${pickSession.addedCount} added so far`}
            </span>
          </span>
          <IconArrowRight />
        </button>
      )}

      <PoolBucketList entries={plan.entries ?? []} />

      <section className="flex flex-col gap-3 rounded-[30px] bg-neutral-0 p-4 shadow-sm shadow-neutral-900/8">
        <div className="flex items-center justify-between gap-2.5">
          <span className="flex min-w-0 items-center gap-3">
            {/* The count is the biggest number on the screen on purpose:
                it's the one fact that decides whether today involves a
                shop. accent-600 is a non-text fill here — the numeral on
                it is 19px Author 600, which clears WCAG's large-text
                threshold where the 3:1 floor applies (measured 3.61:1). */}
            <span className="font-display flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-accent-600 text-[19px] font-semibold text-white">
              {neededCount ?? '…'}
            </span>
            <span className="min-w-0">
              <span className="font-display block text-[19px] leading-[1.1] font-semibold">Grocery list</span>
              <span className="block text-[12px] font-semibold text-neutral-600">still to pick up</span>
            </span>
          </span>
          <button
            type="button"
            onClick={() => setQuickAddOpen(true)}
            aria-label="Quick-add an item to the grocery list"
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-accent-700 text-white shadow-md shadow-neutral-900/15 hover:bg-accent-800 ${FOCUS_RING}`}
          >
            <IconPlus size={26} />
          </button>
        </div>

        <Link to="/grocery" className={`flex flex-col gap-2 rounded-[22px] bg-neutral-50 p-3 text-left hover:bg-neutral-100 ${FOCUS_RING}`}>
          {preview.length > 0 ? (
            preview.map((item) => (
              <span key={item.id} className="flex items-center gap-2.5">
                <span aria-hidden className="h-[13px] w-[13px] shrink-0 rounded-full" style={{ background: locationTint(item.aisle) }} />
                <span className="font-display min-w-0 flex-1 text-sm leading-[1.3] font-semibold text-pretty">{item.name}</span>
              </span>
            ))
          ) : (
            <span className="text-sm font-semibold text-neutral-700">
              {neededCount === 0 ? "Nothing left to buy — you're stocked." : 'Nothing on the list yet.'}
            </span>
          )}
          <span className="mt-0.5 flex items-center gap-1.5 text-[13px] font-bold text-accent-800">
            Open the whole list
            <IconArrowRight size={15} />
          </span>
        </Link>
      </section>

      <section className="flex flex-col gap-2.5">
        <h2 className="text-[21px]">Fridge &amp; freezer</h2>
        {(plan.freezer?.length ?? 0) > 0 ? (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
            {(plan.freezer ?? []).map((item) => (
              <FreezerCard key={item.recipeId} item={item} />
            ))}
          </div>
        ) : (
          <p className="text-[13px] font-semibold text-neutral-600">Nothing in the freezer or fridge right now.</p>
        )}
      </section>

      {quickAddOpen && (
        <QuickAdd
          onClose={() => setQuickAddOpen(false)}
          onAdded={(msg) => {
            setQuickAddOpen(false)
            flash(msg)
            load()
          }}
        />
      )}
      <Toast message={message} />
    </div>
  )
}
