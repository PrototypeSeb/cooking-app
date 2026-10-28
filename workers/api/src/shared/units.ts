/**
 * Quantity parsing for cookbook ingredient bullets (§5.3, §9.3's "amounts
 * from the 53 cookbook bodies"). Turns a raw bullet like
 * "2 lbs (907 g) bone-in, skinless chicken (legs and thighs)" into
 * { amount: 2, unit: 'lb', descriptor: 'bone-in, skinless chicken',
 *   prepNote: null }.
 *
 * This is intentionally a pragmatic parser, not a complete one. §5.3's
 * own rule governs what happens when it can't resolve something: amount
 * comes back `null` and the raw text survives untouched as the
 * descriptor — never dropped, never guessed at with false precision. A
 * range like "10-12 servings" is exactly this case: resolving it to a
 * single number would silently overstate precision the source doesn't
 * have, so it's treated as unparseable on purpose, not as a bug to fix.
 */

const FRACTION_MAP: Record<string, number> = {
  '¼': 0.25, '½': 0.5, '¾': 0.75,
  '⅓': 1 / 3, '⅔': 2 / 3,
  '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875,
}
const FRACTION_CHARS = Object.keys(FRACTION_MAP).join('')

/** Canonical units per §5.3, plus the freeform units actually observed in
 * the cookbook bodies (quart, package, sprig — real units the household
 * uses that §5.3's canonical list doesn't enumerate; §5.3 explicitly
 * allows "canonical enum + freeform fallback", so these pass through as
 * their own literal text rather than being forced into a wrong bucket). */
const UNIT_SYNONYMS: Record<string, string> = {
  g: 'g', gram: 'g', grams: 'g',
  kg: 'kg', kilogram: 'kg', kilograms: 'kg',
  oz: 'oz', ounce: 'oz', ounces: 'oz',
  fl_oz: 'fl_oz',
  lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  ml: 'ml', milliliter: 'ml', milliliters: 'ml',
  l: 'l', liter: 'l', liters: 'l',
  tsp: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp',
  tbsp: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp',
  cup: 'cup', cups: 'cup',
  clove: 'clove', cloves: 'clove',
  piece: 'piece', pieces: 'piece',
  bunch: 'bunch', bunches: 'bunch',
  can: 'can', cans: 'can',
  pinch: 'pinch', pinches: 'pinch',
  // "2 c. tomato puree" — abbreviation observed directly in a real import
  // (a real recipe's "c." never resolved to a unit at all before this,
  // landing whole in the descriptor as "c. tomato puree"). Single-letter
  // synonyms are otherwise avoided (too easy to false-positive), but this
  // one is safe: it can only ever appear immediately after the parsed
  // amount, never as the start of an ingredient name.
  c: 'cup',
  // freeform pass-through — not in §5.3's canonical list, kept as-is
  quart: 'quart', quarts: 'quart',
  package: 'package', packages: 'package',
  sprig: 'sprig', sprigs: 'sprig',
  dash: 'dash', splash: 'splash',

  // Expanded following a real grocery-list complaint: "Ginger"/"Lemon"
  // rendering as 2-3 near-identical rows was traced (docs/PROGRESS.md) to
  // some recipe lines genuinely having no recognized unit at all — "1 knob
  // ginger" parsed to amount=1, unit=null, same bucket as a truly
  // unparseable line. More recognized count-nouns means fewer ingredients
  // land in that bucket in the first place, attacking the display problem
  // at its root rather than only at render time (grocery-groups.ts's
  // clusterByName, which stays regardless — some lines will always be
  // genuinely unparseable, and that fix's job is presenting THOSE well).
  knob: 'knob', knobs: 'knob',
  head: 'head', heads: 'head',
  stalk: 'stalk', stalks: 'stalk',
  rib: 'rib', ribs: 'rib',
  ear: 'ear', ears: 'ear',
  slice: 'slice', slices: 'slice',
  sheet: 'sheet', sheets: 'sheet',
  envelope: 'envelope', envelopes: 'envelope',
  packet: 'packet', packets: 'packet',
  jar: 'jar', jars: 'jar',
  bottle: 'bottle', bottles: 'bottle',
  bag: 'bag', bags: 'bag',
  box: 'box', boxes: 'box',
  strip: 'strip', strips: 'strip',
  fillet: 'fillet', fillets: 'fillet',
  link: 'link', links: 'link',
  wedge: 'wedge', wedges: 'wedge',

  // Deliberately NOT added, checked against the real 389-row master before
  // deciding (docs/PROGRESS.md) rather than assumed safe: "stick" and
  // "block" are both real synonym candidates ("1 stick butter", "1 block
  // tofu") but the household's own master has "Stick Butter" and "Block
  // Cream Cheese" as ingredient NAMES with the unit-word baked directly
  // into them. Recognizing "stick"/"block" as units would strip that word
  // off before matching, turning a line that currently matches perfectly
  // ("1 stick butter" → exact match on "Stick Butter") into one that
  // can't match at all ("1 stick butter" → unit=stick, descriptor="butter"
  // alone, which is shorter than the candidate name and can't contain it).
  // A convenience gain for one phrasing at the cost of breaking a real,
  // already-working ingredient link is the wrong trade.
}

