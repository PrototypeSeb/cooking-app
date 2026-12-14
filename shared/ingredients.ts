/**
 * Shared ingredient & unit canonicalization module — zero external imports so
 * it compiles cleanly under `tsconfig.app.json`, `workers/api/tsconfig.json`,
 * `tsconfig.scripts.json` (NodeNext), and Vitest.
 */

export interface QuantityBucket {
  amount: number | null
  unit: string | null
}

export const CANONICAL_UNITS = [
  'tsp',
  'tbsp',
  'cup',
  'fl_oz',
  'oz',
  'lb',
  'g',
  'kg',
  'ml',
  'l',
  'quart',
  'clove',
  'can',
  'bunch',
  'sprig',
  'package',
  'bag',
  'slice',
  'stalk',
  'head',
  'knob',
  'pinch',
  'dash',
  'each',
  'piece',
] as const

export const COUNT_UNITS = new Set<string>(['each', 'piece', 'whole'])

const IRREGULAR_SINGULARS: Record<string, string> = {
  chiles: 'chili',
  chilies: 'chili',
  chillies: 'chili',
  leaves: 'leaf',
  halves: 'half',
  loaves: 'loaf',
  knives: 'knife',
  calves: 'calf',
  molasses: 'molasses',
  hummus: 'hummus',
  couscous: 'couscous',
  asparagus: 'asparagus',
  lemongrass: 'lemongrass',
  watercress: 'watercress',
}

export function singularizeWord(word: string): string {
  const w = word.toLowerCase()
  if (w in IRREGULAR_SINGULARS) return IRREGULAR_SINGULARS[w]
  if (w.length <= 3) return w
  if (w.endsWith('ss') || w.endsWith('us') || w.endsWith('is')) return w
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y'
  if (w.endsWith('oes') && w.length > 4) return w.slice(0, -2)
  if (/(?:ch|sh|x|z)es$/.test(w) && w.length > 4) return w.slice(0, -2)
  if (w.endsWith('s')) return w.slice(0, -1)
  return w
}

export function singularize(text: string): string {
  return text
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .map(singularizeWord)
    .join(' ')
}

export function normalizeIngredientText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function canonicalIngredientKey(name: string): string {
  const norm = normalizeIngredientText(name)
  return norm ? norm.split(' ').map(singularizeWord).join(' ') : ''
}

const UNIT_CANONICAL_MAP: Record<string, string> = {
  g: 'g',
  gm: 'g',
  gms: 'g',
  gram: 'g',
  grams: 'g',
  kg: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  oz: 'oz',
  ounce: 'oz',
  ounces: 'oz',
  lb: 'lb',
  lbs: 'lb',
  pound: 'lb',
  pounds: 'lb',
  ml: 'ml',
  milliliter: 'ml',
  milliliters: 'ml',
  l: 'l',
  liter: 'l',
  liters: 'l',
  tsp: 'tsp',
  teaspoon: 'tsp',
  teaspoons: 'tsp',
  tbsp: 'tbsp',
  tbs: 'tbsp',
  tablespoon: 'tbsp',
  tablespoons: 'tbsp',
  c: 'cup',
  cup: 'cup',
  cups: 'cup',
  qt: 'quart',
  qts: 'quart',
  quart: 'quart',
  quarts: 'quart',
  pt: 'pint',
  pts: 'pint',
  pint: 'pint',
  pints: 'pint',
  ea: 'each',
  each: 'each',
  pc: 'piece',
  pcs: 'piece',
  piece: 'piece',
  pieces: 'piece',
  whole: 'whole',
  clove: 'clove',
  cloves: 'clove',
  bunch: 'bunch',
  bunches: 'bunch',
  can: 'can',
  cans: 'can',
  pinch: 'pinch',
  pinches: 'pinch',
  package: 'package',
  packages: 'package',
  pkg: 'package',
  pkgs: 'package',
  pack: 'pack',
  packs: 'pack',
  sprig: 'sprig',
  sprigs: 'sprig',
  leaf: 'leaf',
  leaves: 'leaf',
  dash: 'dash',
  dashes: 'dash',
  splash: 'splash',
  splashes: 'splash',
  knob: 'knob',
  knobs: 'knob',
  head: 'head',
  heads: 'head',
  stalk: 'stalk',
  stalks: 'stalk',
  rib: 'rib',
  ribs: 'rib',
  ear: 'ear',
  ears: 'ear',
  slice: 'slice',
  slices: 'slice',
  sheet: 'sheet',
  sheets: 'sheet',
  envelope: 'envelope',
  envelopes: 'envelope',
  packet: 'packet',
  packets: 'packet',
  jar: 'jar',
  jars: 'jar',
  bottle: 'bottle',
  bottles: 'bottle',
  bag: 'bag',
  bags: 'bag',
  box: 'box',
  boxes: 'box',
  strip: 'strip',
  strips: 'strip',
  fillet: 'fillet',
  fillets: 'fillet',
  link: 'link',
  links: 'link',
  wedge: 'wedge',
  wedges: 'wedge',
  drop: 'drop',
  drops: 'drop',
  handful: 'handful',
  handfuls: 'handful',
}

