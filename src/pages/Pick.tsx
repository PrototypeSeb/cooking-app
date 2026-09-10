import { useCallback, useEffect, useRef, useState } from 'react'
import {
  fetchPickOptions,
  imageUrl,
  OfflineError,
  requestPick,
  submitOp,
  UnauthorizedError,
  type PickCard,
  type PickOptions,
  type PickRequest,
  type PickResult,
  type PickSlot,
} from '../lib/api'
import { IngredientMultiSelect } from '../components/IngredientMultiSelect'
import { IconArrowLeft, IconCheck, IconGrid, IconPlus, IconRefresh, IconRows } from '../components/BlendIcons'
import { RecipeBlob, RecipeTile } from '../components/RecipePlaceholderArt'
import { Toast, useToast } from '../components/Toast'
import { Link, navigate } from '../router'

/**
 * §6.4 guided pick — "the flow Notion structurally could not offer" —
 * rebuilt for Blend (2026-08-18).
 *
 * THE SHAPE CHANGED, and it's worth saying what from and to. The old
 * screen was a form you filled in (three steppers, cuisine chips, an
 * effort-mix checkbox, a "More options" disclosure) and then submitted, to
 * get a shortlist you accepted wholesale. Blend makes it a BOARD: a small
 * filter card at the top, then six suggestion cards you reroll one at a
 * time or all at once, adding each to the pool as you decide on it. The
 * decision is now per-meal and reversible at every step, instead of one
 * all-or-nothing "Add 7 to this week" at the end.
 *
 * WHAT THAT PRESERVES. The server contract is untouched — reroll is still
 * "another call with a new seed and the rerolled-away card in `exclude`",
 * lock is still "another call with that card in `locked`", and the pick
 * endpoint is still a read with no writes (shortlist.ts's own header). The
 * hard dietary filter still runs before any scoring. What changed is when
 * the write happens: `plan.add_entry` now fires per card as you add it,
 * rather than in a loop at the end.
 *
 * THE FILTER ROWS map to real inputs, not decoration:
 *   - cuisine chips  → `cuisines`, unchanged.
 *   - meal-type chips → which slots the six board positions are asked for.
 *     Selecting none asks for the §6.4 default mix; selecting "Dinner"
 *     alone asks for six dinners.
 *   - time chips     → `maxCookTime`, a filter added to the recommender
 *     for this screen. Honest caveat, carried from pick/types.ts: cook
 *     times in this library are §9.3's four migrated buckets ({25, 45, 90,
 *     150, null}), so "≤ 30 min" means "the 25-minute bucket", not a
 *     measured 30. Recipes with no recorded time are never filtered out.
 *
 * WHAT MOVED BEHIND "MORE": use-up / on-special / avoid / equipment. All
 * four survive intact — they're §6.4 inputs 4–7 and they genuinely change
 * the answer — but they're the ones nobody touches on an ordinary
 * Saturday, which is what the canvas's tighter filter card implies.
 *
 * Online-only, and honest about it: the recommender ranks against the
 * whole library, which §8.4 explicitly excludes from the offline cache.
 */

const SLOT_LABELS: Record<PickSlot, string> = { dinner: 'Dinners', lunch: 'Lunches', breakfast: 'Breakfasts', snack: 'Snacks & Extras', batch_prep: 'Batch prep' }
const SLOT_CHIP_LABELS: Record<PickSlot, string> = { dinner: 'Dinner', lunch: 'Lunch', breakfast: 'Breakfast', snack: 'Snack', batch_prep: 'Batch prep' }
const PICK_SLOTS: PickSlot[] = ['dinner', 'lunch', 'batch_prep']

const REASON_LABELS: Record<string, string> = {
  cuisine: 'Cuisine you picked',
  useUp: 'Uses what you have',
  staleness: "Haven't made it lately",
  componentInStock: 'Component already made',
  equipment: 'Equipment you picked',
}

const EFFORT_LABELS: Record<string, string> = { low: 'Quick', medium: 'Medium', project: 'Project' }

/** The canvas's TIME row. `null` is "Any". */
const TIME_CHIPS: Array<{ label: string; value: number | null }> = [
  { label: 'Any', value: null },
  { label: '≤ 30 min', value: 30 },
  { label: '≤ 45 min', value: 45 },
  { label: '≤ 90 min', value: 90 },
]

