import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  fetchPickOptions,
  fetchPlan,
  imageUrl,
  OfflineError,
  requestPick,
  submitOp,
  UnauthorizedError,
  type Plan as PlanApiType,
  type PlanEntry,
  type PickCard,
  type PickOptions,
  type PickRequest,
  type PickResult,
  type PickSlot,
  type RecipeSummary,
  type RequiredComponent,
  type Slot,
} from '../lib/api'
import { getCachedPlan, subscribeCacheChanged } from '../lib/offline/cache'
import { PICK_SESSION_STORAGE_KEY } from '../lib/pickSession'
import { SLOT_LABELS, SLOT_ORDER, SLOT_SECTION_LABELS } from '../lib/slots'
import { PickFilterTiles } from '../components/PickFilterTiles'
import { PoolBucketList } from '../components/PoolBucketList'
import { QuickAddSearch } from '../components/QuickAdd'
import { RecipePickerSheet } from '../components/RecipePickerSheet'
import { IconArrowLeft, IconCheck, IconGrid, IconPlus, IconRefresh, IconRows } from '../components/BlendIcons'
import { RecipeBlob, RecipeTile } from '../components/RecipePlaceholderArt'
import { Toast, useToast } from '../components/Toast'
import { canGoBack, Link, navigate } from '../router'

/**
 * §6.4 guided pick — "the flow Notion structurally could not offer" —
 * rebuilt for Blend (2026-08-18), then reordered again in session 9
 * (2026-09-10) on direct user request.
 *
 * THE SHAPE CHANGED TWICE, and both times are worth keeping straight. The
 * ORIGINAL screen was a form you filled in (three steppers, cuisine chips,
 * an effort-mix checkbox, a "More options" disclosure) and then submitted,
 * to get a shortlist you accepted wholesale. THE BLEND rewrite made it a
 * single BOARD: a filter card at the top, then six suggestion cards
 * rerolled one at a time or all at once, added to the pool as you decided
 * on each one — per-meal and reversible at every step, instead of one
 * all-or-nothing "Add 7 to this week" at the end.
 *
 * THIS SESSION'S CHANGE is the page's own order, following the user's own
 * framing of how the decision actually happens: Search (for a specific
 * recipe you already know you want) · Current plan (what's already in,
 * updating live) · Narrow it down (the filters) · then one section per
 * meal type — Dinners, Lunches, Breakfasts, Snacks & Extras, Batch prep —
 * each with its own suggestions and its own reroll, instead of one shared
 * six-card board. Batch prep stays as a final section even though the
 * user's own list didn't name it: it's a real slot with real content
 * (§6.4's input 3), and dropping it silently would be a capability
 * regression dressed up as a reorg.
 *
 * WHAT THAT PRESERVES, from both earlier passes. The server contract is
 * untouched — reroll is still "another call with a new seed and the
 * rerolled-away cards in `exclude`," lock is still "another call with that
 * card in `locked`," and the pick endpoint is still a read with no writes
 * (routes/pick.ts's own header). The hard dietary filter still runs before
 * any scoring. `plan.add_entry` still fires per card as you add it. THE
 * FILTER TILES still map to real inputs, not decoration — see
 * `PickFilterTiles.tsx`'s own header for exactly how each of the six maps.
 *
 * WHAT'S NEW THIS SESSION, beyond the reorder:
 *   - "Search" is `RecipePickerSheet` revived as an inline, always-on
 *     section (it had no call site since the Blend redesign — see that
 *     file's own header). Each result infers its own slot; there is no
 *     shared "which slot is this sheet for" concept anymore.
 *   - "Current plan" is `PoolBucketList`, the same component Home uses,
 *     fed by a plan this screen now genuinely fetches (it never did
 *     before — see the `addedEntries` comment below for the one wrinkle).
 *   - Every slot gets a real section, including `breakfast` and `snack`
 *     for the first time — session 9's server spine
 *     (`PickRequest.breakfasts`/`.snacks`) is what makes that possible.
 *     Breakfast's rotation pills and §6.4.1's one-card nudge live inside
 *     the Breakfasts section now rather than as separate blocks below the
 *     board. Snacks & Extras mixes two different kinds of tappable row —
 *     see `addSnack`'s comment for why they fire different ops.
 *   - The "NARROW IT DOWN" card's chip rows (which had grown tall enough
 *     to fill the whole screen) became six tiles. Equipment ("cooking on
 *     the Blackstone?", §6.4 input 6) has no tile in the user's named set
 *     and its UI was cut along with the "More options" disclosure it used
 *     to live in — the request field still exists and is simply no longer
 *     populated from this screen. Flagged in the session report as a real
 *     scope reduction, not an oversight.
 *
 * Online-only, and honest about it: the recommender ranks against the
 * whole library, which §8.4 explicitly excludes from the offline cache.
 */

/** Default suggestion count per section when nothing narrows it further.
 * Roughly proportional to how often each slot actually gets planned —
 * dinners get the most room, batch prep and breakfast (which already has
 * its own rotation) the least. */