// "Pinch of kosher salt" — unlike every other unit in this file, a pinch
// is idiomatically stated unit-first with no leading number at all. This
// is the one case where inferring an amount isn't a guess (unlike a
// range, where the true value is genuinely unknown) — "a pinch of X" is
// unambiguously one pinch.
const UNIT_FIRST = /^(pinch|dash|splash)(?:es)?\s+of\s+/i

// Two-word fluid-ounce phrasing ("8 fl oz", "8 fl. oz.", "8 fluid ounces")
// matched before single-word units so "fl" is not left on the descriptor (§3.2.4).
const FLUID_OUNCE_PREFIX = /^(?:fl\.?\s*oz\.?|fluid\s+ounces?|fl_oz)(?=\s|,|$)/i

function tryRange(text: string): { amount: null; length: number } | null {
  const m = text.match(/^(\d+(?:\.\d+)?)\s*(?:-|to)\s*(\d+(?:\.\d+)?)/i)
  return m ? { amount: null, length: m[0].length } : null
}

function tryMixedFraction(text: string): { amount: number; length: number } | null {
  const m = text.match(new RegExp(`^(\\d+)?\\s?([${FRACTION_CHARS}])`))
  if (!m) return null
  const whole = m[1] ? Number(m[1]) : 0
  return { amount: whole + FRACTION_MAP[m[2]], length: m[0].length }
}

function trySimpleFraction(text: string): { amount: number; length: number } | null {
  const m = text.match(/^(\d+\s+)?(\d+)\/(\d+)/)
  if (!m) return null
  const whole = m[1] ? Number(m[1].trim()) : 0
  return { amount: whole + Number(m[2]) / Number(m[3]), length: m[0].length }
}

function tryPlainNumber(text: string): { amount: number; length: number } | null {
  const m = text.match(/^\d+(?:\.\d+)?/)
  return m ? { amount: Number(m[0]), length: m[0].length } : null
}

function parseAmount(text: string): { amount: number | null; length: number } {
  return tryRange(text) ?? tryMixedFraction(text) ?? trySimpleFraction(text) ?? tryPlainNumber(text) ?? { amount: null, length: 0 }
}

export interface ParsedIngredientLine {
  amount: number | null
  unit: string | null
  descriptor: string
  prepNote: string | null
}

