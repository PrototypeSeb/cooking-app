/**
 * §6.4's ranking weights: "match to selected cuisines/effort · overlap with
 * use-up ingredients · staleness (`last_planned_at` — favors meals you
 * haven't cooked lately) · component-in-stock bonus".
 *
 * Effort is deliberately absent from this file. §6.4 phrases it as "effort
 * mix — how many low-effort vs. project meals", which is a target for the
 * SHAPE OF THE SHORTLIST, not a per-recipe preference: wanting one project
 * meal does not mean every candidate should be scored on how project-like
 * it is. It is handled as a composition constraint in `shortlist.ts`.
 *
 * Every weight lives in WEIGHTS below rather than being inlined at its use
 * site, so the ranking can be retuned in one place once there is real usage
 * to tune it against. All of them are additive on a 0-baseline; only
 * `minimize` is negative.
 */
import { matchesRule, type DietaryRule } from '../grocery/rules'
import type { Candidate, PickInputs } from './types'

export const WEIGHTS = {
  cuisineMatch: 3,
  /** Per matching ingredient, capped — a 20-ingredient recipe must not win on volume alone. */
  useUpPerIngredient: 2,
  useUpCap: 6,
  /** Full value at MAX_STALENESS_DAYS or never-planned; scaled linearly below that. */
  staleness: 4,
  /** D4: its components are already made, so planning it adds nothing to the shopping trip. */
  componentInStock: 2,
  equipmentMatch: 1,
  /** §5.1's third dietary rule — shrimp is de-weighted, not banned. */
  minimize: -5,
} as const

const MAX_STALENESS_DAYS = 90

/**
 * Staleness in [0, 1]. Never planned scores a full 1 — the strongest
 * possible signal, which is correct: a recipe the household has never once
 * planned is exactly what a "you're in a rut" recommender should surface.
 *
 * Worth knowing when reading ranking output today: `last_planned_at` is
 * NULL and `times_cooked` is 0 for all 232 recipes, because Phase 2A never
 * wired either field. Phase 3 wires both (see routes/ops.ts), but until a
 * few real weeks accumulate, EVERY candidate scores a full 1 here and this
 * term contributes nothing to the ordering. That is a cold-start flat spot,
 * not a bug — and it is precisely why `jitter` below exists.
 */
export function stalenessScore(lastPlannedAt: string | null, now: Date): number {
  if (lastPlannedAt === null) return 1
  const planned = Date.parse(lastPlannedAt)
  if (Number.isNaN(planned)) return 1
  const days = (now.getTime() - planned) / 86_400_000
  if (days <= 0) return 0
  return Math.min(days / MAX_STALENESS_DAYS, 1)
}

/**
 * A stable, seed-dependent value in [0, 1) for a given recipe — the final
 * tiebreak, and load-bearing rather than cosmetic.
 *
 * With staleness flat across the whole library (see above), a plain
 * descending sort on score is a stable sort over near-identical values,
 * which returns the SAME candidates in the same order every single time.
 * "Reroll" that always yields the same card is not a reroll. Hashing
 * (seed, recipeId) makes the ordering vary by seed while staying exactly
 * reproducible for a given seed — which is what lets reroll be a pure
 * function of its inputs and lets these tests assert on real orderings.
 *
 * FNV-1a: no dependency, well-distributed enough for tiebreaking, and
 * deliberately not a security primitive.
 */
export function jitter(seed: number, recipeId: number): number {
  let hash = 2166136261 >>> 0
  const input = `${seed}:${recipeId}`
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619) >>> 0
  }
  return hash / 4294967296
}

export interface ScoredCandidate {
  candidate: Candidate
  score: number
  /** Per-term contributions, kept for explainability and for asserting in tests. */
  breakdown: Record<string, number>
}

export function scoreCandidate(
  candidate: Candidate,
  inputs: PickInputs,
  rules: DietaryRule[],
  now: Date,
  _seed: number,
): ScoredCandidate {
  const breakdown: Record<string, number> = {}

  // An empty cuisine selection is neutral, not exclusionary — §6.4 marks
  // every wizard input skippable, so skipping must not penalize anything.
  if (inputs.cuisines.length > 0 && candidate.cuisine !== null && inputs.cuisines.includes(candidate.cuisine)) {
    breakdown.cuisine = WEIGHTS.cuisineMatch
  }

  // Use-up (leftovers) and on-special ingredients score identically — they
  // are the same signal ("this is already accounted for") from two sources.
  const wanted = new Set([...inputs.useUp, ...inputs.onSpecial])
  if (wanted.size > 0) {
    const hits = candidate.ingredients.filter((i) => wanted.has(i.id)).length
    if (hits > 0) breakdown.useUp = Math.min(hits * WEIGHTS.useUpPerIngredient, WEIGHTS.useUpCap)
  }

  breakdown.staleness = stalenessScore(candidate.lastPlannedAt, now) * WEIGHTS.staleness

  // D4's payoff, made visible in the ranking: a meal whose required
  // components are already stocked costs nothing extra at the store.
  const required = candidate.requiredComponents
  if (required.length > 0 && required.every((c) => c.inStock)) {
    breakdown.componentInStock = WEIGHTS.componentInStock
  }

  if (inputs.equipment.length > 0) {
    const hits = candidate.equipment.filter((e) => inputs.equipment.includes(e)).length
    if (hits > 0) breakdown.equipment = hits * WEIGHTS.equipmentMatch
  }

  // `minimize` (today: shrimp) — a real penalty that a strong enough
  // candidate can still overcome, which is the difference between this and
  // the `never_recommend` rule enforced in constraints.ts.
  const minimizeRules = rules.filter((r) => r.ruleType === 'minimize')
  if (minimizeRules.length > 0) {
    const hit = candidate.ingredients.some((ing) => minimizeRules.some((rule) => matchesRule(rule, ing)))
    if (hit) breakdown.minimize = WEIGHTS.minimize
  }

  const score = Object.values(breakdown).reduce((sum, n) => sum + n, 0)
  return { candidate, score, breakdown }
}

/** Descending by score, ties broken deterministically by seeded jitter. */
export function rankCandidates(
  candidates: Candidate[],
  inputs: PickInputs,
  rules: DietaryRule[],
  now: Date,
  seed: number,
): ScoredCandidate[] {
  return candidates
    .map((c) => scoreCandidate(c, inputs, rules, now, seed))
    .sort((a, b) => {
      const diff = b.score - a.score
      if (Math.abs(diff) > 1e-9) return diff
      return jitter(seed, b.candidate.recipeId) - jitter(seed, a.candidate.recipeId)
    })
}