/** How many cards the board shows when no meal-type chip narrows it. Six
 * is the canvas's grid (three rows of two) and close to §6.4's default
 * 4 dinners + 2 lunches + 1 batch prep. */
const BOARD_SIZE = 6

// This page unmounts on every non-Pick tab (App.tsx renders exactly one
// route at a time, `Pick` included) — without this, filtering a board,
// tapping into a card's Recipe Detail, then hitting back wipes the whole
// in-progress session back to defaults. Reported bug.
//
// sessionStorage (not localStorage) is the same deliberate tradeoff
// RecipeLibrary.tsx's filter persistence documents: forgiving a tab-switch
// is worth it, but a half-finished Saturday board must not reappear next
// Saturday looking like a real plan.
//
// One versioned key holding one object, so a future schema change is one
// key to bump rather than several to individually invalidate. Bumped to v2
// with Blend: the old shape's `dinners`/`lunches`/`batchPrep`/`kept` fields
// don't exist here, and a stale v1 blob restoring into this screen would
// silently reinstate a shortlist the user never built.
const PICK_SESSION_STORAGE_KEY = 'cooking-app:pick-session:v2'

type PersistedPickSession = {
  cuisines: string[]
  slots: PickSlot[]
  maxCookTime: number | null
  useUp: number[]
  onSpecial: number[]
  equipment: string[]
  avoid: number[]
  result: PickResult | null
  excluded: number[]
  added: number[]
  showMore: boolean
  acceptedNudge: boolean
  nudgeDismissed: boolean
}

const DEFAULT_PICK_SESSION: PersistedPickSession = {
  cuisines: [],
  slots: [],
  maxCookTime: null,
  useUp: [],
  onSpecial: [],
  equipment: [],
  avoid: [],
  result: null,
  excluded: [],
  added: [],
  showMore: false,
  acceptedNudge: false,
  nudgeDismissed: false,
}

// `options`, `busy`, `error`, and `offline` are deliberately NOT part of
// this shape: `options` is small server-derived reference data that should
// just be refetched (a stale cuisine list would be worse than a refetch),
// and a restored session must never come back stuck "Thinking…" or showing
// a stale error.
function loadPersistedPickSession(): PersistedPickSession {
  try {
    const raw = sessionStorage.getItem(PICK_SESSION_STORAGE_KEY)
    if (!raw) return DEFAULT_PICK_SESSION
    // Spread over the defaults, never trust the parsed object directly — a
    // stale stored shape from a future code change must not crash the page.
    return { ...DEFAULT_PICK_SESSION, ...JSON.parse(raw) }
  } catch {
    return DEFAULT_PICK_SESSION
  }
}

function clearPersistedPickSession() {
  try {
    sessionStorage.removeItem(PICK_SESSION_STORAGE_KEY)
  } catch {
    // Best-effort — a quota/private-mode failure here shouldn't surface as
    // a broken screen.
  }
}

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2'

function chipClass(on: boolean): string {
  return `inline-flex min-h-11 items-center rounded-full px-3.5 text-[12.5px] font-bold ${on ? 'bg-sage-700 text-white hover:bg-sage-800' : 'bg-neutral-50 text-neutral-700 hover:bg-neutral-100'} ${FOCUS_RING}`
}

