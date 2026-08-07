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

function slotCount(inputs: PickInputs, slot: Slot): number {
  if (slot === 'dinner') return inputs.dinners
  if (slot === 'lunch') return inputs.lunches
  if (slot === 'batch_prep') return inputs.batchPrep
  return 0 // breakfasts never come from the wizard — see breakfast.ts (§6.4.1)
}

/**
 * Take `n` from `ranked` matching `tier`, in rank order.
 *
 * Deliberately does NOT top up from other tiers — the caller does that, so
 * that a deficit is visible and can be reported rather than silently
 * papered over. Relevant in practice: only 6 recipes in the entire library
 * fall in the `project` tier (the 90/150-minute buckets), so asking for
 * 2 project dinners regularly will draw down a very shallow pool.
 */
function takeTier(ranked: ScoredCandidate[], tier: EffortTier, n: number, taken: Set<number>): ScoredCandidate[] {
  const out: ScoredCandidate[] = []
  for (const scored of ranked) {
    if (out.length >= n) break
    if (taken.has(scored.candidate.recipeId)) continue
    if (effortTier(scored.candidate) !== tier) continue
    out.push(scored)
    taken.add(scored.candidate.recipeId)
  }
  return out
}

function takeAny(ranked: ScoredCandidate[], n: number, taken: Set<number>): ScoredCandidate[] {
  const out: ScoredCandidate[] = []
  for (const scored of ranked) {
    if (out.length >= n) break
    if (taken.has(scored.candidate.recipeId)) continue
    out.push(scored)
    taken.add(scored.candidate.recipeId)
  }
  return out
}

function selectForSlot(request: ShortlistRequest, slot: Slot, need: number, alreadyTaken: number[]): ScoredCandidate[] {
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
  }

  const eligible = eligibleCandidates(request.candidates, ctx)
  if (eligible.length === 0) return []

  if (request.surprise) {
    // Uniform draw over the eligible set, reproducible for a given seed.
    return [...eligible]
      .sort((a, b) => jitter(request.seed, a.recipeId) - jitter(request.seed, b.recipeId))
      .slice(0, need)
      .map((candidate) => ({ candidate, score: 0, breakdown: {} }))
  }

  const ranked = rankCandidates(eligible, request.inputs, request.rules, request.now, request.seed)
  const taken = new Set<number>()
  const picked: ScoredCandidate[] = []

  const mix = slot === EFFORT_MIX_SLOT ? request.inputs.effortMix : null
  if (mix) {
    picked.push(...takeTier(ranked, 'low', Math.min(mix.low, need), taken))
    picked.push(...takeTier(ranked, 'project', Math.min(mix.project, need - picked.length), taken))
  }

  // Backfill. A thin tier produces fewer cards from takeTier above, and the
  // deficit is made up here from the general pool rather than returned as a
  // short shortlist — asking for 4 dinners and getting 2 because the
  // project tier is shallow would read as the app being broken.
  picked.push(...takeAny(ranked, need - picked.length, taken))
  return picked
}

export function buildShortlist(request: ShortlistRequest): Shortlist {
  const inputs = request.surprise ? { ...DEFAULT_INPUTS, ...pickCounts(request.inputs) } : request.inputs
  const effective: ShortlistRequest = { ...request, inputs }

  const cards: ShortlistCard[] = []
  const shortfalls: SlotShortfall[] = []
  const takenAcrossSlots: number[] = []

  for (const slot of ['dinner', 'lunch', 'batch_prep'] as const) {
    const requested = slotCount(effective.inputs, slot)
    if (requested <= 0) continue

    // Locked cards already occupy their slot — they are carried straight
    // through, and only the remainder is re-picked. This is §6.4's "reroll
    // any single card without losing the others", from the other direction.
    const lockedHere = effective.locked.filter((l) => l.slot === slot)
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
    }

    const need = requested - cards.filter((c) => c.slot === slot).length
    const selected = selectForSlot(effective, slot, need, takenAcrossSlots)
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
