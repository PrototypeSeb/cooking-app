import { normalizeForMatch, singularize } from '../shared/units'

/**
 * Near-duplicate INGREDIENT MASTER rows — the ones a merge would fix.
 *
 * WHY THIS IS A DIFFERENT PROBLEM FROM /api/cleanup/unmatched. That queue
 * links a `recipe_ingredients.display_text` with no `ingredient_id` to an
 * existing master row: text → record. This one compares master rows to
 * each other: record → record. The 2026-08-20 pass fixed a transform-time
 * matching gap that had created duplicates in bulk, but now that both
 * members of the household can create an ingredient from Quick-add, from
 * the recipe editor, and from the cleanup queue's own "Create as new",
 * duplicates arrive one at a time instead — and `ingredient.merge` was
 * only ever reachable from IngredientDetailModal, which is mounted from
 * Grocery and RecipeDetail. There was no screen that would ever show you
 * two similar rows side by side.
 *
 * ## How pairs are found, and why not `matchDescriptor`
 *
 * `matchDescriptor` answers "which master row does this free text mean?",
 * which is asymmetric and confidence-ranked against the whole master list.
 * Here both sides are master rows, the relation is symmetric, and the
 * output has to be a small reviewable list rather than a best guess. So
 * this uses the same NORMALIZERS (`normalizeForMatch`, `singularize` —
 * deliberately shared, so "Scallion" and "Scallions" collapse the same way
 * here as everywhere else) with its own symmetric comparison on top.
 *
 * Three tiers, strongest first, and a pair is reported once at its best
 * tier:
 *
 *   `identical`   — same normalized, singularized name. Two rows that are
 *                   the same word. Almost always a real merge.
 *   `contained`   — one name's significant words are a subset of the
 *                   other's ("Olive Oil" vs "Extra Virgin Olive Oil").
 *                   Often a merge, sometimes deliberately distinct.
 *   `overlapping` — most significant words shared. Needs a human.
 *
 * KNOWN LIMITATION, stated rather than papered over: a pure SPELLING
 * variant of a single significant word is not caught. "Greek Yogurt" and
 * "Greek Yoghurt" share only one significant word, and `overlapping`
 * requires two — because the alternative is treating every pair sharing
 * one word as a candidate, which makes "Red Onion"/"Red Wine Vinegar" a
 * proposal and the list noise. Catching spelling variants properly needs
 * edit distance, which is a real feature rather than a tweak to this
 * threshold; it is not here, and loosening `shared >= 2` is not the way to
 * add it.
 *
 * ## What is deliberately NOT here
 *
 * No auto-merge, not even for `identical`. `ingredient.merge` is a HARD
 * DELETE of the source row with no undo (D-27, and D-28 on why its writes
 * are exempt from last-write-wins), so every pair is a proposal and the
 * decision stays a human one — the same reason `npm run images:source`
 * has a review step between fetch and apply.
 *
 * No `never_purchase = 0` filter either, unlike getPantry. A never-buy row
 * is exactly the kind of thing that gets duplicated by accident (someone
 * re-creates it because it stopped showing up), so hiding them here would
 * hide a real case.
 */

/*
 * A NOTE ON PARENTHETICALS, because the obvious move here is wrong.
 *
 * An earlier version stripped "(...)" before comparing, to stop
 * "Guacamole (Store-Bought)" and "Hummus (Store-Bought)" matching on
 * their shared suffix. Run against the real table, that fix immediately
 * caused a worse bug: "Tomato (Big)", "Tomato (Cherry)" and "Tomato
 * (Roma)" all collapsed to "tomato" and were reported as three duplicate
 * pairs — when the parenthetical is the ONLY thing distinguishing three
 * genuinely different ingredients that 44 recipe lines point at.
 *
 * Parentheses do both jobs in this data (packaging notes AND the
 * distinguishing detail), so they cannot be treated as either. They stay
 * in, and the head-noun rule below handles the store-bought case on its
 * own: "guacamole store bought" and "hummus store bought" are the same
 * length, so neither contains the other.
 */