const SECTION_COUNTS: Record<PickSlot, number> = {
  dinner: 6,
  lunch: 4,
  breakfast: 3,
  snack: 4,
  batch_prep: 2,
}

/**
 * How the board GROUPS its five slots into sections (2026-09-14).
 *
 * The slots themselves are unchanged — the request still asks for lunches
 * and breakfasts separately, the response still labels each card with its
 * own slot, and `plan.add_entry` still writes the real slot, so a
 * breakfast is still a breakfast in the pool. This is purely how the board
 * is drawn.
 *
 * Why: five sections meant five headings to scroll past for what is really
 * one question ("what are we eating this week?") plus two footnotes.
 * Merging lunch/breakfast/snack into "Other Meals" also makes the planner
 * agree with `PoolBucketList`'s Dinners / Other Meals / Batch Prep, which
 * is what Home and this screen's own "Current plan" already show — so the
 * board and the pool it feeds finally read the same way.
 *
 * Batch prep stays its own section deliberately: it answers a different
 * question ("what do I need to make ahead?"), and it carries the
 * required-component list, which nothing else does.
 */
const RECOMMENDATION_SLOTS: readonly PickSlot[] = ['dinner', 'lunch', 'breakfast', 'snack']

const REASON_LABELS: Record<string, string> = {
  cuisine: 'Cuisine you picked',
  useUp: 'Uses what you have',
  staleness: "Haven't made it lately",
  componentInStock: 'Component already made',
  equipment: 'Equipment you picked',
}

const EFFORT_LABELS: Record<string, string> = { low: 'Quick', medium: 'Medium', project: 'Project' }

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
// key to bump rather than several to individually invalidate. Bumped to v3
// this session: `equipment`/`showMore` are gone (no more UI for either),
// and `addedEntries`/`addedSnackIds` are new — a stale v1/v2 blob restoring
// into this screen would be missing fields `loadPersistedPickSession`'s
// spread-over-defaults already handles gracefully.
// The key itself lives in lib/pickSession.ts, which Home also reads to
// offer the way back into an in-progress board. Bumped to v4 there
// (2026-09-14) when `addedSnackIds` left this shape along with the
// pantry-snack list, which moved out of the planner entirely — a bag of
// Takis is a grocery item, and the inline "Anything else for the list?"
// search at the bottom of this screen is where it belongs now.

const MEAL_TYPE_SLOTS: Record<string, readonly PickSlot[]> = {
  Breakfast: ['breakfast'],
  'Sandwich/Wrap': ['dinner', 'lunch'],
  'Pasta/Noodle': ['dinner', 'lunch'],
  Soup: ['dinner', 'lunch'],
  Salad: ['dinner', 'lunch'],
  Bowl: ['dinner', 'lunch'],
  Pizza: ['dinner', 'lunch'],
  Main: ['dinner', 'lunch'],
  Snack: ['snack'],
  Dessert: ['snack'],
  Side: ['snack'],
}

type PersistedPickSession = {
  cuisines: string[]
  mealTypes: string[]
  slots: PickSlot[]
  maxCookTime: number | null
  useUp: number[]
  onSpecial: number[]
  avoid: number[]
  result: PickResult | null
  excluded: number[]
  added: number[]
  /** Synthetic `PlanEntry`s for cards/search results/nudge adds this
   * session, overlaid onto the fetched plan in "Current plan" — see the
   * comment above `mergedPlanEntries` for why this exists instead of
   * widening the offline optimistic patch. */
  addedEntries: PlanEntry[]
  acceptedNudge: boolean
  nudgeDismissed: boolean
}

const DEFAULT_PICK_SESSION: PersistedPickSession = {
  cuisines: [],
  mealTypes: [],
  slots: [],
  maxCookTime: null,
  useUp: [],
  onSpecial: [],
  avoid: [],
  result: null,
  excluded: [],
  added: [],
  addedEntries: [],
  acceptedNudge: false,
  nudgeDismissed: false,
}

// `options`, `plan`, `snacks`, `busy`, `error`, and `offline` are
// deliberately NOT part of this shape: all four are reference/server data
// that should just be refetched (a stale cuisine list, or worse a stale
// plan, would be worse than a refetch), and a restored session must never
// come back stuck "Thinking…" or showing a stale error.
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

/** Builds a throwaway `PlanEntry` for a card/recipe/nudge just added this
 * session, so it can be overlaid onto "Current plan" before the server
 * round-trip lands. Negative, recipe-derived id — never collides with a
 * real (positive) server id, and is stable enough for a React key even if
 * the same recipe somehow gets built twice. */
