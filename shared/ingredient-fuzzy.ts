/**
 * Bounded fuzzy typo detector & unified duplicate pair classifier — zero
 * external dependencies, shared by Worker (`routes/duplicates.ts`), client
 * authoring guards (`AddRecipe.tsx`, `EditRecipe.tsx`, `IngredientEditor.tsx`,
 * `lib/duplicateIngredients.ts`), and calibration scripts.
 *
 * Precision rules:
 * - Preserves `duplicates.ts`'s exact `identical` and `contained` definitions
 *   (`significantWords` with `QUALIFIERS`), so every existing negative invariant
 *   ("Avocado"/"Avocado Oil", "Tomato (Big)"/"Tomato (Roma)", etc.) holds.
 * - Adds `synonym` via `areCulinarySynonyms` (`./culinary-synonyms.ts`).
 * - Adds `typo` via bounded Damerau-Levenshtein over token-aligned names:
 *   only 1 differing token allowed (or concatenation match >= 6 chars like
 *   `Bread Crumbs`/`Breadcrumbs`), blocked on `DIFFERENTIATOR_WORDS`,
 *   `DISTINCT_WORD_PAIRS`, and differing parentheticals.
 */
import { canonicalIngredientKey, normalizeIngredientText, singularizeWord } from './ingredients.ts'
import { areCulinarySynonyms } from './culinary-synonyms.ts'

export type DuplicateKind = 'identical' | 'contained' | 'synonym' | 'typo'

const QUALIFIERS = new Set(['extra', 'virgin', 'organic', 'fresh', 'pure', 'the', 'and', 'of', 'a'])

/**
 * Single-word modifiers, cuts, proteins, and culinary product bases where a
 * 1–2 character difference denotes a genuinely distinct ingredient rather than
 * a typo (e.g., `red`/`green`, `dried`/`fresh`, `ground`/`whole`, `rice`/`ice`).
 */
export const DIFFERENTIATOR_WORDS: ReadonlySet<string> = new Set([
  'red',
  'green',
  'white',
  'black',
  'yellow',
  'orange',
  'brown',
  'dark',
  'light',
  'sweet',
  'hot',
  'mild',
  'spicy',
  'sour',
  'bitter',
  'salted',
  'unsalted',
  'smoked',
  'dried',
  'fresh',
  'frozen',
  'canned',
  'raw',
  'cooked',
  'roasted',
  'toasted',
  'ground',
  'whole',
  'pickled',
  'fermented',
  'cured',
  'soft',
  'silken',
  'firm',
  'thick',
  'thin',
  'large',
  'small',
  'big',
  'breast',
  'thigh',
  'wing',
  'leg',
  'pork',
  'beef',
  'chicken',
  'turkey',
  'lamb',
  'fish',
  'shrimp',
  'crab',
  'tofu',
  'oil',
  'vinegar',
  'sauce',
  'paste',
  'powder',
  'flake',
  'seed',
  'leaf',
  'juice',
  'broth',
  'stock',
  'milk',
  'cream',
  'butter',
  'cheese',
  'yogurt',
  'flour',
  'sugar',
  'salt',
  'pepper',
  'rice',
  'noodle',
  'pasta',
  'bread',
  'chip',
  'cracker',
  'cookie',
  'soup',
  'dip',
  'wine',
  'beer',
  'soda',
  'water',
])

