/**
 * scripts/source-images.ts — PRD §9.5 real-photo sourcing pipeline.
 *
 * 147 of 233 recipes have no `images` row at all (the other 86 carry an
 * AI cover, §9.5 point 4 — untouched by this script). §9.5's decision is
 * "real photos only, eventually" with a hard quality gate: a stock photo
 * is only usable if it is genuinely *that dish*. This script never
 * auto-accepts anything into the app — it only gathers licensed
 * candidates, scores them for a human to skim, and applies whatever a
 * human explicitly approved.
 *
 * Three subcommands:
 *   node scripts/source-images.ts fetch             — gather + download candidates (remote D1 read)
 *   node scripts/source-images.ts review             — emit data/images-sourced/review.html
 *   node scripts/source-images.ts apply [--dry-run] [--local|--remote]
 *                                                      — process + upload approved.json's picks
 *
 * Candidate sources, in priority order:
 *   1. og:image / twitter:image / JSON-LD Recipe.image on the recipe's own
 *      `source_url` (only 2 of the 147 have one, but it's the highest-
 *      precision match available when present — the site's own photo of
 *      its own dish).
 *   2. Wikimedia Commons search (CC0/PD/CC-BY/CC-BY-SA only).
 *   3. Openverse search (same license allowlist).
 *
 * The `apply` step reuses `scripts/images.ts`'s conventions — thumb 320w /
 * card 640w / full 1280w, all webp, thumb ≤40KB via a quality ladder,
 * sharp for encoding, direct `node_modules/wrangler/bin/wrangler.js`
 * invocation rather than `npx`. `scripts/images.ts` exports nothing (it's
 * a plain script, not a module), so the handful of small helpers below
 * (VARIANTS/THUMB_MAX_BYTES/encodeVariant/mapWithConcurrency/run/
 * sqlLiteral) are copied rather than imported, per this session's file
 * ownership — scripts/images.ts itself is not touched.
 */
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'

const execFileAsync = promisify(execFile)

const OUT_DIR = path.join('data', 'images-sourced')
const CANDIDATES_DIR = path.join(OUT_DIR, 'candidates')
const CANDIDATES_JSON = path.join(OUT_DIR, 'candidates.json')
const APPROVED_JSON = path.join(OUT_DIR, 'approved.json')
const REVIEW_HTML = path.join(OUT_DIR, 'review.html')
const PROCESSED_DIR = path.join(OUT_DIR, 'processed')

const USER_AGENT = 'cooking-app-image-sourcer/1.0 (household meal planner; contact@sebastianmoronta.com)'
const MIN_SHORT_EDGE = 640
const MAX_CANDIDATES_PER_RECIPE = 4
const FETCH_DEADLINE_MS = 12_000
const PER_RECIPE_TIMEOUT_MS = 25_000
const CHECKPOINT_EVERY = 15

try {
  // Node 22+/24 built-in .env loader (no-op if .env is absent; never prints values).
  ;(process as { loadEnvFile?: (path?: string) => void }).loadEnvFile?.('.env')
} catch {
  // No .env file present
}

// ── copied from scripts/images.ts (unexported there — see header) ─────

const THUMB_MAX_BYTES = 40 * 1024
type Variant = { name: 'thumb' | 'card' | 'full'; width: number }
const VARIANTS: Variant[] = [
  { name: 'thumb', width: 320 },
  { name: 'card', width: 640 },
  { name: 'full', width: 1280 },
]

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
  throw new Error(
    `${path.basename(inputPath)}: thumb variant still ${lastSize} bytes after dropping to lowest quality — exceeds the ${THUMB_MAX_BYTES}-byte budget (§8.4/R11)`,
  )
}

const WRANGLER_BIN = path.join('node_modules', 'wrangler', 'bin', 'wrangler.js')

async function run(args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('node', [WRANGLER_BIN, ...args], { maxBuffer: 1024 * 1024 * 64 })
  return stdout
}

function sqlLiteral(value: string | number | null): string {
  if (value === null) return 'NULL'
  if (typeof value === 'number') return String(value)
  return `'${value.replace(/'/g, "''")}'`
}


// ── pure helpers (tested in source-images.test.ts) ─────────────────────

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'with', 'of', 'in', 'on', 'for', 'to', 'style',
  'recipe', 'dish', 'night', 'day', 'easy', 'quick', 'homemade', 'classic',
  'leftover', 'leftovers', 'simple', 'best', 'our',
])

const UNIT_WORDS = new Set([
  'cup', 'cups', 'tbsp', 'tsp', 'oz', 'lb', 'lbs', 'g', 'kg', 'ml', 'l',
  'pound', 'pounds', 'ounce', 'ounces', 'gram', 'grams',
])

/** Lowercased, punctuation-stripped, stopword/unit-word-filtered tokens —
 * the "significant title tokens" §9.5's quality gate scores candidates
 * against. */
export function tokenizeTitle(title: string): string[] {
  return title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, ' ')
    .split(/[\s-]+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 1 && !STOPWORDS.has(w) && !UNIT_WORDS.has(w))
}