export function parseIngredientLine(rawLine: string): ParsedIngredientLine {
  // Parenthetical metric conversions ("2 lbs (907 g) ...") and asides
  // ("(legs and thighs)", "(optional)") are stripped wholesale rather
  // than parsed — the imperial figure outside the parens is the amount
  // of record, and re-deriving a second unit from the parenthetical would
  // add a cross-dimension conversion this codebase deliberately never
  // does (§5.3: "never convert mass↔volume").
  let text = rawLine.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim()

  const unitFirst = text.match(UNIT_FIRST)
  if (unitFirst) {
    return {
      amount: 1,
      unit: UNIT_SYNONYMS[unitFirst[1].toLowerCase()],
      descriptor: text.slice(unitFirst[0].length).trim(),
      prepNote: null,
    }
  }

  const { amount, length } = parseAmount(text)
  let rest = text.slice(length).trim()

  let unit: string | null = null

  const flOzMatch = rest.match(FLUID_OUNCE_PREFIX)
  if (flOzMatch) {
    const afterFlOz = rest.slice(flOzMatch[0].length).trim().replace(/^of\s+/i, '')
    if (afterFlOz.length > 0 && !afterFlOz.startsWith(',')) {
      unit = 'fl_oz'
      rest = afterFlOz
    }
  }

  // Real bug, found live on a real import: "2 tsp. ground coriander" and
  // "2 lb. skinless, boneless chicken breasts" both produced a stray
  // leading "." on the descriptor (". ground coriander", ". skinless" —
  // the latter then split on its own comma into a garbage one-word
  // "ingredient"). Root cause was here: `[a-zA-Z.]+\b` greedily includes
  // the trailing period in the match attempt, but a period followed by a
  // space is NOT a `\b` boundary (both sides are non-word characters), so
  // the regex backtracks to match the letters only — "tsp", not "tsp." —
  // leaving the period as an orphaned first character of whatever's left.
  // Matching the period explicitly and OUTSIDE the boundary-sensitive
  // group, rather than leaning on `\b` to consume it, fixes this for every
  // abbreviated unit ("tbsp.", "oz.", "c.", …), not just the two observed.
  const unitMatch = unit === null ? rest.match(/^([a-zA-Z]+)\.?/) : null
  if (unitMatch) {
    const word = unitMatch[1].toLowerCase()
    const canonical = UNIT_SYNONYMS[word]
    if (canonical) {
      // "2 ears of corn", "3 sprigs of thyme", "4 slices of bacon" — real
      // phrasing that the newly-expanded count-noun units above make far
      // more common than it was when the vocabulary was just tsp/cup/lb.
      // Left unstripped, "of" becomes stuck to the front of the descriptor
      // ("of corn") — the exact same shape of bug as the "." that used to
      // survive an abbreviated unit (see the comment on the regex above),
      // just from a different leftover word instead of a leftover
      // character. Applied to every unit, not just the new ones — nothing
      // depended on "of" surviving, so there's no compatibility cost.
      const afterUnit = rest.slice(unitMatch[0].length).trim().replace(/^of\s+/i, '')
      // Guard 1: if consuming this word leaves nothing behind, it probably
      // *was* the descriptor (a bare "2 Cups" with no ingredient name),
      // not a unit modifying one — leave it alone.
      //
      // Guard 2, found while adding "rib"/"ribs" above and checked against
      // every other unit too: if what's left starts with a comma, the
      // "unit" word was actually the ONLY descriptor content and what
      // follows is a prep note, not more of the ingredient name — e.g.
      // "2 ribs, cut into individual pieces" (the ribs ARE the ingredient;
      // there's no separate descriptor after them). Without this check
      // that line parses to unit="rib", descriptor="" (empty), prepNote=
      // "cut into individual pieces" — the ingredient itself silently
      // vanishes. Pre-existing units had the identical risk on sufficiently
      // unusual input; this closes it for all of them, not just the ones
      // added here.
      if (afterUnit.length > 0 && !afterUnit.startsWith(',')) {
        unit = canonical
        rest = afterUnit
      }
    }
  }

  return { amount, unit, ...splitDescriptorAndPrepNote(rest) }
}

/**
 * Real, live bug (design-critique 2026-08-09, `.impeccable/critique/`):
 * splitting on the FIRST comma assumes a comma always separates
 * "descriptor, prep note" — true for "large eggs, beaten" but false for
 * the equally common "boneless, skinless chicken breast, cut in 2-inch
 * cubes", where the first TWO comma-separated segments are both
 * pre-modifiers of the noun that hasn't appeared yet, not a trailing prep
 * instruction. Splitting on the first comma there produced descriptor
 * "boneless" — a real recipe-name-shaped ingredient that reached the
 * grocery list — with "skinless chicken breast, cut in 2-inch cubes"
 * (the actual ingredient) demoted to prepNote and never considered for
 * matching at all. Confirmed against the real cookbook library: this
 * exact phrase (or "skinless, boneless ...") appears verbatim in four
 * real recipes.
 *
 * No POS tagger here, so this stays a small curated vocabulary — the
 * same style as `UNIT_SYNONYMS` above — of the standard USDA-style bare
 * meat/poultry qualifiers that are *never* themselves the ingredient, only
 * ever a modifier stacked before one. A comma-separated segment only
 * extends the descriptor while it is EXACTLY one of these words; the
 * first segment that isn't (because it also carries the actual noun, e.g.
 * "skinless chicken breast") ends the descriptor. This also finally
 * matches this file's own top-of-file worked example
 * ("bone-in, skinless chicken" → one descriptor, no prep note), which the
 * first-comma version never actually produced.
 */
