/**
 * §6.5 generation logic (steps 1–7) — pure computation, no D1 here. The
 * D1-wiring layer (routes/grocery.ts) fetches the rows this needs and
 * writes the result back; this file only decides *what the list should
 * contain*, which is what makes it unit-testable without a live database
 * (same split as recipe-mappers.ts / recipes.ts).
 *
 * §6.5 steps covered:
 *   1. Union the ingredients of every planned meal.
 *   2. Plus the ingredients of every required component not currently in
 *      stock — D4, resolved automatically.
 *   3. Minus items whose pantry_state = in_stock, unless manual_override.
 *   4. Plus Auto-Trigger staples flagged low/out — shipped as a SEPARATE
 *      collapsed section (see buildStapleLines below), not interleaved
 *      into the aisles. 252 ingredients are Auto-Trigger and 251 are
 *      out_of_stock in the real data; interleaving all 251 would drown
 *      the ~30 meal-driven lines and directly undermine G2 ("Sebastian
 *      stops double-checking the list"). §6.6's real trigger — "not
 *      purchased in 3× its frequency window" — needs purchase history
 *      that doesn't exist yet; this is the honest stand-in until it does.
 *   5. Plus anything manually added — handled entirely at the ops layer
 *      (grocery.add_manual), never touched by this file.
 *   6. Aggregate quantities — aggregate.ts.
 *   7. Group by store, then aisle — routing.ts, applied here at
 *      generation time and stored directly on the row (matches the
 *      schema's own store/aisle columns).
 */
import { aggregateContributions, lineIdentityKey, type Contribution, type GrocerySource, type QuantityBucket } from './aggregate'
import { resolveAisle, resolveStore } from './routing'
// The SAME normalizer import/match.ts uses for matching recipe-ingredient
// text to a master ingredient — deliberately NOT aggregate.ts's weaker
// normalizeDisplayName (trim + lowercase only). `ingredient_text_rules`
// (migration 0008) is keyed by this normalizer, so matching against it with
// anything else would silently under-match. See isNeverPurchased below.
import { normalizeForMatch } from '../shared/units'

// Slot (breakfast/lunch/dinner/batch_prep) doesn't affect what ingredients
// a planned meal contributes — every slot's ingredients go on the list
// equally — so it's deliberately not part of this input shape.
export interface PlannedEntry {
  recipeId: number
  assignedDate: string | null
}

export interface RecipeIngredientRow {
  recipeId: number
  ingredientId: number | null
  displayText: string | null
  amount: number | null
  unit: string | null
}

/** A recipe_components row with is_required = 1 — the ones D4 resolves. */
export interface RequiredComponentLink {
  recipeId: number // the meal that requires it
  componentRecipeId: number
}

export interface IngredientMeta {
  id: number
  defaultStore: string | null
  groceryLocation: string[]
  sourcingType: string | null // 'Auto-Trigger' | 'By Exception' | null
}

export interface PantryEntry {
  status: 'in_stock' | 'out_of_stock' | 'low'
  manualOverride: boolean
}

export interface GenerateInput {
  /** meal_plan_entries for this plan — caller excludes status='skipped'; 'cooked' still counts (its ingredients were legitimately needed) but is included on purpose, documented here rather than silently assumed. */
  entries: PlannedEntry[]
  recipeIngredientsByRecipe: Map<number, RecipeIngredientRow[]>
  requiredComponentLinks: RequiredComponentLink[]
  /** recipe ids of components currently in_stock (component_stock.in_stock = 1) */
  componentInStock: Set<number>
  ingredientMeta: Map<number, IngredientMeta>
  pantry: Map<number, PantryEntry>
  /**
   * Phase 8 (migration 0008) — real ingredient rows explicitly flagged
   * `never_purchase = 1`. See `isNeverPurchased` below for what this means
   * and, importantly, what it does NOT mean.
   */
  neverPurchaseIngredients: Set<number>
  /**
   * Phase 8 — unmatched `display_text` lines explicitly flagged never-buy
   * via `ingredient_text_rules` (action = 'never_purchase'). Already
   * normalized with `normalizeForMatch` by the caller (routes/grocery.ts),
   * so this set's members are ready to compare directly against
   * `normalizeForMatch(displayText)` — no further normalization here.
   */
  neverPurchaseTexts: Set<string>
  /**
   * Phase 2 — `ingredient_text_rules` with action = 'link' (`normalized_text` → `ingredient_id`).
   * Optional so existing test fixtures remain compatible.
   */
  linkTextRules?: Map<string, number>
  /**
   * Phase 2 — `ingredient_text_rules` with action = 'split' (`normalized_text` → `ingredient_ids`).
   * Optional so existing test fixtures remain compatible.
   */
  splitTextRules?: Map<string, number[]>
}