/** Fraction of `titleTokens` that appear (as a substring — deliberately
 * loose, this orders candidates for a human, it never gates on its own —
 * see the §9.5 quality-gate note in the CLAUDE.md instructions this
 * script was built against) in `candidateText`. Returns 0 for an empty
 * token list rather than dividing by zero. */
export function scoreCandidate(titleTokens: string[], candidateText: string): number {
  if (titleTokens.length === 0) return 0
  const text = candidateText.toLowerCase()
  const hits = titleTokens.filter((t) => text.includes(t))
  return hits.length / titleTokens.length
}

const LICENSE_REJECT_PATTERN =
  /\b(nc|nd|non-?commercial|no-?derivatives?|no-?derivs?|all rights reserved|copyrighted|fair use|rights reserved)\b/i
const LICENSE_PUBLIC_DOMAIN_PATTERN = /^(cc0|public domain|pdm\b.*)$/i
const LICENSE_CC_BY_PATTERN = /^(cc[\s-]?)?by([\s-]?sa)?([\s-]?\d(\.\d)?)?$/i

/** CC0 / Public Domain / CC-BY / CC-BY-SA only — everything else
 * (including NC, ND, and anything unrecognized) is rejected. Accepts the
 * short forms both Wikimedia ("CC BY-SA 4.0") and Openverse ("by-sa")
 * actually return. */
export function isAcceptableLicense(raw: string | null | undefined): boolean {
  if (!raw) return false
  const s = raw.trim()
  if (!s) return false
  if (LICENSE_REJECT_PATTERN.test(s)) return false
  return LICENSE_PUBLIC_DOMAIN_PATTERN.test(s) || LICENSE_CC_BY_PATTERN.test(s)
}

function extractMetaContent(html: string, attrPattern: string): string | undefined {
  const forward = new RegExp(`<meta[^>]+(?:property|name)=["']${attrPattern}["'][^>]+content=["']([^"']+)["']`, 'i')
  const backward = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${attrPattern}["']`, 'i')
  return html.match(forward)?.[1] ?? html.match(backward)?.[1]
}

function extractJsonLdImageValue(image: unknown): string | undefined {
  if (typeof image === 'string') return image
  if (Array.isArray(image)) return extractJsonLdImageValue(image[0])
  if (image && typeof image === 'object' && 'url' in (image as Record<string, unknown>)) {
    return String((image as Record<string, unknown>).url)
  }
  return undefined
}

export type ExtractedPageImage = {
  ogImage?: string
  twitterImage?: string
  jsonLdImage?: string
  pageTitle?: string
}

/** Pulls og:image, twitter:image, JSON-LD `Recipe.image`, and a page
 * title (og:title, falling back to <title>) out of a recipe page's raw
 * HTML. Malformed JSON-LD is skipped, not thrown. */
export function extractImageFromHtml(html: string): ExtractedPageImage {
  const ogImage = extractMetaContent(html, 'og:image(?::secure_url)?')
  const twitterImage = extractMetaContent(html, 'twitter:image(?::src)?')
  const ogTitle = extractMetaContent(html, 'og:title')
  const titleTag = html.match(/<title>([^<]*)<\/title>/i)?.[1]

  let jsonLdImage: string | undefined
  const ldMatches = html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)
  for (const m of ldMatches) {
    try {
      const parsed = JSON.parse(m[1].trim())
      const nodes: unknown[] = Array.isArray(parsed) ? parsed : (parsed['@graph'] ?? [parsed])
      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue
        const rec = node as Record<string, unknown>
        const types = Array.isArray(rec['@type']) ? rec['@type'] : [rec['@type']]
        if (types.includes('Recipe') && rec.image) {
          jsonLdImage = extractJsonLdImageValue(rec.image)
          if (jsonLdImage) break
        }
      }
    } catch {
      // malformed JSON-LD on a real page shouldn't kill the whole fetch pass
    }
    if (jsonLdImage) break
  }

  return { ogImage, twitterImage, jsonLdImage, pageTitle: ogTitle ?? titleTag }
}

const NON_PHOTO_EXT_PATTERN = /\.(svg|pdf|ico)(\?|$)/i
const NON_PHOTO_NAME_PATTERN = /(logo|icon|clipart|diagram|chart|infographic|flag[-_.]|screenshot|watermark|banner|sprite|favicon)/i

/** Rejects obvious non-photographs by mime type and filename heuristic —
 * SVGs, icons, diagrams, logos. Not exhaustive; it's a cheap pre-filter,
 * the review pass (a human looking at the contact sheet) is the real
 * gate. */
export function looksLikeNonPhoto(url: string, mimeType?: string | null): boolean {
  if (mimeType) {
    if (/^image\/svg/i.test(mimeType)) return true
    if (!/^image\//i.test(mimeType)) return true
  }
  if (NON_PHOTO_EXT_PATTERN.test(url)) return true
  if (NON_PHOTO_NAME_PATTERN.test(url)) return true
  return false
}

const NOISE_PREFIX_RE = /\b(blackstone|nutri\s*ninja|air\s*fryer|slow\s*cooker|instant\s*pot|sheet[- ]pan|one[- ]pot|leftover|leftovers|quick|easy|homemade|simple|high[- ]protein|big\s*boy|weeknight|crispy\s*style|batch)\b/gi

/** Cleans recipe title down to its core dish name for stock-photo search
 * (e.g. "Blackstone Chicken Shawarma Plate" -> "Chicken Shawarma Plate").
 * Returns null if stripping changes nothing or empties the string. */
export function buildDishCoreQuery(title: string): string | null {
  const cleaned = title
    .replace(/\([^)]*\)/g, ' ')
    .replace(NOISE_PREFIX_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned || cleaned.toLowerCase() === title.trim().toLowerCase()) return null
  return cleaned
}

