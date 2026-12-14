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
import { areCulinarySynonyms, getSynonymGroupId } from './culinary-synonyms.ts'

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

/**
 * Fast character-multiset lower bound for Damerau-Levenshtein distance.
 * Every insert/delete/substitute shifts excess counts by at most 1 and a
 * transposition shifts counts by 0, so `max(excessA, excessB) <= dist(a, b)`
 * always holds without ever rejecting a true match.
 */
function charMultisetExceedsBound(a: string, b: string, maxDist: number): boolean {
  const counts = new Map<number, number>()
  for (let i = 0; i < a.length; i++) {
    const code = a.charCodeAt(i)
    counts.set(code, (counts.get(code) ?? 0) + 1)
  }
  for (let i = 0; i < b.length; i++) {
    const code = b.charCodeAt(i)
    counts.set(code, (counts.get(code) ?? 0) - 1)
  }
  let pos = 0
  let neg = 0
  for (const v of counts.values()) {
    if (v > 0) pos += v
    else if (v < 0) neg -= v
    if (pos > maxDist || neg > maxDist) return true
  }
  return false
}

export interface IndexedDuplicateMatch {
  indexA: number
  indexB: number
  kind: DuplicateKind
}

const KIND_RANK: Record<DuplicateKind, number> = {
  identical: 0,
  contained: 1,
  synonym: 2,
  typo: 3,
}

/**
 * Indexed batch duplicate detector mathematically equivalent to running
 * `classifyIngredientPair` on every `(i, j)` pair, but running in near-O(n)
 * time so Cloudflare Workers' 10 ms free-tier CPU limit is never exceeded on
 * 500+ row catalogs.
 *
 * Precomputes normalized tokens, canonical keys, parentheticals, and synonym
 * group IDs once per item, then generates candidate pairs strictly through
 * lossless buckets:
 * - `identical`: exact `identityKey` bucket
 * - `contained`: shared `headNoun` bucket
 * - `synonym`: shared curated `synGroupId` bucket
 * - `typo`: exact joined-string bucket (concatenation matches), leave-one-out
 *   token-slot buckets (multi-word), and length-bounded single-word comparison
 *   guarded by a lossless multiset lower bound before Damerau-Levenshtein.
 */
