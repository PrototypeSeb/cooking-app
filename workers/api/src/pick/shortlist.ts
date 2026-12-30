/**
 * §6.4's output: "a shortlist of N candidate cards", with reroll, lock, and
 * surprise-me.
 *
 * The whole module is a pure function of its request. There is no server
 * state behind a shortlist and no "session" to resume: reroll is simply
 * another call with a new seed and the rerolled-away card added to
 * `exclude`, and lock is another call with that card in `locked`. That is
 * what makes "reroll any single card without losing the others" work
 * without a stateful wizard on either side of the wire, and it is why the
 * pick endpoint is a read with no writes (see routes/pick.ts).
 */
import type { DietaryRule } from '../grocery/rules'
import { eligibleCandidates, type EligibilityContext } from './constraints'
import { jitter, rankCandidates, type ScoredCandidate } from './score'
import { DEFAULT_INPUTS, effortTier, type Candidate, type EffortTier, type PickInputs, type Slot } from './types'

export interface LockedCard {
  slot: Slot
  recipeId: number
}

export interface ShortlistRequest {
  candidates: Candidate[]
  rules: DietaryRule[]
  inputs: PickInputs
  /** Recipe ids already in this week's pool. */
  alreadyPlanned: number[]
  locked: LockedCard[]
  /** Rerolled-away recipe ids, so a reroll never hands back what was just rejected. */
  exclude: number[]
  seed: number
  now: Date
  /** §6.4's "surprise me — pure randomizer, no inputs". Hard rules still apply. */
  surprise?: boolean
}

export interface ShortlistCard {
  slot: Slot
  candidate: Candidate
  effort: EffortTier
  score: number
  breakdown: Record<string, number>
  locked: boolean
}

export interface SlotShortfall {
  slot: Slot
  requested: number
  filled: number
  /** `pool_exhausted` = not enough eligible recipes exist at all. */
  reason: 'pool_exhausted'
}

export interface Shortlist {
  cards: ShortlistCard[]
  shortfalls: SlotShortfall[]
  seed: number
}

/**
 * §6.4 input 3's effort mix is applied to DINNERS only.
 *
 * The input is a single pair of counts ("how many low-effort vs. project
 * meals") while the wizard asks for three separate slot counts, so it
 * cannot mean all three at once without the numbers contradicting each
 * other. Dinners is the reading that matches the feature's purpose —
 * effort is a weeknight-dinner problem, lunches skew leftovers, and batch
 * prep is inherently a project. Applying it to one slot also keeps the
 * shortfall behavior below comprehensible.
 */
const EFFORT_MIX_SLOT: Slot = 'dinner'

/**
 * Change 1 (cuisine cap): caps how many dinners in one shortlist may share
 * a cuisine. Reported bug: selecting a single cuisine chip ("Greek") and
 * hitting "Show me options" returned nine Greek dinners, because
 * `WEIGHTS.cuisineMatch` (3, in score.ts) is the largest weight in the
 * ranking, so every matching recipe outranks everything else and the top
 * of the ranked list is monocultural.
 *
 * Dinner-only, for the same reason `EFFORT_MIX_SLOT` above is dinner-only:
 * a single wizard concept ("how many of this cuisine back to back") does
 * not translate cleanly to lunches (which skew leftovers) or batch prep
 * (inherently a different kind of meal). `cuisine === null` candidates are
 * exempt — they are not one cuisine, they are unknown, and lumping every
 * unclassified recipe into a single bucket would incorrectly cap them
 * against each other too.
 */
export const MAX_DINNERS_PER_CUISINE = 3

/**
 * Change 2 (ingredient crossover): a small per-recipe bonus proportional to
 * how many of its ingredient ids are already in the "basket" — the
 * ingredients belonging to cards already selected in this shortlist
 * (including locked cards, already committed to the week). User's words:
 * "the other meals selected should prefer those that have similar or
 * crossover ingredients... the grocery list stays shorter on average."
 *
 * Shaped like `WEIGHTS.useUpPerIngredient` / `useUpCap` in score.ts: a
 * per-matching-ingredient value, capped so a 25-ingredient recipe can't win
 * on volume alone (see `crossoverBonus` below).
 *
 * Deliberately kept well below `WEIGHTS.cuisineMatch` (3) so this nudges
 * the ranking rather than dominating it — a recipe sharing several
 * ingredients with the basket should still lose to an on-cuisine recipe
 * sharing none. At 0.5/ingredient capped at 2, four shared ingredients
 * maxes it out: a real but secondary signal, well under staleness (4) and
 * the use-up bonus (capped at 6). This is untuned against real usage —
 * there is no usage history for this app yet — and should be revisited
 * once a few real weeks of shortlists exist.
 */