/** Recipe title with any word shared with its cuisine string removed —
 * the "fallback with cuisine words stripped" search query. Returns null
 * when there's no cuisine or stripping changes nothing. */
export function buildFallbackQuery(title: string, cuisine: string | null): string | null {
  if (!cuisine) return null
  const cuisineWords = new Set(
    cuisine
      .toLowerCase()
      .split(/[/\-\s]+/)
      .filter(Boolean),
  )
  const titleWords = title.split(/\s+/)
  const stripped = titleWords.filter((w) => !cuisineWords.has(w.toLowerCase())).join(' ').trim()
  if (!stripped || stripped.toLowerCase() === title.toLowerCase()) return null
  return stripped
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

// ── networking helpers ──────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function withTimeout<T>(promise: Promise<T>, ms: number, label = 'operation'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

async function cancelBody(res: Response): Promise<void> {
  try {
    await res.body?.cancel()
  } catch {
    // Ignore cancellation errors on already-closed streams
  }
}

async function readTextBounded(res: Response, ms = FETCH_DEADLINE_MS): Promise<string> {
  try {
    return await withTimeout(res.text(), ms, 'response text read')
  } catch (err) {
    await cancelBody(res)
    throw err
  }
}

async function readJsonBounded<T = unknown>(res: Response, ms = FETCH_DEADLINE_MS): Promise<T> {
  try {
    return (await withTimeout(res.json(), ms, 'response json read')) as T
  } catch (err) {
    await cancelBody(res)
    throw err
  }
}

async function readBufferBounded(res: Response, ms = FETCH_DEADLINE_MS): Promise<Buffer> {
  try {
    const ab = await withTimeout(res.arrayBuffer(), ms, 'image download')
    return Buffer.from(ab)
  } catch (err) {
    await cancelBody(res)
    throw err
  }
}

/** Fetches with a descriptive UA, `Connection: close` (prevents Node 24
 * undici keep-alive stalls), retrying 429s with backoff (honoring
 * Retry-After when present). Never throws on a non-OK response — callers
 * check `res.ok` and cancel unused bodies. */
async function politeFetch(url: string, init: RequestInit = {}, retries = 3): Promise<Response> {
  let lastRes: Response | undefined
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(url, {
      ...init,
      headers: { 'User-Agent': USER_AGENT, Connection: 'close', ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(FETCH_DEADLINE_MS),
    })
    if (res.status !== 429 || attempt === retries) return res
    await cancelBody(res)
    lastRes = res
    const retryAfter = Number(res.headers.get('retry-after'))
    await sleep((Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 2 ** attempt) * 1000)
  }
  return lastRes as Response
}

function extFromContentType(ct: string | null): string | null {
  if (!ct) return null
  const map: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
  }
  return map[ct.split(';')[0].trim().toLowerCase()] ?? null
}

function extFromUrl(url: string): string {
  const m = url.split('?')[0].match(/\.([a-z0-9]+)$/i)
  return m ? m[1].toLowerCase() : 'jpg'
}

// ── candidate gathering ─────────────────────────────────────────────────

type MissingRecipe = { id: number; slug: string; title: string; cuisine: string | null; source_url: string | null }

type SourceKind = 'og' | 'commons' | 'openverse' | 'pexels' | 'unsplash'

type Candidate = {
  sourceKind: SourceKind
  pageUrl: string
  directUrl: string
  license: string | null
  licenseUrl: string | null
  attribution: string
  licenseNote: string
  width: number | null
  height: number | null
  score: number
  bytes: Buffer
  ext: string
}

type SavedCandidate = Omit<Candidate, 'bytes' | 'ext'> & { file: string }

/** Downloads `directUrl`, rejects non-photos / sub-resolution images,
 * fills in dimensions via sharp when the source didn't report them.
 * Returns null (never throws) on any disqualification — a bad candidate
 * is dropped, not a fetch failure. */
async function downloadAndVet(
  directUrl: string,
  declaredWidth: number | null,
  declaredHeight: number | null,
): Promise<{ bytes: Buffer; ext: string; width: number; height: number } | null> {
  const res = await politeFetch(directUrl)
  if (!res.ok) {
    await cancelBody(res)
    return null
  }
  const contentType = res.headers.get('content-type')
  if (looksLikeNonPhoto(directUrl, contentType)) {
    await cancelBody(res)
    return null
  }
  const bytes = await readBufferBounded(res)

  let width = declaredWidth ?? 0
  let height = declaredHeight ?? 0
  if (!width || !height) {
    try {
      const meta = await sharp(bytes).metadata()
      width = meta.width ?? 0
      height = meta.height ?? 0
    } catch {
      return null // not a decodable image at all
    }
  }
  if (Math.min(width, height) < MIN_SHORT_EDGE) return null

  const ext = extFromContentType(contentType) ?? extFromUrl(directUrl)
  return { bytes, ext, width, height }
}

