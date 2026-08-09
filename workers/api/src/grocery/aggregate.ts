/**
 * §5.3 unit aggregation — the least glamorous, most failure-prone part of
 * this app, per its own spec comment. Turns per-recipe ingredient
 * contributions into grocery lines:
 *
 *   - Same exact unit → summed directly, unit unchanged (the common case;
 *     no conversion, no surprise).
 *   - Different units that share a known dimension (mass or volume) →
 *     summed via that dimension's base unit, then displayed in the largest
 *     unit actually among the contributors (see pickDisplayUnit) — not
 *     always the base unit itself. "1 quart + ¼ cup" combines into ONE
 *     line shown in quart, not 1005.5 ml. Never crosses mass ↔ volume
 *     (CLAUDE.md's conventions section, §5.3).
 *   - Different units with no known dimension in common (count-type units
 *     like clove/piece/bunch/can/pinch never convert into each other, nor
 *     into a mass/volume unit) → separate lines. This is exactly §5.3's
 *     own example: "Garlic — 5 cloves + 1 tbsp minced" renders as two
 *     lines because clove has no conversion table entry at all.
 *   - Unparseable amounts (amount === null) never get dropped (§5.3) —
 *     they collapse into a single name-only line per ingredient, not one
 *     per contributing recipe.
 *   - Bare fragment names left over from a failed ingredient match
 *     ("boneless", "Reserved flour") ARE dropped — see isFragmentaryName —
 *     because they were never a purchasable item to begin with, not
 *     because their quantity failed to parse.
 *
 * Each resulting line carries its own `sources` — the contributions that
 * fed it — which is directly what §6.5.1's why-sheet renders per line,
 * not a separate reconciliation step.
 */

const MASS_TO_GRAMS: Record<string, number> = { g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237 }
const VOLUME_TO_ML: Record<string, number> = {
  ml: 1, l: 1000, tsp: 4.92892, tbsp: 14.7868, cup: 236.588, fl_oz: 29.5735, quart: 946.353,
}

// Largest-to-smallest, used only to pick a *display* unit for a genuinely
// mixed-unit sum (see pickDisplayUnit) — not the base unit used for the
// underlying arithmetic, which is still always g/ml (toBase/fromBase).
const UNIT_MAGNITUDE_ORDER: Record<'mass' | 'volume', string[]> = {
  mass: ['kg', 'lb', 'oz', 'g'],
  volume: ['l', 'quart', 'cup', 'fl_oz', 'tbsp', 'tsp'],
}

function dimensionOf(unit: string): 'mass' | 'volume' | null {
  if (unit in MASS_TO_GRAMS) return 'mass'
  if (unit in VOLUME_TO_ML) return 'volume'
  return null
}

function toBase(amount: number, unit: string, dim: 'mass' | 'volume'): number {
  return dim === 'mass' ? amount * MASS_TO_GRAMS[unit] : amount * VOLUME_TO_ML[unit]
}

function fromBase(amountBase: number, unit: string, dim: 'mass' | 'volume'): number {
  return dim === 'mass' ? amountBase / MASS_TO_GRAMS[unit] : amountBase / VOLUME_TO_ML[unit]
}

/**
 * A mixed-unit sum used to always land on the dimension's base unit (ml or
 * g) — arithmetically honest, but "neutral oil — 1005½ ml" isn't a unit any
 * of the household's stores sell oil in (found live, see the §8.4a review
 * that added this). Converting the total into the *largest unit actually
 * among the contributors* instead — quart, not ml, for "1 quart + ¼ cup" —
 * keeps the number in a unit a shopper can act on, at the cost of an
 * occasionally-uneven fraction (1.06 quart rather than a clean glyph).
 * That trade is the right one: a slightly awkward decimal in a real unit
 * beats an exact number in a unit nobody shops in.
 */
