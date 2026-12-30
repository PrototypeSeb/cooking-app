/**
 * scripts/import-mealprepmanual.ts — Bulk recipe importer for
 * Josh Cortis's The Meal Prep Manual (https://mealprepmanual.com/).
 *
 * Strictly obeys robots.txt:
 *   - Discovers URLs via allowed HTML category archives (/category/recipes/
 *     and sub-categories), NOT /wp-json/ (which robots.txt disallows for `*`).
 *   - Polite descriptive User-Agent, 350ms delay between requests, 429 backoff.
 *   - Skips any page without a public schema.org Recipe JSON-LD block.
 *
 * Three idempotent subcommands:
 *   npm run import:mpm -- fetch [--refresh] [--limit N]
 *   npm run import:mpm -- review [--local|--remote]
 *   npm run import:mpm -- apply [--dry-run] [--local|--remote]
 *
 * Key schema invariants respected:
 *   - `images.source` CHECK only allows 'ai'|'stock'|'user_photo'|'cookbook'|'placeholder'
 *     -> MPM hero photos are stored with `source = 'stock'` + full source attribution.
 *   - `recipes.keeps_days` / `yield_*` CHECK requires NULL when `is_component = 0`
 *     -> Standalone freezer meals/snacks (e.g. Buffalo Chicken Biscuits) stay
 *        `is_component = 0` with `attributes: ['Freezer Friendly', 'Batch Prep', ...]`
 *        and full batch yield + freezer/reheating notes in `notes`.
 *     -> True building-block recipes in the `Buffet Prep` category are flagged
 *        `is_component = 1` with `keeps_days = 5` and a `component_stock` row.
 *   - Every newly inserted `ingredients` row gets a companion `pantry_state` row
 *     (`status = 'out_of_stock'`, `updated_at = '1970-01-01T00:00:00.000Z'`).
 *   - D6 dietary safety: peanut/PB2/satay recipes are auto-excluded and listed
 *     for audit; pork ingredients get `contains_allergens: ['pork']`.
 *   - R2 uploads run BEFORE D1 inserts; transient D1 7403 errors auto-retry.
 */
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { canonicalIngredientKey, canonicalizeUnit, titleCaseIngredientName } from '../shared/ingredients.ts'
import { expandSynonymTerms } from '../shared/culinary-synonyms.ts'
import { matchDescriptor, type MasterIngredient } from '../workers/api/src/import/match.ts'
import { parseSteps } from '../workers/api/src/import/steps.ts'
import { parseIngredientLine } from '../workers/api/src/shared/units.ts'

const execFileAsync = promisify(execFile)

const OUT_DIR = path.join('data', 'mpm-import')
const IMAGES_DIR = path.join(OUT_DIR, 'images')
const PROCESSED_DIR = path.join(OUT_DIR, 'processed')
const SCRAPED_JSON = path.join(OUT_DIR, 'scraped.json')
const URLS_JSON = path.join(OUT_DIR, 'urls.json')
const PLAN_JSON = path.join(OUT_DIR, 'plan.json')
const REVIEW_HTML = path.join(OUT_DIR, 'review.html')
const WRANGLER_BIN = path.join('node_modules', 'wrangler', 'bin', 'wrangler.js')

const USER_AGENT = 'cooking-app-recipe-importer/1.0 (personal household meal planner; contact@sebastianmoronta.com)'
const REQUEST_DELAY_MS = 350
const THUMB_MAX_BYTES = 40 * 1024
const MAX_REMOTE_R2_CONCURRENCY = 8

type Variant = { name: 'thumb' | 'card' | 'full'; width: number }
const VARIANTS: Variant[] = [
  { name: 'thumb', width: 320 },
  { name: 'card', width: 640 },
  { name: 'full', width: 1280 },
]

const CATEGORY_ARCHIVES = [
  'https://mealprepmanual.com/category/recipes/',
  'https://mealprepmanual.com/category/recipes/breakfast/',
  'https://mealprepmanual.com/category/recipes/entree/',
  'https://mealprepmanual.com/category/recipes/snack/',
  'https://mealprepmanual.com/category/recipes/dessert/',
  'https://mealprepmanual.com/category/recipes/buffet-prep/',
  'https://mealprepmanual.com/category/recipes/alternate/',
]

const KNOWN_MEAL_TYPES = [
  'Breakfast',
  'Sandwich/Wrap',
  'Pasta/Noodle',
  'Soup',
  'Salad',
  'Bowl',
  'Pizza',
  'Main',
  'Side',
  'Dessert',
  'Snack',
] as const
export type KnownMealType = (typeof KNOWN_MEAL_TYPES)[number]

const LIVE_CUISINES = [
  'American',
  'Mexican',
  'Italian',
  'Chinese',
  'Japanese',
  'Korean',
  'Thai',
  'Indian',
  'Greek',
  'French',
  'Spanish',
  'Dominican',
  'Cuban',
  'Vietnamese',
  'Indonesian',
  'Cajun/Creole',
  'Tex-Mex',
  'Caribbean',
  'Middle Eastern',
] as const

// ── Text & HTML helpers ─────────────────────────────────────────────────

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  hellip: '…',
}

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity in NAMED_ENTITIES) return NAMED_ENTITIES[entity]
    if (entity[0] === '#') {
      const isHex = entity[1] === 'x' || entity[1] === 'X'
      const code = isHex ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : match
    }
    return match
  })
}

const INVISIBLE_UNICODE_RE = /[\u200B-\u200F\u2060-\u206F\uFEFF]/g

export function stripInvisibleUnicode(input: string): string {
  return input.replace(INVISIBLE_UNICODE_RE, '')
}

function cleanText(input: string): string {
  return stripInvisibleUnicode(decodeHtmlEntities(input.replace(/<[^>]*>/g, ' '))).replace(/\s+/g, ' ').trim()
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function sqlLiteral(value: string | number | null): string {
  if (value === null) return 'NULL'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL'
  return `'${value.replace(/'/g, "''")}'`
}

async function runWrangler(args: string[], retries = 3): Promise<string> {
  let lastErr: unknown
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const { stdout } = await execFileAsync('node', [WRANGLER_BIN, ...args], {
        maxBuffer: 1024 * 1024 * 128,
      })
      return stdout
    } catch (err) {
      lastErr = err
      const msg = String((err as { stderr?: string; message?: string })?.stderr ?? (err as Error)?.message ?? '')
      if (/7403|account is not valid|not authorized/i.test(msg) && attempt < retries) {
        await sleep(1500 * (attempt + 1))
        continue
      }
      throw err
    }
  }
  throw lastErr
}

async function politeFetch(url: string, accept = 'text/html,application/xhtml+xml', retries = 3): Promise<Response> {
  let lastRes: Response | undefined
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: accept, Connection: 'close' },
      signal: AbortSignal.timeout(20_000),
    })
    if (res.status !== 429 && res.status < 500) return res
    lastRes = res
    if (attempt === retries) return res
    await res.body?.cancel().catch(() => {})
    const retryAfter = Number(res.headers.get('retry-after'))
    await sleep((Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 2 ** attempt) * 1000)
  }
  return lastRes as Response
}

async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  async function worker() {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

function parseIsoDuration(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value)
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Math.round(Number(trimmed))
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(trimmed)
  if (!m) return null
  const [, d, h, min, s] = m
  if (!d && !h && !min && !s) return null
  return Math.round(
    (d ? Number(d) * 1440 : 0) + (h ? Number(h) * 60 : 0) + (min ? Number(min) : 0) + (s ? Number(s) / 60 : 0),
  )
}

function parseYield(value: unknown): { servings: number; yieldLabel: string | null } {
  const arr = Array.isArray(value) ? value : [value]
  let servings = 2
  let yieldLabel: string | null = null
  for (const item of arr) {
    if (typeof item === 'number' && Number.isFinite(item) && item > 0) {
      servings = Math.round(item)
    } else if (typeof item === 'string' && item.trim()) {
      const trimmed = cleanText(item)
      const numMatch = trimmed.match(/(\d+(?:\.\d+)?)/)
      if (numMatch && servings === 2) {
        const n = Math.round(Number(numMatch[1]))
        if (n > 0) servings = n
      }
      if (/[a-zA-Z]/.test(trimmed)) yieldLabel = trimmed
    }
  }
  return { servings, yieldLabel }
}

function slugFromUrl(url: string): string {
  const u = new URL(url)
  const parts = u.pathname.split('/').filter(Boolean)
  return (parts[parts.length - 1] ?? 'recipe').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
}

// ── Scraped recipe shape ────────────────────────────────────────────────

export interface ScrapedMpmIngredient {
  raw: string
  group: string | null
}

