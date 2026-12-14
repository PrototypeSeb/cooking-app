/**
 * §5.3 unit aggregation — collapses every contribution for an ingredient
 * into AT MOST ONE grocery line per (ingredient, partition), storing an
 * ordered array of unit-compatible `quantities` on that single line:
 *
 *   - Same exact canonical unit → summed directly, unit unchanged.
 *   - Count synonyms (`null`/bare, `each`, `piece`, `whole`) → unified into
 *     one bare-count bucket (`unit: null`).
 *   - Different units that share a known dimension (mass or volume) →
 *     converted to that dimension's base unit and combined into ONE bucket.
 *     Never crosses mass ↔ volume (§5.3, D-39).
 *   - Different units with no known dimension in common (`clove` vs `tbsp`,
 *     `lb` vs `cup`, etc.) → kept as separate buckets INSIDE the same
 *     single `AggregatedLine.quantities` array (e.g. `5 cloves + 1 tbsp`),
 *     never split into separate `grocery_items` rows.
 *   - Unparseable amounts (`amount === null`) never get dropped (§5.3) —
 *     they collapse into a trailing `{ amount: null, unit: null }` bucket
 *     on the same line (or a single name-only line if no recipe had a
 *     quantified amount).
 *
 * Each resulting line carries `sources` across all buckets — preserving
 * distinct-dimension contributions from the same recipe and converting
 * mixed-unit same-dimension contributions from the same recipe honestly.
 */
import { canonicalizeUnit, isBareCountUnit, type QuantityBucket } from '../../../../shared/ingredients'

export type { QuantityBucket }

const MASS_TO_GRAMS: Record<string, number> = { g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237 }
const VOLUME_TO_ML: Record<string, number> = {
  ml: 1,
  l: 1000,
  tsp: 4.92892,
  tbsp: 14.7868,
  cup: 236.588,
  fl_oz: 29.5735,
  quart: 946.353,
}
const BASE_UNIT: Record<'mass' | 'volume', string> = { mass: 'g', volume: 'ml' }

const VOLUME_DISPLAY_LADDER: Array<[string, number]> = [
  ['quart', VOLUME_TO_ML.quart],
  ['cup', VOLUME_TO_ML.cup],
  ['tbsp', VOLUME_TO_ML.tbsp],
  ['tsp', VOLUME_TO_ML.tsp],
]
const MASS_DISPLAY_LADDER: Array<[string, number]> = [
  ['lb', MASS_TO_GRAMS.lb],
  ['oz', MASS_TO_GRAMS.oz],
]

function pickDisplayUnit(totalInBase: number, dim: 'mass' | 'volume'): { unit: string; amount: number } {
  const ladder = dim === 'volume' ? VOLUME_DISPLAY_LADDER : MASS_DISPLAY_LADDER
  for (const [unit, baseAmount] of ladder) {
    if (totalInBase >= baseAmount) return { unit, amount: totalInBase / baseAmount }
  }
  return { unit: BASE_UNIT[dim], amount: totalInBase }
}

function dimensionOf(unit: string): 'mass' | 'volume' | null {
  if (unit in MASS_TO_GRAMS) return 'mass'
  if (unit in VOLUME_TO_ML) return 'volume'
  return null
}

function toBase(amount: number, unit: string, dim: 'mass' | 'volume'): number {
  return dim === 'mass' ? amount * MASS_TO_GRAMS[unit] : amount * VOLUME_TO_ML[unit]
}

// Round to 3 decimals purely to kill float noise (28.349523125 × 2 →
// 56.699...), never to add false precision beyond what the source had.
function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

function normalizeDisplayName(s: string): string {
  return s.trim().toLowerCase()
}

/**
 * Row identity for `grocery_items`: one row per `(kind, ingredientIdentity)`.
 * Unit and parsed-vs-unparsed are NO LONGER part of row identity — all unit
 * buckets for one ingredient live together in `quantities_json` on that row.
 */
export function lineIdentityKey(
  ingredientId: number | null,
  displayName: string | null,
  kind: 'meal' | 'staple' | 'pantry' = 'meal',
): string {
  const base = ingredientId !== null ? `id:${ingredientId}` : `name:${normalizeDisplayName(displayName ?? '')}`
  return `${kind}:${base}`
}

export interface GrocerySource {
  recipeId: number
  amount: number | null
  unit: string | null
  assignedDate: string | null
}

export interface Contribution extends GrocerySource {
  ingredientId: number | null
  displayName: string | null // used to identify the line when ingredientId is null
  source: 'from_meal' | 'from_component'
}

export interface AggregatedLine {
  ingredientId: number | null
  displayName: string | null
  amountTotal: number | null
  unit: string | null
  quantities: QuantityBucket[]
  source: 'from_meal' | 'from_component' // 'from_meal' wins if any contribution is direct
  sources: GrocerySource[]
}

function groupKey(c: Contribution): string {
  return c.ingredientId !== null ? `id:${c.ingredientId}` : `name:${normalizeDisplayName(c.displayName ?? '')}`
}

function bucketKey(c: Contribution): string {
  if (c.amount === null) return 'unparsed'
  if (c.unit === null) return 'unit:none'
  const dim = dimensionOf(c.unit)
  return dim ? `dim:${dim}` : `unit:${c.unit}`
}

function lineSource(contributions: Contribution[]): 'from_meal' | 'from_component' {
  return contributions.some((c) => c.source === 'from_meal') ? 'from_meal' : 'from_component'
}

