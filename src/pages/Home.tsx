import { useCallback, useEffect, useState } from 'react'
import { fetchGroceryList, fetchPlan, imageUrl, UnauthorizedError, type FreezerItem, type Plan, type PlanEntry } from '../lib/api'
import { getCachedGroceryList, getCachedPlan, subscribeCacheChanged } from '../lib/offline/cache'
import { locationTint } from '../lib/grocery-groups'
import { shortDateLabel } from '../lib/format'
import { Link, navigate } from '../router'
import { IconArrowRight, IconPlus, IconSettings, IconSparkle } from '../components/BlendIcons'
import { QuickAdd } from '../components/QuickAdd'
import { RecipeBlob, RecipeTile } from '../components/RecipePlaceholderArt'
import { SkeletonBlock, SkeletonCard, SkeletonText } from '../components/Skeleton'
import { Toast, useToast } from '../components/Toast'

/**
 * §6.1 Home, rebuilt for Blend (2026-08-18).
 *
 * The screen now leads with THIS WEEK'S POOL — every planned meal, no days
 * attached, cookable in any order — then the pick ritual, then grocery,
 * then fridge & freezer. That order is the redesign's whole argument in
 * one screen: what the household is eating this week is the reason the app
 * exists, and it used to sit below a "Tonight" callout, a grocery row and
 * two secondary buttons.
 *
 * WHAT WAS DELIBERATELY REMOVED, at the user's explicit direction
 * (2026-08-18), so it doesn't read as an oversight:
 *
 *  - The "Tonight" callout. It depended on a meal being assigned to
 *    today's date, and days are gone.
 *  - The four collapsible slot sections. Dinners/lunches/breakfasts/batch
 *    prep still group the pool, but they group it on the Pool screen; Home
 *    shows the pool whole, which is what "cook them in any order" means.
 *  - The "Add a meal" / "Quick-add item" button pair. Adding a meal is now
 *    the Recipes tab and the pick bar; quick-add is the round terracotta
 *    control on the grocery card, where the thing it adds to actually is.
 *
 * PRD note: this contradicts §6.1's "Tonight callout" and §6.5 F6's week
 * view. Both were retired by the same decision — see docs/PROGRESS.md.
 */

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2 focus-visible:ring-offset-neutral-50'

const SLOT_LABELS: Record<string, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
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

/** "SATURDAY, 18 AUGUST" — the canvas's own eyebrow. `toLocaleDateString`
 * rather than a hand-rolled month table so it stays right in any locale
 * the phone is set to. */
function dateLine(now: Date): string {
  return now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase()
}

function PoolCard({ entry }: { entry: PlanEntry }) {
  const meta = [SLOT_LABELS[entry.slot] ?? entry.slot, entry.cookTimeMinutes ? `${entry.cookTimeMinutes} min` : null]
    .filter(Boolean)
    .join(' · ')

  return (
    <Link
      to={`/recipes/${entry.recipeSlug}`}
      className={`flex flex-col overflow-hidden rounded-[26px] bg-neutral-0 shadow-sm shadow-neutral-900/8 ${FOCUS_RING}`}
    >
      <RecipeTile
        title={entry.recipeTitle}
        cuisine={entry.cuisine}
        imageSrc={entry.heroImageKey ? imageUrl(entry.heroImageKey, 'thumb') : null}
        imageSizes="45vw"
      />
      <span className="flex flex-1 flex-col items-start gap-1.5 px-3 pt-2.5 pb-3">
        <span className="text-[13.5px] leading-[1.28] font-bold text-pretty">{entry.recipeTitle}</span>
        <span className="mt-auto text-[11.5px] font-semibold text-neutral-600">{meta}</span>
        {entry.status === 'cooked' && <span className="text-[11.5px] font-bold text-sage-800">✓ cooked</span>}
      </span>
    </Link>
  )
}

