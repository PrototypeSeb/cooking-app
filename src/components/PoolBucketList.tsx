import { useState } from 'react'
import type { PlanEntry, Slot } from '../lib/api'
import { SLOT_LABELS } from '../lib/slots'
import { Link, navigate } from '../router'
import { IconArrowRight } from './BlendIcons'
import { RecipeBlob } from './RecipePlaceholderArt'

/**
 * "Your pool" bucket list — extracted from Home.tsx (Blend draft 3)
 * with session 9's Pick reorg, so Pick's new "Current plan" section can
 * show the exact same live view of the plan without duplicating the bucket
 * switch, the row shape, or the cap. See Home.tsx's own header for the two
 * earlier shapes (per-slot collapsible sections, a 2-up artwork grid) that
 * were tried and dropped before this one — nothing about that history
 * changed, only where the code that implements it lives.
 *
 * Three buckets, deliberately coarser than the five planning slots:
 * breakfast, lunch AND snack all collapse into "Other Meals" — on this
 * glanceable list the question is "what am I cooking tonight, and what
 * else is around," not "which slot did this get filed under." `snack`
 * (new this session) joins that catch-all rather than getting a fourth
 * bucket — `bucketOf`'s default branch already covered it with no new
 * code, which is itself the answer: a slot nobody has a strong opinion
 * about yet belongs in the bucket that was built for exactly that.
 */

const HOME_POOL_LIMIT = 6

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2 focus-visible:ring-offset-neutral-0'

const BUCKETS = ['Dinners', 'Other Meals', 'Batch Prep'] as const
type Bucket = (typeof BUCKETS)[number]

function bucketOf(slot: Slot): Bucket {
  if (slot === 'dinner') return 'Dinners'
  if (slot === 'batch_prep') return 'Batch Prep'
  return 'Other Meals'
}

function PoolRow({ entry }: { entry: PlanEntry }) {
  const meta = [entry.cuisine, SLOT_LABELS[entry.slot], entry.cookTimeMinutes ? `${entry.cookTimeMinutes} min` : null]
    .filter(Boolean)
    .join(' · ')
  const title = entry.recipeTitle ?? ''

  return (
    <li>
      {/* `min-h-11` (2026-09-14): a row whose title fits on one line came
         out 35px tall, under the 44px tap floor this codebase converged
         on. Only short titles were affected, which is why it survived —
         most of the real library wraps to two lines. Found in
         blend-preview, not by a test. */}
      <Link
        to={`/recipes/${entry.recipeSlug}`}
        className={`flex min-h-11 items-center gap-3 rounded-[22px] bg-neutral-50 py-2 pr-3 pl-3 hover:bg-neutral-100 ${FOCUS_RING}`}
      >
        <RecipeBlob title={title} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 py-1">
          <span
            className={`font-display text-[14.5px] leading-[1.3] font-semibold text-pretty ${
              entry.status === 'cooked' ? 'text-neutral-600' : ''
            }`}
          >
            {title}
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

/**
 * `entries` is whatever the caller wants shown as "the pool" right now —
 * Home passes the fetched plan's entries straight through; Pick overlays
 * locally-added ids on top of its own fetched plan (see Pick.tsx's own
 * comment for why that overlay exists rather than widening the offline
 * optimistic patch). This component doesn't fetch anything itself and
 * doesn't care which case it's in.
 */
export function PoolBucketList({
  entries = [],
  heading = 'Your pool',
  limit = HOME_POOL_LIMIT,
}: {
  entries?: PlanEntry[]
  heading?: string
  limit?: number
}) {
  const [bucket, setBucket] = useState<Bucket>('Dinners')

  const list = entries ?? []
  const inBucket = list.filter((e) => bucketOf(e.slot) === bucket)
  const shown = inBucket.slice(0, limit)

  return (
    <section className="flex flex-col gap-2.5 rounded-[30px] bg-neutral-0 px-3 pt-3.5 pb-3 shadow-sm shadow-neutral-900/8">
      <div className="flex items-center justify-between gap-2.5 px-1">
        <h2 className="text-[20px] leading-[1.1]">{heading}</h2>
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
  )
}