function SuggestionCard({
  card,
  added,
  busy,
  onAdd,
  onReroll,
}: {
  card: PickCard
  added: boolean
  busy: boolean
  onAdd: () => void
  onReroll: () => void
}) {
  const meta = [SLOT_CHIP_LABELS[card.slot], EFFORT_LABELS[card.effort], card.cookTimeMinutes ? `${card.cookTimeMinutes} min` : null]
    .filter(Boolean)
    .join(' · ')
  const why = card.reasons.map((r) => REASON_LABELS[r]).filter(Boolean).join(' · ')

  return (
    <div className="flex flex-col overflow-hidden rounded-[26px] bg-neutral-0 shadow-sm shadow-neutral-900/8">
      <Link to={`/recipes/${card.slug}`} className="block">
        <RecipeTile
          title={card.title}
          cuisine={card.cuisine}
          imageSrc={card.heroImageKey ? imageUrl(card.heroImageKey, 'thumb') : null}
          imageSizes="45vw"
        >
          {/* Sits on the artwork rather than in the body so the body's
              vertical rhythm (title, meta, why, action) is identical on
              every card regardless of how long the title runs. */}
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault()
              onReroll()
            }}
            disabled={busy}
            aria-label={`Swap this suggestion — ${card.title}`}
            // The button box is the full 44px tap target; the VISIBLE
            // circle inside it is the canvas's 36px. Sizing the button
            // itself to 36 would have shipped a sub-target control (caught
            // by measuring the rendered page, not by any test), but growing
            // the visible chip to 44 would eat a third of a ~145px tile on
            // a phone. Separating the two is the only way to have both.
            className={`group absolute top-0 right-0 flex h-11 w-11 items-center justify-center disabled:opacity-50 ${FOCUS_RING}`}
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-neutral-0/90 text-neutral-700 group-hover:bg-neutral-0">
              <IconRefresh size={16} strokeWidth={2.9} />
            </span>
          </button>
        </RecipeTile>
      </Link>
      <div className="flex flex-1 flex-col gap-1.5 px-3 pt-2.5 pb-3">
        <Link to={`/recipes/${card.slug}`} className="text-[13.5px] leading-[1.28] font-bold text-pretty">
          {card.title}
        </Link>
        <span className="text-[11.5px] font-semibold text-neutral-600">{meta}</span>
        {why && <span className="text-[11.5px] leading-[1.4] font-semibold text-sage-800">{why}</span>}
        {card.missingComponents.length > 0 && (
          <span className="text-[11.5px] leading-[1.4] font-semibold text-accent-800">Needs a component you haven't made yet</span>
        )}
        <button
          type="button"
          onClick={onAdd}
          disabled={busy || added}
          className={`mt-auto flex min-h-11 items-center justify-center gap-1.5 rounded-full px-3 text-[12.5px] font-bold disabled:opacity-70 ${
            added ? 'bg-sage-700 text-white hover:bg-sage-800' : 'bg-accent-700 text-white hover:bg-accent-800'
          } ${FOCUS_RING}`}
        >
          {added ? (
            <>
              <IconCheck size={14} strokeWidth={3.2} />
              In the plan
            </>
          ) : (
            'Add to plan'
          )}
        </button>
      </div>
    </div>
  )
}

/**
 * The same suggestion as a dense row. Both controls stay 44px and keep
 * their labels in `aria-label` — at this width there is no room for the
 * "why" line the card carries, so the row is deliberately the scanning
 * view and the card the deciding one.
 */
function SuggestionRow({
  card,
  added,
  busy,
  onAdd,
  onReroll,
}: {
  card: PickCard
  added: boolean
  busy: boolean
  onAdd: () => void
  onReroll: () => void
}) {
  const meta = [card.cuisine, SLOT_CHIP_LABELS[card.slot], card.cookTimeMinutes ? `${card.cookTimeMinutes} min` : null]
    .filter(Boolean)
    .join(' · ')

  return (
    <li className="flex items-center gap-3 rounded-[24px] bg-neutral-0 py-2 pr-2 pl-3 shadow-sm shadow-neutral-900/8">
      <Link to={`/recipes/${card.slug}`} className="flex min-w-0 flex-1 items-center gap-3">
        <RecipeBlob title={card.title} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-display text-[14.5px] leading-[1.3] font-semibold text-pretty">{card.title}</span>
          <span className="text-[11.5px] font-semibold text-neutral-600">{meta}</span>
        </span>
      </Link>
      <button
        type="button"
        onClick={onReroll}
        disabled={busy}
        aria-label={`Swap this suggestion — ${card.title}`}
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-neutral-50 text-neutral-700 hover:bg-neutral-100 disabled:opacity-50 ${FOCUS_RING}`}
      >
        <IconRefresh size={17} strokeWidth={2.9} />
      </button>
      <button
        type="button"
        onClick={onAdd}
        disabled={busy || added}
        aria-label={added ? `${card.title} is in the plan` : `Add ${card.title} to plan`}
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white disabled:opacity-70 ${
          added ? 'bg-sage-700 hover:bg-sage-800' : 'bg-accent-700 hover:bg-accent-800'
        } ${FOCUS_RING}`}
      >
        {added ? <IconCheck size={18} strokeWidth={3.2} /> : <IconPlus size={18} strokeWidth={3.2} />}
      </button>
    </li>
  )
}