export const INGREDIENT_CROSSOVER_PER_INGREDIENT = 0.5
export const INGREDIENT_CROSSOVER_CAP = 2

function slotCount(inputs: PickInputs, slot: Slot): number {
  if (slot === 'dinner') return inputs.dinners
  if (slot === 'lunch') return inputs.lunches
  if (slot === 'batch_prep') return inputs.batchPrep
  // Session 9: breakfast SUGGESTIONS (as opposed to the standing rotation,
  // which auto-fills separately — see breakfast.ts §6.4.1 and
  // routes/pick.ts's own `breakfasts` field in the response) and snacks
  // both come from the wizard now, same as dinner/lunch/batch_prep.
  if (slot === 'breakfast') return inputs.breakfasts
  if (slot === 'snack') return inputs.snacks
  return 0
}

/** How many of `candidate`'s ingredients are already in `basket`, as a capped bonus. */
function crossoverBonus(candidate: Candidate, basket: ReadonlySet<number>): number {
  if (basket.size === 0) return 0
  let hits = 0
  for (const ingredient of candidate.ingredients) {
    if (basket.has(ingredient.id)) hits++
  }
  return Math.min(hits * INGREDIENT_CROSSOVER_PER_INGREDIENT, INGREDIENT_CROSSOVER_CAP)
}

/** Seeds the dinner cuisine tally with locked cards — a human's explicit keep always counts. */
function seedCuisineTally(lockedCandidates: Candidate[]): Map<string, number> {
  const tally = new Map<string, number>()
  for (const candidate of lockedCandidates) {
    if (candidate.cuisine === null) continue
    tally.set(candidate.cuisine, (tally.get(candidate.cuisine) ?? 0) + 1)
  }
  return tally
}

/**
 * Greedily picks up to `n` candidates from `ranked` (already in base-score +
 * jitter order) matching `predicate`, applying the ingredient-crossover
 * bonus and — for dinners — the per-cuisine cap.
 *
 * Deliberately re-scans and re-scores at every pick rather than sorting
 * once: the crossover bonus changes as `basket` grows with each selection,
 * so the "best remaining candidate" can change mid-take. `basket` and
 * `cuisineTally` are mutated in place as each card is chosen, so this
 * composes correctly across sequential calls sharing the same `taken` set
 * (effort-tier passes, then general backfill) and across slots (the basket
 * carries the whole shortlist, since it's one grocery trip).
 *
 * Ties in effective score are broken by position in `ranked` (earliest
 * wins) rather than by re-jittering, which keeps the whole pass a
 * deterministic function of `ranked` and `basket` — no `Math.random()`, no
 * order-dependent iteration.
 *
 * Does NOT top up from candidates `predicate` rejects — the caller does
 * that (mirrors the pre-existing tier/backfill split: only 6 recipes in
 * the whole library are `project` tier, so asking for 2 project dinners
 * regularly draws down a very shallow pool and the deficit must be visible
 * to the caller, not silently absorbed here).
 */