const MEAT_QUALIFIERS = new Set(['boneless', 'skinless', 'bone-in', 'skin-on'])

function splitDescriptorAndPrepNote(rest: string): { descriptor: string; prepNote: string | null } {
  const segments = rest.split(',').map((s) => s.trim())

  let end = 0
  while (end < segments.length - 1 && MEAT_QUALIFIERS.has(segments[end].toLowerCase())) end++

  const descriptor = segments.slice(0, end + 1).join(', ').trim()
  const prepNote = end + 1 < segments.length ? segments.slice(end + 1).join(', ').trim() || null : null

  return { descriptor, prepNote }
}

export function normalizeForMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Exported for `import/match.ts` (Phase 4). Imported recipe lines are
 * overwhelmingly plural — "3 scallions", "2 onions", "4 chicken thighs" —
 * so any matcher that skips this misses a large share of real input. Both
 * matchers must singularize identically, which is why this is shared rather
 * than reimplemented next to the second one.
 */
export function singularize(s: string): string {
  if (s.endsWith('ies') && s.length > 4) return s.slice(0, -3) + 'y'
  if (s.endsWith('ss')) return s
  if (s.endsWith('s') && s.length > 3) return s.slice(0, -1)
  return s
}

export interface MatchCandidate {
  id: number
  name: string
}

/**
 * Whitespace-insensitive form, for the compound-word fallback below —
 * "bread crumbs" (recipe phrasing) and "breadcrumbs" (the master's
 * naming convention) are the same word split differently, not different
 * words. Deliberately separate from `normalizeForMatch`: this is a looser
 * comparison reserved for a second-tier fallback, not the primary check,
 * since collapsing spaces everywhere would let unrelated multi-word
 * phrases coincidentally overlap.
 */
function compact(s: string): string {
  return s.replace(/\s+/g, '')
}

/**
 * Common size/state qualifiers that precede an ingredient's real name in
 * a master row like "Soft/Silken Tofu" or a descriptor like "medium yellow
 * onion" — skipped when computing a candidate's *significant* words below,
 * so a leading qualifier the recipe phrasing doesn't happen to repeat
 * can't sink an otherwise-solid match. Deliberately short and unambiguous:
 * every word here describes size/freshness/state, never a distinguishing
 * property (color, cut, variety) that would change which real ingredient
 * is meant — "yellow" and "red" are NOT in this set, on purpose, so
 * "medium yellow onion" is never treated as interchangeable with a "Red
 * Onion" candidate.
 */
const SKIP_QUALIFIERS = new Set(['soft', 'fresh', 'whole', 'dried', 'ground', 'coarse', 'fine', 'finely', 'large', 'small', 'medium', 'extra'])

/**
 * A handful of unambiguous 1:1 kitchen synonyms that recipe prose and the
 * ingredient master disagree on by name alone — found live via the two
 * cookbook recipes this audit traced (Kimchi and Spam Fried Rice's
 * "scallions" never matching a "Green Onion" candidate; the same gap is
 * common enough elsewhere to fix once here rather than per-recipe).
 * Deliberately tiny and reviewed by hand, not a general synonym engine —
 * each group is genuinely interchangeable in any recipe, never merely
 * "related" (a "Green Onion"/"Red Onion"/"Yellow Onion" cluster would NOT
 * belong here, since those are different real ingredients).
 */
const SYNONYM_GROUPS: string[][] = [
  ['scallion', 'green onion'],
  ['cilantro', 'coriander'],
]

/**
 * Only the size/state qualifiers are dropped — NOT a length filter. An
 * earlier version also dropped words under 4 letters, which silently
 * turned "Red Onion" into just ["onion"] (the one real distinguishing
 * word, "red", is 3 letters) and matched it against any onion descriptor
 * regardless of color. Every remaining word — however short — has to
 * appear in the descriptor for a match, which is what keeps "medium
 * yellow onion" from being pulled onto a "Red Onion" candidate.
 */