export interface ScrapedMpmRecipe {
  url: string
  slug: string
  title: string
  description: string | null
  imageUrl: string | null
  imageFile: string | null
  servings: number
  yieldLabel: string | null
  prepTimeMinutes: number | null
  cookTimeMinutes: number | null
  totalTimeMinutes: number | null
  categories: string[]
  articleSections: string[]
  articleKeywords: string[]
  cuisines: string[]
  keywords: string[]
  equipment: string[]
  ingredients: ScrapedMpmIngredient[]
  stepTexts: string[]
  notes: string | null
  storageNotes: string | null
  nutritionText: string | null
}

function extractAllJsonLdNodes(html: string): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = []
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(m[1].trim())
      const stack: unknown[] = [parsed]
      while (stack.length > 0) {
        const curr = stack.pop()
        if (!curr || typeof curr !== 'object') continue
        if (Array.isArray(curr)) {
          for (const x of curr) stack.push(x)
          continue
        }
        const obj = curr as Record<string, unknown>
        nodes.push(obj)
        if (Array.isArray(obj['@graph'])) {
          for (const x of obj['@graph']) stack.push(x)
        }
      }
    } catch {
      // Skip malformed JSON-LD blocks
    }
  }
  return nodes
}

function hasSchemaType(node: Record<string, unknown>, target: string): boolean {
  const t = node['@type']
  if (typeof t === 'string') return t === target
  if (Array.isArray(t)) return t.includes(target)
  return false
}

function toStringList(value: unknown): string[] {
  if (typeof value === 'string') return value.split(',').map((s) => cleanText(s)).filter(Boolean)
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string').map(cleanText).filter(Boolean)
  return []
}

function extractImageUrl(image: unknown): string | null {
  if (typeof image === 'string' && image.trim()) return image.trim()
  if (Array.isArray(image)) {
    for (const item of image) {
      const u = extractImageUrl(item)
      if (u) return u
    }
  }
  if (image && typeof image === 'object') {
    const obj = image as Record<string, unknown>
    if (typeof obj.url === 'string' && obj.url.trim()) return obj.url.trim()
    if (typeof obj.contentUrl === 'string' && obj.contentUrl.trim()) return obj.contentUrl.trim()
  }
  return null
}

function flattenRecipeInstructions(instructions: unknown): string[] {
  if (!instructions) return []
  if (typeof instructions === 'string') {
    return instructions
      .replace(/\r\n?/g, '\n')
      .split(/\n+/)
      .map(cleanText)
      .filter(Boolean)
  }
  if (!Array.isArray(instructions)) return flattenRecipeInstructions([instructions])
  const out: string[] = []
  for (const node of instructions) {
    if (typeof node === 'string') {
      const c = cleanText(node)
      if (c) out.push(c)
      continue
    }
    if (node && typeof node === 'object') {
      const obj = node as Record<string, unknown>
      const nested = Array.isArray(obj.itemListElement)
        ? obj.itemListElement
        : Array.isArray(obj.steps)
          ? obj.steps
          : null
      if (nested) {
        const inner = flattenRecipeInstructions(nested)
        if (inner.length > 0 && typeof obj.name === 'string') {
          const sectionLabel = cleanText(obj.name).replace(/:\s*$/, '').slice(0, 40).trim()
          if (sectionLabel) out.push(`## ${sectionLabel}`)
        }
        out.push(...inner)
        continue
      }
      const raw = obj.text ?? obj.name
      if (typeof raw === 'string') {
        const c = cleanText(raw)
        if (c) out.push(c)
      }
    }
  }
  return out
}

function extractWprmIngredientGroups(html: string): ScrapedMpmIngredient[] {
  const out: ScrapedMpmIngredient[] = []
  const groupRe = /<div[^>]*class="[^"]*wprm-recipe-ingredient-group[^"]*"[^>]*>([\s\S]*?)<\/ul>/gi
  let gm: RegExpExecArray | null
  while ((gm = groupRe.exec(html)) !== null) {
    const block = gm[1]
    const hMatch = block.match(/<h4[^>]*class="[^"]*wprm-recipe-group-name[^"]*"[^>]*>([\s\S]*?)<\/h4>/i)
    const groupName = hMatch ? cleanText(hMatch[1]).replace(/:\s*$/, '') || null : null
    const liRe = /<li[^>]*class="[^"]*wprm-recipe-ingredient[^"]*"[^>]*>([\s\S]*?)<\/li>/gi
    let lm: RegExpExecArray | null
    while ((lm = liRe.exec(block)) !== null) {
      const line = cleanText(lm[1]).replace(/^[▢☐▪•\-*]+\s*/, '')
      if (line) out.push({ raw: line, group: groupName })
    }
  }
  return out
}

function extractWprmEquipment(html: string): string[] {
  const items: string[] = []
  const re = /<(?:div|span|a)[^>]*class="[^"]*wprm-recipe-equipment-name[^"]*"[^>]*>([\s\S]*?)<\/(?:div|span|a)>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) {
    const t = cleanText(m[1])
    if (t && !items.includes(t)) items.push(t)
  }
  return items
}

function extractWprmNotes(html: string): string | null {
  const m = html.match(/<div[^>]*class="[^"]*wprm-recipe-notes-container[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/i)
  if (!m) return null
  const text = cleanText(m[1].replace(/^.*?<h3[^>]*>[\s\S]*?<\/h3>/i, ''))
  return text || null
}

function extractStorageNotes(html: string): string | null {
  const matches: string[] = []
  const pRe = /<p[^>]*>([\s\S]*?)<\/p>/gi
  let m: RegExpExecArray | null
  while ((m = pRe.exec(html)) !== null) {
    const text = cleanText(m[1])
    if (
      text.length >= 25 &&
      text.length <= 450 &&
      /\b(freeze|freezer|reheat|refrigerat|fridge|airtight|keeps for|store in|snack city|days in the)\b/i.test(text) &&
      !/\b(comment|privacy|cookie|affiliate|copyright|subscribe|sign up|newsletter)\b/i.test(text)
    ) {
      if (!matches.includes(text)) matches.push(text)
      if (matches.length >= 3) break
    }
  }
  return matches.length > 0 ? matches.join(' ') : null
}

/** Pure parser: extracts a full recipe draft from raw MPM HTML. */
export function extractRecipeFromHtml(html: string, url: string): ScrapedMpmRecipe | null {
  const nodes = extractAllJsonLdNodes(html)
  const recipeNode = nodes.find((n) => hasSchemaType(n, 'Recipe'))
  if (!recipeNode) return null

  const title = typeof recipeNode.name === 'string' ? cleanText(recipeNode.name) : ''
  if (!title) return null

  const articleNode = nodes.find((n) => hasSchemaType(n, 'Article'))
  const wprmIngs = extractWprmIngredientGroups(html)
  const ldIngs = Array.isArray(recipeNode.recipeIngredient)
    ? recipeNode.recipeIngredient
        .filter((x): x is string => typeof x === 'string')
        .map((s) => ({ raw: cleanText(s), group: null }))
        .filter((x) => x.raw.length > 0)
    : []
  const ingredients = wprmIngs.length >= ldIngs.length && wprmIngs.length > 0 ? wprmIngs : ldIngs
  const stepTexts = flattenRecipeInstructions(recipeNode.recipeInstructions)
  if (ingredients.length === 0 || stepTexts.length === 0) return null

  const { servings, yieldLabel } = parseYield(recipeNode.recipeYield)
  const nut = recipeNode.nutrition as Record<string, unknown> | undefined
  let nutritionText: string | null = null
  if (nut && typeof nut === 'object') {
    const parts = [
      typeof nut.calories === 'string' ? nut.calories : null,
      typeof nut.proteinContent === 'string' ? `${nut.proteinContent} protein` : null,
      typeof nut.carbohydrateContent === 'string' ? `${nut.carbohydrateContent} carbs` : null,
      typeof nut.fatContent === 'string' ? `${nut.fatContent} fat` : null,
    ].filter((s): s is string => Boolean(s))
    if (parts.length > 0) nutritionText = `Publisher macros per serving: ${parts.join(' · ')}`
  }

  return {
    url,
    slug: slugFromUrl(url),
    title,
    description: typeof recipeNode.description === 'string' ? cleanText(recipeNode.description) || null : null,
    imageUrl: extractImageUrl(recipeNode.image),
    imageFile: null,
    servings,
    yieldLabel,
    prepTimeMinutes: parseIsoDuration(recipeNode.prepTime),
    cookTimeMinutes: parseIsoDuration(recipeNode.cookTime),
    totalTimeMinutes: parseIsoDuration(recipeNode.totalTime),
    categories: toStringList(recipeNode.recipeCategory),
    articleSections: articleNode ? toStringList(articleNode.articleSection) : [],
    articleKeywords: articleNode ? toStringList(articleNode.keywords) : [],
    cuisines: toStringList(recipeNode.recipeCuisine),
    keywords: toStringList(recipeNode.keywords),
    equipment: extractWprmEquipment(html),
    ingredients,
    stepTexts,
    notes: extractWprmNotes(html),
    storageNotes: extractStorageNotes(html),
    nutritionText,
  }
}