/**
 * Words that never change WHICH ingredient something is.
 *
 * Deliberately tiny, and everything in it was checked against the real
 * library. The tempting additions are all wrong here:
 *
 *   - `toasted` — "Toasted Sesame Oil" is a different product from sesame
 *     oil, and CLAUDE.md already calls it out by name.
 *   - `dark` / `light` — dark and light soy sauce are different bottles.
 *   - `whole` — whole milk is not milk.
 *   - `ground` / `dried` — ground beef is not beef; dried chiles are not
 *     fresh chiles.
 *
 * Getting this wrong proposes a merge, and a merge is a hard delete with
 * no undo (D-27). A word only belongs here if the two names it separates
 * would genuinely be bought as the same item.
 */
const QUALIFIERS = new Set(['extra', 'virgin', 'organic', 'fresh', 'pure', 'the', 'and', 'of', 'a'])

interface IngredientRow {
  id: number
  name: string
  ingredient_type: string | null
  default_store: string | null
  never_purchase: number
  usage_count: number
}

/**
 * Only two tiers survive, and the third was removed after measurement.
 *
 *   `identical` — the same words, allowing for plurals, case, and
 *                 punctuation. "Scallions"/"Scallion", "Sam's Club Olive
 *                 Oil"/"Sams Club Olive Oil".
 *   `contained` — one name is the other plus QUALIFIER words only.
 *                 "Olive Oil"/"Extra Virgin Olive Oil".
 *
 * WHAT WAS REMOVED, AND WHY IT MATTERS. An earlier version also had an
 * `overlapping` tier ("most significant words shared") and allowed
 * containment regardless of which words the longer name added. Run over
 * the real 486-row table it produced 160 pairs, of which almost none were
 * duplicates: "Avocado"/"Avocado Oil", "Bacon"/"Turkey Bacon",
 * "Banana"/"Banana Chips", "Milk"/"Almond Milk", "Apple Cider
 * Vinegar"/"Apples". Adding a word to an ingredient name usually makes it
 * a DIFFERENT ingredient, not a restatement of the same one.
 *
 * That list would have been actively dangerous rather than merely useless,
 * because the action it offers is an irreversible delete. So the rule is
 * now: same head noun, and every extra word a qualifier. Precision over
 * recall, deliberately — a missed duplicate stays in the data until
 * someone notices it, while a bad proposal invites destroying a real
 * ingredient and taking its recipe links with it.
 */
export type DuplicateKind = 'identical' | 'contained'

function significantWords(name: string): string[] {
  return normalizeForMatch(name)
    .split(' ')
    .filter((w) => w.length > 1)
    .map(singularize)
}

/**
 * The `identical` key. Single-character fragments are dropped because
 * `normalizeForMatch` turns punctuation into spaces, so "Sam's Club"
 * becomes "sam s club" while "Sams Club" becomes "sams club" — the same
 * name, split differently by an apostrophe. Brand and store names carry
 * most of the apostrophes in this data, and they are exactly the rows
 * people retype by hand.
 */
function identityKey(name: string): string {
  return significantWords(name).join(' ')
}

function toView(r: IngredientRow) {
  return {
    ingredientId: r.id,
    name: r.name,
    ingredientType: r.ingredient_type,
    defaultStore: r.default_store,
    neverPurchase: r.never_purchase === 1,
    usageCount: r.usage_count,
  }
}

/** Words of a name, singularised, punctuation-split, 1-char fragments
 * dropped. Unlike significantWords this keeps qualifier words — the vague
 * detector needs to know exactly which words the longer name adds. */
function significantWordsRaw(name: string): string[] {
  return normalizeForMatch(name).split(" ").filter((w) => w.length > 1).map(singularize)
}