export function canonicalizeUnit(raw: string | null | undefined): string | null {
  if (raw == null) return null
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/\.+$/, '')
    .trim()
  if (cleaned.length === 0) return null
  if (/^(?:fl\.?\s*oz|fluid\s+ounces?|fl_oz)$/.test(cleaned)) return 'fl_oz'
  return UNIT_CANONICAL_MAP[cleaned] ?? cleaned
}

export function isBareCountUnit(unit: string | null | undefined): boolean {
  const c = canonicalizeUnit(unit)
  return c === null || COUNT_UNITS.has(c)
}

const PLURAL_DISPLAY_UNITS: Record<string, string> = {
  clove: 'cloves',
  can: 'cans',
  bunch: 'bunches',
  sprig: 'sprigs',
  leaf: 'leaves',
  pinch: 'pinches',
  dash: 'dashes',
  splash: 'splashes',
  package: 'packages',
  pack: 'packs',
  packet: 'packets',
  bag: 'bags',
  box: 'boxes',
  jar: 'jars',
  bottle: 'bottles',
  slice: 'slices',
  stalk: 'stalks',
  head: 'heads',
  knob: 'knobs',
  strip: 'strips',
  fillet: 'fillets',
  link: 'links',
  wedge: 'wedges',
  ear: 'ears',
  rib: 'ribs',
  sheet: 'sheets',
  envelope: 'envelopes',
  drop: 'drops',
  handful: 'handfuls',
}

export function formatDisplayUnit(unit: string, amount: number | null): string {
  const canon = canonicalizeUnit(unit) ?? unit.trim().toLowerCase()
  if (canon === 'fl_oz') return 'fl oz'
  if (amount !== null && amount !== 1 && canon in PLURAL_DISPLAY_UNITS) {
    return PLURAL_DISPLAY_UNITS[canon]
  }
  return canon
}

const UPPERCASE_ACRONYMS = new Set(['bbq', 'msg', 'evoo', 'ipa', 'xo'])
const MINOR_WORDS = new Set(['of', 'in', 'and', 'or', 'with', 'for', 'to', 'a', 'an', 'the', 'than', 'de', 'la', 'el', 'con'])

function titleCaseSegment(segment: string, forceCap: boolean): string {
  if (segment.length === 0) return segment
  const lower = segment.toLowerCase()
  if (UPPERCASE_ACRONYMS.has(lower)) return lower.toUpperCase()
  if (!forceCap && MINOR_WORDS.has(lower)) return lower
  const firstChar = lower[0]
  if (firstChar === '(' || firstChar === '"' || firstChar === "'") {
    return firstChar + titleCaseSegment(lower.slice(1), true)
  }
  return lower[0].toUpperCase() + lower.slice(1)
}

export function titleCaseIngredientName(raw: string): string {
  const collapsed = raw.trim().replace(/\s+/g, ' ')
  if (!collapsed) return ''
  const words = collapsed.split(' ')
  return words
    .map((word, idx) => {
      const isFirst = idx === 0
      const prevEndedOpenParen = idx > 0 && words[idx - 1].endsWith('(')
      if (word.includes('/')) {
        return word
          .split('/')
          .map((part, pIdx) => titleCaseSegment(part, isFirst || pIdx === 0))
          .join('/')
      }
      if (word.includes('-')) {
        return word
          .split('-')
          .map((part, pIdx) => titleCaseSegment(part, isFirst || pIdx === 0))
          .join('-')
      }
      return titleCaseSegment(word, isFirst || prevEndedOpenParen)
    })
    .join(' ')
}

function scoreCandidateText(
  candidateText: string,
  normQuery: string,
  canonQuery: string,
  queryTokens: string[],
  isPrimaryName: boolean,
): number {
  const normCand = normalizeIngredientText(candidateText)
  if (!normCand) return 0
  const canonCand = canonicalIngredientKey(candidateText)

  if (normCand === normQuery || (canonQuery.length > 0 && canonCand === canonQuery)) {
    return isPrimaryName ? 100 : 90
  }
  if (normCand.startsWith(normQuery) || (canonQuery.length > 0 && canonCand.startsWith(canonQuery))) {
    return isPrimaryName ? 80 : 70
  }
  if (normCand.includes(normQuery) || (canonQuery.length > 0 && canonCand.includes(canonQuery))) {
    return isPrimaryName ? 60 : 50
  }
  if (queryTokens.length > 0) {
    const candTokens = canonCand.split(' ').filter(Boolean)
    const allPresent = queryTokens.every((qt) =>
      candTokens.some((ct) => ct === qt || ct.startsWith(qt) || (qt.length >= 3 && ct.includes(qt))),
    )
    if (allPresent) {
      return isPrimaryName ? 40 : 30
    }
  }
  return 0
}

export function matchesIngredientSearch(
  ingredient: { name: string; aliases?: readonly string[] },
  query: string,
): { matched: boolean; score: number } {
  const normQuery = normalizeIngredientText(query)
  if (normQuery.length < 2) return { matched: false, score: 0 }
  const canonQuery = canonicalIngredientKey(query)
  const queryTokens = canonQuery.split(' ').filter(Boolean)

  let best = scoreCandidateText(ingredient.name, normQuery, canonQuery, queryTokens, true)
  for (const alias of ingredient.aliases ?? []) {
    const s = scoreCandidateText(alias, normQuery, canonQuery, queryTokens, false)
    if (s > best) best = s
  }
  return { matched: best > 0, score: best }
}
