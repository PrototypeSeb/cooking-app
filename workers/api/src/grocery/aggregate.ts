/**
 * §5.3 unit aggregation — the least glamorous, most failure-prone part of
 * this app, per its own spec comment. Turns per-recipe ingredient
 * contributions into grocery lines:
 *
 *   - Same exact unit → summed directly, unit unchanged (the common case;
 *     no conversion, no surprise).
 *   - Different units that share a known dimension (mass or volume) →
 *     converted to that dimension's base unit and combined into ONE line.
 *     Never crosses mass ↔ volume (CLAUDE.md's conventions section, §5.3).
 *   - Different units with no known dimension in common (count-type units
 *     like clove/piece/bunch/can/pinch never convert into each other, nor
 *     into a mass/volume unit) → separate lines. This is exactly §5.3's
 *     own example: "Garlic — 5 cloves + 1 tbsp minced" renders as two
 *     lines because clove has no conversion table entry at all.
 *   - Unparseable amounts (amount === null) never get dropped (§5.3) —
 *     they collapse into a single name-only line per ingredient, not one
 *     per contributing recipe.
 *
 * Each resulting line carries its own `sources` — the contributions that
 * fed it — which is directly what §6.5.1's why-sheet renders per line,
 * not a separate reconciliation step.
 */

const MASS_TO_GRAMS: Record<string, number> = { g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237 }
const VOLUME_TO_ML: Record<string, number> = {
  ml: 1, l: 1000, tsp: 4.92892, tbsp: 14.7868, cup: 236.588, fl_oz: 29.5735, quart: 946.353,
}
const BASE_UNIT: Record<'mass' | 'volume', string> = { mass: 'g', volume: 'ml' }

/**
 * Design-critique finding (2026-08-09, `.impeccable/critique/`): a mixed
 * group always converted to the fixed base unit (ml/g) regardless of how
 * large the total got — live-confirmed as "neutral oil — 1005½ ml" on a
 * real list, a unit nobody shops in and false half-milliliter precision
 * on top. The household's own recipe library never states a quantity in
 * ml/g/l/kg as the *primary* unit — those only ever appear as a
 * parenthetical metric conversion next to an imperial figure (§9.3) — so
 * once a combined total is large enough to be awkward in the base unit,
 * step it up to the largest imperial unit it comfortably fits, in the
 * same dimension. This only changes what's DISPLAYED; the underlying sum
 * is still computed in the base unit first, so it's exactly as precise as
 * before, just reported in a unit a shopper would actually use.
 */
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
 * The same identity a line groups under during aggregation, exposed so
 * generate.ts's rebuild-reconciliation can match a freshly computed line
 * against an existing `grocery_items` row without duplicating the
 * grouping rule in two places.
 *
 * Two real collisions were caught live during Phase 2A's browser
 * verification (docs/PROGRESS.md), both silently deleting a genuinely
 * `needed` row on the next rebuild — `reconcileGroceryItems`'s existing→
 * key `Map` collapses same-key rows into one slot, orphaning the other:
 *
 *   - `kind` distinguishes a staple line, a pantry-covered line and a
 *     meal/component-driven one. `pantry` is the 2026-09-14 addition: an
 *     ingredient the pantry says we already have still gets a row (so the
 *     shopper can see it was considered and say "actually, I'm out"), and
 *     that row must never merge with a genuine to-buy line for the same
 *     ingredient — the two mean opposite things.
 *   - Beyond that, `kind` distinguishes a staple line from a meal/
 *     component-driven one. An ingredient can be simultaneously plan-needed (unparsed, no
 *     unit) AND an Auto-Trigger staple (also no unit) — without `kind`
 *     both produce the same key. Required by §6.5 step 4 anyway: a
 *     staple must render in its own section, never merged into a
 *     meal-driven line for the same ingredient.
 *   - `hasAmount` distinguishes the 'unparsed' bucket (amount couldn't be
 *     parsed) from the 'unit:none' bucket (a real bare-number amount with
 *     no unit, e.g. "2 onions") — both emit `unit: null`, so without this
 *     they'd collide too, and §5.3 explicitly requires an unparsed line
 *     to stay a separate line, never merged with a parsed one.
 */