function significantWords(normName: string): string[] {
  return normName.split(' ').filter((w) => w.length > 0 && !SKIP_QUALIFIERS.has(w))
}

/** True when every one of `candidate`'s significant words (or its plural/
 * singular form) appears as its own word somewhere in `descriptor`. */
function wordSubsetMatch(descWords: string[], normCand: string): boolean {
  const candWords = significantWords(normCand)
  if (candWords.length === 0) return false
  return candWords.every((cw) => descWords.some((dw) => dw === cw || singularize(dw) === cw || dw === singularize(cw)))
}

/**
 * Unlike `wordSubsetMatch`, compares the raw normalized strings rather
 * than tokenizing — several group entries are themselves phrases ("green
 * onion"), so token-equality against a single word would never fire. A
 * plain substring check also absorbs the descriptor's plural for free
 * ("scallions" contains "scallion") without a separate singularize pass.
 * If the descriptor and candidate hit the *same* group term, the primary
 * tier already matched and this is never reached — so no "hit on both
 * sides via the same word" guard is needed here.
 */
function synonymMatch(normDesc: string, normCand: string): boolean {
  return SYNONYM_GROUPS.some((group) => group.some((term) => normDesc.includes(term)) && group.some((term) => normCand.includes(term)))
}

/**
 * Matches a parsed descriptor against a small candidate set — deliberately
 * scoped by the caller to *this recipe's own linked ingredients* (~10-15
 * candidates) rather than all 389, which is what makes this precise enough
 * to trust. Prefers the longest (most specific) candidate name that
 * appears in the descriptor, so "red onion, sliced" prefers a "Red Onion"
 * candidate over a broader "Onion" one when both exist.
 */
export function matchDescriptorToIngredient(
  descriptor: string,
  candidates: MatchCandidate[],
): MatchCandidate | null {
  const normDesc = normalizeForMatch(descriptor)
  if (normDesc.length === 0) return null

  let best: MatchCandidate | null = null
  let bestLen = 0
  for (const candidate of candidates) {
    const normCand = normalizeForMatch(candidate.name)
    if (normCand.length < 3) continue
    const normCandSing = singularize(normCand)
    // Design-critique finding (2026-08-09, `.impeccable/critique/`):
    // "panko bread crumbs" (real recipe phrasing) never matched "Panko
    // Breadcrumbs" (the master's one-word convention) — live-confirmed as
    // a duplicate ingredient line on Recipe Detail, since the body line
    // fell through to an unmatched display-text row while the master
    // ingredient it should have consumed was separately appended bare.
    // The compound-word fallback only fires when the primary checks
    // already failed, so it never changes which candidate wins a match
    // that already succeeds — it only rescues a whitespace-only mismatch.
    const isMatch =
      normDesc.includes(normCand) ||
      normDesc.includes(normCandSing) ||
      normCand.includes(normDesc) ||
      compact(normDesc).includes(compact(normCand)) ||
      compact(normCand).includes(compact(normDesc))
    if (isMatch && normCand.length > bestLen) {
      best = candidate
      bestLen = normCand.length
    }
  }
  if (best) return best

  // Two more conservative fallback tiers, tried only once every check
  // above has failed for every candidate — neither ever overrides a match
  // the primary tier already found. §"ingredient duplication fix" (2026-08-20):
  // these two classes (a qualifier word breaking a substring match; a
  // genuine kitchen synonym) were the majority of the 272 leftover rows
  // traced across the 56 cookbook-sourced recipes carrying this bug.
  const descWords = normDesc.split(' ')
  let bestWords = 0
  for (const candidate of candidates) {
    const normCand = normalizeForMatch(candidate.name)
    if (normCand.length < 3) continue
    if (wordSubsetMatch(descWords, normCand)) {
      const n = significantWords(normCand).length
      if (n > bestWords) {
        best = candidate
        bestWords = n
      }
    }
  }
  if (best) return best

  for (const candidate of candidates) {
    const normCand = normalizeForMatch(candidate.name)
    if (normCand.length < 3) continue
    if (synonymMatch(normDesc, normCand)) return candidate
  }
  return null
}