const RAW_DISTINCT_WORD_PAIRS: readonly [string, string][] = [
  ['cilantro', 'culantro'],
  ['farro', 'taro'],
  ['pita', 'pizza'],
  ['ramen', 'ramune'],
  ['salami', 'salmon'],
  ['radish', 'relish'],
  ['shallot', 'scallop'],
  ['parsley', 'parsnip'],
  ['butter', 'batter'],
  ['mango', 'panko'],
  ['hoisin', 'raisin'],
  ['pasta', 'paste'],
  ['chive', 'chili'],
  ['curry', 'cherry'],
  ['caper', 'pepper'],
  ['clove', 'clover'],
  ['basil', 'bagel'],
  ['pecan', 'peach'],
  ['muffin', 'mussel'],
  ['cocoa', 'coconut'],
  ['rotini', 'ricotta'],
  ['tapioca', 'taquito'],
  ['sardine', 'salsa'],
  ['paprika', 'pepita'],
  ['cajun', 'cashew'],
  ['adobo', 'avocado'],
  ['chile', 'chive'],
  ['chili', 'chive'],
  ['anise', 'onion'],
  ['celery', 'cereal'],
  ['ginger', 'vinegar'],
  ['peanut', 'pecan'],
  ['walnut', 'almond'],
  ['lime', 'lemon'],
  ['thyme', 'lime'],
  ['cumin', 'curry'],
  ['fennel', 'lentil'],
  ['penne', 'paneer'],
  ['rigatoni', 'ricotta'],
  ['orzo', 'oreo'],
  ['tostada', 'tortilla'],
  ['tortellini', 'tortilla'],
  ['fritos', 'doritos'],
  ['cheeto', 'dorito'],
  ['cheez', 'cheese'],
  ['crisp', 'chip'],
  ['pork', 'corn'],
  ['ham', 'yam'],
  ['mint', 'milk'],
  ['oats', 'oatmeal'],
  ['bean', 'bran'],
  ['pea', 'pear'],
  ['plum', 'pear'],
  ['steak', 'stick'],
  ['broth', 'bread'],
  ['roast', 'toast'],
  ['crust', 'crisp'],
]

function pairKey(a: string, b: string): string {
  return a <= b ? `${a}|${b}` : `${b}|${a}`
}

export const DISTINCT_WORD_PAIRS: ReadonlySet<string> = new Set(
  RAW_DISTINCT_WORD_PAIRS.map(([a, b]) => pairKey(canonicalIngredientKey(a), canonicalIngredientKey(b))),
)

/**
 * Optimal String Alignment (restricted Damerau-Levenshtein) distance:
 * single-character insert, delete, substitute, or adjacent transposition = 1.
 */
export function damerauLevenshtein(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
  for (let i = 0; i <= m; i++) dp[i][0] = i
  for (let j = 0; j <= n; j++) dp[0][j] = j

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let best = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost,
      )
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        const trans = dp[i - 2][j - 2] + 1
        if (trans < best) best = trans
      }
      dp[i][j] = best
    }
  }
  return dp[m][n]
}

function extractParenthetical(name: string): string | null {
  const open = name.indexOf('(')
  const close = name.lastIndexOf(')')
  if (open === -1 || close <= open + 1) return null
  const inner = normalizeIngredientText(name.slice(open + 1, close))
  return inner.length > 0 ? inner : null
}

/**
 * Bounded typo / near-duplicate detector for two ingredient names.
 *
 * Rules:
 * - Never matches identical canonical keys (handled by `identical`) or empty strings.
 * - Rejects pairs where both names carry distinct parentheticals (`Tomato (Big)` vs `Tomato (Roma)`).
 * - Different token count: allowed ONLY when joining tokens yields the exact same
 *   string of length >= 6 (`Bread Crumbs` vs `Breadcrumbs`).
 * - Same token count: requires exactly ONE differing token index, blocked against
 *   `DISTINCT_WORD_PAIRS` and `DIFFERENTIATOR_WORDS`, and bounded by edit distance:
 *     - min token length < 5 → false
 *     - min token length 5..8 → Damerau-Levenshtein <= 1
 *     - min token length >= 9 → Damerau-Levenshtein <= 2 (length diff <= 2)
 */