export function findDuplicatePairs<T extends { name: string }>(
  items: readonly T[],
  shouldSkip?: (a: T, b: T) => boolean,
): IndexedDuplicateMatch[] {
  const n = items.length
  if (n < 2) return []

  interface Precomputed {
    idx: number
    sigWords: string[]
    sigSet: Set<string>
    idKey: string
    headNoun: string | null
    synGroupId: number | null
    canon: string
    tokens: string[]
    joined: string
    paren: string | null
  }

  const pre: Precomputed[] = new Array(n)
  const byIdKey = new Map<string, number[]>()
  const byHeadNoun = new Map<string, number[]>()
  const bySynGroup = new Map<number, number[]>()
  const byJoined = new Map<string, number[]>()
  const byMultiWordSlot = new Map<string, number[]>()
  const singleWordsByLen = new Map<number, number[]>()

  const pushBucket = <K>(map: Map<K, number[]>, key: K, idx: number) => {
    const arr = map.get(key)
    if (arr) arr.push(idx)
    else map.set(key, [idx])
  }

  for (let i = 0; i < n; i++) {
    const name = items[i].name
    const sigWords = significantWords(name)
    const idKey = sigWords.join(' ')
    const headNoun = sigWords.length > 0 ? sigWords[sigWords.length - 1] : null
    const synGroupId = getSynonymGroupId(name)
    const canon = canonicalIngredientKey(name)
    const tokens = canon ? canon.split(' ').filter(Boolean) : []
    const joined = tokens.join('')
    const paren = extractParenthetical(name)

    pre[i] = {
      idx: i,
      sigWords,
      sigSet: new Set(sigWords),
      idKey,
      headNoun,
      synGroupId,
      canon,
      tokens,
      joined,
      paren,
    }

    if (sigWords.length > 0) {
      pushBucket(byIdKey, idKey, i)
      if (headNoun !== null) pushBucket(byHeadNoun, headNoun, i)
    }
    if (synGroupId !== null) {
      pushBucket(bySynGroup, synGroupId, i)
    }
    if (canon) {
      if (joined.length >= 6) pushBucket(byJoined, joined, i)
      if (tokens.length === 1 && tokens[0].length >= 5) {
        pushBucket(singleWordsByLen, tokens[0].length, i)
      } else if (tokens.length >= 2) {
        const k = tokens.length
        for (let pos = 0; pos < k; pos++) {
          const left = pos === 0 ? '' : tokens.slice(0, pos).join(' ')
          const right = pos === k - 1 ? '' : tokens.slice(pos + 1).join(' ')
          pushBucket(byMultiWordSlot, `${k}|${pos}|${left}|${right}`, i)
        }
      }
    }
  }

  const bestKindByPair = new Map<number, DuplicateKind>()
  const record = (i: number, j: number, kind: DuplicateKind) => {
    const a = i < j ? i : j
    const b = i < j ? j : i
    if (shouldSkip?.(items[a], items[b])) return
    const key = a * n + b
    const existing = bestKindByPair.get(key)
    if (existing === undefined || KIND_RANK[kind] < KIND_RANK[existing]) {
      bestKindByPair.set(key, kind)
    }
  }

  // 1. identical
  for (const bucket of byIdKey.values()) {
    if (bucket.length < 2) continue
    for (let x = 0; x < bucket.length; x++) {
      for (let y = x + 1; y < bucket.length; y++) {
        record(bucket[x], bucket[y], 'identical')
      }
    }
  }

  // 2. contained (same head noun, all extra words are QUALIFIERS)
  for (const bucket of byHeadNoun.values()) {
    if (bucket.length < 2) continue
    for (let x = 0; x < bucket.length; x++) {
      for (let y = x + 1; y < bucket.length; y++) {
        const pi = pre[bucket[x]]
        const pj = pre[bucket[y]]
        if (pi.idKey === pj.idKey) continue
        const [shortSide, longSide] = pi.sigWords.length <= pj.sigWords.length ? [pi, pj] : [pj, pi]
        if (shortSide.sigWords.length === longSide.sigWords.length) continue
        if (!shortSide.sigWords.every((w) => longSide.sigSet.has(w))) continue
        let allQualifiers = true
        let extraCount = 0
        for (const w of longSide.sigWords) {
          if (!shortSide.sigSet.has(w)) {
            extraCount++
            if (!QUALIFIERS.has(w)) {
              allQualifiers = false
              break
            }
          }
        }
        if (extraCount > 0 && allQualifiers) {
          record(pi.idx, pj.idx, 'contained')
        }
      }
    }
  }

  // 3. synonym (same curated synonym group)
  for (const bucket of bySynGroup.values()) {
    if (bucket.length < 2) continue
    for (let x = 0; x < bucket.length; x++) {
      for (let y = x + 1; y < bucket.length; y++) {
        const pi = pre[bucket[x]]
        const pj = pre[bucket[y]]
        if (pi.sigWords.length === 0 || pj.sigWords.length === 0) continue
        record(pi.idx, pj.idx, 'synonym')
      }
    }
  }

  const checkWordTypo = (pi: Precomputed, pj: Precomputed, wa: string, wb: string) => {
    if (pi.sigWords.length === 0 || pj.sigWords.length === 0) return
    if (pi.canon === pj.canon) return
    if (pi.paren !== null && pj.paren !== null && pi.paren !== pj.paren) return
    if (wa === wb) return
    const minLen = Math.min(wa.length, wb.length)
    if (minLen < 5) return
    const maxDist = minLen >= 9 ? 2 : 1
    if (Math.abs(wa.length - wb.length) > maxDist) return
    if (DISTINCT_WORD_PAIRS.has(pairKey(wa, wb))) return
    if (DIFFERENTIATOR_WORDS.has(wa) && DIFFERENTIATOR_WORDS.has(wb)) return
    if ((DIFFERENTIATOR_WORDS.has(wa) && wa.length <= 4) || (DIFFERENTIATOR_WORDS.has(wb) && wb.length <= 4)) return
    if (charMultisetExceedsBound(wa, wb, maxDist)) return
    const dist = damerauLevenshtein(wa, wb)
    if (dist <= maxDist) {
      record(pi.idx, pj.idx, 'typo')
    }
  }

  // 4a. typo — concatenation matches (`Bread Crumbs` vs `Breadcrumbs`)
  for (const bucket of byJoined.values()) {
    if (bucket.length < 2) continue
    for (let x = 0; x < bucket.length; x++) {
      for (let y = x + 1; y < bucket.length; y++) {
        const pi = pre[bucket[x]]
        const pj = pre[bucket[y]]
        if (pi.sigWords.length === 0 || pj.sigWords.length === 0) continue
        if (pi.canon === pj.canon) continue
        if (pi.tokens.length === pj.tokens.length) continue
        if (pi.paren !== null && pj.paren !== null && pi.paren !== pj.paren) continue
        record(pi.idx, pj.idx, 'typo')
      }
    }
  }

  // 4b. typo — multi-word names differing in exactly 1 token
  for (const [slotKey, bucket] of byMultiWordSlot.entries()) {
    if (bucket.length < 2) continue
    const pos = Number(slotKey.split('|', 2)[1])
    for (let x = 0; x < bucket.length; x++) {
      for (let y = x + 1; y < bucket.length; y++) {
        const pi = pre[bucket[x]]
        const pj = pre[bucket[y]]
        checkWordTypo(pi, pj, pi.tokens[pos], pj.tokens[pos])
      }
    }
  }

  // 4c. typo — single-word names (length >= 5), length-bucketed
  const lengths = [...singleWordsByLen.keys()].sort((a, b) => a - b)
  for (const len of lengths) {
    const bucketA = singleWordsByLen.get(len)!
    // Same length
    for (let x = 0; x < bucketA.length; x++) {
      for (let y = x + 1; y < bucketA.length; y++) {
        const pi = pre[bucketA[x]]
        const pj = pre[bucketA[y]]
        checkWordTypo(pi, pj, pi.tokens[0], pj.tokens[0])
      }
    }
    // Length + 1 (always valid for minLen >= 5), and Length + 2 (only valid when minLen >= 9)
    const maxDelta = len >= 9 ? 2 : 1
    for (let delta = 1; delta <= maxDelta; delta++) {
      const bucketB = singleWordsByLen.get(len + delta)
      if (!bucketB) continue
      for (const idxA of bucketA) {
        const pi = pre[idxA]
        for (const idxB of bucketB) {
          const pj = pre[idxB]
          checkWordTypo(pi, pj, pi.tokens[0], pj.tokens[0])
        }
      }
    }
  }

  const out: IndexedDuplicateMatch[] = []
  for (const [key, kind] of bestKindByPair.entries()) {
    const indexA = Math.floor(key / n)
    const indexB = key % n
    out.push({ indexA, indexB, kind })
  }
  return out
}