async function tryOgCandidate(recipe: MissingRecipe, titleTokens: string[]): Promise<Candidate | null> {
  if (!recipe.source_url) return null
  const pageRes = await politeFetch(recipe.source_url)
  if (!pageRes.ok) {
    await cancelBody(pageRes)
    return null
  }
  const html = await readTextBounded(pageRes)
  const extracted = extractImageFromHtml(html)
  const imageUrl = extracted.jsonLdImage ?? extracted.ogImage ?? extracted.twitterImage
  if (!imageUrl) return null

  const absoluteUrl = new URL(imageUrl, recipe.source_url).toString()
  const vetted = await downloadAndVet(absoluteUrl, null, null)
  if (!vetted) return null

  const domain = new URL(recipe.source_url).hostname
  const score = scoreCandidate(titleTokens, `${extracted.pageTitle ?? ''} ${recipe.title}`)
  return {
    sourceKind: 'og',
    pageUrl: recipe.source_url,
    directUrl: absoluteUrl,
    license: null,
    licenseUrl: null,
    attribution: `${domain} — ${recipe.source_url}`,
    licenseNote: "Source site's own image; used privately in a household app, not redistributed.",
    width: vetted.width,
    height: vetted.height,
    // The site's own photo of its own recipe is the highest-precision
    // match available — floor the score at 0.5 so a thin title match
    // doesn't bury it under a lucky stock-photo keyword hit.
    score: Math.max(score, 0.5),
    bytes: vetted.bytes,
    ext: vetted.ext,
  }
}

function stripHtmlTags(s: string): string {
  return s.replace(/<[^>]+>/g, '').trim()
}

async function searchCommons(query: string, titleTokens: string[]): Promise<Candidate[]> {
  const url =
    'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=6' +
    '&prop=imageinfo&iiprop=url|extmetadata|size&format=json&origin=*' +
    `&gsrsearch=${encodeURIComponent(query)}`
  const res = await politeFetch(url)
  if (!res.ok) {
    await cancelBody(res)
    return []
  }
  const data = await readJsonBounded<any>(res)
  const pages = data?.query?.pages
  if (!pages) return []

  const out: Candidate[] = []
  for (const page of Object.values(pages) as any[]) {
    const info = page?.imageinfo?.[0]
    if (!info?.url) continue
    const meta = info.extmetadata ?? {}
    const license: string | undefined = meta.LicenseShortName?.value
    if (!isAcceptableLicense(license)) continue
    if (looksLikeNonPhoto(info.url, undefined)) continue

    const artist = stripHtmlTags(meta.Artist?.value ?? '')
    const objectName = stripHtmlTags(meta.ObjectName?.value ?? '')
    const description = stripHtmlTags(meta.ImageDescription?.value ?? '')
    const scoreText = `${page.title ?? ''} ${objectName} ${description}`
    const licenseUrl: string | undefined = meta.LicenseUrl?.value

    const vetted = await downloadAndVet(info.url, info.width ?? null, info.height ?? null)
    if (!vetted) continue

    out.push({
      sourceKind: 'commons',
      pageUrl: info.descriptionurl ?? info.url,
      directUrl: info.url,
      license: license ?? null,
      licenseUrl: licenseUrl ?? null,
      attribution: `${artist || 'Unknown'} via Wikimedia Commons (${info.descriptionurl ?? info.url})`,
      licenseNote: `${license ?? 'unknown license'}${licenseUrl ? ` — ${licenseUrl}` : ''}`,
      width: vetted.width,
      height: vetted.height,
      score: scoreCandidate(titleTokens, scoreText),
      bytes: vetted.bytes,
      ext: vetted.ext,
    })
  }
  return out
}

async function searchOpenverse(query: string, titleTokens: string[]): Promise<Candidate[]> {
  const url = `https://api.openverse.org/v1/images/?license=cc0,by,by-sa&page_size=6&q=${encodeURIComponent(query)}`
  const res = await politeFetch(url)
  if (!res.ok) {
    await cancelBody(res)
    return []
  }
  const data = await readJsonBounded<any>(res)
  const results: any[] = data?.results ?? []

  const out: Candidate[] = []
  for (const r of results) {
    if (!r.url) continue
    const license: string | undefined = r.license
    if (!isAcceptableLicense(license)) continue
    if (looksLikeNonPhoto(r.url, undefined)) continue

    const vetted = await downloadAndVet(r.url, r.width ?? null, r.height ?? null)
    if (!vetted) continue

    const licenseLabel = [r.license, r.license_version].filter(Boolean).join(' ')
    out.push({
      sourceKind: 'openverse',
      pageUrl: r.foreign_landing_url ?? r.url,
      directUrl: r.url,
      license: license ?? null,
      licenseUrl: r.license_url ?? null,
      attribution: `${r.creator || 'Unknown'} via Openverse (${r.foreign_landing_url ?? r.url})`,
      licenseNote: `${licenseLabel || 'unknown license'}${r.license_url ? ` — ${r.license_url}` : ''}`,
      width: vetted.width,
      height: vetted.height,
      score: scoreCandidate(titleTokens, `${r.title ?? ''}`),
      bytes: vetted.bytes,
      ext: vetted.ext,
    })
  }
  return out
}