export interface GeneratedLine {
  ingredientId: number | null
  displayName: string | null
  amountTotal: number | null
  unit: string | null
  quantities: QuantityBucket[]
  source: 'from_meal' | 'from_component' | 'staple'
  /**
   * True (2026-09-14) when a planned meal genuinely asked for this line but
   * the pantry says we already have it. Such a line is NOT a shopping line
   * — routes/grocery.ts serves it in its own collapsed section — but it is
   * a real row with real `sources`, so the shopper can see which meal
   * wanted it and say "actually, I'm out". See `isPantryExcluded`.
   *
   * Deliberately a FLAG rather than a fifth `source` value: `source`
   * records where a line came from (still true — it came from a meal or a
   * component) and this records what we currently believe about the
   * pantry. Keeping them separate also meant migration 0011 is one ADD
   * COLUMN instead of a rebuild of `grocery_items`, which holds live
   * checked-off shopping state and has nine-table-rebuild hazards on D1
   * (CLAUDE.md, C-1). Never true on a staple line — a staple is already
   * defined as something the pantry says is out.
   */
  pantryCovered: boolean
  store: string
  aisle: string
  sources: GrocerySource[] // empty for staple lines — no single recipe to attribute
}

/**
 * Step 3: covered by the pantry when in_stock and not manually overridden
 * onto the list.
 *
 * WHAT CHANGED, 2026-09-14, and why it matters more than it looks. This
 * predicate used to DELETE the line — `ingredientRowsToContributions`
 * filtered on it and the ingredient simply never appeared. That is how a
 * planned meal could ask for turmeric, cinnamon, Greek yogurt and lemon
 * and none of the four reached the shopper: the pantry said we had them.
 * Often true, but 165 ingredients carry an `in_stock` flag inherited from
 * the Notion migration that nobody has ever audited, and the shopper had
 * no way at all to tell "we already have it" from "the app lost it".
 *
 * So this is now a PARTITION, not a filter. The line is still built, still
 * carries its `grocery_item_sources` attribution (which meal wanted it),
 * and still lands on the list — just as `source = 'pantry_covered'`, which
 * routes/grocery.ts serves in its own collapsed section rather than in the
 * aisles. See `buildMealDrivenLines`.
 *
 * Note the deliberate asymmetry with `isNeverPurchased`, which still drops
 * silently. "We have it right now" is the app's inference off a stale flag
 * and must be visible and reversible; "we never buy this" is an explicit
 * standing decision the household already made, and re-surfacing it every
 * rebuild would just be nagging.
 */
function isPantryExcluded(ingredientId: number | null, pantry: Map<number, PantryEntry>): boolean {
  if (ingredientId === null) return false // display-text-only lines have no pantry row — never excluded (§5.3)
  const entry = pantry.get(ingredientId)
  if (!entry) return false
  return entry.status === 'in_stock' && !entry.manualOverride
}