/** Exported for its tests — the comparison is the whole substance here. */
export function classifyPair(aName: string, bName: string): DuplicateKind | null {
  const a = significantWords(aName)
  const b = significantWords(bName)
  if (a.length === 0 || b.length === 0) return null

  if (a.join(' ') === b.join(' ')) return 'identical'

  const [shortSide, longSide] = a.length <= b.length ? [a, b] : [b, a]

  // The head noun — the last significant word — is what the ingredient
  // actually IS. "Avocado Oil" is an oil; "Avocado" is an avocado. If the
  // heads differ, nothing else about the overlap matters.
  if (shortSide[shortSide.length - 1] !== longSide[longSide.length - 1]) return null

  if (!shortSide.every((w) => longSide.includes(w))) return null

  // Every word the longer name adds must be a qualifier. This is what
  // separates "Extra Virgin Olive Oil" (same oil) from "Turkey Bacon"
  // (not bacon) — both are containments, only one is a duplicate.
  const extra = longSide.filter((w) => !shortSide.includes(w))
  if (extra.length === 0 || !extra.every((w) => QUALIFIERS.has(w))) return null

  return 'contained'
}

/** Kept exported: Settings' hub count and the tests both read it. */
export { identityKey }


/**
 * A VAGUE row and the specific rows it might really be.
 *
 * A DIFFERENT QUESTION FROM `classifyPair`, which asks "are these two the
 * same thing?" and answers conservatively enough to return nothing on
 * current data. This asks "is this generic row actually one of these?",
 * which is the shape the real mess takes: the Notion import left catch-all
 * entries — `Vinegar`, `Flour`, `Steak`, `Tofu`, `Wings`, `Tomatoes` —
 * that sit beside seven specific vinegars and two specific tofus.
 *
 * ## The discriminator, and why it is usage rather than wording
 *
 * "Milk" vs "Coconut Milk" and "Flour" vs "All Purpose Flour" are the same
 * shape: a short name contained in a longer one, same head noun. Nothing
 * in the WORDS separates them. What separates them is how they are used —
 * `Milk` appears in 11 recipes and `Coconut Milk` in 5, so `Milk` is a
 * real generic pulling its weight; `Flour` appears in 2 and `All Purpose
 * Flour` in 16, so `Flour` is a straggler that should probably have been
 * the specific one all along.
 *
 * So: a pair is only surfaced when the vague row is used NO MORE than the
 * specific one. Measured against the real 486-row table, that rule alone
 * drops "Bacon"/"Turkey Bacon", "Milk"/"Coconut Milk", "Soy Sauce"/"Dark
 * Soy Sauce", "Potato"/"Sweet Potato", "Oregano"/"Dominican Oregano",
 * "Jalapeño"/"Pickled Jalapeño" and "Broccoli"/"Chinese Broccoli" — every
 * one of which is a genuine distinction — while keeping the stragglers.
 *
 * ## This tier needs a human and says so
 *
 * Unlike `identical`/`contained` these are NOT claims that two rows are
 * the same. "Salami"/"Dominican Salami" survives the rule and is a real
 * distinction (the one use is an Italian sandwich); so does "Wine"/
 * "Xiaoxing Wine". They are surfaced because they are worth a look, and
 * the UI labels them that way. The merge behind them is still the hard
 * delete it always was (D-27), still behind the same two-step confirm.
 */
export interface VagueGroup {
  ingredient: ReturnType<typeof toView>
  candidates: Array<ReturnType<typeof toView> & { adds: string }>
}

/** At most this many extra words before the longer name is a different
 * thing rather than a qualified version of the same one — "Honey" vs
 * "Nature Valley Granola Bars (Oats & Honey)" shares a head noun and is
 * not a candidate for anything. */
const MAX_EXTRA_WORDS = 3

/** Exported under a test-only name: the RULE is the substance here and it
 * was derived from real data, so it is pinned directly rather than
 * through the endpoint. */
export { buildVagueGroups as buildVagueGroupsForTest }