function pickDisplayUnit(units: Set<string>, dim: 'mass' | 'volume'): string {
  const largest = UNIT_MAGNITUDE_ORDER[dim].find((u) => units.has(u))
  // Every unit in `units` was already confirmed to be in this dimension by
  // dimensionOf/bucketKey, so `largest` is always found — the fallback below
  // is unreachable defensive code, not a real path.
  return largest ?? UNIT_MAGNITUDE_ORDER[dim][UNIT_MAGNITUDE_ORDER[dim].length - 1]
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
 * Prep-adjective fragments and "Reserved X" leftovers from ingredient-
 * extraction match failures ("boneless", "Reserved flour", "Reserved
 * water") — found live in the "Other" bucket, per the §8.4a review. These
 * are never purchasable items in their own right: "boneless" describes a
 * cut, it isn't a thing to buy, and "Reserved flour" refers back to flour
 * that's already on the list from wherever it was first measured out.
 * Shipping them as full-width grocery-item names is exactly the internal-
 * machinery leak "hide the machinery" forbids, so they're filtered out of
 * contribution lists before aggregation ever groups them into a line.
 *
 * Deliberately narrower than, and does not weaken, §5.3's "a grocery item
 * is never dropped because its quantity failed to parse": that rule
 * protects a contribution with a *real ingredient name* but an unparseable
 * amount — see the 'unparsed' bucket below, still a name-only line, still
 * never dropped. This filter only ever removes a contribution whose *name*
 * was never a real item to begin with, and only when it's a single bare
 * word (so "boneless chicken thighs" — a real, if unmatched, description —
 * is kept) or the literal "Reserved ..." prefix.
 */
const FRAGMENT_WORDS = new Set([
  'boneless', 'skinless', 'minced', 'chopped', 'diced', 'sliced', 'cooked',
  'raw', 'fresh', 'frozen', 'ground', 'crushed', 'peeled', 'trimmed',
  'cubed', 'shredded', 'grated', 'melted', 'softened', 'halved', 'quartered',
  'julienned', 'deveined', 'drained', 'rinsed', 'unsalted', 'salted', 'uncooked',
])

function isFragmentaryName(name: string): boolean {
  const trimmed = name.trim()
  if (trimmed.length === 0) return false
  if (/^reserved\s+/i.test(trimmed)) return true
  if (/\s/.test(trimmed)) return false // multi-word descriptors are real content, not filtered
  return FRAGMENT_WORDS.has(trimmed.toLowerCase())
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
 *   - `kind` distinguishes a staple line from a meal/component-driven
 *     one. An ingredient can be simultaneously plan-needed (unparsed, no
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
  kind: 'meal' | 'staple' = 'meal',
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
  // Fragment names never had an ingredient master row (that's *why* they're
  // still bare extraction text) — the ingredientId === null guard keeps
  // this from ever touching a contribution that resolved to a real
  // ingredient, however that ingredient's own name happens to be spelled.
  const usable = contributions.filter(
    (c) => !(c.ingredientId === null && c.displayName !== null && isFragmentaryName(c.displayName)),
  )

  const groups = new Map<string, Contribution[]>()
  for (const c of usable) {
    const key = groupKey(c)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(c)
  }

  const lines: AggregatedLine[] = []

  for (const groupContributions of groups.values()) {
    const buckets = new Map<string, Contribution[]>()
    for (const c of groupContributions) {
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
          // Genuinely mixed units within one dimension — sum in the base
          // unit (unavoidable to combine them honestly), then convert the
          // total into the largest unit actually among the contributors so
          // the shopper sees a unit they'd actually buy in. Still never
          // crosses mass ↔ volume.
          const totalBase = bucket.reduce((sum, c) => sum + toBase(c.amount!, c.unit!, dim), 0)
          const displayUnit = pickDisplayUnit(units, dim)
          const total = round3(fromBase(totalBase, displayUnit, dim))
          lines.push({
            ingredientId, displayName, amountTotal: total, unit: displayUnit,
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