export function lineIdentityKey(
  ingredientId: number | null,
  displayName: string | null,
  unit: string | null,
  kind: 'meal' | 'staple' | 'pantry' = 'meal',
  hasAmount = true,
): string {
  const base = ingredientId !== null ? `id:${ingredientId}` : `name:${normalizeDisplayName(displayName ?? '')}`
  return `${kind}:${base}|unit:${unit ?? ''}|parsed:${hasAmount ? 1 : 0}`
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
 * One source row per contributing recipe — never two.
 *
 * `grocery_item_sources` enforces UNIQUE (grocery_item_id, recipe_id), so a
 * line carrying two sources for the same recipe doesn't merely render a
 * duplicate row in the §6.5.1 why-sheet: it makes the INSERT batch throw
 * and takes the ENTIRE grocery rebuild down with a 500. Phase 3 hit exactly
 * that (see generate.ts's `neededComponents` note) and fixed the specific
 * cause upstream. This merge is the backstop, because the blast radius of
 * getting it wrong again — the list stops updating at all — is far worse
 * than the cost of being defensive here.
 *
 * Merging sums parseable amounts and keeps the earliest day chip. Contributions
 * are only ever grouped here after already sharing an ingredient and a unit
 * bucket, so summing is the same arithmetic the line total already does.
 */
function toSources(contributions: Contribution[]): GrocerySource[] {
  const byRecipe = new Map<number, GrocerySource>()
  for (const { recipeId, amount, unit, assignedDate } of contributions) {
    const existing = byRecipe.get(recipeId)
    if (existing === undefined) {
      byRecipe.set(recipeId, { recipeId, amount, unit, assignedDate })
      continue
    }
    existing.amount = existing.amount === null || amount === null ? null : round3(existing.amount + amount)
    if (assignedDate !== null && (existing.assignedDate === null || assignedDate < existing.assignedDate)) {
      existing.assignedDate = assignedDate
    }
  }
  return [...byRecipe.values()]
}

export function aggregateContributions(contributions: Contribution[]): AggregatedLine[] {
  const groups = new Map<string, Contribution[]>()
  for (const c of contributions) {
    const key = groupKey(c)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(c)
  }

  const lines: AggregatedLine[] = []

  for (const groupContributions of groups.values()) {
    // If a recipe contributes both a parsed amount and an unparsed amount for the same
    // ingredient (e.g. "1/4 cup neutral oil" alongside "a little neutral oil", or a duplicate
    // leftover row), the unparsed contribution from that recipe is redundant and
    // superseded by the parsed amount. Dropping it prevents generating two separate
    // grocery items ("¼ cup · Recipe" and "amount not specified · Recipe") for the same recipe.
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

    for (const [key, bucket] of buckets) {
      const { ingredientId, displayName } = bucket[0]

      if (key === 'unparsed') {
        lines.push({
          ingredientId, displayName, amountTotal: null, unit: null,
          source: lineSource(bucket), sources: toSources(bucket),
        })
        continue
      }

      if (key === 'unit:none') {
        const total = round3(bucket.reduce((sum, c) => sum + c.amount!, 0))
        lines.push({
          ingredientId, displayName, amountTotal: total, unit: null,
          source: lineSource(bucket), sources: toSources(bucket),
        })
        continue
      }

      if (key.startsWith('dim:')) {
        const dim = key.slice(4) as 'mass' | 'volume'
        const units = new Set(bucket.map((c) => c.unit!))
        if (units.size === 1) {
          // Only one unit actually present in this dimension bucket —
          // sum directly and keep it, no conversion, no surprise switch.
          const [unit] = units
          const total = round3(bucket.reduce((sum, c) => sum + c.amount!, 0))
          lines.push({
            ingredientId, displayName, amountTotal: total, unit,
            source: lineSource(bucket), sources: toSources(bucket),
          })
        } else {
          // Genuinely mixed units within one dimension — sum in the
          // dimension's base unit so they can honestly combine into one
          // total, then step up to the largest imperial unit that total
          // comfortably fits (`pickDisplayUnit`) so the line reads like
          // something a shopper would actually buy. Still never crosses
          // mass ↔ volume.
          const totalBase = bucket.reduce((sum, c) => sum + toBase(c.amount!, c.unit!, dim), 0)
          const { unit, amount } = pickDisplayUnit(totalBase, dim)
          lines.push({
            ingredientId, displayName, amountTotal: round3(amount), unit,
            source: lineSource(bucket), sources: toSources(bucket),
          })
        }
        continue
      }

      // `unit:<literal>` — a count-type unit (clove, piece, bunch, can,
      // pinch, ...) with no conversion table. Summed as-is; never merged
      // with any other unit bucket.
      const unit = key.slice(5)
      const total = round3(bucket.reduce((sum, c) => sum + c.amount!, 0))
      lines.push({
        ingredientId, displayName, amountTotal: total, unit,
        source: lineSource(bucket), sources: toSources(bucket),
      })
    }
  }

  return lines
}