/**
 * Per-bucket source aggregation: one source entry per contributing recipe
 * within that bucket (never naively summing distinct units in the same
 * dimension — e.g., ¼ cup + 2 tsp from the same recipe converts via base
 * unit rather than producing 2.25 cup). Distinct-dimension contributions
 * from the same recipe land in different buckets and stay separate entries
 * in `AggregatedLine.sources`.
 */
function toSources(contributions: Contribution[], key: string): GrocerySource[] {
  const byRecipe = new Map<number, Contribution[]>()
  for (const c of contributions) {
    if (!byRecipe.has(c.recipeId)) byRecipe.set(c.recipeId, [])
    byRecipe.get(c.recipeId)!.push(c)
  }

  const out: GrocerySource[] = []
  for (const [recipeId, list] of byRecipe) {
    let earliestDate: string | null = null
    for (const item of list) {
      if (item.assignedDate !== null && (earliestDate === null || item.assignedDate < earliestDate)) {
        earliestDate = item.assignedDate
      }
    }

    if (key === 'unparsed') {
      out.push({ recipeId, amount: null, unit: null, assignedDate: earliestDate })
      continue
    }

    if (key.startsWith('dim:')) {
      const dim = key.slice(4) as 'mass' | 'volume'
      const units = new Set(list.map((c) => c.unit!))
      if (units.size === 1) {
        const [unit] = units
        const total = round3(list.reduce((sum, c) => sum + c.amount!, 0))
        out.push({ recipeId, amount: total, unit, assignedDate: earliestDate })
      } else {
        const totalBase = list.reduce((sum, c) => sum + toBase(c.amount!, c.unit!, dim), 0)
        const { unit, amount } = pickDisplayUnit(totalBase, dim)
        out.push({ recipeId, amount: round3(amount), unit, assignedDate: earliestDate })
      }
      continue
    }

    const unit = key === 'unit:none' ? null : key.slice(5)
    const total = round3(list.reduce((sum, c) => sum + c.amount!, 0))
    out.push({ recipeId, amount: total, unit, assignedDate: earliestDate })
  }

  return out
}

export function aggregateContributions(contributions: Contribution[]): AggregatedLine[] {
  const normalized = contributions.map((c) => {
    const canon = canonicalizeUnit(c.unit)
    const unit = isBareCountUnit(canon) ? null : canon
    return { ...c, unit }
  })

  const groups = new Map<string, Contribution[]>()
  for (const c of normalized) {
    const key = groupKey(c)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(c)
  }

  const lines: AggregatedLine[] = []

  for (const groupContributions of groups.values()) {
    // If a recipe contributes both a parsed amount and an unparsed amount for the same
    // ingredient (e.g. "1/4 cup neutral oil" alongside "a little neutral oil", or a duplicate
    // leftover row), the unparsed contribution from that recipe is redundant and
    // superseded by the parsed amount.
    const recipesWithParsed = new Set(
      groupContributions.filter((c) => c.amount !== null).map((c) => c.recipeId),
    )
    const effectiveContributions = groupContributions.filter(
      (c) => c.amount !== null || !recipesWithParsed.has(c.recipeId),
    )

    const buckets = new Map<string, Contribution[]>()
    for (const c of effectiveContributions) {
      const key = bucketKey(c)
      if (!buckets.has(key)) buckets.set(key, [])
      buckets.get(key)!.push(c)
    }

    // Quantified buckets first in insertion order; unparsed ALWAYS last.
    const orderedEntries = [
      ...[...buckets.entries()].filter(([k]) => k !== 'unparsed'),
      ...[...buckets.entries()].filter(([k]) => k === 'unparsed'),
    ]

    const quantities: QuantityBucket[] = []
    const allSources: GrocerySource[] = []
    const { ingredientId, displayName } = effectiveContributions[0]

    for (const [key, bucket] of orderedEntries) {
      if (key === 'unparsed') {
        quantities.push({ amount: null, unit: null })
        allSources.push(...toSources(bucket, key))
        continue
      }

      if (key === 'unit:none') {
        const total = round3(bucket.reduce((sum, c) => sum + c.amount!, 0))
        quantities.push({ amount: total, unit: null })
        allSources.push(...toSources(bucket, key))
        continue
      }

      if (key.startsWith('dim:')) {
        const dim = key.slice(4) as 'mass' | 'volume'
        const units = new Set(bucket.map((c) => c.unit!))
        if (units.size === 1) {
          const [unit] = units
          const total = round3(bucket.reduce((sum, c) => sum + c.amount!, 0))
          quantities.push({ amount: total, unit })
        } else {
          const totalBase = bucket.reduce((sum, c) => sum + toBase(c.amount!, c.unit!, dim), 0)
          const { unit, amount } = pickDisplayUnit(totalBase, dim)
          quantities.push({ amount: round3(amount), unit })
        }
        allSources.push(...toSources(bucket, key))
        continue
      }

      const unit = key.slice(5)
      const total = round3(bucket.reduce((sum, c) => sum + c.amount!, 0))
      quantities.push({ amount: total, unit })
      allSources.push(...toSources(bucket, key))
    }

    const primary = quantities[0] ?? { amount: null, unit: null }
    lines.push({
      ingredientId,
      displayName,
      amountTotal: primary.amount,
      unit: primary.unit,
      quantities,
      source: lineSource(effectiveContributions),
      sources: allSources,
    })
  }

  return lines
}