export function isBoundedTypoMatch(aName: string, bName: string): boolean {
  const canonA = canonicalIngredientKey(aName)
  const canonB = canonicalIngredientKey(bName)
  if (!canonA || !canonB || canonA === canonB) return false

  const parenA = extractParenthetical(aName)
  const parenB = extractParenthetical(bName)
  if (parenA !== null && parenB !== null && parenA !== parenB) {
    return false
  }

  const ta = canonA.split(' ').filter(Boolean)
  const tb = canonB.split(' ').filter(Boolean)

  if (ta.length !== tb.length) {
    const joinedA = ta.join('')
    const joinedB = tb.join('')
    return joinedA.length >= 6 && joinedA === joinedB
  }

  let diffIdx = -1
  for (let i = 0; i < ta.length; i++) {
    if (ta[i] !== tb[i]) {
      if (diffIdx !== -1) return false
      diffIdx = i
    }
  }
  if (diffIdx === -1) return false

  const wa = ta[diffIdx]
  const wb = tb[diffIdx]

  if (DISTINCT_WORD_PAIRS.has(pairKey(wa, wb))) return false
  if (DIFFERENTIATOR_WORDS.has(wa) && DIFFERENTIATOR_WORDS.has(wb)) return false
  if ((DIFFERENTIATOR_WORDS.has(wa) && wa.length <= 4) || (DIFFERENTIATOR_WORDS.has(wb) && wb.length <= 4)) {
    return false
  }

  const minLen = Math.min(wa.length, wb.length)
  if (minLen < 5) return false

  const dist = damerauLevenshtein(wa, wb)
  if (minLen >= 9) {
    return dist <= 2 && Math.abs(wa.length - wb.length) <= 2
  }
  return dist <= 1
}

function significantWords(name: string): string[] {
  return normalizeIngredientText(name)
    .split(' ')
    .filter((w) => w.length > 1)
    .map(singularizeWord)
}

export function identityKey(name: string): string {
  return significantWords(name).join(' ')
}

/**
 * Symmetric duplicate classifier shared by `/api/cleanup/duplicates` and the
 * real-catalog dry-run audit script. Ordered strongest-first:
 * `identical` > `contained` > `synonym` > `typo`.
 */
export function classifyIngredientPair(aName: string, bName: string): DuplicateKind | null {
  const a = significantWords(aName)
  const b = significantWords(bName)
  if (a.length === 0 || b.length === 0) return null

  if (a.join(' ') === b.join(' ')) return 'identical'

  const [shortSide, longSide] = a.length <= b.length ? [a, b] : [b, a]
  if (
    shortSide[shortSide.length - 1] === longSide[longSide.length - 1] &&
    shortSide.every((w) => longSide.includes(w))
  ) {
    const extra = longSide.filter((w) => !shortSide.includes(w))
    if (extra.length > 0 && extra.every((w) => QUALIFIERS.has(w))) {
      return 'contained'
    }
  }

  if (areCulinarySynonyms(aName, bName)) return 'synonym'

  if (isBoundedTypoMatch(aName, bName)) return 'typo'

  return null
}

/**
 * Authoring-time master match lookup used by `AddRecipe`, `EditRecipe`, and
 * `IngredientEditor` to surface inline warnings when a proposed name matches
 * an existing master ingredient exactly, via culinary synonym, or via typo.
 */
export function findSimilarMasterMatch<T extends { id?: number; name: string; aliases?: readonly string[] }>(
  proposedName: string,
  master: readonly T[],
  excludeId?: number,
): { item: T; kind: 'exact' | 'synonym' | 'typo' } | null {
  const canon = canonicalIngredientKey(proposedName)
  if (!canon) return null

  for (const m of master) {
    if (excludeId !== undefined && m.id === excludeId) continue
    if (canonicalIngredientKey(m.name) === canon) return { item: m, kind: 'exact' }
    if (m.aliases?.some((a) => canonicalIngredientKey(a) === canon)) return { item: m, kind: 'exact' }
  }

  for (const m of master) {
    if (excludeId !== undefined && m.id === excludeId) continue
    if (areCulinarySynonyms(proposedName, m.name)) return { item: m, kind: 'synonym' }
    if (m.aliases?.some((a) => areCulinarySynonyms(proposedName, a))) return { item: m, kind: 'synonym' }
  }

  for (const m of master) {
    if (excludeId !== undefined && m.id === excludeId) continue
    if (isBoundedTypoMatch(proposedName, m.name)) return { item: m, kind: 'typo' }
  }

  return null
}