function pickBest(
  ranked: ScoredCandidate[],
  predicate: (candidate: Candidate) => boolean,
  n: number,
  taken: Set<number>,
  basket: Set<number>,
  cuisineTally: Map<string, number> | null,
  relaxCuisineCap: boolean,
): ScoredCandidate[] {
  const out: ScoredCandidate[] = []
  for (let pick = 0; pick < n; pick++) {
    let bestIndex = -1
    let bestEffective = -Infinity
    for (let i = 0; i < ranked.length; i++) {
      const scored = ranked[i]
      const candidate = scored.candidate
      if (taken.has(candidate.recipeId)) continue
      if (!predicate(candidate)) continue
      if (
        cuisineTally &&
        !relaxCuisineCap &&
        candidate.cuisine !== null &&
        (cuisineTally.get(candidate.cuisine) ?? 0) >= MAX_DINNERS_PER_CUISINE
      ) {
        continue
      }
      const effective = scored.score + crossoverBonus(candidate, basket)
      // Strict `>` only: with `ranked` already in deterministic order, the
      // first candidate found at a given effective score wins every tie.
      if (effective > bestEffective) {
        bestEffective = effective
        bestIndex = i
      }
    }
    if (bestIndex === -1) break // nothing left matches — caller sees the shortfall via picked.length

    const chosen = ranked[bestIndex]
    // Bonus at time of selection, before `chosen`'s own ingredients join the
    // basket — otherwise it would immediately overlap with itself.
    const bonus = bestEffective - chosen.score

    taken.add(chosen.candidate.recipeId)
    for (const ingredient of chosen.candidate.ingredients) basket.add(ingredient.id)
    if (cuisineTally && chosen.candidate.cuisine !== null) {
      cuisineTally.set(chosen.candidate.cuisine, (cuisineTally.get(chosen.candidate.cuisine) ?? 0) + 1)
    }

    out.push(
      bonus > 1e-9
        ? { ...chosen, score: chosen.score + bonus, breakdown: { ...chosen.breakdown, ingredientCrossover: bonus } }
        : chosen,
    )
  }
  return out
}

function selectForSlot(
  request: ShortlistRequest,
  slot: Slot,
  need: number,
  alreadyTaken: number[],
  basket: Set<number>,
  lockedCandidatesForSlot: Candidate[],
): ScoredCandidate[] {
  if (need <= 0) return []

  const ctx: EligibilityContext = {
    rules: request.rules,
    slot,
    // "Surprise me — pure randomizer, NO INPUTS" (§6.4). `avoid` is dropped
    // along with every other input, but the hard rules above it are not:
    // they are constraints, not preferences, and §6.4's "hard rules always
    // enforced" has no randomizer exemption.
    avoid: request.surprise ? [] : request.inputs.avoid,
    alreadyPlanned: request.alreadyPlanned,
    exclude: [...request.exclude, ...alreadyTaken],
    // Dropped under surprise-me for the same reason `avoid` above it is:
    // §6.4 calls it a "pure randomizer, NO INPUTS", and a cook-time ceiling
    // is an input. The hard rules two lines up are not, and stay.
    maxCookTime: request.surprise ? null : request.inputs.maxCookTime,
    mealTypes: request.surprise ? [] : (request.inputs.mealTypes ?? []),
  }

  const eligible = eligibleCandidates(request.candidates, ctx)
  if (eligible.length === 0) return []

  if (request.surprise) {
    // Uniform draw over the eligible set, reproducible for a given seed.
    // Untouched by Changes 1 and 2 on purpose: §6.4 calls surprise-me a
    // "pure randomizer, no inputs", and it already ignores cuisine and
    // effort-mix preferences the same way (see the surprise-me tests) — the
    // cuisine cap and the crossover bonus are both preference-shaping
    // composition rules, so they don't apply here either.
    return [...eligible]
      .sort((a, b) => jitter(request.seed, a.recipeId) - jitter(request.seed, b.recipeId))
      .slice(0, need)
      .map((candidate) => ({ candidate, score: 0, breakdown: {} }))
  }

  const ranked = rankCandidates(eligible, request.inputs, request.rules, request.now, request.seed)
  const taken = new Set<number>()
  const picked: ScoredCandidate[] = []

  const cuisineTally = slot === 'dinner' ? seedCuisineTally(lockedCandidatesForSlot) : null

  const mix = slot === EFFORT_MIX_SLOT ? request.inputs.effortMix : null
  if (mix) {
    picked.push(
      ...pickBest(ranked, (c) => effortTier(c) === 'low', Math.min(mix.low, need), taken, basket, cuisineTally, false),
    )
    picked.push(
      ...pickBest(
        ranked,
        (c) => effortTier(c) === 'project',
        Math.min(mix.project, need - picked.length),
        taken,
        basket,
        cuisineTally,
        false,
      ),
    )
  }

  // Backfill. A thin tier produces fewer cards from the tiered passes above,
  // and the deficit is made up here from the general pool rather than
  // returned as a short shortlist — asking for 4 dinners and getting 2
  // because the project tier is shallow would read as the app being broken.
  picked.push(...pickBest(ranked, () => true, need - picked.length, taken, basket, cuisineTally, false))

  // Last-resort relaxation (Change 1): only reachable when the cuisine cap
  // itself is what's blocking the fill, i.e. every remaining eligible
  // candidate is in an already-capped cuisine. Relaxing the cap here rather
  // than surfacing a `pool_exhausted` shortfall is deliberate — an
  // under-filled shortlist reads as the app being broken, and in practice
  // this should almost never fire, since cuisine is a scoring weight (not a
  // filter in `constraints.ts`), so other-cuisine candidates remain
  // eligible right up until the pool itself runs out.
  if (picked.length < need && cuisineTally) {
    picked.push(...pickBest(ranked, () => true, need - picked.length, taken, basket, cuisineTally, true))
  }

  return picked
}

