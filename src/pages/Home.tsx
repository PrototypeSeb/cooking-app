import { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchGroceryList, fetchPlan, UnauthorizedError, type FreezerItem, type Plan, type PlanEntry, type Slot } from '../lib/api'
import { getCachedGroceryList, getCachedPlan, subscribeCacheChanged } from '../lib/offline/cache'
import { shortDateLabel } from '../lib/format'
import { locationTint } from '../lib/grocery-groups'
import { Link, navigate } from '../router'
import { IconArrowRight, IconPlus, IconSettings } from '../components/BlendIcons'
import { QuickAdd } from '../components/QuickAdd'
import { RecipeBlob } from '../components/RecipePlaceholderArt'
import { SkeletonBlock, SkeletonText } from '../components/Skeleton'
import { Toast, useToast } from '../components/Toast'

/**
 * §6.1 Home, rebuilt for Blend draft 3.
 *
 * Three sections, in this order: this week's pool, the grocery list, then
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
 * interleaved. `HOME_POOL_LIMIT` caps each bucket so the section can't
 * grow unbounded and shove the rest of the screen down; "Manage" goes to
 * the full pool.
 *
 * WHAT LEFT, and why none of it is an oversight:
 *  - The "Tonight" callout. Day assignment is gone from the app entirely.
 *  - The big "Pick this week's meals" button — it's the first entry in the
 *    tab bar's + menu now, reachable from every screen rather than one.
 *  - Recipe artwork tiles, per above.
 */

/** How many meals one bucket shows before "Manage" takes over. The canvas
 * exposes this as a tunable defaulting to 6; six dinner rows is already
 * more than a week and comfortably fills a phone without crowding the
 * grocery card below. */
const HOME_POOL_LIMIT = 6

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2 focus-visible:ring-offset-neutral-0'

/** The canvas's three buckets. Deliberately coarser than the four planning
 * slots: breakfast, lunch and anything else collapse into "Other Meals"
 * because on Home the question is "what am I cooking tonight, and what
 * else is around," not "which slot did this get filed under." */
const BUCKETS = ['Dinners', 'Other Meals', 'Batch Prep'] as const
type Bucket = (typeof BUCKETS)[number]

function bucketOf(slot: Slot): Bucket {
  if (slot === 'dinner') return 'Dinners'
  if (slot === 'batch_prep') return 'Batch Prep'
  return 'Other Meals'
}

const SLOT_LABELS: Record<Slot, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
  batch_prep: 'Batch prep',
}

/**
 * Blend's greeting. Time-of-day rather than a fixed "Home" title, and
 * addressed to both of them — §5.2's "exactly two hardcoded users" is what
 * makes "you two" safe to say rather than presumptuous.
 */
function greeting(now: Date): string {
  const hour = now.getHours()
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

function PoolRow({ entry }: { entry: PlanEntry }) {
  const meta = [entry.cuisine, SLOT_LABELS[entry.slot], entry.cookTimeMinutes ? `${entry.cookTimeMinutes} min` : null]
    .filter(Boolean)
    .join(' · ')

  return (
    <li>
      <Link to={`/recipes/${entry.recipeSlug}`} className={`flex items-center gap-3 rounded-[22px] bg-neutral-50 py-2 pr-3 pl-3 hover:bg-neutral-100 ${FOCUS_RING}`}>
        <RecipeBlob title={entry.recipeTitle} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 py-1">
          <span
            className={`font-display text-[14.5px] leading-[1.3] font-semibold text-pretty ${
              entry.status === 'cooked' ? 'text-neutral-600' : ''
            }`}
          >
            {entry.recipeTitle}
          </span>
          <span className="text-[11.5px] font-semibold text-neutral-600">
            {meta}
            {entry.status === 'cooked' && ' · ✓ cooked'}
          </span>
        </span>
      </Link>
    </li>
  )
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
  const [bucket, setBucket] = useState<Bucket>('Dinners')
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const { message, flash } = useToast()
  const now = useMemo(() => new Date(), [])

  const load = useCallback(() => {
    setError(false)
    Promise.all([fetchPlan(), fetchGroceryList()])
      .then(([p, g]) => {
        setPlan(p)
        const needed = g.items.filter((i) => i.status === 'needed')
        setNeededCount(needed.length)
        setPreview(needed.slice(0, 3).map((i) => ({ id: i.id, name: i.name, aisle: i.aisle })))
      })
      .catch((err) => {
        if (err instanceof UnauthorizedError) onUnauthorized()
        else setError(true)
      })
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
        <p className="text-sm font-semibold text-neutral-700">Couldn't load your week.</p>
        <button type="button" onClick={load} className="rounded-full bg-neutral-200 px-5 py-3 text-sm font-bold text-neutral-800 hover:bg-neutral-300">
          Reload
        </button>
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
        aria-label="Loading your week"
      >
        <SkeletonText className="h-8 w-56" />
        <SkeletonBlock className="h-64 w-full" />
        <SkeletonBlock className="h-44 w-full" />
      </div>
    )
  }

  const inBucket = plan.entries.filter((e) => bucketOf(e.slot) === bucket)
  const shown = inBucket.slice(0, HOME_POOL_LIMIT)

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
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-neutral-200 text-neutral-700 hover:bg-neutral-300 ${FOCUS_RING}`}
        >
          <IconSettings />
        </Link>
      </header>

      <section className="flex flex-col gap-2.5 rounded-[30px] bg-neutral-0 px-3 pt-3.5 pb-3 shadow-sm shadow-neutral-900/8">
        <div className="flex items-center justify-between gap-2.5 px-1">
          <h2 className="text-[20px] leading-[1.1]">This week's pool</h2>
          <button
            type="button"
            onClick={() => navigate('/plan')}
            className={`inline-flex min-h-11 shrink-0 items-center rounded-full bg-neutral-50 px-3.5 text-[12.5px] font-bold text-sage-800 hover:bg-neutral-100 ${FOCUS_RING}`}
          >
            Manage
          </button>
        </div>

        <div className="flex gap-1.5 px-0.5">
          {BUCKETS.map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => setBucket(b)}
              aria-pressed={bucket === b}
              className={`flex min-h-11 flex-1 items-center justify-center rounded-full px-2 text-xs font-bold ${
                bucket === b ? 'bg-sage-700 text-white hover:bg-sage-800' : 'bg-neutral-50 text-neutral-700 hover:bg-neutral-100'
              } ${FOCUS_RING}`}
            >
              {b}
            </button>
          ))}
        </div>

        {shown.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {shown.map((entry) => (
              <PoolRow key={entry.id} entry={entry} />
            ))}
          </ul>
        ) : (
          <p className="px-1.5 pt-2 pb-2.5 text-[13px] font-semibold text-neutral-600">
            Nothing in this bucket yet — plan a meal from the + button below.
          </p>
        )}

        {inBucket.length > shown.length && (
          <button
            type="button"
            onClick={() => navigate('/plan')}
            className={`inline-flex min-h-11 items-center gap-1.5 self-start px-1.5 text-[13px] font-bold text-accent-800 hover:text-accent-700 ${FOCUS_RING}`}
          >
            {inBucket.length - shown.length} more in the pool
            <IconArrowRight size={15} />
          </button>
        )}
      </section>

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
        {plan.freezer.length > 0 ? (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
            {plan.freezer.map((item) => (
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