/**
 * Phase 8 (migration 0008) — true when this line is covered by an explicit
 * household "never buy this" flag: either a real ingredient row
 * (`ingredients.never_purchase = 1`, matched by id) or, for a line with no
 * linked ingredient at all, an `ingredient_text_rules` entry recorded
 * against its normalized display text.
 *
 * IMPORTANT — this is NOT the same rule as CLAUDE.md's "a grocery item is
 * never dropped because its quantity failed to parse. Degrade to a
 * name-only line." That rule exists to stop the APP from silently losing
 * something it failed to understand — a parsing shortfall must never be
 * read as "this isn't a real item." This predicate is the opposite
 * direction entirely: the household has explicitly told the app, out of
 * band, "this specific line is not a shopping item" (a staple that's
 * always on hand, or a junk unmatched-text row that was never really an
 * ingredient in the first place). A parse failure must always still
 * produce a line; this flag must always suppress one. They read as similar
 * ("something is missing from the list") but are opposite in cause and
 * intent, which is exactly why a future reader could plausibly conflate
 * them and "fix" one by breaking the other — hence spelling it out here.
 */
function isNeverPurchased(ingredientId: number | null, displayText: string | null, input: GenerateInput): boolean {
  if (ingredientId !== null) return input.neverPurchaseIngredients.has(ingredientId)
  return input.neverPurchaseTexts.has(normalizeForMatch(displayText ?? ''))
}

/**
 * Splits a recipe's rows into the ones to buy and the ones the pantry says
 * we already have. Never-purchase rows fall out of both — see
 * `isPantryExcluded`'s note on why those two behave differently.
 */
function ingredientRowsToContributions(
  rows: RecipeIngredientRow[],
  source: 'from_meal' | 'from_component',
  assignedDate: string | null,
  input: GenerateInput,
): { needed: Contribution[]; covered: Contribution[] } {
  const needed: Contribution[] = []
  const covered: Contribution[] = []
  for (const row of rows) {
    if (isNeverPurchased(row.ingredientId, row.displayText, input)) continue

    if (row.ingredientId === null && row.displayText !== null) {
      const key = normalizeForMatch(row.displayText)
      const linkedId = input.linkTextRules?.get(key)
      if (linkedId !== undefined) {
        if (isNeverPurchased(linkedId, null, input)) continue
        const contribution: Contribution = {
          recipeId: row.recipeId,
          source,
          ingredientId: linkedId,
          displayName: null,
          amount: row.amount,
          unit: row.unit,
          assignedDate,
        }
        if (isPantryExcluded(linkedId, input.pantry)) covered.push(contribution)
        else needed.push(contribution)
        continue
      }

      const splitIds = input.splitTextRules?.get(key)
      if (splitIds && splitIds.length > 0) {
        for (const targetId of splitIds) {
          if (isNeverPurchased(targetId, null, input)) continue
          const contribution: Contribution = {
            recipeId: row.recipeId,
            source,
            ingredientId: targetId,
            displayName: null,
            amount: row.amount,
            unit: row.unit,
            assignedDate,
          }
          if (isPantryExcluded(targetId, input.pantry)) covered.push(contribution)
          else needed.push(contribution)
        }
        continue
      }
    }

    const contribution: Contribution = {
      recipeId: row.recipeId,
      source,
      ingredientId: row.ingredientId,
      displayName: row.displayText,
      amount: row.amount,
      unit: row.unit,
      assignedDate,
    }
    if (isPantryExcluded(row.ingredientId, input.pantry)) covered.push(contribution)
    else needed.push(contribution)
  }
  return { needed, covered }
}

function resolveStoreAisle(ingredientId: number | null, ingredientMeta: Map<number, IngredientMeta>): { store: string; aisle: string } {
  const meta = ingredientId !== null ? ingredientMeta.get(ingredientId) : undefined
  return {
    store: resolveStore(meta?.defaultStore ?? null),
    aisle: resolveAisle(meta?.groceryLocation ?? []),
  }
}

/** Steps 1–3, 6, 7 — the meal- and component-driven lines. */
/** Nulls sort last — an unassigned meal never wins the day chip over a dated one. */
function isEarlierDate(candidate: string | null, current: string | null): boolean {
  if (candidate === null) return false
  if (current === null) return true
  return candidate < current
}