async function searchPexels(query: string, titleTokens: string[], apiKey: string): Promise<Candidate[]> {
  const url = `https://api.pexels.com/v1/search?per_page=6&query=${encodeURIComponent(query)}`
  const res = await politeFetch(url, { headers: { Authorization: apiKey } })
  if (!res.ok) {
    await cancelBody(res)
    return []
  }
  const data = await readJsonBounded<{ photos?: Array<{ id?: number; url?: string; width?: number; height?: number; photographer?: string; alt?: string; src?: { large2x?: string; large?: string; original?: string } }> }>(res)
  const out: Candidate[] = []
  for (const p of data.photos ?? []) {
    const directUrl = p.src?.large2x ?? p.src?.large ?? p.src?.original
    if (!directUrl) continue
    const vetted = await downloadAndVet(directUrl, p.width ?? null, p.height ?? null)
    if (!vetted) continue
    out.push({
      sourceKind: 'pexels',
      pageUrl: p.url ?? directUrl,
      directUrl,
      license: 'Pexels License',
      licenseUrl: 'https://www.pexels.com/license/',
      attribution: `${p.photographer || 'Unknown'} via Pexels (${p.url ?? directUrl})`,
      licenseNote: 'Pexels License — free for personal and commercial use.',
      width: vetted.width,
      height: vetted.height,
      score: scoreCandidate(titleTokens, `${p.alt ?? ''}`),
      bytes: vetted.bytes,
      ext: vetted.ext,
    })
  }
  return out
}

async function searchUnsplash(query: string, titleTokens: string[], accessKey: string): Promise<Candidate[]> {
  const url = `https://api.unsplash.com/search/photos?per_page=6&query=${encodeURIComponent(query)}`
  const res = await politeFetch(url, { headers: { Authorization: `Client-ID ${accessKey}` } })
  if (!res.ok) {
    await cancelBody(res)
    return []
  }
  const data = await readJsonBounded<{ results?: Array<{ width?: number; height?: number; alt_description?: string; description?: string; links?: { html?: string }; user?: { name?: string }; urls?: { regular?: string; full?: string } }> }>(res)
  const out: Candidate[] = []
  for (const r of data.results ?? []) {
    const directUrl = r.urls?.regular ?? r.urls?.full
    if (!directUrl) continue
    const vetted = await downloadAndVet(directUrl, r.width ?? null, r.height ?? null)
    if (!vetted) continue
    const pageUrl = r.links?.html ?? directUrl
    out.push({
      sourceKind: 'unsplash',
      pageUrl,
      directUrl,
      license: 'Unsplash License',
      licenseUrl: 'https://unsplash.com/license',
      attribution: `${r.user?.name || 'Unknown'} via Unsplash (${pageUrl})`,
      licenseNote: 'Unsplash License — free real photography.',
      width: vetted.width,
      height: vetted.height,
      score: scoreCandidate(titleTokens, `${r.alt_description ?? ''} ${r.description ?? ''}`),
      bytes: vetted.bytes,
      ext: vetted.ext,
    })
  }
  return out
}

type RecipeCandidates = { recipeId: number; slug: string; title: string; candidates: SavedCandidate[] }