export function extractArchiveRecipeLinks(html: string): string[] {
  const urls = new Set<string>()
  const re = /<a[^>]+href=["'](https:\/\/mealprepmanual\.com\/[a-z0-9-]+\/)["']/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) {
    const u = m[1]
    if (
      /\/(category|tag|author|page|recipes|about|contact|shop|store|login|account|membership|privacy|terms|disclosure|blog|mobility|training|workouts|diet|weight-gain|wp-content|wp-admin)\//i.test(
        u,
      )
    ) {
      continue
    }
    urls.add(u)
  }
  return [...urls]
}

// ── Classification & D6 Safety Helpers (exported for tests) ──────────────

const PEANUT_RE = /\b(peanuts?|pb2|pbfit|peanut\s*butter|satay)\b/i

export function isPeanutRecipe(recipe: Pick<ScrapedMpmRecipe, 'title' | 'keywords' | 'articleKeywords' | 'ingredients'>): boolean {
  if (PEANUT_RE.test(recipe.title)) return true
  if (recipe.keywords.some((k) => PEANUT_RE.test(k))) return true
  if (recipe.articleKeywords.some((k) => PEANUT_RE.test(k))) return true
  return recipe.ingredients.some((i) => PEANUT_RE.test(i.raw))
}

const PORK_RE = /\b(pork|bacon|ham|prosciutto|pancetta|chorizo|pepperoni|salami|carnitas|bratwurst|kielbasa|pork belly|pork shoulder|pork loin|italian sausage|breakfast sausage|pork sausage)\b/i
const NON_PORK_SUBSTITUTE_RE = /\b(turkey|chicken|beef|veggie|vegan|plant[- ]based|soy)\s+(bacon|sausage|ham|pepperoni|chorizo|kielbasa(?:\s+sausage)?)\b/gi

export function isPorkIngredient(name: string): boolean {
  const clean = name.replace(NON_PORK_SUBSTITUTE_RE, '').trim()
  return PORK_RE.test(clean)
}

export function classifyMealType(recipe: Pick<ScrapedMpmRecipe, 'title' | 'categories' | 'articleSections' | 'keywords' | 'articleKeywords'>): KnownMealType {
  const cats = recipe.categories.map((c) => c.toLowerCase())
  const sections = recipe.articleSections.map((s) => s.toLowerCase())
  const tags = [...recipe.keywords, ...recipe.articleKeywords].map((k) => k.toLowerCase())
  const title = recipe.title.toLowerCase()

  if (cats.includes('buffet prep') || sections.includes('buffet prep')) {
    return /\b(chicken|beef|steak|turkey|pork|shrimp|salmon|tofu)\b/.test(title) ? 'Main' : 'Side'
  }
  if (cats.includes('breakfast') || sections.includes('breakfast') || /\b(pancake|waffle|oatmeal|oats|frittata|breakfast|egg bite|muffin|parfait|french toast)\b/.test(title)) {
    if (cats.includes('dessert') && !/\b(breakfast|oat)\b/.test(title)) return 'Dessert'
    return 'Breakfast'
  }
  if (cats.includes('dessert') || sections.includes('dessert') || /\b(cookie|brownie|cake|cheesecake|pudding|ice cream|creami|pie|cobbler|fudge|donut|doughnut|blondie)\b/.test(title)) {
    return 'Dessert'
  }
  if (/\b(soup|chili|stew|chowder|bisque|gumbo|ramen|pho)\b/.test(title)) return 'Soup'
  if (/\b(pizza|flatbread|calzone|stromboli)\b/.test(title)) return 'Pizza'
  if (/\b(salad|slaw)\b/.test(title) && !/\b(chicken salad|egg salad|tuna salad)\s+(wrap|sandwich|sub|melt)\b/.test(title)) return 'Salad'
  if (/\b(sandwich|wrap|burrito|quesadilla|taco|burger|slider|melt|sub|panini|gyro|pita|roll[- ]?up|pinwheel|taquito|enchilada)\b/.test(title)) return 'Sandwich/Wrap'
  if (/\b(pasta|noodle|spaghetti|alfredo|penne|mac\s*(?:&|and)\s*cheese|macaroni|lasagna|ziti|lo mein|chow mein|pad thai|udon|gnocchi|orzo|fettuccine|linguine|rigatoni)\b/.test(title) || tags.includes('pasta')) {
    return 'Pasta/Noodle'
  }
  if (/\b(bowl|fried rice|stir fry|stir-fry|bibimbap|teriyaki|burrito bowl|rice bowl)\b/.test(title) || tags.includes('rice bowl')) return 'Bowl'
  if (cats.includes('snack') || sections.includes('snack') || /\b(biscuit|bites|protein ball|energy ball|dip|jerky|chips|crackers|pretzel|snack)\b/.test(title)) return 'Snack'
  if (/\b(rice|beans|potatoes|roasted veg|vegetables|coleslaw|sauce|marinade)\b/.test(title) && !/\b(chicken|beef|steak|turkey|pork|shrimp|salmon|tofu)\b/.test(title)) return 'Side'
  return 'Main'
}

export function classifyCuisine(recipe: Pick<ScrapedMpmRecipe, 'title' | 'cuisines' | 'keywords' | 'articleKeywords'>): string | null {
  const direct = recipe.cuisines.find((c) => LIVE_CUISINES.some((lc) => lc.toLowerCase() === c.toLowerCase()))
  if (direct) return LIVE_CUISINES.find((lc) => lc.toLowerCase() === direct.toLowerCase()) ?? null

  const haystack = [recipe.title, ...recipe.cuisines, ...recipe.keywords, ...recipe.articleKeywords].join(' ').toLowerCase()
  const checks: Array<[RegExp, string]> = [
    [/\b(korean|bulgogi|gochujang|bibimbap|kimchi|galbi)\b/, 'Korean'],
    [/\b(japanese|teriyaki|katsu|ramen|udon|miso|gyudon|hibachi)\b/, 'Japanese'],
    [/\b(chinese|lo mein|chow mein|kung pao|general tso|orange chicken|mongolian|szechuan|sichuan|fried rice)\b/, 'Chinese'],
    [/\b(thai|pad thai|curry|larb|basil chicken)\b/, 'Thai'],
    [/\b(vietnamese|pho|banh mi)\b/, 'Vietnamese'],
    [/\b(indian|tikka|masala|tandoori|butter chicken|korma|biryani|naan)\b/, 'Indian'],
    [/\b(mexican|fajita|taco|burrito|enchilada|quesadilla|birria|carnitas|chipotle|elote|al pastor|salsa)\b/, 'Mexican'],
    [/\b(tex-mex|tex mex|chili)\b/, 'Tex-Mex'],
    [/\b(italian|alfredo|marinara|parmesan|pesto|lasagna|bolognese|tuscan|carbonara|piccata|marsala|caprese|pizza)\b/, 'Italian'],
    [/\b(greek|tzatziki|souvlaki|gyro|mediterranean|feta|spanakopita)\b/, 'Greek'],
    [/\b(middle eastern|shawarma|falafel|hummus|tahini|harissa|kebab|kofta)\b/, 'Middle Eastern'],
    [/\b(cajun|creole|jambalaya|gumbo|etouffee|dirty rice|blackened)\b/, 'Cajun/Creole'],
    [/\b(caribbean|jerk|plantain|jamaican)\b/, 'Caribbean'],
    [/\b(dominican|mangu|sancocho|sofrito)\b/, 'Dominican'],
    [/\b(cuban|cubano|ropa vieja|mojo)\b/, 'Cuban'],
    [/\b(french|dijon|provençal|cordon bleu|ratatouille)\b/, 'French'],
    [/\b(spanish|paella|patatas|chorizo)\b/, 'Spanish'],
    [/\b(indonesian|nasi goreng|rendang)\b/, 'Indonesian'],
    [/\b(american|buffalo|bbq|barbecue|burger|philly|cheesesteak|ranch|mac & cheese|mac and cheese|casserole)\b/, 'American'],
  ]
  for (const [re, cuisine] of checks) {
    if (re.test(haystack)) return cuisine
  }
  return null
}