/**
 * Component recursion depth cap. A component requiring a component is
 * legal in the schema (`recipe_components.recipe_id` has no is_component
 * check on the PARENT side) and there are zero such rows in production
 * today — which is exactly why the single-level walk this replaced looked
 * correct for a year. Two levels is already beyond anything the library
 * models; the cap exists so a cycle or a pathological chain degrades into
 * a bounded walk rather than hanging a rebuild.
 */
const MAX_COMPONENT_DEPTH = 5

export function buildMealDrivenLines(input: GenerateInput): GeneratedLine[] {
  const contributions: Contribution[] = []
  const coveredContributions: Contribution[] = []
  /** componentRecipeId → earliest assigned_date among the meals requiring it. */
  const neededComponents = new Map<number, string | null>()

  function take(rows: RecipeIngredientRow[], source: 'from_meal' | 'from_component', assignedDate: string | null) {
    const { needed, covered } = ingredientRowsToContributions(rows, source, assignedDate, input)
    contributions.push(...needed)
    coveredContributions.push(...covered)
  }

  /** Records a required, not-in-stock component, keeping the earliest date. */
  function requireComponent(componentRecipeId: number, assignedDate: string | null): boolean {
    if (input.componentInStock.has(componentRecipeId)) return false
    const existing = neededComponents.get(componentRecipeId)
    if (existing === undefined) {
      neededComponents.set(componentRecipeId, assignedDate)
      return true
    }
    if (isEarlierDate(assignedDate, existing)) neededComponents.set(componentRecipeId, assignedDate)
    return false
  }

  for (const entry of input.entries) {
    // Step 1: this meal's own ingredients.
    const ownRows = input.recipeIngredientsByRecipe.get(entry.recipeId) ?? []
    take(ownRows, 'from_meal', entry.assignedDate)

    // Step 2 / D4: required components not currently in stock. The day
    // chip is carried through from the PARENT meal's assignedDate (§6.5.1
    // — "the day chip, carried through") even though attribution is to
    // the component recipe itself, since the component's own ingredient
    // list is what actually specifies the quantities.
    const requiredLinks = input.requiredComponentLinks.filter((link) => link.recipeId === entry.recipeId)
    for (const link of requiredLinks) {
      // Each out-of-stock component is resolved ONCE per rebuild, even when
      // several planned meals require it — see `neededComponents` below.
      requireComponent(link.componentRecipeId, entry.assignedDate)
    }
  }

  /**
   * Resolve each required, out-of-stock component exactly once.
   *
   * Found live during Phase 3's verification, and it was a hard failure,
   * not a rounding issue: contributing a component's ingredients once per
   * requesting meal produced two `Contribution`s carrying the SAME
   * `recipeId` (the component's own — attribution is to the component, see
   * below). Those land in one aggregated line, `toSources` emitted two
   * source rows for the same recipe, and `grocery_item_sources`'
   * UNIQUE (grocery_item_id, recipe_id) rejected the batch — 500ing the
   * whole rebuild, so the grocery list silently stopped updating entirely.
   * Two planned meals sharing one required component is completely ordinary
   * (Barbacoa Nachos + Birria Tacos both need Barbacoa), so this was
   * reachable from day one of Phase 2A; it just needed a plan that
   * contained the pair.
   *
   * Resolving once is also the semantically correct quantity under today's
   * model: `component_stock.in_stock` is a boolean, not a count, so the
   * whole app already assumes one batch is made. §6.10 (F10, P1) is where
   * yields arrive and "three meals off one component tells you whether one
   * batch covers it or you need two" becomes answerable — until then,
   * double-counting would be a guess dressed up as arithmetic.
   *
   * The day chip carried through is the EARLIEST requesting meal's (§6.5.1
   * — "the day chip, carried through"): the component has to exist by the
   * first meal that needs it.
   */
  //
  // Walked as a QUEUE rather than a single pass (2026-09-14): a component
  // can itself require a component, and the flat `for (const [id] of
  // neededComponents)` this replaced only ever read links whose
  // `recipe_id` was a PLANNED MEAL. A sub-component's ingredients were
  // therefore unreachable — not "deprioritised", never fetched at all.
  // Zero rows in production hit this today, which is why 1245 tests and a
  // year of daily use never surfaced it; it would have bitten silently the
  // first time a marinade was factored out of a sauce. `requireComponent`
  // returning false for an already-seen id is what terminates a cycle.
  const queue: Array<{ recipeId: number; assignedDate: string | null; depth: number }> = [...neededComponents].map(
    ([recipeId, assignedDate]) => ({ recipeId, assignedDate, depth: 0 }),
  )
  while (queue.length > 0) {
    const { recipeId, assignedDate, depth } = queue.shift()!
    const componentRows = input.recipeIngredientsByRecipe.get(recipeId) ?? []
    take(componentRows, 'from_component', assignedDate)
    if (depth >= MAX_COMPONENT_DEPTH) continue
    for (const link of input.requiredComponentLinks) {
      if (link.recipeId !== recipeId) continue
      if (requireComponent(link.componentRecipeId, assignedDate)) {
        queue.push({ recipeId: link.componentRecipeId, assignedDate, depth: depth + 1 })
      }
    }
  }

  // Step 6: aggregate. The two partitions are aggregated SEPARATELY so a
  // covered contribution can never sum into a to-buy line's quantity —
  // "we have the turmeric" must not quietly change how much cumin the
  // list asks for.
  const aggregated = aggregateContributions(contributions)
  const aggregatedCovered = aggregateContributions(coveredContributions)

  // Step 7: resolve store/aisle per line.
  return [
    ...aggregated.map((line) => ({
      ingredientId: line.ingredientId,
      displayName: line.displayName,
      amountTotal: line.amountTotal,
      unit: line.unit,
      quantities: line.quantities,
      source: line.source,
      pantryCovered: false,
      ...resolveStoreAisle(line.ingredientId, input.ingredientMeta),
      sources: line.sources,
    })),
    ...aggregatedCovered.map((line) => ({
      ingredientId: line.ingredientId,
      displayName: line.displayName,
      amountTotal: line.amountTotal,
      unit: line.unit,
      quantities: line.quantities,
      source: line.source,
      pantryCovered: true,
      ...resolveStoreAisle(line.ingredientId, input.ingredientMeta),
      sources: line.sources,
    })),
  ]
}