function syntheticEntry(args: {
  recipeId: number
  slug: string
  title: string
  heroImageKey: string | null
  mealType: string | null
  cuisine: string | null
  cookTimeMinutes: number | null
  slot: PickSlot
}): PlanEntry {
  return {
    id: -args.recipeId - 1,
    recipeId: args.recipeId,
    recipeSlug: args.slug,
    recipeTitle: args.title,
    heroImageKey: args.heroImageKey,
    mealType: args.mealType,
    cuisine: args.cuisine,
    cookTimeMinutes: args.cookTimeMinutes,
    isComponent: false,
    assignedDate: null,
    slot: args.slot,
    status: 'planned',
    autoAdded: false,
    warnings: [],
  }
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
  const meta = [SLOT_LABELS[card.slot], EFFORT_LABELS[card.effort], card.cookTimeMinutes ? `${card.cookTimeMinutes} min` : null]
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
            className={`group absolute top-0 right-0 flex h-11 w-11 items-center justify-center disabled:opacity-50 ${FOCUS_RING}`}
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-neutral-0/90 text-neutral-700 group-hover:bg-neutral-0">
              <IconRefresh size={16} strokeWidth={2.9} />
            </span>
          </button>
        </RecipeTile>
      </Link>
      <div className="flex flex-1 flex-col gap-1.5 px-3 pt-2.5 pb-3">
        {/* `flex items-center min-h-11` for the tap floor: a title short
            enough to fit one line measured 35px. The card's own "Add to
            plan" button is the primary action, but this link is how you
            get to the recipe to decide, so it has to be hittable. */}
        <Link to={`/recipes/${card.slug}`} className="flex min-h-11 items-center text-[13.5px] leading-[1.28] font-bold text-pretty">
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
  const meta = [card.cuisine, SLOT_LABELS[card.slot], card.cookTimeMinutes ? `${card.cookTimeMinutes} min` : null]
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

/**
 * What the meals already in the pool require and that isn't in stock.
 *
 * WHY IT SITS IN BATCH PREP. Asked for directly: "if I selected Blackstone
 * Souvlaki Plate, I want to see the shawarma marinated chicken in that
 * section. This helps me decide if I want to batch prep something else, or
 * if I'm happy just batch prepping the item I plan on eating that week."
 * Before this, the only place a required component surfaced during
 * planning was AddToPlanSheet's one-shot prompt at the moment of adding
 * the meal — answer "not now" and it never came back.
 *
 * An already-planned component stays ON the list rather than being
 * filtered out, marked as planned. That state is the answer to the
 * question being asked: seeing that the week's one requirement is already
 * covered is what tells you there is nothing else to prep.
 *
 * The add fires the same `plan.add_entry` with `slot: 'batch_prep'` and
 * `autoAdded: true` that AddToPlanSheet's prompt does — deliberately no
 * new write path, same as the rest of guided pick (routes/pick.ts's
 * header).
 */
function NeededComponents({
  items,
  added,
  busy,
  onAdd,
}: {
  items: RequiredComponent[]
  added: number[]
  busy: boolean
  onAdd: (component: RequiredComponent) => void
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="px-1 text-[10.5px] font-extrabold tracking-[0.08em] text-accent-800">NEEDED FOR WHAT YOU'VE PLANNED</p>
      <ul className="flex flex-col gap-2">
        {items.map((c) => {
          const isPlanned = c.alreadyPlanned || added.includes(c.recipeId)
          const meals = c.forMeals.join(', ')
          return (
            <li key={c.recipeId} className="flex items-center gap-3 rounded-[22px] bg-accent-50 py-2 pr-2 pl-3">
              {/* The whole two-line block is the link, with vertical
                  padding taking it to the 44px tap floor. A link around
                  the title alone measured 18px tall in blend-preview —
                  which is the kind of thing that harness exists to catch
                  and the test suite cannot see. */}
              <Link to={`/recipes/${c.slug}`} className="flex min-h-11 min-w-0 flex-1 flex-col justify-center gap-0.5 py-1">
                <span className="font-display truncate text-[14px] leading-[1.3] font-semibold">{c.title}</span>
                <span className="truncate text-[11px] font-semibold text-neutral-600">
                  {meals === '' ? 'Needed this week' : `for ${meals}`}
                </span>
              </Link>
              <button
                type="button"
                onClick={() => onAdd(c)}
                disabled={busy || isPlanned}
                aria-label={isPlanned ? `${c.title} is already in batch prep` : `Add ${c.title} to batch prep`}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white disabled:opacity-70 ${
                  isPlanned ? 'bg-sage-700' : 'bg-accent-700 hover:bg-accent-800'
                } ${FOCUS_RING}`}
              >
                {isPlanned ? <IconCheck size={18} strokeWidth={3.2} /> : <IconPlus size={18} strokeWidth={3.2} />}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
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
  const [spin, setSpin] = useState(0)
  // Not persisted alongside the rest of the session: which way you were
  // looking at the suggestions is a glance-level preference, and restoring
  // it two days later would be noise rather than continuity.
  const [boardView, setBoardView] = useState<'grid' | 'list'>('grid')

  const [cuisines, setCuisines] = useState<string[]>(initialSession.cuisines)
  const [mealTypes, setMealTypes] = useState<string[]>(initialSession.mealTypes)
  const [slots, setSlots] = useState<PickSlot[]>(initialSession.slots)
  const [maxCookTime, setMaxCookTime] = useState<number | null>(initialSession.maxCookTime)
  const [useUp, setUseUp] = useState<number[]>(initialSession.useUp)
  const [onSpecial, setOnSpecial] = useState<number[]>(initialSession.onSpecial)
  const [avoid, setAvoid] = useState<number[]>(initialSession.avoid)

  // Rerolled-away recipe ids, so a reroll never hands back what was just
  // rejected — and the ids already added to the pool this session, which
  // is both the "In the pool" badge on a card AND (via `alreadyPlanned`
  // server-side, once the plan refetches) a belt-and-braces guard against
  // offering the same meal twice.
  const [excluded, setExcluded] = useState<number[]>(initialSession.excluded)
  const [added, setAdded] = useState<number[]>(initialSession.added)
  const [addedEntries, setAddedEntries] = useState<PlanEntry[]>(initialSession.addedEntries)


  const [acceptedNudge, setAcceptedNudge] = useState(initialSession.acceptedNudge)
  const [nudgeDismissed, setNudgeDismissed] = useState(initialSession.nudgeDismissed)
  const { message, flash } = useToast()

  // "Current plan" — this screen never fetched the plan before this
  // session; it only tracked `added` recipe ids. `plan.add_entry` is
  // deliberately NOT applied optimistically offline (offline/optimistic.ts:
  // it needs recipe display data that isn't available offline), so a
  // just-added meal won't appear in the FETCHED plan until the write
  // round-trips. Pick is online-only anyway, so rather than widen the
  // optimistic patch for one screen, `addedEntries` overlays synthetic
  // entries on top of whatever `fetchPlan` last returned — deduped by
  // recipeId once the real fetch catches up.
  const [plan, setPlan] = useState<PlanApiType | undefined>(undefined)


  const mergedPlanEntries = useMemo(() => {
    const known = new Set((plan?.entries ?? []).map((e) => e.recipeId))
    const overlay = addedEntries.filter((e) => !known.has(e.recipeId))
    return [...(plan?.entries ?? []), ...overlay]
  }, [plan, addedEntries])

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
        mealTypes,
        slots,
        maxCookTime,
        useUp,
        onSpecial,
        avoid,
        result,
        excluded,
        added,
        addedEntries,
        acceptedNudge,
        nudgeDismissed,
      }
      sessionStorage.setItem(PICK_SESSION_STORAGE_KEY, JSON.stringify(session))
    } catch {
      // Best-effort — a quota/private-mode failure shouldn't surface as a
      // broken screen; losing persistence for this session is a minor
      // regression, not a crash.
    }
  }, [cuisines, mealTypes, slots, maxCookTime, useUp, onSpecial, avoid, result, excluded, added, addedEntries, acceptedNudge, nudgeDismissed])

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

  useEffect(() => {
    fetchPlan()
      .then(setPlan)
      .catch(() => {
        // Non-fatal for this screen — "Current plan" just stays overlay-only
        // until a fetch succeeds. The offline banner below is driven by
        // fetchPickOptions/requestPick, not this call.
      })
    return subscribeCacheChanged(async (key) => {
      if (key !== 'plan') return
      const cached = await getCachedPlan()
      if (cached) setPlan(cached)
    })
  }, [])

  /**
   * Turns the meal-type tile's selection into the five slot counts the API
   * takes. No slots selected and no dish styles selected → every section gets
   * its default count. Dish styles selected with no explicit slot → auto-scope
   * to compatible slots (e.g. choosing `Soup` requests Dinner + Lunch, never
   * producing bogus Breakfast/Snack shortfalls).
   */
  const slotCounts = useCallback((selectedSlots: PickSlot[], selectedMealTypes: string[] = mealTypes) => {
    let active: PickSlot[]
    if (selectedSlots.length > 0) {
      active = selectedSlots
    } else if (selectedMealTypes.length > 0) {
      const compatible = new Set<PickSlot>()
      for (const mt of selectedMealTypes) {
        const mapped = MEAL_TYPE_SLOTS[mt]
        if (mapped) {
          for (const s of mapped) compatible.add(s)
        }
      }
      active = compatible.size > 0 ? SLOT_ORDER.filter((s) => compatible.has(s)) : SLOT_ORDER
    } else {
      active = SLOT_ORDER
    }
    const counts: Record<PickSlot, number> = { dinner: 0, lunch: 0, breakfast: 0, snack: 0, batch_prep: 0 }
    for (const slot of active) counts[slot] = SECTION_COUNTS[slot]
    return {
      dinners: counts.dinner,
      lunches: counts.lunch,
      breakfasts: counts.breakfast,
      snacks: counts.snack,
      batchPrep: counts.batch_prep,
    }
  }, [mealTypes])

  function requestedCountFor(slot: PickSlot): number {
    const counts = slotCounts(slots, mealTypes)
    if (slot === 'dinner') return counts.dinners
    if (slot === 'lunch') return counts.lunches
    if (slot === 'breakfast') return counts.breakfasts
    if (slot === 'snack') return counts.snacks
    return counts.batchPrep
  }

  const run = useCallback(
    async (overrides: Partial<PickRequest> = {}, nextSlots: PickSlot[] = slots, nextMealTypes: string[] = mealTypes) => {
      setBusy(true)
      setError(null)
      const request: PickRequest = {
        ...slotCounts(nextSlots, nextMealTypes),
        cuisines,
        mealTypes: nextMealTypes,
        maxCookTime,
        effortMix: null,
        useUp,
        onSpecial,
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
        else setError('Could not build suggestions. Try again.')
      } finally {
        setBusy(false)
      }
    },
    [slots, mealTypes, slotCounts, cuisines, maxCookTime, useUp, onSpecial, avoid, excluded, onUnauthorized],
  )

  // The suggestions are the screen — there's nothing to look at until they
  // exist, so they build on arrival rather than waiting behind a "Show me
  // options" button. Only on a genuinely fresh visit: a restored session
  // already has its result, and refetching would shuffle it under the user.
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
   * A single card's reroll pins every OTHER card currently on screen —
   * across every section, not just the one the card lives in — and
   * excludes only the rejected one. That pin list is call-time only and is
   * deliberately not stored: in the screen this replaced (pre-Blend),
   * merging the pin list into the state that drove a "Kept" badge made
   * every card the user never touched light up as kept after a single
   * swap. Blend has no keep concept at all — a card is either in the pool
   * or it isn't — so that class of bug is structurally impossible here.
   */
  async function reroll(card: PickCard) {
    if (result === null) return
    const pinned = result.cards.filter((c) => c.recipeId !== card.recipeId).map((c) => ({ slot: c.slot, recipeId: c.recipeId }))
    const nextExcluded = [...excluded, card.recipeId]
    setExcluded(nextExcluded)
    await run({ locked: pinned, exclude: nextExcluded, seed: Math.floor(Math.random() * 1_000_000) })
  }

  /** A section's own reroll: pins every card OUTSIDE that slot, excludes
   * every card currently IN it, so only that section's suggestions change. */
  async function rerollSection(slots: readonly PickSlot[]) {
    if (result === null) return
    const inSection = result.cards.filter((c) => slots.includes(c.slot))
    const pinned = result.cards.filter((c) => !slots.includes(c.slot)).map((c) => ({ slot: c.slot, recipeId: c.recipeId }))
    const nextExcluded = [...excluded, ...inSection.map((c) => c.recipeId)]
    setExcluded(nextExcluded)
    await run({ locked: pinned, exclude: nextExcluded, seed: Math.floor(Math.random() * 1_000_000) })
  }

  async function rerollAll() {
    setSpin((s) => s + 1)
    await run({ locked: [], seed: Math.floor(Math.random() * 1_000_000) })
    flash('Fresh suggestions')
  }

  /**
   * §6.4's "meals land in the week's pool, unassigned" — one card at a
   * time. Written through the existing `plan.add_entry` op; guided pick
   * still adds no new write path (routes/pick.ts's header).
   */
  async function addCard(card: PickCard) {
    setBusy(true)
    const ok = await submitOp('plan.add_entry', { recipeId: card.recipeId, slot: card.slot, assignedDate: null })
    setBusy(false)
    if (ok) {
      setAdded((prev) => [...prev, card.recipeId])
      setAddedEntries((prev) => [
        ...prev,
        syntheticEntry({
          recipeId: card.recipeId,
          slug: card.slug,
          title: card.title,
          heroImageKey: card.heroImageKey,
          mealType: card.mealType,
          cuisine: card.cuisine,
          cookTimeMinutes: card.cookTimeMinutes,
          slot: card.slot,
        }),
      ])
      flash(`Added ${card.title} to ${SLOT_SECTION_LABELS[card.slot]}`)
    }
  }

  /** Callback for the inline Search section — a recipe found by typing its
   * name, rather than surfaced by the recommender, still lands in "Current
   * plan" the same way a suggestion card does. */
  function handleSearchAdded(recipe: RecipeSummary, slot: Slot) {
    setAdded((prev) => [...prev, recipe.id])
    setAddedEntries((prev) => [
      ...prev,
      syntheticEntry({
        recipeId: recipe.id,
        slug: recipe.slug,
        title: recipe.title,
        heroImageKey: recipe.heroImageKey,
        mealType: recipe.mealType,
        cuisine: recipe.cuisine,
        cookTimeMinutes: recipe.cookTimeMinutes,
        slot,
      }),
    ])
    flash(`Added ${recipe.title} to ${SLOT_SECTION_LABELS[slot]}`)
  }

  /**
   * Adds a required component to batch prep — the same `plan.add_entry`
   * with `slot: 'batch_prep'` and `autoAdded: true` that AddToPlanSheet's
   * one-shot prompt fires (ops.ts:111 documents why accepting that prompt
   * deliberately has no op of its own).
   */
  async function addComponent(component: RequiredComponent) {
    setBusy(true)
    const ok = await submitOp('plan.add_entry', {
      recipeId: component.recipeId,
      slot: 'batch_prep',
      assignedDate: null,
      autoAdded: true,
    })
    setBusy(false)
    if (ok) {
      setAdded((prev) => [...prev, component.recipeId])
      setAddedEntries((prev) => [
        ...prev,
        syntheticEntry({
          recipeId: component.recipeId,
          slug: component.slug,
          title: component.title,
          heroImageKey: component.heroImageKey,
          mealType: null,
          cuisine: null,
          cookTimeMinutes: null,
          slot: 'batch_prep',
        }),
      ])
      flash(`Added ${component.title} to batch prep`)
    }
  }

  /**
   * Leaves the board WITHOUT clearing the session — the opposite of
   * `finish()`. Prefers real in-app history so arriving here from Plan's
   * "Add more" lands back on the pool rather than skipping past it to
   * Home; falls back to Home for a cold launch straight into /pick (the
   * + menu's own navigation counts as history, so that path goes back to
   * wherever the menu was opened from).
   *
   * The in-progress board survives in sessionStorage either way, and
   * Home's "Back to planning" row is what makes that recoverable.
   */
  function goBack() {
    if (canGoBack()) window.history.back()
    else navigate('/home')
  }

  async function finish() {
    if (result?.nudge && acceptedNudge) {
      await submitOp('plan.add_entry', { recipeId: result.nudge.recipeId, slot: 'breakfast', assignedDate: null })
      await submitOp('breakfast.resolve_suggestion', { recipeId: result.nudge.recipeId, outcome: 'accepted' })
    }
    // Those meals are in the pool now — restoring this session on a later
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
    void run({ ...slotCounts(next, mealTypes), locked: [], seed: Math.floor(Math.random() * 1_000_000) }, next, mealTypes)
  }

  function toggleMealType(name: string) {
    const next = mealTypes.includes(name) ? mealTypes.filter((m) => m !== name) : [...mealTypes, name]
    setMealTypes(next)
    void run({ mealTypes: next, ...slotCounts(slots, next), locked: [], seed: Math.floor(Math.random() * 1_000_000) }, slots, next)
  }

  function pickTime(value: number | null) {
    setMaxCookTime(value)
    void run({ maxCookTime: value, locked: [], seed: Math.floor(Math.random() * 1_000_000) })
  }

  function applyIngredientFilters() {
    void run({ locked: [], seed: Math.floor(Math.random() * 1_000_000) })
  }

  function clearFilters() {
    setCuisines([])
    setMealTypes([])
    setSlots([])
    setMaxCookTime(null)
    setUseUp([])
    setOnSpecial([])
    setAvoid([])
    void run(
      { cuisines: [], mealTypes: [], maxCookTime: null, useUp: [], onSpecial: [], avoid: [], ...slotCounts([], []), locked: [], seed: Math.floor(Math.random() * 1_000_000) },
      [],
      [],
    )
  }

  const activeRecommendationSlots = useMemo(() => {
    if (slots.length === 0) return RECOMMENDATION_SLOTS
    return RECOMMENDATION_SLOTS.filter((s) => slots.includes(s))
  }, [slots])

  const recommendationCards = useMemo(() => {
    return (result?.cards ?? []).filter((c) => activeRecommendationSlots.includes(c.slot))
  }, [result?.cards, activeRecommendationSlots])

  const requestedRecommendationCount = useMemo(() => {
    return activeRecommendationSlots.reduce((n, s) => n + requestedCountFor(s), 0)
  }, [activeRecommendationSlots, slots])

  const recommendationShortfalls = useMemo(() => {
    return (result?.shortfalls ?? []).filter((s) => activeRecommendationSlots.includes(s.slot))
  }, [result?.shortfalls, activeRecommendationSlots])

  const batchCards = useMemo(() => {
    return (result?.cards ?? []).filter((c) => c.slot === 'batch_prep')
  }, [result?.cards])

  const batchShortfalls = useMemo(() => {
    return (result?.shortfalls ?? []).filter((s) => s.slot === 'batch_prep')
  }, [result?.shortfalls])

  if (offline) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 pt-10 pb-28 text-center sm:px-6 lg:max-w-4xl lg:pt-8 lg:pb-10">
        <p className="text-sm font-semibold text-neutral-700">Choosing meals needs a connection — it looks across your whole library.</p>
        <p className="mt-2 text-sm font-semibold text-neutral-600">Your pool and grocery list still work offline.</p>
      </div>
    )
  }

  const filterCount = cuisines.length + mealTypes.length + slots.length + (maxCookTime !== null ? 1 : 0) + useUp.length + onSpecial.length + avoid.length
  const totalAdded = added.length

  /**
   * Components the pool already requires. Merged with anything added this
   * session so a just-added one flips to "planned" without waiting for the
   * plan refetch, same reason `addedEntries` exists.
   */
  const neededComponents = plan?.requiredComponents ?? []

  const carriesBreakfast = activeRecommendationSlots.includes('breakfast')
  const hasRotation = carriesBreakfast && (result?.breakfasts.length ?? 0) > 0
  const hasNudge = carriesBreakfast && result?.nudge != null && !nudgeDismissed

  const requestedBatchPrepCount = requestedCountFor('batch_prep')
  const hasNeededComponents = neededComponents.length > 0

  function renderSuggestionsSection() {
    if (requestedRecommendationCount === 0 && recommendationCards.length === 0 && !hasRotation && !hasNudge) {
      return null
    }

    return (
      <section className="flex flex-col gap-2.5 rounded-[26px] bg-neutral-0 p-3 shadow-sm shadow-neutral-900/8">
        <div className="flex items-center justify-between gap-2 px-1">
          <h2 className="text-[19px]">Suggestions</h2>
          {requestedRecommendationCount > 0 && (
            <button
              type="button"
              onClick={() => rerollSection(activeRecommendationSlots)}
              disabled={busy}
              aria-label="Reroll suggestions"
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-neutral-50 text-neutral-700 hover:bg-neutral-100 disabled:opacity-50 ${FOCUS_RING}`}
            >
              <IconRefresh size={16} strokeWidth={2.9} />
            </button>
          )}
        </div>

        {carriesBreakfast && hasRotation && (
          <div className="flex flex-col gap-1.5">
            <p className="text-[12.5px] font-semibold text-neutral-600">From your standing rotation.</p>
            <ul className="flex flex-wrap gap-1.5">
              {result!.breakfasts.map((b) => (
                <li key={b.recipeId} className="rounded-full bg-neutral-50 px-3.5 py-2 text-[12.5px] font-semibold text-neutral-700">
                  {b.title}
                </li>
              ))}
            </ul>
          </div>
        )}

        {carriesBreakfast && hasNudge && (
          <div className="flex flex-col gap-2 rounded-[22px] bg-sage-100 p-3">
            <p className="text-[10.5px] font-extrabold tracking-[0.1em] text-sage-900">SOMETHING NEW FOR BREAKFAST?</p>
            <p className="text-[15px] font-bold">{result!.nudge!.title}</p>
            <p className="text-[12.5px] font-semibold text-neutral-700">You've never made this one.</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setAcceptedNudge((a) => !a)}
                aria-pressed={acceptedNudge}
                className={`inline-flex min-h-11 items-center rounded-full px-3.5 text-xs font-bold ${
                  acceptedNudge ? 'bg-sage-700 text-white hover:bg-sage-800' : 'bg-neutral-0 text-sage-800 hover:bg-sage-50'
                }`}
              >
                {acceptedNudge ? 'Added' : 'Add it'}
              </button>
              <button type="button" onClick={dismissNudge} className="inline-flex min-h-11 items-center rounded-full px-3.5 text-xs font-bold text-neutral-700 hover:bg-neutral-100">
                Not this time
              </button>
            </div>
          </div>
        )}

        {recommendationShortfalls.length > 0 && (
          <p className="rounded-[22px] bg-accent-100 px-3 py-2.5 text-xs font-semibold text-accent-900">
            {recommendationShortfalls.map((s) => `Only found ${s.filled} of ${s.requested} that fit`).join(' · ')} — try loosening a filter.
          </p>
        )}

        {recommendationCards.length > 0 && boardView === 'grid' && (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {recommendationCards.map((card) => (
              <SuggestionCard key={card.recipeId} card={card} added={added.includes(card.recipeId)} busy={busy} onAdd={() => addCard(card)} onReroll={() => reroll(card)} />
            ))}
          </div>
        )}
        {recommendationCards.length > 0 && boardView === 'list' && (
          <ul className="flex flex-col gap-2">
            {recommendationCards.map((card) => (
              <SuggestionRow key={card.recipeId} card={card} added={added.includes(card.recipeId)} busy={busy} onAdd={() => addCard(card)} onReroll={() => reroll(card)} />
            ))}
          </ul>
        )}

        {result === null && !error && (
          <p className="px-1.5 py-2 text-[13px] font-semibold text-neutral-600">Finding suggestions…</p>
        )}

        {result !== null && requestedRecommendationCount > 0 && recommendationCards.length === 0 && !busy && (
          <p className="px-1.5 text-[13px] font-semibold text-neutral-600">
            Nothing matches — loosen a filter, or clear them all above.
          </p>
        )}
      </section>
    )
  }

  function renderBatchPrepSection() {
    if (requestedBatchPrepCount === 0 && batchCards.length === 0 && !hasNeededComponents) {
      return null
    }

    return (
      <section className="flex flex-col gap-2.5 rounded-[26px] bg-neutral-0 p-3 shadow-sm shadow-neutral-900/8">
        <div className="flex items-center justify-between gap-2 px-1">
          <h2 className="text-[19px]">Batch prep</h2>
          {requestedBatchPrepCount > 0 && (
            <button
              type="button"
              onClick={() => rerollSection(['batch_prep'])}
              disabled={busy}
              aria-label="Reroll Batch prep"
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-neutral-50 text-neutral-700 hover:bg-neutral-100 disabled:opacity-50 ${FOCUS_RING}`}
            >
              <IconRefresh size={16} strokeWidth={2.9} />
            </button>
          )}
        </div>

        {hasNeededComponents && <NeededComponents items={neededComponents} added={added} busy={busy} onAdd={addComponent} />}

        {batchShortfalls.length > 0 && (
          <p className="rounded-[22px] bg-accent-100 px-3 py-2.5 text-xs font-semibold text-accent-900">
            {batchShortfalls.map((s) => `Only found ${s.filled} of ${s.requested} that fit`).join(' · ')} — try loosening a filter.
          </p>
        )}

        {batchCards.length > 0 && boardView === 'grid' && (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {batchCards.map((card) => (
              <SuggestionCard key={card.recipeId} card={card} added={added.includes(card.recipeId)} busy={busy} onAdd={() => addCard(card)} onReroll={() => reroll(card)} />
            ))}
          </div>
        )}
        {batchCards.length > 0 && boardView === 'list' && (
          <ul className="flex flex-col gap-2">
            {batchCards.map((card) => (
              <SuggestionRow key={card.recipeId} card={card} added={added.includes(card.recipeId)} busy={busy} onAdd={() => addCard(card)} onReroll={() => reroll(card)} />
            ))}
          </ul>
        )}

        {result !== null && requestedBatchPrepCount > 0 && batchCards.length === 0 && !hasNeededComponents && !busy && (
          <p className="px-1.5 text-[13px] font-semibold text-neutral-600">
            Nothing matches for batch prep — loosen a filter, or clear them all above.
          </p>
        )}
      </section>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-3.5 pt-1.5 pb-28 sm:px-6 lg:max-w-4xl lg:pt-8 lg:pb-10">
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={goBack}
          aria-label="Back"
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-neutral-200 text-neutral-700 hover:bg-neutral-300 ${FOCUS_RING}`}
        >
          <IconArrowLeft />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="text-[20px] leading-[1.1]">What are we eating?</h1>
          <p className="text-[11.5px] font-bold tracking-[0.05em] text-neutral-600">Search, or reroll any section</p>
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

      <RecipePickerSheet onAdded={handleSearchAdded} />

      <PoolBucketList heading="Current plan" entries={mergedPlanEntries} />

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

        <PickFilterTiles
          cuisineOptions={options?.cuisines ?? []}
          cuisines={cuisines}
          onToggleCuisine={toggleCuisine}
          mealTypeOptions={options?.mealTypes ?? []}
          mealTypes={mealTypes}
          onToggleMealType={toggleMealType}
          slots={slots}
          onToggleSlot={toggleSlot}
          maxCookTime={maxCookTime}
          onPickTime={pickTime}
          useUp={useUp}
          onChangeUseUp={setUseUp}
          onSpecial={onSpecial}
          onChangeOnSpecial={setOnSpecial}
          avoid={avoid}
          onChangeAvoid={setAvoid}
          onApplyIngredientFilters={applyIngredientFilters}
        />
      </section>

      {/* Reroll-all and the grid/list toggle apply across every section at
          once — a section's own header carries the scoped version. */}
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
        <span className="text-xs font-bold text-neutral-700">{busy ? 'Thinking…' : `${result?.cards.length ?? 0} suggested`}</span>
        <span className="text-xs font-bold text-sage-800">{totalAdded} added</span>
      </div>

      {renderSuggestionsSection()}
      {renderBatchPrepSection()}

      <button
        type="button"
        onClick={finish}
        className={`font-display flex items-center justify-center gap-2.5 rounded-full bg-sage-700 px-4 py-4 text-[16px] text-white hover:bg-sage-800 ${FOCUS_RING}`}
      >
        Done — {totalAdded} added
        <IconCheck size={19} />
      </button>

      {/* Below the confirmation bar on purpose, and deliberately NOT inside
          it: this adds to the GROCERY LIST, not to the plan, so it must
          not read as part of the "Done — N added" count above it. Asked
          for directly — "it's natural for us to plan for other one-off
          items at the same time as the meal plan". It is also where the
          pantry-snack list went: a bag of crisps was never a meal, and
          scrolling a hundred of them inside a meal planner was the
          complaint that started this.

          Not auto-focused (see QuickAddSearch): grabbing focus here would
          throw up the keyboard and jump the scroll every time the planner
          loads. */}
      <section className="flex flex-col gap-1.5 rounded-[26px] bg-neutral-0 pt-3 pb-1 shadow-sm shadow-neutral-900/8">
        <p className="px-4 text-[10.5px] font-extrabold tracking-[0.08em] text-neutral-600">ANYTHING ELSE FOR THE LIST?</p>
        <QuickAddSearch clearOnAdd onAdded={flash} />
      </section>

      <Toast message={message} />
    </div>
  )
}