export function extractAttributes(recipe: ScrapedMpmRecipe): string[] {
  const attrs = new Set<string>()
  const tags = [...recipe.keywords, ...recipe.articleKeywords, ...recipe.articleSections, ...recipe.cuisines]
    .join(' ')
    .toLowerCase()
  const fullText = `${recipe.title} ${recipe.description ?? ''} ${recipe.storageNotes ?? ''} ${tags}`.toLowerCase()

  if (tags.includes('meal prep') || recipe.articleSections.some((s) => s.toLowerCase() === 'meal prep')) attrs.add('Meal Prep')
  if (tags.includes('freezer friendly') || tags.includes('freezer') || /\bfreeze\b|\bfreezer\b|\bsnack city\b/.test(fullText)) {
    attrs.add('Freezer Friendly')
  }
  if (
    recipe.servings >= 6 ||
    attrs.has('Freezer Friendly') ||
    recipe.articleSections.some((s) => s.toLowerCase() === 'buffet prep')
  ) {
    attrs.add('Batch Prep')
  }
  if (tags.includes('gluten free')) attrs.add('Gluten Free')
  if (tags.includes('under 500 calories')) attrs.add('Healthy')
  if (/high[- ]protein|\bprotein\b/.test(fullText)) attrs.add('Protein')
  const time = recipe.totalTimeMinutes ?? recipe.cookTimeMinutes
  if ((time !== null && time <= 30) || tags.includes('30 minutes or less')) attrs.add('Fast')

  return [...attrs]
}

export function extractEquipment(recipe: ScrapedMpmRecipe): string[] {
  const out = new Set<string>()
  const text = `${recipe.title} ${recipe.equipment.join(' ')} ${recipe.keywords.join(' ')} ${recipe.articleSections.join(' ')} ${recipe.stepTexts.join(' ')}`.toLowerCase()
  if (/air fryer/.test(text)) out.add('Air Fryer')
  if (/slow cooker|crock ?pot/.test(text)) out.add('Slow Cooker')
  if (/instant pot|pressure cooker/.test(text)) out.add('Instant Pot')
  if (/\bwok\b/.test(text)) out.add('Wok')
  if (/blackstone|flat[- ]top/.test(text)) out.add('Blackstone')
  if (/\boven\b|\bbake\b|\broast\b|\bsheet[- ]pan\b/.test(text)) out.add('Oven')
  if (/\bgrill\b/.test(text)) out.add('Grill')
  return [...out]
}

export function inferIngredientCategory(name: string): { ingredientType: string; groceryLocation: string[]; defaultStore: string } {
  const n = name.toLowerCase()
  const isFreshPepper = /\b(bell peppers?|jalapenos?|chili peppers?|chile peppers?|serranos?|habaneros?|poblanos?|banana peppers?|shishito peppers?|sweet peppers?|red peppers?|green peppers?|yellow peppers?|orange peppers?)\b/.test(n) && !/\b(flakes?|crushed|powder|cayenne|ground)\b/.test(n)

  if (/\b(protein powder|whey|casein|collagen)\b/.test(n)) {
    return { ingredientType: 'Protein', groceryLocation: ['Middle Aisles'], defaultStore: 'Food Lion' }
  }
  if (
    !isFreshPepper &&
    /\b(powder|salt|pepper|paprika|cumin|oregano|thyme|rosemary|chili powder|garlic powder|onion powder|cinnamon|nutmeg|cayenne|curry powder|turmeric|seasoning|spices?|red pepper flakes?|bay lea(?:f|ves)|allspice|ginger powder|five spice|garam masala|taco seasoning|sugar|brown sugar|sweetener|stevia|erythritol|monk fruit|splenda|allulose)\b/.test(n)
  ) {
    return { ingredientType: 'Spices', groceryLocation: ['Middle Aisles'], defaultStore: 'Food Lion' }
  }
  if (/\b(chicken|beef|steak|turkey|pork|bacon|sausage|ham|shrimp|salmon|tuna|cod|tilapia|fish|eggs?|egg whites?|tofu|tempeh|beans?|lentils?|chickpeas?)\b/.test(n)) {
    return { ingredientType: 'Protein', groceryLocation: ['Meat'], defaultStore: 'Food Lion' }
  }
  if (/\b(milk|cheese|yogurt|butter|cream|mozzarella|cheddar|parmesan|feta|ricotta|cottage|sour cream|ghee)\b/.test(n)) {
    return { ingredientType: 'Dairy', groceryLocation: ['Dairy'], defaultStore: 'Food Lion' }
  }
  if (/\b(bread|buns?|tortillas?|bagels?|english muffins?|pita|naan|biscuits?|rolls?|wraps?|oat flour|flour|baking powder|baking soda|cornstarch|yeast)\b/.test(n)) {
    return { ingredientType: 'Bakery', groceryLocation: ['Bread'], defaultStore: 'Food Lion' }
  }
  if (/\b(rice|pasta|noodles?|spaghetti|penne|orzo|macaroni|oats|oatmeal|quinoa|potato(?:es)?|sweet potato(?:es)?|couscous|farro|gnocchi|ramen|udon)\b/.test(n)) {
    return { ingredientType: 'Starch', groceryLocation: ['Middle Aisles'], defaultStore: 'Food Lion' }
  }
  if (/\b(apples?|bananas?|berr(?:y|ies)|blueberr(?:y|ies)|strawberr(?:y|ies)|raspberr(?:y|ies)|lemons?|limes?|oranges?|mangos?|mangoes|pineapple|avocados?|peaches?|grapes?|melon|pears?|cherr(?:y|ies)|raisins?|cranberr(?:y|ies)|dates?)\b/.test(n) && !/\bjuice\b/.test(n)) {
    return { ingredientType: 'Fruit', groceryLocation: ['Produce'], defaultStore: 'Food Lion' }
  }
  if (isFreshPepper || /\b(onions?|garlic|broccoli|broccolini|carrots?|celery|spinach|kale|lettuce|cabbage|cucumbers?|tomato(?:es)?|zucchini|squash|mushrooms?|scallions?|green onions?|ginger|cilantro|parsley|basil|dill|chives?|corn|peas?|green beans?|asparagus|cauliflower)\b/.test(n)) {
    return { ingredientType: 'Vegetable', groceryLocation: ['Produce'], defaultStore: 'Food Lion' }
  }
  if (/\b(oil|vinegar|soy sauce|tamari|gochujang|miso|sriracha|hot sauce|buffalo|bbq sauce|worcestershire|fish sauce|oyster sauce|hoisin|mirin|sake|mustard|mayo|mayonnaise|ketchup|honey|maple syrup|teriyaki|salsa|pesto|paste|extract|vanilla|broth|stock|coconut milk|lime juice|lemon juice|sauce|dressing)\b/.test(n)) {
    return { ingredientType: 'Flavors', groceryLocation: ['Middle Aisles'], defaultStore: 'Food Lion' }
  }
  if (/\b(coffee|espresso|tea|juice|soda|water|sparkling|kombucha|matcha)\b/.test(n)) {
    return { ingredientType: 'Beverage', groceryLocation: ['Middle Aisles'], defaultStore: 'Food Lion' }
  }
  if (/\b(chips?|crackers?|pretzels?|popcorn|cookies?|chocolate chips?|cocoa|cacao|granola|bar|snack)\b/.test(n)) {
    return { ingredientType: 'Snack', groceryLocation: ['Middle Aisles'], defaultStore: 'Food Lion' }
  }
  return { ingredientType: 'Store', groceryLocation: ['Middle Aisles'], defaultStore: 'Food Lion' }
}

// ── Subcommand 1: fetch ──────────────────────────────────────────────────