function FreezerCard({ item }: { item: FreezerItem }) {
  return (
    <Link
      to={`/recipes/${item.slug}`}
      className={`flex items-start gap-3 rounded-[24px] bg-neutral-0 p-3 shadow-sm shadow-neutral-900/8 ${FOCUS_RING}`}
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
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const { message, flash } = useToast()
  const now = new Date()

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
        <button
          type="button"
          onClick={load}
          className={`rounded-full bg-neutral-200 px-5 py-3 text-sm font-bold text-neutral-800 ${FOCUS_RING}`}
        >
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
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-3.5 pt-2 pb-28 sm:px-6" aria-busy="true" aria-label="Loading your week">
        <SkeletonText className="h-8 w-56" />
        <div className="grid grid-cols-2 gap-2.5">
          <SkeletonCard />
          <SkeletonCard />
        </div>
        <SkeletonBlock className="h-14 w-full rounded-full" />
        <SkeletonBlock className="h-40 w-full" />
      </div>
    )
  }

  const pool = plan.entries
  const poolSummary =
    pool.length === 0
      ? 'Nothing in the pool yet'
      : `${pool.length} meal${pool.length === 1 ? '' : 's'} ready to cook, in any order`

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-[18px] px-3.5 pt-1.5 pb-28 sm:px-6">
      <header className="flex items-center justify-between gap-2.5">
        <div className="min-w-0">
          <p className="text-[11.5px] font-bold tracking-[0.1em] text-neutral-600">{dateLine(now)}</p>
          <h1 className="mt-0.5 text-[26px] leading-[1.15]">{greeting(now)}</h1>
        </div>
        <Link
          to="/settings"
          aria-label="Settings"
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-neutral-200 text-neutral-700 ${FOCUS_RING}`}
        >
          <IconSettings />
        </Link>
      </header>

      <section className="flex flex-col gap-3">
        <div className="flex items-end justify-between gap-2.5">
          <div className="min-w-0">
            <h2 className="text-[21px] leading-[1.1]">This week's pool</h2>
            <p className="mt-0.5 text-[12.5px] font-semibold text-neutral-600">{poolSummary}</p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/plan')}
            className={`inline-flex min-h-11 shrink-0 items-center rounded-full bg-neutral-200 px-3.5 text-[12.5px] font-bold text-sage-800 ${FOCUS_RING}`}
          >
            Manage
          </button>
        </div>

        {pool.length > 0 ? (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {pool.map((entry) => (
              <PoolCard key={entry.id} entry={entry} />
            ))}
          </div>
        ) : (
          <p className="rounded-[26px] bg-neutral-0 p-5 text-center text-[13px] font-semibold text-neutral-700 shadow-sm shadow-neutral-900/8">
            Nothing picked yet — the button below fills the week.
          </p>
        )}
      </section>

      {/* §6.4 guided pick — the Saturday ritual, and Phase 3's exit
          criterion ("Sebastian stops opening Notion to choose meals"), so
          it gets the one full-width primary action on the screen. */}
      <button
        type="button"
        onClick={() => navigate('/pick')}
        className={`font-display flex items-center justify-between gap-2.5 rounded-full bg-accent-700 px-5 py-4 text-[17px] text-white shadow-md shadow-neutral-900/15 ${FOCUS_RING}`}
      >
        Pick this week's meals
        <IconSparkle size={21} />
      </button>

      <section className="flex flex-col gap-3 rounded-[30px] bg-neutral-0 p-4 shadow-sm shadow-neutral-900/8">
        <div className="flex items-center justify-between gap-2.5">
          <span className="flex min-w-0 items-center gap-3">
            {/* The count is the biggest number on the screen on purpose:
                it's the one fact that decides whether today involves a
                shop. accent-600 is a non-text fill here — the numeral on
                it is 19px Caprasimo, which clears WCAG's large-text
                threshold where the 3:1 floor applies (measured 3.61:1). */}
            <span className="font-display flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-accent-600 text-[19px] text-white">
              {neededCount ?? '…'}
            </span>
            <span className="min-w-0">
              <span className="font-display block text-[19px] leading-[1.1]">Grocery list</span>
              <span className="block text-[12px] font-semibold text-neutral-600">still to pick up</span>
            </span>
          </span>
          <button
            type="button"
            onClick={() => setQuickAddOpen(true)}
            aria-label="Quick-add an item to the grocery list"
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-accent-700 text-white shadow-md shadow-neutral-900/15 ${FOCUS_RING}`}
          >
            <IconPlus size={26} />
          </button>
        </div>

        <Link
          to="/grocery"
          className={`flex flex-col gap-2 rounded-[22px] bg-neutral-50 p-3 text-left ${FOCUS_RING}`}
        >
          {preview.length > 0 ? (
            preview.map((item) => (
              <span key={item.id} className="flex items-center gap-2.5">
                <span
                  aria-hidden
                  className="h-[13px] w-[13px] shrink-0 rounded-full"
                  style={{ background: locationTint(item.aisle) }}
                />
                <span className="min-w-0 flex-1 text-sm leading-[1.3] font-semibold text-pretty">{item.name}</span>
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
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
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