async function cmdFetch(): Promise<void> {
  await mkdir(CANDIDATES_DIR, { recursive: true })
  const pexelsKey = process.env.PEXELS_API_KEY?.trim() || ''
  const unsplashKey = process.env.UNSPLASH_ACCESS_KEY?.trim() || ''
  if (pexelsKey) console.log('Pexels API adapter enabled.')
  if (unsplashKey) console.log('Unsplash API adapter enabled.')
  if (!pexelsKey && !unsplashKey) console.log('Using Wikimedia Commons + Openverse (set PEXELS_API_KEY / UNSPLASH_ACCESS_KEY in .env for broader real food photography).')

  console.log('Querying remote D1 for recipes with no images row...')
  const json = await run([
    'd1', 'execute', 'cooking-app-db', '--remote',
    '--config', 'workers/api/wrangler.jsonc',
    '--command',
    'SELECT r.id, r.slug, r.title, r.cuisine, r.source_url FROM recipes r LEFT JOIN images i ON i.recipe_id = r.id WHERE i.id IS NULL;',
    '--json',
  ])
  const rows: MissingRecipe[] = JSON.parse(json)[0].results
  console.log(`${rows.length} recipes have no hero image.\n`)

  const allCandidates: RecipeCandidates[] = []
  const bySourceKind: Record<SourceKind, number> = { og: 0, commons: 0, openverse: 0, pexels: 0, unsplash: 0 }
  const hopeless: Array<{ slug: string; title: string; reason: string }> = []

  for (const [idx, recipe] of rows.entries()) {
    process.stdout.write(`  [${idx + 1}/${rows.length}] ${recipe.title}... `)
    const titleTokens = tokenizeTitle(recipe.title)
    const gatherForRecipe = async (): Promise<Candidate[]> => {
      const found: Candidate[] = []
      if (recipe.source_url) {
        try {
          const og = await tryOgCandidate(recipe, titleTokens)
          if (og) found.push(og)
        } catch (err) {
          console.warn(`[source_url failed: ${(err as Error).message}] `)
        }
        await sleep(150)
      }

      const coreQuery = buildDishCoreQuery(recipe.title)
      const queries = [...new Set([
        recipe.title,
        coreQuery,
        buildFallbackQuery(coreQuery ?? recipe.title, recipe.cuisine),
      ].filter((q): q is string => q !== null))]
      for (const query of queries) {
        if (pexelsKey) {
          try {
            found.push(...(await searchPexels(query, titleTokens, pexelsKey)))
          } catch (err) {
            console.warn(`[pexels failed: ${(err as Error).message}] `)
          }
          await sleep(250)
        }

        if (unsplashKey) {
          try {
            found.push(...(await searchUnsplash(query, titleTokens, unsplashKey)))
          } catch (err) {
            console.warn(`[unsplash failed: ${(err as Error).message}] `)
          }
          await sleep(250)
        }

        try {
          found.push(...(await searchCommons(query, titleTokens)))
        } catch (err) {
          console.warn(`[commons failed: ${(err as Error).message}] `)
        }
        await sleep(300)

        try {
          found.push(...(await searchOpenverse(query, titleTokens)))
        } catch (err) {
          console.warn(`[openverse failed: ${(err as Error).message}] `)
        }
        await sleep(300)

        // A first query that already found multiple candidates across sources
        // is enough — fallback queries exist to rescue whiffs.
        if (found.length >= 4) break
      }
      return found
    }

    let found: Candidate[] = []
    let timedOut = false
    try {
      found = await withTimeout(gatherForRecipe(), PER_RECIPE_TIMEOUT_MS, recipe.title)
    } catch (err) {
      timedOut = true
      console.warn(`[timeout/error: ${(err as Error).message}] `)
    }

    found.sort((a, b) => b.score - a.score)
    const top = found.slice(0, MAX_CANDIDATES_PER_RECIPE)

    if (top.length === 0) {
      hopeless.push({
        slug: recipe.slug,
        title: recipe.title,
        reason: timedOut
          ? `per-recipe watchdog (${PER_RECIPE_TIMEOUT_MS}ms) expired before usable candidates returned`
          : recipe.source_url
            ? 'source_url set but no usable image extracted, or nothing else cleared the license/resolution/photo filters'
            : 'no Commons/Openverse result cleared the license, resolution, or non-photo filters',
      })
      console.log(timedOut ? '0 candidates (timed out)' : '0 candidates')
      if ((idx + 1) % CHECKPOINT_EVERY === 0) {
        await writeFile(CANDIDATES_JSON, JSON.stringify(allCandidates, null, 2))
      }
      continue
    }

    const kinds = new Set(top.map((c) => c.sourceKind))
    for (const k of kinds) bySourceKind[k]++

    const recipeDir = path.join(CANDIDATES_DIR, String(recipe.id))
    await mkdir(recipeDir, { recursive: true })
    const saved: SavedCandidate[] = []
    for (const [n, c] of top.entries()) {
      const file = path.join(recipeDir, `${n}.${c.ext}`)
      await writeFile(file, c.bytes)
      const { bytes: _bytes, ext: _ext, ...rest } = c
      saved.push({ ...rest, file: path.relative(OUT_DIR, file).split(path.sep).join('/') })
    }
    allCandidates.push({ recipeId: recipe.id, slug: recipe.slug, title: recipe.title, candidates: saved })
    if ((idx + 1) % CHECKPOINT_EVERY === 0) {
      await writeFile(CANDIDATES_JSON, JSON.stringify(allCandidates, null, 2))
    }
    console.log(`${top.length} candidate(s) [${[...kinds].join(', ')}]`)
  }

  await writeFile(CANDIDATES_JSON, JSON.stringify(allCandidates, null, 2))

  console.log(`\n✅ Wrote ${CANDIDATES_JSON}`)
  console.log(`   ${allCandidates.length}/${rows.length} recipes got at least one candidate.`)
  console.log(`   By source: og=${bySourceKind.og}, commons=${bySourceKind.commons}, openverse=${bySourceKind.openverse}, pexels=${bySourceKind.pexels}, unsplash=${bySourceKind.unsplash} (a recipe can count in more than one).`)
  console.log(`   ${hopeless.length} recipes got nothing — see the array below (also derivable from candidates.json's gaps).`)
  if (hopeless.length > 0) {
    console.log(JSON.stringify(hopeless, null, 2))
  }
}

// ── review ───────────────────────────────────────────────────────────────