/**
 * Step 4 — the collapsed "Staples you may be out of" section. Every
 * Auto-Trigger ingredient currently out_of_stock or low, independent of
 * the plan. No per-recipe sources (nothing planned asked for it).
 */
export function buildStapleLines(input: GenerateInput): GeneratedLine[] {
  const lines: GeneratedLine[] = []
  for (const [ingredientId, entry] of input.pantry) {
    if (entry.status !== 'out_of_stock' && entry.status !== 'low') continue
    const meta = input.ingredientMeta.get(ingredientId)
    if (meta?.sourcingType !== 'Auto-Trigger') continue
    // Phase 8 — a staple the household has explicitly flagged never-buy
    // stops surfacing here, same predicate as the meal-driven path above.
    // A staple line is always ingredientId-keyed (never display-text-only),
    // so this only ever checks the ingredient-id half of isNeverPurchased.
    if (isNeverPurchased(ingredientId, null, input)) continue
    lines.push({
      ingredientId,
      displayName: null,
      amountTotal: null,
      unit: null,
      quantities: [],
      source: 'staple',
      pantryCovered: false,
      ...resolveStoreAisle(ingredientId, input.ingredientMeta),
      sources: [],
    })
  }
  return lines
}

export function buildGroceryLines(input: GenerateInput): GeneratedLine[] {
  return [...buildMealDrivenLines(input), ...buildStapleLines(input)]
}