export function buildShortlist(request: ShortlistRequest): Shortlist {
  const inputs = request.surprise ? { ...DEFAULT_INPUTS, ...pickCounts(request.inputs) } : request.inputs
  const effective: ShortlistRequest = { ...request, inputs }

  const cards: ShortlistCard[] = []
  const shortfalls: SlotShortfall[] = []
  const takenAcrossSlots: number[] = []

  // Change 2's ingredient-crossover basket. One running set across ALL
  // slots — dinner, lunch, batch prep, and (Session 9) breakfast and snack
  // are one grocery trip — seeded as locked cards are encountered below and
  // grown as each card is picked.
  const basket = new Set<number>()

  for (const slot of ['dinner', 'lunch', 'batch_prep', 'breakfast', 'snack'] as const) {
    const requested = slotCount(effective.inputs, slot)
    if (requested <= 0) continue

    // Locked cards already occupy their slot — they are carried straight
    // through, and only the remainder is re-picked. This is §6.4's "reroll
    // any single card without losing the others", from the other direction.
    const lockedHere = effective.locked.filter((l) => l.slot === slot)
    const lockedCandidatesHere: Candidate[] = []
    for (const lock of lockedHere) {
      const candidate = effective.candidates.find((c) => c.recipeId === lock.recipeId)
      if (!candidate) continue
      cards.push({
        slot,
        candidate,
        effort: effortTier(candidate),
        score: 0,
        breakdown: {},
        locked: true,
      })
      takenAcrossSlots.push(candidate.recipeId)
      lockedCandidatesHere.push(candidate)
      // Locked cards are already committed to the week, so their
      // ingredients are already being bought — seed the basket with them
      // (Change 2) the same way `seedCuisineTally` seeds the cuisine cap
      // (Change 1) from locked dinners.
      for (const ingredient of candidate.ingredients) basket.add(ingredient.id)
    }

    const need = requested - cards.filter((c) => c.slot === slot).length
    const selected = selectForSlot(effective, slot, need, takenAcrossSlots, basket, lockedCandidatesHere)
    for (const scored of selected) {
      cards.push({
        slot,
        candidate: scored.candidate,
        effort: effortTier(scored.candidate),
        score: scored.score,
        breakdown: scored.breakdown,
        locked: false,
      })
      takenAcrossSlots.push(scored.candidate.recipeId)
      // `pickBest` already added these ingredients to `basket` as it chose
      // each card; this loop doesn't need to (Set.add would just be a
      // harmless no-op re-add).
    }

    const filled = cards.filter((c) => c.slot === slot).length
    if (filled < requested) shortfalls.push({ slot, requested, filled, reason: 'pool_exhausted' })
  }

  return { cards, shortfalls, seed: request.seed }
}

/** Surprise-me drops every preference but still honors how many cards were asked for. */
function pickCounts(inputs: PickInputs): Pick<PickInputs, 'dinners' | 'lunches' | 'batchPrep'> {
  return { dinners: inputs.dinners, lunches: inputs.lunches, batchPrep: inputs.batchPrep }
}