function buildVagueGroups(all: IngredientRow[], isDismissed?: (a: number, b: number) => boolean): VagueGroup[] {
  const byVague = new Map<number, VagueGroup>()

  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      if (isDismissed?.(all[i].id, all[j].id)) continue
      const wa = significantWordsRaw(all[i].name)
      const wb = significantWordsRaw(all[j].name)
      if (wa.length === 0 || wb.length === 0 || wa.length === wb.length) continue
      if (wa[wa.length - 1] !== wb[wb.length - 1]) continue // head nouns must match

      const shortFirst = wa.length < wb.length
      const shortWords = shortFirst ? wa : wb
      const longWords = shortFirst ? wb : wa
      const vague = shortFirst ? all[i] : all[j]
      const specific = shortFirst ? all[j] : all[i]

      if (!shortWords.every((w) => longWords.includes(w))) continue
      const extra = longWords.filter((w) => !shortWords.includes(w))
      if (extra.length === 0 || extra.length > MAX_EXTRA_WORDS) continue
      if (vague.usage_count > specific.usage_count) continue

      if (!byVague.has(vague.id)) byVague.set(vague.id, { ingredient: toView(vague), candidates: [] })
      byVague.get(vague.id)!.candidates.push({ ...toView(specific), adds: extra.join(' ') })
    }
  }

  // Most-used candidate first — the likeliest answer, and the one whose
  // recipe links a merge would be folding into.
  for (const g of byVague.values()) g.candidates.sort((a, b) => b.usageCount - a.usageCount)
  return [...byVague.values()].sort((a, b) => a.ingredient.name.localeCompare(b.ingredient.name))
}

/**
 * Pairs are capped because the comparison is O(n²) over ~390 rows (~76k
 * comparisons, fine) but the OUTPUT is what has to stay usable — a list of
 * 300 proposals is the same as no list. Ordered strongest-first so the cap
 * bites on the weakest tier.
 */
const MAX_PAIRS = 120

export async function getDuplicateIngredients(db: D1Database): Promise<Response> {
  const [rows, dismissals] = await Promise.all([
    db
      .prepare(
        // `usage_count` is what makes a merge decidable: it says which of the
        // two rows the recipes actually point at, and therefore which one
        // should survive. Without it the screen would be asking the user to
        // pick a direction blind.
        `SELECT i.id, i.name, i.ingredient_type, i.default_store, i.never_purchase,
                (SELECT COUNT(*) FROM recipe_ingredients ri WHERE ri.ingredient_id = i.id) AS usage_count
           FROM ingredients i
          ORDER BY i.name;`,
      )
      .all<IngredientRow>(),
    db
      .prepare(`SELECT ingredient_a_id, ingredient_b_id FROM ingredient_duplicate_dismissals;`)
      .all<{ ingredient_a_id: number; ingredient_b_id: number }>(),
  ])

  const dismissedSet = new Set(
    (dismissals.results ?? []).map((d) => `${d.ingredient_a_id}:${d.ingredient_b_id}`)
  )
  const isDismissed = (id1: number, id2: number) =>
    dismissedSet.has(`${Math.min(id1, id2)}:${Math.max(id1, id2)}`)

  const all = rows.results
  const order: Record<DuplicateKind, number> = { identical: 0, contained: 1 }
  const pairs: Array<{
    kind: DuplicateKind
    a: ReturnType<typeof toView>
    b: ReturnType<typeof toView>
  }> = []

  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      if (isDismissed(all[i].id, all[j].id)) continue
      const kind = classifyPair(all[i].name, all[j].name)
      if (kind === null) continue
      // The more-used row is listed first — it is the one a merge should
      // keep, so the screen can offer the safe direction as the default.
      const [a, b] = all[i].usage_count >= all[j].usage_count ? [all[i], all[j]] : [all[j], all[i]]
      pairs.push({ kind, a: toView(a), b: toView(b) })
    }
  }

  pairs.sort((x, y) => order[x.kind] - order[y.kind] || x.a.name.localeCompare(y.a.name))

  const vague = buildVagueGroups(all, isDismissed)

  return Response.json({
    totals: {
      pairs: pairs.length,
      identical: pairs.filter((p) => p.kind === 'identical').length,
      vague: vague.length,
    },
    truncated: pairs.length > MAX_PAIRS,
    pairs: pairs.slice(0, MAX_PAIRS),
    vague,
  })
}