// ── Rebuild reconciliation — merge, never clobber ──────────────────────

export interface ExistingGroceryItem {
  id: number
  ingredientId: number | null
  displayName: string | null
  unit: string | null
  amountTotal: number | null
  quantitiesJson?: string | null
  source: 'from_meal' | 'from_component' | 'manual' | 'staple'
  pantryCovered: boolean
  status: 'needed' | 'bought' | 'skipped'
  // The three below exist solely so an unchanged row can be recognised as
  // unchanged and skipped — see `isUnchanged` and the Phase 4 note on
  // `reconcileGroceryItems`. They are not part of line identity.
  store: string | null
  aisle: string | null
  hasSources: boolean
}

export interface ReconcileResult {
  /** New rows to insert, status defaults to 'needed'. */
  toInsert: GeneratedLine[]
  /**
   * Existing rows whose amount/unit/store/aisle/sources should refresh —
   * status, resolved_at, resolved_by, skip_reason, substituted_ingredient_id
   * are left untouched by this update. Rows that matched a computed line but
   * would be rewritten to exactly what they already hold are **omitted**
   * (see `isUnchanged`); they are still treated as matched, so they are
   * never deleted.
   */
  toUpdate: Array<{ id: number; line: GeneratedLine }>
  /** Existing 'needed' rows no longer justified by the current plan — safe to delete. */
  toDeleteIds: number[]
}

/**
 * A rebuild must merge into the existing list, never clobber it:
 *   - `manual` items are entirely outside generation — untouched, always.
 *   - An item already `bought` or `skipped` keeps that status even if it
 *     still matches a computed line (refreshed in place) or no longer
 *     does (left alone rather than deleted) — that decision was already
 *     made this trip.
 *   - A `needed` item that no longer matches any computed line is
 *     removed, so the list keeps honestly reflecting the current plan.
 *
 * Phase 8 note: an ingredient (or text) newly flagged never-purchase needs
 * NO special handling here. `isNeverPurchased` already stops it from
 * appearing in `computed` on the next rebuild, so its existing `needed`
 * row simply falls into the ordinary "no longer matches" branch above and
 * gets deleted like any other dropped-from-the-plan line — a `bought` or
 * `skipped` row for it is left alone by the same existing rule. Documented
 * so nobody goes looking for a never-purchase-specific delete path that
 * was never added on purpose.
 */
// from_meal and from_component deliberately SHARE one namespace, since a
// single ingredient pulled in both directly and via a required component
// legitimately merges into one line (aggregateContributions already does
// this via `lineSource`). 'staple' and 'pantry_covered' each get their own
// and must never merge with either — or with each other.
//
// The separate 'pantry' namespace is what makes the covered→needed
// transition clean. Mark something out of stock and the next rebuild stops
// computing its pantry line (deleted by the ordinary "no longer matches"
// rule) and computes a meal line instead (inserted fresh). Sharing the
// 'meal' namespace would instead UPDATE the row in place and let it carry
// a stale `bought`/`skipped` status across a change of meaning.
function keyKind(source: string, pantryCovered: boolean): 'meal' | 'staple' | 'pantry' {
  if (source === 'staple') return 'staple'
  if (pantryCovered) return 'pantry'
  return 'meal'
}

/**
 * A matched row that would be rewritten to exactly what it already holds.
 *
 * Phase 4, measured against remote D1: the staple section is ~250-310 rows
 * and almost none of them change between rebuilds (a staple line carries no
 * amount, no unit and no sources — only its store/aisle, which only move if
 * the ingredient master is edited). Emitting an UPDATE plus a sources DELETE
 * for every one of them was most of a rebuild's write volume, and against
 * remote D1 that pushed the whole request past the client's abort bound —
 * which cancels the Worker mid-write and leaves a half-built list. See
 * docs/PROGRESS.md's Phase 4 section.
 *
 * `hasSources` is what makes skipping the sources DELETE safe rather than
 * merely likely-safe: a row is only skippable when it has no source rows
 * today AND the computed line asks for none. Identity already keeps staples
 * in their own namespace (`keyKind`), so in practice this is the staple
 * case — but it is checked, not assumed.
 */