async function cmdReview(): Promise<void> {
  if (!existsSync(CANDIDATES_JSON)) {
    throw new Error(`${CANDIDATES_JSON} does not exist — run \`fetch\` first.`)
  }
  const recipes: RecipeCandidates[] = JSON.parse(await readFile(CANDIDATES_JSON, 'utf8'))

  const rowsHtml = recipes
    .map((r) => {
      const cards = r.candidates
        .map((c, n) => {
          const id = `c_${r.recipeId}_${n}`
          return `
        <label class="card" for="${id}">
          <img src="${escapeHtml(c.file)}" loading="lazy" alt="">
          <div class="meta">
            <span class="kind kind-${c.sourceKind}">${c.sourceKind}</span>
            <span class="score">score ${c.score.toFixed(2)}</span>
            <span class="dims">${c.width ?? '?'}×${c.height ?? '?'}</span>
            <span class="license">${escapeHtml(c.license ?? 'own site')}</span>
          </div>
          <input type="checkbox" id="${id}" data-recipe="${r.recipeId}" data-file="${escapeHtml(c.file)}">
        </label>`
        })
        .join('')
      return `
      <section class="row">
        <h2>${escapeHtml(r.title)} <span class="slug">${escapeHtml(r.slug)}</span></h2>
        <div class="cards">${cards}</div>
      </section>`
    })
    .join('')

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Image review — ${recipes.length} recipes</title>
<style>
  :root { color-scheme: light dark; }
  body { font-family: system-ui, sans-serif; margin: 0; padding: 0 16px 80px; background: #f7f5f2; color: #1c1a17; }
  h1 { font-size: 18px; padding: 16px 0 4px; }
  .hint { color: #665; font-size: 13px; margin-bottom: 12px; }
  .row { border-top: 1px solid #ddd8d0; padding: 10px 0; }
  .row h2 { font-size: 14px; margin: 0 0 6px; display: flex; gap: 8px; align-items: baseline; }
  .row h2 .slug { font-weight: 400; color: #887; font-size: 11px; }
  .cards { display: flex; gap: 8px; flex-wrap: wrap; }
  .card { position: relative; display: block; width: 150px; border: 2px solid transparent; border-radius: 6px; overflow: hidden; cursor: pointer; background: #fff; }
  .card:has(input:checked) { border-color: #2a7a3f; }
  .card img { width: 150px; height: 110px; object-fit: cover; display: block; background: #eee; }
  .card .meta { font-size: 10px; padding: 3px 4px; display: flex; flex-wrap: wrap; gap: 4px; line-height: 1.4; }
  .card .kind { font-weight: 600; text-transform: uppercase; }
  .kind-og { color: #2a7a3f; }
  .kind-commons { color: #1a5fb4; }
  .kind-openverse { color: #9b3fa0; }
  .kind-pexels { color: #059669; }
  .kind-unsplash { color: #374151; }
  .card .license { color: #665; word-break: break-word; }
  .card input[type=checkbox] { position: absolute; top: 4px; right: 4px; width: 16px; height: 16px; }
  #toolbar { position: fixed; bottom: 0; left: 0; right: 0; background: #1c1a17; color: #fff; padding: 10px 16px; display: flex; gap: 10px; align-items: center; }
  #toolbar button { padding: 6px 14px; border: 0; border-radius: 4px; background: #2a7a3f; color: #fff; cursor: pointer; font-size: 13px; }
  #toolbar textarea { flex: 1; height: 36px; font-family: monospace; font-size: 11px; }
  #toolbar .count { font-size: 12px; }
</style>
</head>
<body>
<h1>Image review — ${recipes.length} recipes with candidates</h1>
<p class="hint">Click a photo to approve it (one per recipe — checking one unchecks its siblings). "Copy approvals" copies the JSON below to your clipboard; if that's blocked, select-all/copy the textarea by hand and save it as <code>data/images-sourced/approved.json</code>.</p>
${rowsHtml}
<div id="toolbar">
  <button id="copyBtn" type="button">Copy approvals</button>
  <span class="count" id="count">0 approved</span>
  <textarea id="out" readonly></textarea>
</div>
<script>
  const boxes = Array.from(document.querySelectorAll('input[type=checkbox]'));
  const out = document.getElementById('out');
  const count = document.getElementById('count');

  function currentApprovals() {
    const approvals = {};
    for (const b of boxes) {
      if (b.checked) approvals[b.dataset.recipe] = b.dataset.file;
    }
    return approvals;
  }

  function refresh() {
    const approvals = currentApprovals();
    out.value = JSON.stringify(approvals, null, 2);
    count.textContent = Object.keys(approvals).length + ' approved';
  }

  for (const b of boxes) {
    b.addEventListener('change', () => {
      if (b.checked) {
        for (const other of boxes) {
          if (other !== b && other.dataset.recipe === b.dataset.recipe) other.checked = false;
        }
      }
      refresh();
    });
  }

  document.getElementById('copyBtn').addEventListener('click', async () => {
    refresh();
    try {
      await navigator.clipboard.writeText(out.value);
      count.textContent = Object.keys(currentApprovals()).length + ' approved (copied!)';
    } catch {
      out.select();
      count.textContent = 'clipboard blocked — textarea selected, copy manually';
    }
  });

  refresh();
</script>
</body>
</html>`

  await writeFile(REVIEW_HTML, html)
  console.log(`✅ Wrote ${REVIEW_HTML} (${recipes.length} rows).`)
}

// ── apply ────────────────────────────────────────────────────────────────

async function cmdApply(): Promise<void> {
  const remote = process.argv.includes('--remote')
  const dryRun = process.argv.includes('--dry-run')
  const target = remote ? '--remote' : '--local'

  if (!existsSync(APPROVED_JSON)) {
    throw new Error(`${APPROVED_JSON} does not exist — run \`review\`, approve candidates, and save the JSON there first.`)
  }
  if (!existsSync(CANDIDATES_JSON)) {
    throw new Error(`${CANDIDATES_JSON} does not exist — run \`fetch\` first.`)
  }
  const approved: Record<string, string> = JSON.parse(await readFile(APPROVED_JSON, 'utf8'))
  const allCandidates: RecipeCandidates[] = JSON.parse(await readFile(CANDIDATES_JSON, 'utf8'))
  const candidatesByRecipe = new Map(allCandidates.map((r) => [String(r.recipeId), r]))

  console.log(`Checking which recipes already have a hero image (${target})...`)
  const heroJson = await run([
    'd1', 'execute', 'cooking-app-db', target,
    '--config', 'workers/api/wrangler.jsonc',
    '--command', 'SELECT recipe_id FROM images WHERE is_hero = 1;',
    '--json',
  ])
  const heroRows: Array<{ recipe_id: number }> = JSON.parse(heroJson)[0].results
  const hasHero = new Set(heroRows.map((r) => r.recipe_id))

  let applied = 0
  let skippedExisting = 0
  let skippedMissing = 0
  const imageRows: string[] = []

  for (const [recipeIdStr, file] of Object.entries(approved)) {
    const recipeId = Number(recipeIdStr)
    if (hasHero.has(recipeId)) {
      console.log(`  recipe ${recipeId}: already has a hero — skipped (idempotent).`)
      skippedExisting++
      continue
    }
    const recipeCandidates = candidatesByRecipe.get(recipeIdStr)
    const candidate = recipeCandidates?.candidates.find((c) => c.file === file)
    if (!recipeCandidates || !candidate) {
      console.warn(`  recipe ${recipeIdStr}: approved file "${file}" not found in candidates.json — skipped.`)
      skippedMissing++
      continue
    }

    const inputPath = path.join(OUT_DIR, candidate.file)
    const outDir = path.join(PROCESSED_DIR, recipeIdStr)
    await mkdir(outDir, { recursive: true })

    for (const variant of VARIANTS) {
      await encodeVariant(inputPath, path.join(outDir, `${variant.name}.webp`), variant)
    }

    const r2Prefix = `recipes/stock-${randomUUID()}`
    if (dryRun) {
      console.log(`  [dry-run] recipe ${recipeId} (${recipeCandidates.slug}): would upload to ${r2Prefix} and insert images row.`)
      applied++
      continue
    }

    // R2 first, D1 second (§9.5 / CLAUDE.md conventions this pass was
    // built against): a row pointing at missing bytes renders permanently
    // broken; an orphaned R2 object is merely invisible, the safer of the
    // two half-failures.
    for (const variant of VARIANTS) {
      const key = `${r2Prefix}/${variant.name}.webp`
      await run([
        'r2', 'object', 'put', `cooking-app-images/${key}`,
        target, '--config', 'workers/api/wrangler.jsonc',
        '--file', path.join(outDir, `${variant.name}.webp`),
        '--content-type', 'image/webp',
      ])
    }

    imageRows.push(
      `INSERT INTO images (recipe_id, r2_key, is_hero, source, attribution, license_note) VALUES ` +
        `(${sqlLiteral(recipeId)}, ${sqlLiteral(r2Prefix)}, 1, 'stock', ${sqlLiteral(candidate.attribution)}, ${sqlLiteral(candidate.licenseNote)});`,
    )
    console.log(`  recipe ${recipeId} (${recipeCandidates.slug}): uploaded to ${r2Prefix}.`)
    applied++
  }

  if (!dryRun && imageRows.length > 0) {
    console.log(`Writing ${imageRows.length} \`images\` rows (${target})...`)
    const tmpDir = await mkdtemp(path.join(tmpdir(), 'cooking-app-source-images-'))
    const sqlFile = path.join(tmpDir, 'images.sql')
    await writeFile(sqlFile, imageRows.join('\n'))
    await run(['d1', 'execute', 'cooking-app-db', target, '--config', 'workers/api/wrangler.jsonc', '--file', sqlFile])
    await rm(tmpDir, { recursive: true, force: true })
  }

  console.log(`\n✅ ${dryRun ? '[dry-run] ' : ''}${applied} applied, ${skippedExisting} skipped (already had a hero), ${skippedMissing} skipped (missing candidate).`)
}

async function main() {
  const cmd = process.argv[2]
  if (cmd === 'fetch') await cmdFetch()
  else if (cmd === 'review') await cmdReview()
  else if (cmd === 'apply') await cmdApply()
  else throw new Error('Usage: node scripts/source-images.ts <fetch|review|apply> [--dry-run] [--local|--remote]')
}

main().catch((err) => {
  console.error(`\n💥 source-images failed: ${err.message}`)
  process.exitCode = 1
})