async function cmdFetch(): Promise<void> {
  const refresh = process.argv.includes('--refresh')
  const limitIdx = process.argv.indexOf('--limit')
  const limit = limitIdx !== -1 ? Number(process.argv[limitIdx + 1]) : Infinity

  await mkdir(IMAGES_DIR, { recursive: true })

  const existing: ScrapedMpmRecipe[] =
    !refresh && existsSync(SCRAPED_JSON) ? JSON.parse(await readFile(SCRAPED_JSON, 'utf8')) : []
  const byUrl = new Map(existing.map((r) => [r.url, r]))

  let urls: string[]
  if (!refresh && existsSync(URLS_JSON) && !Number.isFinite(limit)) {
    urls = JSON.parse(await readFile(URLS_JSON, 'utf8'))
    console.log(`Loaded ${urls.length} cached recipe URLs from ${URLS_JSON}.`)
  } else {
    console.log('Discovering recipe URLs from mealprepmanual.com category archives (robots.txt compliant)...')
    const discovered = new Set<string>()
    const archives = Number.isFinite(limit) ? [CATEGORY_ARCHIVES[0]] : CATEGORY_ARCHIVES
    outer: for (const base of archives) {
      for (let page = 1; page <= 45; page++) {
        const pageUrl = page === 1 ? base : `${base}page/${page}/`
        const res = await politeFetch(pageUrl)
        if (res.status === 404) {
          await res.body?.cancel().catch(() => {})
          break
        }
        if (!res.ok) {
          await res.body?.cancel().catch(() => {})
          console.warn(`  Archive ${pageUrl} returned ${res.status} — stopping pagination for this category.`)
          break
        }
        const html = await res.text()
        if (/cf-turnstile|verify you are human|just a moment\.\.\./i.test(html) && res.status === 403) {
          throw new Error(`Blocked by anti-bot challenge on ${pageUrl} — stopping per guidelines.`)
        }
        const links = extractArchiveRecipeLinks(html)
        if (links.length === 0) break
        const before = discovered.size
        for (const l of links) discovered.add(l)
        console.log(`  ${pageUrl} -> ${links.length} links (${discovered.size - before} new, ${discovered.size} total)`)
        if (discovered.size - before === 0 && page > 2) break
        if (Number.isFinite(limit) && discovered.size >= limit) break outer
        await sleep(REQUEST_DELAY_MS)
      }
    }
    urls = [...discovered]
    if (!Number.isFinite(limit)) {
      await writeFile(URLS_JSON, JSON.stringify(urls, null, 2))
    }
  }

  urls = urls.slice(0, Number.isFinite(limit) ? limit : undefined)
  console.log(`\nFetching ${urls.length} candidate recipe pages (${byUrl.size} already cached)...`)

  let fetched = 0
  let skippedNoSchema = 0
  let failed = 0

  for (const [idx, url] of urls.entries()) {
    if (byUrl.has(url) && !refresh) continue
    process.stdout.write(`  [${idx + 1}/${urls.length}] ${slugFromUrl(url)}... `)
    try {
      const res = await politeFetch(url)
      if (!res.ok) {
        console.log(`HTTP ${res.status}`)
        failed++
        await sleep(REQUEST_DELAY_MS)
        continue
      }
      const html = await res.text()
      const recipe = extractRecipeFromHtml(html, url)
      if (!recipe) {
        console.log('no public Recipe JSON-LD (skipped)')
        skippedNoSchema++
        await sleep(REQUEST_DELAY_MS)
        continue
      }

      if (recipe.imageUrl) {
        try {
          const imgRes = await politeFetch(recipe.imageUrl, 'image/webp,image/jpeg,image/png,image/*;q=0.8')
          if (imgRes.ok) {
            const bytes = Buffer.from(await imgRes.arrayBuffer())
            const extMatch = recipe.imageUrl.split('?')[0].match(/\.(jpg|jpeg|png|webp)$/i)
            const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg'
            const rel = path.join('images', `${recipe.slug}.${ext}`).split(path.sep).join('/')
            await writeFile(path.join(OUT_DIR, rel), bytes)
            recipe.imageFile = rel
          }
        } catch {
          // Non-fatal — recipe still imports without hero image
        }
      }

      byUrl.set(url, recipe)
      fetched++
      console.log(`OK (${recipe.ingredients.length} ing, ${recipe.stepTexts.length} steps${recipe.imageFile ? ', img' : ''})`)

      if (fetched % 20 === 0) {
        await writeFile(SCRAPED_JSON, JSON.stringify([...byUrl.values()], null, 2))
      }
    } catch (err) {
      console.log(`ERR: ${(err as Error).message}`)
      failed++
    }
    await sleep(REQUEST_DELAY_MS)
  }

  await writeFile(SCRAPED_JSON, JSON.stringify([...byUrl.values()], null, 2))
  console.log(`\n✅ Saved ${byUrl.size} recipes to ${SCRAPED_JSON} (fetched=${fetched}, skippedNoSchema=${skippedNoSchema}, failed=${failed})`)
}

// ── Subcommand 2: review ─────────────────────────────────────────────────

interface ExistingRecipeRow {
  id: number
  slug: string
  title: string
  source_url: string | null
}

interface ExistingIngredientRow {
  id: number
  name: string
  canonical_key: string | null
  aliases: string
  contains_allergens: string
}

interface TextRuleRow {
  normalized_text: string
  action: string
  ingredient_id: number | null
}

export interface PlannedIngredient {
  raw: string
  group: string | null
  amount: number | null
  unit: string | null
  prepNote: string | null
  matchedIngredientId: number | null
  matchedIngredientName: string | null
  newIngredientKey: string | null
}

export interface NewMasterIngredientPlan {
  canonicalKey: string
  name: string
  count: number
  ingredientType: string
  groceryLocation: string[]
  defaultStore: string
  containsAllergens: string[]
}

export interface PlannedRecipe {
  slug: string
  title: string
  sourceUrl: string
  mealType: KnownMealType
  cuisine: string | null
  servings: number
  cookTimeMinutes: number | null
  prepTimeMinutes: number | null
  attributes: string[]
  equipment: string[]
  isComponent: boolean
  keepsDays: number | null
  notes: string | null
  imageFile: string | null
  imageUrl: string | null
  ingredients: PlannedIngredient[]
  steps: ReturnType<typeof parseSteps>
}

export interface ImportPlan {
  generatedAt: string
  target: string
  summary: {
    scrapedTotal: number
    readyToImport: number
    skippedExisting: number
    excludedPeanut: number
    buffetComponents: number
    freezerFriendlyCount: number
    newMasterIngredients: number
    matchedIngredientLines: number
    totalIngredientLines: number
  }
  excludedPeanut: Array<{ title: string; url: string; matchedLines: string[] }>
  skippedExisting: Array<{ title: string; url: string; reason: string }>
  newIngredients: NewMasterIngredientPlan[]
  recipes: PlannedRecipe[]
}

const MIN_NEW_MASTER_USES = 5

const TRAILING_NOISE_RE = /\b(to\s+taste|optional|for\s+serving|for\s+garnish|for\s+frying|for\s+cooking|divided|as\s+needed|or\s+to\s+taste)\b/gi
const LEADING_QUALIFIERS_RE =
  /^(?:(?:extra\s+large|extra\s+lean|low[- ]fat|fat[- ]free|non[- ]?fat|non\s+fat|reduced[- ]fat|whole\s+wheat|boneless|skinless|small|medium|large|fresh|frozen|cooked|uncooked|raw|dried|plain|2%|1%|skim|shredded|diced|chopped|minced|sliced|grated|melted|softened|rinsed|drained|lean|crushed|unsweetened|lightly\s+salted|unsalted|salted|organic|liquid)\s+)+/i