function serializeQuantities(quantities: QuantityBucket[]): string | null {
  return quantities.length > 0 ? JSON.stringify(quantities) : null
}

function isUnchanged(item: ExistingGroceryItem, line: GeneratedLine): boolean {
  return (
    item.amountTotal === line.amountTotal &&
    item.unit === line.unit &&
    (item.quantitiesJson ?? null) === serializeQuantities(line.quantities) &&
    item.source === line.source &&
    item.pantryCovered === line.pantryCovered &&
    item.store === line.store &&
    item.aisle === line.aisle &&
    !item.hasSources &&
    line.sources.length === 0
  )
}

function pickSurvivor(candidates: ExistingGroceryItem[]): ExistingGroceryItem | undefined {
  if (candidates.length === 0) return undefined
  return [...candidates].sort((a, b) => {
    const aResolved = a.status !== 'needed' ? 0 : 1
    const bResolved = b.status !== 'needed' ? 0 : 1
    if (aResolved !== bResolved) return aResolved - bResolved
    const aManual = a.source === 'manual' ? 1 : 0
    const bManual = b.source === 'manual' ? 1 : 0
    if (aManual !== bManual) return aManual - bManual
    return a.id - b.id
  })[0]
}

export function reconcileGroceryItems(existing: ExistingGroceryItem[], computed: GeneratedLine[]): ReconcileResult {
  const managed = existing.filter((item) => item.source !== 'manual')
  const manualItems = existing.filter((item) => item.source === 'manual')

  const managedByKey = new Map<string, ExistingGroceryItem[]>()
  for (const item of managed) {
    const k = lineIdentityKey(item.ingredientId, item.displayName, keyKind(item.source, item.pantryCovered))
    if (!managedByKey.has(k)) managedByKey.set(k, [])
    managedByKey.get(k)!.push(item)
  }

  const manualByKey = new Map<string, ExistingGroceryItem[]>()
  for (const item of manualItems) {
    const k = lineIdentityKey(item.ingredientId, item.displayName, 'meal')
    if (!manualByKey.has(k)) manualByKey.set(k, [])
    manualByKey.get(k)!.push(item)
  }

  const toInsert: GeneratedLine[] = []
  const toUpdate: Array<{ id: number; line: GeneratedLine }> = []
  const matchedIds = new Set<number>()
  const absorbedManualKeys = new Set<string>()

  for (const line of computed) {
    const kind = keyKind(line.source, line.pantryCovered)
    const key = lineIdentityKey(line.ingredientId, line.displayName, kind)
    const managedMatches = (managedByKey.get(key) ?? []).filter((item) => !matchedIds.has(item.id))
    const manualMatches = kind === 'meal' ? (manualByKey.get(key) ?? []).filter((item) => !matchedIds.has(item.id)) : []
    if (kind === 'meal' && manualMatches.length > 0) absorbedManualKeys.add(key)

    const match = pickSurvivor([...managedMatches, ...manualMatches])
    if (match) {
      // Matched counts as matched whether or not it needs rewriting — a
      // skipped/bought row must never fall through to `toDeleteIds` below.
      matchedIds.add(match.id)
      if (match.source === 'manual' || !isUnchanged(match, line)) {
        toUpdate.push({ id: match.id, line })
      }
    } else {
      toInsert.push(line)
    }
  }

  const toDeleteIds = [
    ...managed.filter((item) => !matchedIds.has(item.id) && item.status === 'needed').map((item) => item.id),
    ...manualItems
      .filter((item) => {
        if (matchedIds.has(item.id) || item.status !== 'needed') return false
        return absorbedManualKeys.has(lineIdentityKey(item.ingredientId, item.displayName, 'meal'))
      })
      .map((item) => item.id),
  ]

  return { toInsert, toUpdate, toDeleteIds }
}