export function Pick({ onUnauthorized }: { onUnauthorized: () => void }) {
  // Read once, on mount, into a stable value the individual useState calls
  // below draw their lazy initial values from — see the storage helpers
  // above the component.
  const [initialSession] = useState(loadPersistedPickSession)

  const [options, setOptions] = useState<PickOptions | null>(null)
  const [result, setResult] = useState<PickResult | null>(initialSession.result)
  const [busy, setBusy] = useState(false)
  const [offline, setOffline] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showMore, setShowMore] = useState(initialSession.showMore)
  const [spin, setSpin] = useState(0)
  // Not persisted alongside the rest of the session: which way you were
  // looking at a board is a glance-level preference, and restoring it two
  // days later would be noise rather than continuity.
  const [boardView, setBoardView] = useState<'grid' | 'list'>('grid')

  const [cuisines, setCuisines] = useState<string[]>(initialSession.cuisines)
  const [slots, setSlots] = useState<PickSlot[]>(initialSession.slots)
  const [maxCookTime, setMaxCookTime] = useState<number | null>(initialSession.maxCookTime)
  const [useUp, setUseUp] = useState<number[]>(initialSession.useUp)
  const [onSpecial, setOnSpecial] = useState<number[]>(initialSession.onSpecial)
  const [equipment, setEquipment] = useState<string[]>(initialSession.equipment)
  const [avoid, setAvoid] = useState<number[]>(initialSession.avoid)

  // Rerolled-away recipe ids, so a reroll never hands back what was just
  // rejected — and the ids already added to the pool this session, which
  // is both the "In the pool" badge on a card AND (via `alreadyPlanned`
  // server-side, once the plan refetches) a belt-and-braces guard against
  // offering the same meal twice.
  const [excluded, setExcluded] = useState<number[]>(initialSession.excluded)
  const [added, setAdded] = useState<number[]>(initialSession.added)

  const [acceptedNudge, setAcceptedNudge] = useState(initialSession.acceptedNudge)
  const [nudgeDismissed, setNudgeDismissed] = useState(initialSession.nudgeDismissed)
  const { message, flash } = useToast()

  // A plain `clearPersistedPickSession()` call from a handler races the
  // persist effect below: React batches the handler's other `setState`
  // calls into the same commit, which reruns the effect on its next
  // dependency change and immediately rewrites storage with whatever's
  // still in state — silently undoing the clear before the fresh board has
  // even been requested. This ref makes "clear" mean "skip the next
  // scheduled write," while still letting the effect resume normal
  // persistence once the next real state change lands.
  const skipNextPersistRef = useRef(false)
  const clearSession = useCallback(() => {
    skipNextPersistRef.current = true
    clearPersistedPickSession()
  }, [])

  useEffect(() => {
    if (skipNextPersistRef.current) {
      skipNextPersistRef.current = false
      return
    }
    try {
      const session: PersistedPickSession = {
        cuisines,
        slots,
        maxCookTime,
        useUp,
        onSpecial,
        equipment,
        avoid,
        result,
        excluded,
        added,
        showMore,
        acceptedNudge,
        nudgeDismissed,
      }
      sessionStorage.setItem(PICK_SESSION_STORAGE_KEY, JSON.stringify(session))
    } catch {
      // Best-effort — a quota/private-mode failure shouldn't surface as a
      // broken screen; losing persistence for this session is a minor
      // regression, not a crash.
    }
  }, [cuisines, slots, maxCookTime, useUp, onSpecial, equipment, avoid, result, excluded, added, showMore, acceptedNudge, nudgeDismissed])

  const loadOptions = useCallback(() => {
    setError(null)
    fetchPickOptions()
      .then(setOptions)
      .catch((err) => {
        if (err instanceof UnauthorizedError) onUnauthorized()
        else if (err instanceof OfflineError) setOffline(true)
        else setError('Could not load the picker.')
      })
  }, [onUnauthorized])

  useEffect(loadOptions, [loadOptions])

  /**
   * Turns the meal-type chips into the three slot counts the API takes.
   * No chips selected → §6.4's default mix. One or more selected → the
   * six board positions split evenly between them, remainder to the first,
   * so "Dinner + Lunch" is 3 and 3 rather than 6 and 0.
   */
  const slotCounts = useCallback(
    (selected: PickSlot[]) => {
      if (selected.length === 0) return { dinners: 4, lunches: 2, batchPrep: 1 }
      const per = Math.floor(BOARD_SIZE / selected.length)
      const remainder = BOARD_SIZE % selected.length
      const counts: Record<PickSlot, number> = { dinner: 0, lunch: 0, breakfast: 0, snack: 0, batch_prep: 0 }
      selected.forEach((slot, i) => {
        counts[slot] = per + (i < remainder ? 1 : 0)
      })
      return { dinners: counts.dinner, lunches: counts.lunch, batchPrep: counts.batch_prep }
    },
    [],
  )

  const run = useCallback(
    async (overrides: Partial<PickRequest> = {}, nextSlots: PickSlot[] = slots) => {
      setBusy(true)
      setError(null)
      const request: PickRequest = {
        ...slotCounts(nextSlots),
        cuisines,
        maxCookTime,
        effortMix: null,
        useUp,
        onSpecial,
        equipment,
        avoid,
        locked: [],
        exclude: excluded,
        ...overrides,
      }
      try {
        setResult(await requestPick(request))
      } catch (err) {
        if (err instanceof UnauthorizedError) onUnauthorized()
        else if (err instanceof OfflineError) setOffline(true)
        else setError('Could not build a board. Try again.')
      } finally {
        setBusy(false)
      }
    },
    [slots, slotCounts, cuisines, maxCookTime, useUp, onSpecial, equipment, avoid, excluded, onUnauthorized],
  )

  // The board is the screen — there's nothing to look at until one exists,
  // so it builds itself on arrival rather than waiting behind a "Show me
  // options" button. Only on a genuinely fresh visit: a restored session
  // already has its board, and refetching would shuffle it under the user.
  useEffect(() => {
    if (result === null && options !== null && !busy) void run()
    // Deliberately depends only on `options` arriving. `run`, `result` and
    // `busy` are all read above but intentionally omitted: `run` changes
    // identity on every filter edit, so including it would rebuild the
    // board on each chip tap — on top of the rebuild the chip handler
    // already asks for — and `result` changing is the very thing this
    // effect causes, so depending on it would loop.
  }, [options])

  /**
   * §6.4's "reroll any single card without losing the others." Everything
   * currently on screen except the rejected card is pinned for this one
   * server call via the request's `locked` field, the rejected one is
   * excluded, and a fresh seed is sent — so only that one position can
   * change.
   *
   * That pin list is call-time only and is deliberately not stored. In the
   * screen this replaced, merging the two was a real shipped bug: writing
   * the pin list into the state that drove the "Kept" badge made every card
   * the user never touched light up as kept after a single swap. Blend has
   * no keep concept at all — a card is either in the pool or it isn't — so
   * that class of bug is now structurally impossible here, which is worth
   * more than the comment warning about it was.
   */
  async function reroll(card: PickCard) {
    if (result === null) return
    const pinned = result.cards.filter((c) => c.recipeId !== card.recipeId).map((c) => ({ slot: c.slot, recipeId: c.recipeId }))
    const nextExcluded = [...excluded, card.recipeId]
    setExcluded(nextExcluded)
    await run({ locked: pinned, exclude: nextExcluded, seed: Math.floor(Math.random() * 1_000_000) })
  }

  async function rerollAll() {
    setSpin((s) => s + 1)
    await run({ locked: [], seed: Math.floor(Math.random() * 1_000_000) })
    flash('Fresh suggestions')
  }

  /**
   * §6.4's "meals land in the week's pool, unassigned" — now one card at a
   * time rather than a single accept at the end. Written through the
   * existing `plan.add_entry` op; guided pick still adds no new write path
   * (routes/pick.ts's header).
   */
  async function addCard(card: PickCard) {
    setBusy(true)
    const ok = await submitOp('plan.add_entry', { recipeId: card.recipeId, slot: card.slot, assignedDate: null })
    setBusy(false)
    if (ok) {
      setAdded((prev) => [...prev, card.recipeId])
      flash(`Added ${card.title} to ${SLOT_LABELS[card.slot]}`)
    }
  }

  async function finish() {
    if (result?.nudge && acceptedNudge) {
      await submitOp('plan.add_entry', { recipeId: result.nudge.recipeId, slot: 'breakfast', assignedDate: null })
      await submitOp('breakfast.resolve_suggestion', { recipeId: result.nudge.recipeId, outcome: 'accepted' })
    }
    // Those meals are in the pool now — restoring this board on a later
    // visit would invite adding them twice.
    clearSession()
    navigate('/plan')
  }

  async function dismissNudge() {
    if (result?.nudge == null) return
    setNudgeDismissed(true)
    await submitOp('breakfast.resolve_suggestion', { recipeId: result.nudge.recipeId, outcome: 'dismissed' })
  }

  function toggleCuisine(name: string) {
    const next = cuisines.includes(name) ? cuisines.filter((c) => c !== name) : [...cuisines, name]
    setCuisines(next)
    void run({ cuisines: next, locked: [], seed: Math.floor(Math.random() * 1_000_000) })
  }

  function toggleSlot(slot: PickSlot) {
    const next = slots.includes(slot) ? slots.filter((s) => s !== slot) : [...slots, slot]
    setSlots(next)
    void run({ ...slotCounts(next), locked: [], seed: Math.floor(Math.random() * 1_000_000) }, next)
  }

  function pickTime(value: number | null) {
    setMaxCookTime(value)
    void run({ maxCookTime: value, locked: [], seed: Math.floor(Math.random() * 1_000_000) })
  }

  function clearFilters() {
    setCuisines([])
    setSlots([])
    setMaxCookTime(null)
    void run({ cuisines: [], maxCookTime: null, dinners: 4, lunches: 2, batchPrep: 1, locked: [], seed: Math.floor(Math.random() * 1_000_000) }, [])
  }

  if (offline) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 pt-10 pb-28 text-center sm:px-6 lg:max-w-4xl lg:pt-8 lg:pb-10">
        <p className="text-sm font-semibold text-neutral-700">Choosing meals needs a connection — it looks across your whole library.</p>
        <p className="mt-2 text-sm font-semibold text-neutral-600">Your pool and grocery list still work offline.</p>
      </div>
    )
  }

  const filterCount = cuisines.length + slots.length + (maxCookTime !== null ? 1 : 0)
  const cards = result?.cards ?? []

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-3.5 pt-1.5 pb-28 sm:px-6 lg:max-w-4xl lg:pt-8 lg:pb-10">
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => navigate('/home')}
          aria-label="Back"
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-neutral-200 text-neutral-700 hover:bg-neutral-300 ${FOCUS_RING}`}
        >
          <IconArrowLeft />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="text-[20px] leading-[1.1]">What are we eating?</h1>
          <p className="text-[11.5px] font-bold tracking-[0.05em] text-neutral-600">reroll any card, or all six</p>
        </div>
      </div>

      {error && (
        <div className="flex items-center justify-between gap-3 rounded-[22px] bg-accent-100 px-4 py-3 text-sm font-semibold text-accent-900">
          <span>{error}</span>
          <button type="button" onClick={options ? () => run() : loadOptions} className="shrink-0 font-bold underline hover:text-accent-700">
            Try again
          </button>
        </div>
      )}

      <section className="flex flex-col gap-2.5 rounded-[26px] bg-neutral-0 p-3 shadow-sm shadow-neutral-900/8">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-extrabold tracking-[0.1em] text-neutral-600">NARROW IT DOWN</span>
          <button
            type="button"
            onClick={clearFilters}
            disabled={filterCount === 0}
            className="inline-flex min-h-11 items-center px-1 text-xs font-bold text-accent-800 hover:text-accent-700 disabled:text-neutral-600 disabled:hover:text-neutral-600"
          >
            {filterCount ? `Clear ${filterCount} filter${filterCount === 1 ? '' : 's'}` : 'No filters yet'}
          </button>
        </div>

        {options && options.cuisines.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {options.cuisines.map((c) => (
              <button key={c.name} type="button" aria-pressed={cuisines.includes(c.name)} onClick={() => toggleCuisine(c.name)} className={chipClass(cuisines.includes(c.name))}>
                {c.name}
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap gap-1.5">
          {PICK_SLOTS.map((slot) => (
            <button key={slot} type="button" aria-pressed={slots.includes(slot)} onClick={() => toggleSlot(slot)} className={chipClass(slots.includes(slot))}>
              {SLOT_CHIP_LABELS[slot]}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="pr-0.5 text-[10.5px] font-extrabold tracking-[0.08em] text-neutral-600">TIME</span>
          {TIME_CHIPS.map((t) => (
            <button key={t.label} type="button" aria-pressed={maxCookTime === t.value} onClick={() => pickTime(t.value)} className={chipClass(maxCookTime === t.value)}>
              {t.label}
            </button>
          ))}
        </div>

        <button type="button" onClick={() => setShowMore((s) => !s)} className="inline-flex min-h-11 items-center self-start text-xs font-bold text-accent-800 hover:text-accent-700">
          {showMore ? 'Fewer options' : 'More options'}
        </button>

        {showMore && (
          <div className="flex flex-col gap-4 border-t border-neutral-300 pt-3">
            <IngredientMultiSelect label="Use up" hint="Leftovers you'd like to cook through" selected={useUp} onChange={setUseUp} />
            <IngredientMultiSelect label="On special this week" selected={onSpecial} onChange={setOnSpecial} />
            <IngredientMultiSelect label="Avoid this week" selected={avoid} onChange={setAvoid} />
            {options && options.equipment.length > 0 && (
              <div className="flex flex-col gap-2">
                <span className="text-[10.5px] font-extrabold tracking-[0.1em] text-neutral-600">COOKING ON</span>
                <div className="flex flex-wrap gap-1.5">
                  {options.equipment.map((e) => (
                    <button
                      key={e.name}
                      type="button"
                      aria-pressed={equipment.includes(e.name)}
                      onClick={() => setEquipment((prev) => (prev.includes(e.name) ? prev.filter((x) => x !== e.name) : [...prev, e.name]))}
                      className={chipClass(equipment.includes(e.name))}
                    >
                      {e.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={() => run({ locked: [], seed: Math.floor(Math.random() * 1_000_000) })}
              disabled={busy}
              className="inline-flex min-h-11 items-center self-start rounded-full bg-neutral-200 px-4 text-[12.5px] font-bold text-neutral-900 hover:bg-neutral-300 disabled:opacity-50"
            >
              {busy ? 'Thinking…' : 'Apply these'}
            </button>
          </div>
        )}
      </section>

      {/* Reroll-all moved out of the header and onto its own row, beside a
          grid/list toggle. In the header it was a cramped pill competing
          with the title for width; here it's a real target, and pairing it
          with the view switch puts the two "change how I'm looking at
          this" controls together rather than at opposite ends of the
          screen. The list view is for when you already know these dishes
          and want to scan six titles rather than study six tiles. */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={rerollAll}
          disabled={busy}
          className={`flex min-h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-neutral-200 px-3.5 text-[13px] font-bold text-neutral-900 hover:bg-neutral-300 disabled:opacity-50 ${FOCUS_RING}`}
        >
          {/* Keyed on the spin counter so the animation replays on every
              press — a CSS animation only runs once per element mount
              otherwise, so the second tap would look like nothing happened. */}
          <span key={spin} className="blend-spin flex">
            <IconRefresh size={16} strokeWidth={2.9} />
          </span>
          Reroll all
        </button>
        <button
          type="button"
          onClick={() => setBoardView(boardView === 'grid' ? 'list' : 'grid')}
          aria-label={boardView === 'grid' ? 'Switch to list view' : 'Switch to grid view'}
          className={`flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-neutral-0 text-neutral-700 shadow-sm shadow-neutral-900/8 hover:bg-neutral-50 ${FOCUS_RING}`}
        >
          {boardView === 'grid' ? <IconRows size={18} /> : <IconGrid size={18} />}
        </button>
      </div>

      <div className="flex items-center justify-between gap-2 px-1">
        <span className="text-xs font-bold text-neutral-700">{busy ? 'Thinking…' : `${cards.length} on the board`}</span>
        <span className="text-xs font-bold text-sage-800">{added.length} added</span>
      </div>

      {result && result.shortfalls.length > 0 && (
        <p className="rounded-[22px] bg-accent-100 px-4 py-3 text-xs font-semibold text-accent-900">
          {result.shortfalls
            .map((s) => `Only found ${s.filled} of ${s.requested} ${SLOT_LABELS[s.slot].toLowerCase()} that fit`)
            .join(' · ')}{' '}
          — try loosening a filter.
        </p>
      )}

      {cards.length > 0 && boardView === 'grid' && (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {cards.map((card) => (
            <SuggestionCard
              key={card.recipeId}
              card={card}
              added={added.includes(card.recipeId)}
              busy={busy}
              onAdd={() => addCard(card)}
              onReroll={() => reroll(card)}
            />
          ))}
        </div>
      )}

      {cards.length > 0 && boardView === 'list' && (
        <ul className="flex flex-col gap-2">
          {cards.map((card) => (
            <SuggestionRow
              key={card.recipeId}
              card={card}
              added={added.includes(card.recipeId)}
              busy={busy}
              onAdd={() => addCard(card)}
              onReroll={() => reroll(card)}
            />
          ))}
        </ul>
      )}

      {result !== null && cards.length === 0 && !busy && (
        <div className="rounded-[26px] bg-neutral-0 px-4 py-6 shadow-sm shadow-neutral-900/8">
          <p className="text-[19px]">Nothing matches all of that.</p>
          <p className="mt-1.5 text-[13px] font-semibold text-neutral-700">
            Loosen a filter — or clear them above and let the whole library have a go.
          </p>
        </div>
      )}

      {result && result.breakfasts.length > 0 && (
        <section className="flex flex-col gap-2 rounded-[26px] bg-neutral-0 p-4 shadow-sm shadow-neutral-900/8">
          <h2 className="text-[18px]">Breakfasts</h2>
          {/* §6.4.1: breakfasts are deliberately never asked about — they
              fill themselves in from the standing rotation. */}
          <p className="text-[12.5px] font-semibold text-neutral-600">From your standing rotation.</p>
          <ul className="flex flex-wrap gap-1.5">
            {result.breakfasts.map((b) => (
              <li key={b.recipeId} className="rounded-full bg-neutral-50 px-3.5 py-2 text-[12.5px] font-semibold text-neutral-700">
                {b.title}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* §6.4.1's nudge — one card, never a list, dismissible in one tap. */}
      {result?.nudge && !nudgeDismissed && (
        <section className="flex flex-col gap-2 rounded-[26px] bg-sage-100 p-4">
          <p className="text-[10.5px] font-extrabold tracking-[0.1em] text-sage-900">SOMETHING NEW FOR BREAKFAST?</p>
          <p className="text-[15px] font-bold">{result.nudge.title}</p>
          <p className="text-[12.5px] font-semibold text-neutral-700">You've never made this one.</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setAcceptedNudge((a) => !a)}
              aria-pressed={acceptedNudge}
              className={`inline-flex min-h-11 items-center rounded-full px-3.5 text-xs font-bold ${acceptedNudge ? 'bg-sage-700 text-white hover:bg-sage-800' : 'bg-neutral-0 text-sage-800 hover:bg-sage-50'}`}
            >
              {acceptedNudge ? 'Added' : 'Add it'}
            </button>
            <button type="button" onClick={dismissNudge} className="inline-flex min-h-11 items-center rounded-full px-3.5 text-xs font-bold text-neutral-700 hover:bg-neutral-100">
              Not this time
            </button>
          </div>
        </section>
      )}

      <button
        type="button"
        onClick={finish}
        className={`font-display flex items-center justify-center gap-2.5 rounded-full bg-sage-700 px-4 py-4 text-[16px] text-white hover:bg-sage-800 ${FOCUS_RING}`}
      >
        Done — {added.length} added
        <IconCheck size={19} />
      </button>

      <Toast message={message} />
    </div>
  )
}