export function normalizeMpmDescriptor(raw: string): string {
  return stripInvisibleUnicode(raw)
    .replace(/\([^)]*\)/g, ' ')
    .replace(TRAILING_NOISE_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function stripLeadingQualifiers(descriptor: string): string {
  return descriptor.replace(LEADING_QUALIFIERS_RE, '').replace(/\s+/g, ' ').trim()
}

export function splitCompoundIngredientLines(ingredients: ScrapedMpmIngredient[]): ScrapedMpmIngredient[] {
  const out: ScrapedMpmIngredient[] = []
  for (const ing of ingredients) {
    const cleaned = stripInvisibleUnicode(ing.raw).replace(/\s+/g, ' ').trim()
    if (/^salt\s+(?:and|&)\s+(?:black\s+)?pepper\b/i.test(cleaned)) {
      out.push({ raw: 'salt', group: ing.group })
      out.push({ raw: 'black pepper', group: ing.group })
      continue
    }
    out.push({ ...ing, raw: cleaned })
  }
  return out
}

const NEVER_CREATE_MASTER_RE = /^(water|cold water|warm water|hot water|boiling water|ice water|ice|tap water)$/i

const MPM_FALLBACK_SYNONYMS: Array<[RegExp, string[]]> = [
  [/^olive\s+oil$/i, ['Extra Virgin Olive Oil', 'Olive Oil']],
  [/^vanilla$/i, ['Vanilla Extract']],
  [/^(?:red|green|yellow|orange)\s+pepper$/i, ['Bell Pepper']],
  [/^salt$/i, ['Coarse Kosher Salt', 'Kosher Salt', 'Sea Salt', 'Table Salt']],
  [/^(?:black\s+)?pepper$/i, ['Ground Black Pepper', 'Black Pepper', 'Whole Black Peppercorns']],
  [/^(?:white\s+|brown\s+|jasmine\s+)?rice$/i, ['Long-Grain Rice (Jasmine)', 'Jasmine Rice', 'Basmati Rice', 'White Rice']],
  [/^greek\s+yogurt$/i, ['Greek Yogurt (Plain)', 'Greek Yogurt']],
  [/^cheddar(?:\s+cheese)?$/i, ['Cheddar']],
  [/^scallions?$|^green\s+onions?$/i, ['Green Onion']],
  [/^sweet\s+onion$/i, ['Sweet Onion', 'Yellow Onion', 'White Onion']],
]

function buildIngredientIndex(existing: ExistingIngredientRow[], rules: TextRuleRow[]) {
  const master: MasterIngredient[] = existing.map((row) => {
    let aliases: string[] = []
    try {
      const parsed = JSON.parse(row.aliases || '[]')
      if (Array.isArray(parsed)) aliases = parsed.filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
    } catch {
      aliases = []
    }
    return { id: row.id, name: row.name, aliases }
  })

  const byKey = new Map<string, ExistingIngredientRow>()
  const byId = new Map<number, ExistingIngredientRow>()
  for (const row of existing) {
    byId.set(row.id, row)
    if (row.canonical_key) byKey.set(row.canonical_key, row)
    byKey.set(canonicalIngredientKey(row.name), row)
  }
  const ruleLinks = new Map<string, ExistingIngredientRow>()
  for (const rule of rules) {
    if (rule.action === 'link' && rule.ingredient_id !== null) {
      const target = byId.get(rule.ingredient_id)
      if (target) ruleLinks.set(rule.normalized_text, target)
    }
  }

  return function match(descriptor: string): ExistingIngredientRow | null {
    const cleaned = normalizeMpmDescriptor(descriptor)
    if (!cleaned || NEVER_CREATE_MASTER_RE.test(cleaned)) return null
    const key = canonicalIngredientKey(cleaned)
    if (!key) return null

    // 1. Explicit learned text rule
    const ruleHit = ruleLinks.get(cleaned.toLowerCase()) ?? ruleLinks.get(key)
    if (ruleHit) return ruleHit

    // 2. Exact canonical key or synonym key
    const direct = byKey.get(key)
    if (direct) return direct
    for (const term of expandSynonymTerms(cleaned)) {
      const hit = byKey.get(canonicalIngredientKey(term))
      if (hit) return hit
    }

    // 3. Shared app importer matcher (`matchDescriptor` handles parentheticals, containment, synonyms)
    const stripped = stripLeadingQualifiers(cleaned)
    for (const attempt of stripped && stripped.toLowerCase() !== cleaned.toLowerCase() ? [cleaned, stripped] : [cleaned]) {
      const m = matchDescriptor(attempt, master)
      if (m.ingredient) return byId.get(m.ingredient.id) ?? null
      const strippedKey = canonicalIngredientKey(attempt)
      const hit = byKey.get(strippedKey)
      if (hit) return hit
      for (const term of expandSynonymTerms(attempt)) {
        const synHit = byKey.get(canonicalIngredientKey(term))
        if (synHit) return synHit
      }
      for (const [re, targets] of MPM_FALLBACK_SYNONYMS) {
        if (re.test(attempt)) {
          for (const t of targets) {
            const fbHit = byKey.get(canonicalIngredientKey(t))
            if (fbHit) return fbHit
          }
        }
      }
    }

    return null
  }
}

async function cmdReview(): Promise<void> {
  if (!existsSync(SCRAPED_JSON)) {
    throw new Error(`${SCRAPED_JSON} does not exist — run \`npm run import:mpm -- fetch\` first.`)
  }
  const remote = !process.argv.includes('--local')
  const target = remote ? '--remote' : '--local'
  const scraped: ScrapedMpmRecipe[] = JSON.parse(await readFile(SCRAPED_JSON, 'utf8'))

  console.log(`Reading existing recipes & ingredients from D1 (${target})...`)
  const [recipesRaw, ingredientsRaw, rulesRaw] = await Promise.all([
    runWrangler(['d1', 'execute', 'cooking-app-db', target, '--config', 'workers/api/wrangler.jsonc', '--json', '--command', 'SELECT id, slug, title, source_url FROM recipes;']),
    runWrangler(['d1', 'execute', 'cooking-app-db', target, '--config', 'workers/api/wrangler.jsonc', '--json', '--command', 'SELECT id, name, canonical_key, aliases, contains_allergens FROM ingredients;']),
    runWrangler(['d1', 'execute', 'cooking-app-db', target, '--config', 'workers/api/wrangler.jsonc', '--json', '--command', 'SELECT normalized_text, action, ingredient_id FROM ingredient_text_rules;']),
  ])

  const existingRecipes: ExistingRecipeRow[] = JSON.parse(recipesRaw)[0].results
  const existingIngredients: ExistingIngredientRow[] = JSON.parse(ingredientsRaw)[0].results
  const textRules: TextRuleRow[] = JSON.parse(rulesRaw)[0].results

  const existingUrls = new Set(existingRecipes.map((r) => r.source_url?.replace(/\/+$/, '').toLowerCase()).filter(Boolean))
  const existingSlugs = new Set(existingRecipes.map((r) => r.slug.toLowerCase()))
  const matchIngredient = buildIngredientIndex(existingIngredients, textRules)

  const excludedPeanut: ImportPlan['excludedPeanut'] = []
  const skippedExisting: ImportPlan['skippedExisting'] = []
  const newIngMap = new Map<string, NewMasterIngredientPlan>()
  const plannedRecipes: PlannedRecipe[] = []
  let matchedLines = 0
  let totalLines = 0

  for (const r of scraped) {
    const normUrl = r.url.replace(/\/+$/, '').toLowerCase()
    if (existingUrls.has(normUrl)) {
      skippedExisting.push({ title: r.title, url: r.url, reason: 'source_url already exists' })
      continue
    }
    if (isPeanutRecipe(r)) {
      excludedPeanut.push({
        title: r.title,
        url: r.url,
        matchedLines: r.ingredients.filter((i) => PEANUT_RE.test(i.raw)).map((i) => i.raw),
      })
      continue
    }

    let slug = `mpm-${r.slug}`.replace(/-+/g, '-').slice(0, 80)
    if (existingSlugs.has(slug)) {
      skippedExisting.push({ title: r.title, url: r.url, reason: `slug ${slug} already exists` })
      continue
    }
    existingSlugs.add(slug)

    const isBuffetPrep = r.articleSections.some((s) => s.toLowerCase() === 'buffet prep') || r.categories.some((c) => c.toLowerCase() === 'buffet prep')
    const attributes = extractAttributes(r)
    const mealType = classifyMealType(r)
    const cuisine = classifyCuisine(r)
    const equipment = extractEquipment(r)

    const noteParts = [
      r.yieldLabel ? `Batch yield: ${r.yieldLabel}.` : null,
      r.storageNotes,
      r.notes,
      r.nutritionText,
    ].filter((s): s is string => Boolean(s && s.trim()))
    const notes = noteParts.length > 0 ? noteParts.join('\n\n') : null

    const expandedIngredients = splitCompoundIngredientLines(r.ingredients)
    const ingredients: PlannedIngredient[] = expandedIngredients.map((ing) => {
      totalLines++
      const parsed = parseIngredientLine(ing.raw)
      const descriptor = normalizeMpmDescriptor(parsed.descriptor || ing.raw)
      const hit = matchIngredient(descriptor)
      if (hit) {
        matchedLines++
        return {
          raw: ing.raw,
          group: ing.group,
          amount: parsed.amount,
          unit: canonicalizeUnit(parsed.unit),
          prepNote: parsed.prepNote,
          matchedIngredientId: hit.id,
          matchedIngredientName: hit.name,
          newIngredientKey: null,
        }
      }
      const cleanName = stripLeadingQualifiers(descriptor) || descriptor
      if (NEVER_CREATE_MASTER_RE.test(cleanName) || NEVER_CREATE_MASTER_RE.test(descriptor)) {
        return {
          raw: ing.raw,
          group: ing.group,
          amount: parsed.amount,
          unit: canonicalizeUnit(parsed.unit),
          prepNote: parsed.prepNote,
          matchedIngredientId: null,
          matchedIngredientName: null,
          newIngredientKey: null,
        }
      }
      const displayName = titleCaseIngredientName(cleanName)
      const key = canonicalIngredientKey(displayName)
      if (key) {
        const existingNew = newIngMap.get(key)
        if (existingNew) {
          existingNew.count++
        } else {
          const cat = inferIngredientCategory(displayName)
          const containsAllergens = isPorkIngredient(displayName) ? ['pork'] : []
          newIngMap.set(key, {
            canonicalKey: key,
            name: displayName,
            count: 1,
            ingredientType: cat.ingredientType,
            groceryLocation: cat.groceryLocation,
            defaultStore: cat.defaultStore,
            containsAllergens,
          })
        }
      }
      return {
        raw: ing.raw,
        group: ing.group,
        amount: parsed.amount,
        unit: canonicalizeUnit(parsed.unit),
        prepNote: parsed.prepNote,
        matchedIngredientId: null,
        matchedIngredientName: null,
        newIngredientKey: key || null,
      }
    })

    plannedRecipes.push({
      slug,
      title: r.title,
      sourceUrl: r.url,
      mealType,
      cuisine,
      servings: r.servings,
      cookTimeMinutes: r.totalTimeMinutes ?? r.cookTimeMinutes,
      prepTimeMinutes: r.prepTimeMinutes,
      attributes,
      equipment,
      isComponent: isBuffetPrep,
      keepsDays: isBuffetPrep ? 5 : null,
      notes,
      imageFile: r.imageFile,
      imageUrl: r.imageUrl,
      ingredients,
      steps: parseSteps(r.stepTexts),
    })
  }

  // Prevent Pantry bloat: promote unmatched rows to master `ingredients` ONLY
  // if they recur >= MIN_NEW_MASTER_USES times OR carry a D6 pork allergen.
  const promotedKeys = new Set<string>()
  const newIngredients = [...newIngMap.values()]
    .filter((item) => {
      const keep = item.count >= MIN_NEW_MASTER_USES || item.containsAllergens.includes('pork')
      if (keep) promotedKeys.add(item.canonicalKey)
      return keep
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))

  // Clear `newIngredientKey` for unpromoted rare rows so they stay honest
  // display_text-only lines (never dropped, zero Pantry bloat).
  for (const recipe of plannedRecipes) {
    for (const line of recipe.ingredients) {
      if (line.newIngredientKey && !promotedKeys.has(line.newIngredientKey)) {
        line.newIngredientKey = null
      }
    }
  }
  const plan: ImportPlan = {
    generatedAt: new Date().toISOString(),
    target,
    summary: {
      scrapedTotal: scraped.length,
      readyToImport: plannedRecipes.length,
      skippedExisting: skippedExisting.length,
      excludedPeanut: excludedPeanut.length,
      buffetComponents: plannedRecipes.filter((p) => p.isComponent).length,
      freezerFriendlyCount: plannedRecipes.filter((p) => p.attributes.includes('Freezer Friendly')).length,
      newMasterIngredients: newIngredients.length,
      matchedIngredientLines: matchedLines,
      totalIngredientLines: totalLines,
    },
    excludedPeanut,
    skippedExisting,
    newIngredients,
    recipes: plannedRecipes,
  }

  await mkdir(OUT_DIR, { recursive: true })
  await writeFile(PLAN_JSON, JSON.stringify(plan, null, 2))

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Meal Prep Manual Import Review (${plan.summary.readyToImport} recipes)</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 24px; background: #f3f2f2; color: #201e1d; }
  h1 { margin: 0 0 8px; }
  .stats { display: flex; flex-wrap: wrap; gap: 12px; margin: 16px 0 24px; }
  .stat { background: #fff; padding: 12px 16px; border-radius: 16px; box-shadow: 0 1px 4px rgba(0,0,0,.06); }
  .stat strong { display: block; font-size: 22px; }
  table { width: 100%; border-collapse: collapse; background: #fff; border-radius: 16px; overflow: hidden; margin-bottom: 24px; font-size: 13px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #ececeb; }
  th { background: #fafaf9; font-weight: 700; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; background: #e9efe0; color: #3d472b; margin-right: 4px; }
  .warn { background: #f6e3d7; color: #643312; }
</style>
</head>
<body>
<h1>The Meal Prep Manual Import Review</h1>
<p>Target D1: <strong>${escapeHtml(target)}</strong> · Generated ${escapeHtml(plan.generatedAt)}</p>
<div class="stats">
  <div class="stat"><strong>${plan.summary.readyToImport}</strong>Ready to import</div>
  <div class="stat"><strong>${plan.summary.freezerFriendlyCount}</strong>Freezer Friendly</div>
  <div class="stat"><strong>${plan.summary.buffetComponents}</strong>Buffet Prep components</div>
  <div class="stat"><strong>${plan.summary.excludedPeanut}</strong>Auto-excluded (peanuts)</div>
  <div class="stat"><strong>${plan.summary.newMasterIngredients}</strong>New master ingredients</div>
  <div class="stat"><strong>${totalLines ? Math.round((matchedLines / totalLines) * 100) : 0}%</strong>Auto-matched lines</div>
</div>
<h2>Auto-Excluded Peanut Recipes (${excludedPeanut.length})</h2>
<table><tr><th>Title</th><th>Matched Lines</th><th>URL</th></tr>
${excludedPeanut.map((e) => `<tr><td>${escapeHtml(e.title)}</td><td>${escapeHtml(e.matchedLines.join('; ') || 'title/tag')}</td><td><a href="${escapeHtml(e.url)}">link</a></td></tr>`).join('\n')}
</table>
<h2>Top New Master Ingredients (${newIngredients.length})</h2>
<table><tr><th>Name</th><th>Uses</th><th>Category</th><th>Allergens</th></tr>
${newIngredients.slice(0, 120).map((i) => `<tr><td>${escapeHtml(i.name)}</td><td>${i.count}</td><td>${escapeHtml(i.ingredientType)}</td><td>${i.containsAllergens.map((a) => `<span class="badge warn">${escapeHtml(a)}</span>`).join('')}</td></tr>`).join('\n')}
</table>
<h2>Recipes Ready to Import (${plannedRecipes.length})</h2>
<table><tr><th>Title</th><th>Type</th><th>Cuisine</th><th>Time</th><th>Yield</th><th>Attributes</th><th>Img</th></tr>
${plannedRecipes.map((p) => `<tr><td><a href="${escapeHtml(p.sourceUrl)}">${escapeHtml(p.title)}</a>${p.isComponent ? ' <span class="badge">Component</span>' : ''}</td><td>${escapeHtml(p.mealType)}</td><td>${escapeHtml(p.cuisine ?? '—')}</td><td>${p.cookTimeMinutes ?? '—'}m</td><td>${p.servings}</td><td>${p.attributes.map((a) => `<span class="badge">${escapeHtml(a)}</span>`).join('')}</td><td>${p.imageFile ? '✓' : '—'}</td></tr>`).join('\n')}
</table>
</body>
</html>`
  await writeFile(REVIEW_HTML, html)

  console.log(`\n✅ Wrote ${PLAN_JSON} and ${REVIEW_HTML}`)
  console.log(JSON.stringify(plan.summary, null, 2))
}

// ── Subcommand 3: apply ──────────────────────────────────────────────────

async function encodeVariant(inputPath: string, outputPath: string, variant: Variant): Promise<number> {
  const qualities = variant.name === 'thumb' ? [70, 55, 45, 35, 25] : [80]
  let lastSize = Infinity
  for (const quality of qualities) {
    const buffer = await sharp(inputPath)
      .resize({ width: variant.width, withoutEnlargement: true })
      .webp({ quality })
      .toBuffer()
    lastSize = buffer.length
    if (variant.name !== 'thumb' || buffer.length <= THUMB_MAX_BYTES) {
      await writeFile(outputPath, buffer)
      return buffer.length
    }
  }
  throw new Error(`${path.basename(inputPath)}: thumb still ${lastSize} bytes (> ${THUMB_MAX_BYTES})`)
}

async function cmdApply(): Promise<void> {
  if (!existsSync(PLAN_JSON)) {
    throw new Error(`${PLAN_JSON} does not exist — run \`npm run import:mpm -- review\` first.`)
  }
  const remote = process.argv.includes('--remote')
  const dryRun = process.argv.includes('--dry-run')
  const target = remote ? '--remote' : '--local'
  const plan: ImportPlan = JSON.parse(await readFile(PLAN_JSON, 'utf8'))

  console.log(`${dryRun ? '[DRY RUN] ' : ''}Applying Meal Prep Manual import (${target}): ${plan.recipes.length} recipes, ${plan.newIngredients.length} new master ingredients.`)

  if (dryRun) {
    const withImages = plan.recipes.filter((r) => r.imageFile && existsSync(path.join(OUT_DIR, r.imageFile))).length
    console.log(`  Recipes with downloadable local hero image: ${withImages}/${plan.recipes.length}`)
    console.log(`  Buffet Prep components (is_component=1): ${plan.summary.buffetComponents}`)
    console.log(`  Freezer Friendly recipes: ${plan.summary.freezerFriendlyCount}`)
    console.log(`  New pork-tagged master ingredients: ${plan.newIngredients.filter((i) => i.containsAllergens.includes('pork')).length}`)
    console.log(`  Auto-excluded peanut recipes: ${plan.summary.excludedPeanut}`)
    return
  }

  // 1. Encode & upload images to R2 FIRST (safe half-failure ordering).
  await mkdir(PROCESSED_DIR, { recursive: true })
  const uploadedPrefixes = new Map<string, string>()
  const withImg = plan.recipes.filter((r) => r.imageFile && existsSync(path.join(OUT_DIR, r.imageFile)))
  console.log(`Encoding and uploading ${withImg.length} hero image sets to R2 (${target})...`)

  const uploadOne = async (recipe: PlannedRecipe) => {
    const inputPath = path.join(OUT_DIR, recipe.imageFile!)
    const outDir = path.join(PROCESSED_DIR, recipe.slug)
    await mkdir(outDir, { recursive: true })
    try {
      for (const variant of VARIANTS) {
        await encodeVariant(inputPath, path.join(outDir, `${variant.name}.webp`), variant)
      }
      const r2Prefix = `recipes/${recipe.slug}`
      for (const variant of VARIANTS) {
        await runWrangler([
          'r2', 'object', 'put', `cooking-app-images/${r2Prefix}/${variant.name}.webp`,
          target, '--config', 'workers/api/wrangler.jsonc',
          '--file', path.join(outDir, `${variant.name}.webp`),
          '--content-type', 'image/webp',
        ])
      }
      uploadedPrefixes.set(recipe.slug, r2Prefix)
    } catch (err) {
      console.warn(`  Image failed for ${recipe.slug}: ${(err as Error).message}`)
    }
  }

  await mapWithConcurrency(withImg, remote ? MAX_REMOTE_R2_CONCURRENCY : 1, uploadOne)

  // 2. Build chunked SQL statements.
  const statements: string[] = []
  for (const ing of plan.newIngredients) {
    statements.push(
      `INSERT INTO ingredients (name, canonical_key, ingredient_type, grocery_location, default_store, contains_allergens, aliases, substitutes, cooking_roles) ` +
        `VALUES (${sqlLiteral(ing.name)}, ${sqlLiteral(ing.canonicalKey)}, ${sqlLiteral(ing.ingredientType)}, ${sqlLiteral(JSON.stringify(ing.groceryLocation))}, ${sqlLiteral(ing.defaultStore)}, ${sqlLiteral(JSON.stringify(ing.containsAllergens))}, '[]', '[]', '[]') ` +
        `ON CONFLICT DO NOTHING;`,
    )
    statements.push(
      `INSERT INTO pantry_state (ingredient_id, status, updated_at) ` +
        `VALUES ((SELECT id FROM ingredients WHERE canonical_key = ${sqlLiteral(ing.canonicalKey)} OR LOWER(TRIM(name)) = LOWER(TRIM(${sqlLiteral(ing.name)})) LIMIT 1), 'out_of_stock', '1970-01-01T00:00:00.000Z') ` +
        `ON CONFLICT(ingredient_id) DO NOTHING;`,
    )
  }

  for (const recipe of plan.recipes) {
    statements.push(
      `INSERT INTO recipes (slug, title, meal_type, cuisine, cook_time_minutes, prep_time_minutes, servings, attributes, equipment, origin, source_citation, source_url, is_component, keeps_days, recipe_verified, notes) ` +
        `VALUES (${sqlLiteral(recipe.slug)}, ${sqlLiteral(recipe.title)}, ${sqlLiteral(recipe.mealType)}, ${sqlLiteral(recipe.cuisine)}, ${sqlLiteral(recipe.cookTimeMinutes)}, ${sqlLiteral(recipe.prepTimeMinutes)}, ${sqlLiteral(recipe.servings)}, ${sqlLiteral(JSON.stringify(recipe.attributes))}, ${sqlLiteral(JSON.stringify(recipe.equipment))}, 'Web', 'The Meal Prep Manual (Josh Cortis)', ${sqlLiteral(recipe.sourceUrl)}, ${recipe.isComponent ? 1 : 0}, ${recipe.isComponent ? sqlLiteral(recipe.keepsDays) : 'NULL'}, 0, ${sqlLiteral(recipe.notes)}) ` +
        `ON CONFLICT(slug) DO NOTHING;`,
    )
    if (recipe.isComponent) {
      statements.push(
        `INSERT INTO component_stock (recipe_id, in_stock) VALUES ((SELECT id FROM recipes WHERE slug = ${sqlLiteral(recipe.slug)}), 0) ON CONFLICT(recipe_id) DO NOTHING;`,
      )
    }

    recipe.ingredients.forEach((line, idx) => {
      const idExpr =
        line.matchedIngredientId !== null
          ? String(line.matchedIngredientId)
          : line.newIngredientKey
            ? `(SELECT id FROM ingredients WHERE canonical_key = ${sqlLiteral(line.newIngredientKey)} LIMIT 1)`
            : 'NULL'
      statements.push(
        `INSERT INTO recipe_ingredients (recipe_id, ingredient_id, display_text, amount, unit, prep_note, ingredient_group, is_optional, display_order) ` +
          `SELECT r.id, ${idExpr}, ${sqlLiteral(line.raw)}, ${sqlLiteral(line.amount)}, ${sqlLiteral(line.unit)}, ${sqlLiteral(line.prepNote)}, ${sqlLiteral(line.group)}, 0, ${idx} ` +
          `FROM recipes r WHERE r.slug = ${sqlLiteral(recipe.slug)} AND NOT EXISTS (SELECT 1 FROM recipe_ingredients ri WHERE ri.recipe_id = r.id AND ri.display_order = ${idx});`,
      )
    })

    for (const step of recipe.steps) {
      statements.push(
        `INSERT INTO recipe_steps (recipe_id, step_number, text, duration_minutes, is_passive, depends_on_steps, station, part_label) ` +
          `SELECT r.id, ${step.stepNumber}, ${sqlLiteral(step.text)}, ${sqlLiteral(step.durationMinutes)}, ${step.isPassive ? 1 : 0}, ${sqlLiteral(JSON.stringify(step.dependsOnSteps))}, ${sqlLiteral(step.station)}, ${sqlLiteral(step.partLabel)} ` +
          `FROM recipes r WHERE r.slug = ${sqlLiteral(recipe.slug)} ON CONFLICT(recipe_id, step_number) DO NOTHING;`,
      )
    }

    const r2Prefix = uploadedPrefixes.get(recipe.slug)
    if (r2Prefix) {
      statements.push(
        `INSERT INTO images (recipe_id, r2_key, is_hero, source, attribution, license_note) ` +
          `SELECT r.id, ${sqlLiteral(r2Prefix)}, 1, 'stock', ${sqlLiteral(`The Meal Prep Manual (Josh Cortis) — ${recipe.sourceUrl}`)}, ${sqlLiteral("Source site's own image; used privately in a household app, not redistributed.")} ` +
          `FROM recipes r WHERE r.slug = ${sqlLiteral(recipe.slug)} AND NOT EXISTS (SELECT 1 FROM images i WHERE i.recipe_id = r.id AND i.is_hero = 1);`,
      )
    }
  }

  const tmpDir = await mkdtemp(path.join(tmpdir(), 'cooking-app-mpm-'))
  const CHUNK = 250
  console.log(`Executing ${statements.length} SQL statements in chunks of ${CHUNK} (${target})...`)
  for (let i = 0; i < statements.length; i += CHUNK) {
    const file = path.join(tmpDir, `chunk-${i}.sql`)
    await writeFile(file, statements.slice(i, i + CHUNK).join('\n'))
    await runWrangler(['d1', 'execute', 'cooking-app-db', target, '--config', 'workers/api/wrangler.jsonc', '--file', file])
    process.stdout.write(`  chunk ${Math.floor(i / CHUNK) + 1}/${Math.ceil(statements.length / CHUNK)}\n`)
  }
  await rm(tmpDir, { recursive: true, force: true })
  console.log(`\n✅ Applied ${plan.recipes.length} recipes and ${uploadedPrefixes.size} hero images (${target}).`)
}

async function main() {
  const cmd = process.argv[2]
  if (cmd === 'fetch') await cmdFetch()
  else if (cmd === 'review') await cmdReview()
  else if (cmd === 'apply') await cmdApply()
  else throw new Error('Usage: npm run import:mpm -- <fetch|review|apply> [--refresh] [--limit N] [--dry-run] [--local|--remote]')
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  main().catch((err) => {
    console.error(`\n💥 import:mpm failed: ${(err as Error).message}`)
    process.exitCode = 1
  })
}
