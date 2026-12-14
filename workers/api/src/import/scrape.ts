/**
 * §6.8 F8 — web half of recipe import: fetch a user-supplied URL, pull its
 * schema.org/JSON-LD `Recipe` node out of the HTML, and normalize it into a
 * `ScrapedDraft`. Ingredient *lines* are left as raw strings on purpose —
 * amount/unit/name parsing and ingredient-master fuzzy matching are a
 * separate stage (ingredient-line.ts) owned by another part of this change;
 * nothing here decides whether a line is well-formed.
 *
 * This is a Cloudflare Worker: no DOM, no Node APIs, no new npm dependency
 * (the PRD's own §8.1 rationale for recipe import says "do not hand-roll
 * site scraping" for maintenance reasons, but this project's explicit call
 * — CLAUDE.md's "zero new runtime deps" — is to do exactly that using only
 * platform primitives: `fetch`, `HTMLRewriter`, `JSON.parse`, regex. No
 * external scraper library is pulled in).
 *
 * Two failure classes this module exists to prevent, both hard-won
 * elsewhere in this codebase (see docs/PROGRESS.md's Phase 2B addenda):
 *
 *   1. **Unbounded `fetch()`.** Addendum 3 found several raw `fetch()`
 *      calls with no timeout hung indefinitely and starved the browser's
 *      per-origin connection pool. This module takes a user-supplied URL
 *      to a third-party server we don't control — an unbounded fetch here
 *      is strictly worse (attacker-controlled slow-loris target, not just
 *      a flaky local network). `fetchRecipeHtml` bounds *both* the wall
 *      clock (single `AbortController` timeout across every redirect hop
 *      and the body read) and the response size (an active byte cap while
 *      streaming the body — never trusting a `content-length` header,
 *      which can be absent or wrong).
 *   2. **SSRF via a user-supplied URL.** This endpoint lets any household
 *      member paste an arbitrary URL for the Worker to fetch server-side.
 *      Without a host check that is a way to make the Worker probe
 *      internal/link-local addresses. `isBlockedHost` rejects the obvious
 *      non-public ranges, and — because a redirect can point anywhere,
 *      including somewhere the original URL didn't — every redirect hop
 *      is re-validated through the same check, not just the initial URL.
 *      This is a practical mitigation (hostname-literal check), not a full
 *      DNS-rebinding defense — the Workers runtime gives no way to resolve
 *      a hostname to an IP before `fetch()` actually dials it.
 *
 * `extractJsonLdBlocks` is a thin shim over `HTMLRewriter` (a Workers
 * runtime global with no vitest/jsdom equivalent — see its own comment).
 * Every other function in this file is pure and takes already-parsed JSON,
 * so it's fully unit-testable without any Workers global.
 */

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

const USER_AGENT = 'cooking-app-recipe-importer/1.0 (+household PWA; single fetch per import)'
const FETCH_TIMEOUT_MS = 8000
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024 // ~2 MB — a recipe page bigger than this isn't worth importing
const MAX_REDIRECTS = 5

export type ImportFetchErrorReason =
  | 'invalid_url'
  | 'blocked_host'
  | 'timeout'
  | 'too_large'
  | 'too_many_redirects'
  | 'http_error'
  | 'network_error'

/** Typed so the route can turn a failure into an honest, specific message instead of a generic "import failed." */
export class ImportFetchError extends Error {
  readonly reason: ImportFetchErrorReason
  readonly status?: number

  constructor(reason: ImportFetchErrorReason, message: string, status?: number) {
    super(message)
    this.name = 'ImportFetchError'
    this.reason = reason
    this.status = status
  }
}

/**
 * Host literal check for the SSRF mitigation described in the file header.
 * Deliberately conservative — checks the hostname/IP literal only, no DNS
 * resolution (not available pre-fetch in the Workers runtime). Exported
 * because it's the one piece of "fetching" logic worth unit-testing on its
 * own; everything else in `fetchRecipeHtml` needs a real `fetch`.
 */
function isPrivateIpv4(a: number, b: number): boolean {
  if (a === 0) return true // 0.0.0.0/8 unspecified
  if (a === 10) return true // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10 CGNAT
  if (a === 127) return true // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12
  if (a === 192 && b === 168) return true // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true // 198.18.0.0/15 benchmark
  if (a >= 224) return true // multicast / reserved
  return false
}

export function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, '')
  // URL#hostname returns IPv6 literals bracketed, e.g. "[::1]".
  const stripped = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host

  if (stripped === 'localhost' || stripped.endsWith('.localhost')) return true
  if (stripped.endsWith('.local')) return true
  if (stripped === 'metadata.google.internal' || stripped === 'metadata.goog') return true
  if (stripped === '0.0.0.0') return true

  // IPv6 loopback / unspecified / link-local / unique-local.
  if (stripped === '::1' || stripped === '::') return true
  if (stripped.startsWith('fe80:') || /^fe[89ab][0-9a-f]:/.test(stripped)) return true
  if (/^f[cd][0-9a-f]{2}:/.test(stripped)) return true

  // IPv4-mapped IPv6 literals — both dotted (`::ffff:127.0.0.1`) and URL-normalized
  // hex form (`::ffff:7f00:1`).
  if (stripped.startsWith('::ffff:')) {
    const tail = stripped.slice(7)
    const dotted = tail.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
    if (dotted) return isPrivateIpv4(Number(dotted[1]), Number(dotted[2]))
    const hex = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
    if (hex) {
      const hi = parseInt(hex[1], 16)
      return isPrivateIpv4((hi >> 8) & 0xff, hi & 0xff)
    }
    return true
  }

  const ipv4 = stripped.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4) {
    return isPrivateIpv4(Number(ipv4[1]), Number(ipv4[2]))
  }

  return false
}

export function assertPublicHttpUrl(raw: string): URL {
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new ImportFetchError('invalid_url', `"${raw}" is not a valid URL`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ImportFetchError('invalid_url', `Unsupported URL scheme "${parsed.protocol}" — only http/https may be imported`)
  }
  if (isBlockedHost(parsed.hostname)) {
    throw new ImportFetchError('blocked_host', `"${parsed.hostname}" is not a fetchable public host`)
  }
  return parsed
}

/**
 * Drains a response body into a string while actively enforcing
 * `MAX_RESPONSE_BYTES` — never trusts `content-length`, which can be
 * absent, wrong, or (worst case) a lie designed to get past a naive check
 * that only looks at the header. Throws rather than silently truncating: a
 * cut-off HTML document is likely to have broken/partial JSON-LD anyway, so
 * there's nothing honest to parse from it.
 */
async function readBytesCapped(response: Response, controller: AbortController, maxBytes: number): Promise<Uint8Array> {
  const body = response.body
  if (!body) return new Uint8Array(0)

  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue

      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new ImportFetchError('too_large', `Response exceeded the ${maxBytes} byte import cap`)
      }
      chunks.push(value)
    }
  } catch (err) {
    if (err instanceof ImportFetchError) throw err
    if (controller.signal.aborted) throw new ImportFetchError('timeout', 'Timed out reading the response body')
    throw new ImportFetchError('network_error', `Failed reading response body: ${(err as Error).message}`)
  } finally {
    try {
      reader.releaseLock()
    } catch {
      // already released via cancel() above — fine.
    }
  }

  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

export interface FetchPublicBytesOptions {
  accept: string
  userAgent?: string
  maxBytes: number
  timeoutMs?: number
  maxRedirects?: number
}

/**
 * Reusable SSRF-hardened, timeout-bounded, streaming-size-capped fetcher used
 * by both HTML recipe scraping and remote cover-photo imports (`routes/photos.ts`).
 * Validates the initial URL and every manual redirect hop through
 * `assertPublicHttpUrl`, and never buffers unbounded response bodies.
 */
export async function fetchPublicBytesCapped(
  url: string,
  options: FetchPublicBytesOptions,
): Promise<{ bytes: Uint8Array; contentType: string | null; finalUrl: string }> {
  let current = assertPublicHttpUrl(url)
  const controller = new AbortController()
  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    for (let redirects = 0; ; redirects++) {
      let response: Response
      try {
        response = await fetch(current.toString(), {
          signal: controller.signal,
          redirect: 'manual',
          headers: {
            'user-agent': options.userAgent ?? USER_AGENT,
            accept: options.accept,
          },
        })
      } catch (err) {
        if (controller.signal.aborted) {
          throw new ImportFetchError('timeout', `Timed out fetching ${current.toString()}`)
        }
        throw new ImportFetchError('network_error', `Network error fetching ${current.toString()}: ${(err as Error).message}`)
      }

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        if (!location) {
          throw new ImportFetchError('http_error', `Redirect with no Location header from ${current.toString()}`, response.status)
        }
        if (redirects >= maxRedirects) {
          throw new ImportFetchError('too_many_redirects', `Exceeded ${maxRedirects} redirects fetching ${url}`)
        }
        current = assertPublicHttpUrl(new URL(location, current).toString())
        continue
      }

      if (!response.ok) {
        throw new ImportFetchError('http_error', `${current.toString()} responded ${response.status}`, response.status)
      }

      const bytes = await readBytesCapped(response, controller, options.maxBytes)
      return {
        bytes,
        contentType: response.headers.get('content-type'),
        finalUrl: current.toString(),
      }
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Fetches a recipe page's raw HTML. Bounded in every dimension described in
 * the file header: scheme + host validated (and re-validated on every
 * redirect hop), one shared `AbortController` timeout across the whole
 * call, redirects capped and followed manually (so each hop's target gets
 * the same host check as the original URL), body size actively capped
 * while streaming.
 */
export async function fetchRecipeHtml(url: string): Promise<string> {
  const { bytes } = await fetchPublicBytesCapped(url, {
    accept: 'text/html,application/xhtml+xml',
    userAgent: USER_AGENT,
    maxBytes: MAX_RESPONSE_BYTES,
    timeoutMs: FETCH_TIMEOUT_MS,
    maxRedirects: MAX_REDIRECTS,
  })
  return new TextDecoder('utf-8').decode(bytes)
}

// ---------------------------------------------------------------------------
// JSON-LD extraction (thin HTMLRewriter shim — see file header)
// ---------------------------------------------------------------------------

/**
 * Pulls every `<script type="application/ld+json">` element's text content
 * out of `html` and `JSON.parse`s each block, skipping ones that fail to
 * parse (real pages ship broken JSON-LD — trailing commas, an HTML comment
 * left inside the script tag, a truncated block from a CMS bug — and one
 * bad block shouldn't fail the whole import when another block on the same
 * page has the actual Recipe).
 *
 * `HTMLRewriter` streams: nothing runs until the transformed body is
 * actually read, so this is necessarily async despite operating on an
 * in-memory string. Not available outside the Workers runtime (no
 * vitest/jsdom equivalent) — guarded so the test suite can skip it and
 * exercise `findRecipeNode`/`toDraft` directly against hand-built JSON
 * instead.
 */
export async function extractJsonLdBlocks(html: string): Promise<unknown[]> {
  if (typeof HTMLRewriter === 'undefined') return []

  const blocks: string[] = []
  let current = ''

  const rewriter = new HTMLRewriter().on('script[type="application/ld+json"]', {
    text(text) {
      current += text.text
      if (text.lastInTextNode) {
        blocks.push(current)
        current = ''
      }
    },
  })

  const transformed = rewriter.transform(new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }))
  await transformed.text() // drain the stream — this is what actually runs the handler above

  const parsed: unknown[] = []
  for (const block of blocks) {
    const trimmed = block.trim()
    if (!trimmed) continue
    try {
      parsed.push(JSON.parse(trimmed))
    } catch {
      // Skip — see doc comment above.
    }
  }
  return parsed
}

// ---------------------------------------------------------------------------
// Pure normalization — fully unit-tested, no Workers globals
// ---------------------------------------------------------------------------

/** An already-parsed JSON-LD node believed to describe a schema.org Recipe. */
export type RecipeNode = Record<string, unknown>

export interface ScrapedDraft {
  title: string | null
  sourceUrl: string | null
  servings: number | null
  cookTimeMinutes: number | null // total time to table — see resolveTotalMinutes
  prepTimeMinutes: number | null
  ingredientLines: string[] // RAW strings, unparsed — the other agent's parser handles these
  stepTexts: string[]
  imageUrl: string | null
  notes: string | null
}

function isRecipeType(type: unknown): boolean {
  if (typeof type === 'string') return type === 'Recipe'
  if (Array.isArray(type)) return type.some((t) => t === 'Recipe')
  return false
}

function searchNode(node: unknown, seen: Set<unknown>): RecipeNode | null {
  if (node === null || typeof node !== 'object') return null
  if (seen.has(node)) return null // guard against @graph/mainEntity cycles
  seen.add(node)

  if (Array.isArray(node)) {
    for (const item of node) {
      const found = searchNode(item, seen)
      if (found) return found
    }
    return null
  }

  const obj = node as Record<string, unknown>
  if (isRecipeType(obj['@type'])) return obj

  if ('@graph' in obj) {
    const found = searchNode(obj['@graph'], seen)
    if (found) return found
  }
  if ('mainEntity' in obj) {
    const found = searchNode(obj['mainEntity'], seen)
    if (found) return found
  }
  if ('mainEntityOfPage' in obj) {
    const found = searchNode(obj['mainEntityOfPage'], seen)
    if (found) return found
  }
  return null
}

/**
 * Finds the first schema.org Recipe node across every JSON-LD block on the
 * page. Handles the real-world shapes listed in the import spec: a bare
 * Recipe object, a top-level array of mixed nodes, `@graph`-wrapped nodes,
 * `"@type"` as an array (e.g. `["Recipe", "NewsArticle"]`), and a Recipe
 * nested under `mainEntity`/`mainEntityOfPage`. Returns `null` if no block
 * contains one.
 */
export function findRecipeNode(blocks: unknown[]): RecipeNode | null {
  const seen = new Set<unknown>()
  for (const block of blocks) {
    const found = searchNode(block, seen)
    if (found) return found
  }
  return null
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity in NAMED_ENTITIES) return NAMED_ENTITIES[entity]
    if (entity[0] === '#') {
      const isHex = entity[1] === 'x' || entity[1] === 'X'
      const code = isHex ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : match
    }
    return match // unknown named entity — leave it rather than guess wrong
  })
}

/** Strips tags, decodes entities, and collapses whitespace — for a single already-isolated piece of text (one step, one description). */
function cleanText(input: string): string {
  const noTags = input.replace(/<[^>]*>/g, ' ')
  const decoded = decodeHtmlEntities(noTags)
  return decoded.replace(/\s+/g, ' ').trim()
}

/**
 * Splits a single instruction blob into steps on newlines and/or leading
 * numbering ("1. ", "2) "), *before* whitespace is collapsed — collapsing
 * first would destroy the newlines this needs to split on. Each resulting
 * piece is cleaned (tags/entities/whitespace) afterward.
 */
function splitPlainInstructionText(raw: string): string[] {
  // Pre-process HTML section headers before tag stripping
  const withHeaders = raw
    .replace(/<h[34][^>]*>([\s\S]*?)<\/h[34]>/gi, (_, title) => `\n## ${cleanText(title)}\n`)
    .replace(/<strong>\s*(?:For the\s+)?([A-Za-z0-9 &/-]{2,35}:?)\s*<\/strong>/gi, (_, title) => `\n## ${cleanText(title)}\n`)

  const normalized = withHeaders.replace(/\r\n?/g, '\n')
  const byLines = normalized
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
  const candidates = byLines.length > 1 ? byLines : [normalized]

  const steps: string[] = []
  for (const candidate of candidates) {
    if (candidate.startsWith('## ')) {
      steps.push(candidate)
      continue
    }
    const parts = candidate
      .split(/(?=\d+[.)]\s+)/)
      .map((p) => p.trim())
      .filter(Boolean)
    if (parts.length > 1) {
      for (const part of parts) steps.push(part.replace(/^\d+[.)]\s*/, ''))
    } else {
      steps.push(candidate.replace(/^\d+[.)]\s*/, ''))
    }
  }
  return steps.map(cleanText).filter(Boolean)
}

function stepTextOf(item: unknown): string | null {
  if (typeof item === 'string') return item
  if (item && typeof item === 'object' && !Array.isArray(item)) {
    const obj = item as Record<string, unknown>
    const text = obj['text'] ?? obj['name']
    if (typeof text === 'string') return text
  }
  return null
}

function isHowToSection(obj: Record<string, unknown>): boolean {
  const type = obj['@type']
  if (typeof type === 'string' && type.toLowerCase() === 'howtosection') return true
  if (Array.isArray(type) && type.some((t) => typeof t === 'string' && t.toLowerCase() === 'howtosection')) return true
  return false
}

function getNestedInstructionElements(obj: Record<string, unknown>): unknown[] | null {
  const candidates = [obj['itemListElement'], obj['steps'], obj['recipeInstructions'], obj['instructions']]
  for (const c of candidates) {
    if (Array.isArray(c)) return c
    if (c && typeof c === 'object') return [c]
  }
  return null
}

/**
 * Flattens `HowToStep`/`HowToSection` nodes (and arrays of them) into an
 * ordered list of step strings, descending into `itemListElement` wherever
 * present. When a `HowToSection` carries a `name`, emits a `## <name>` header
 * line ahead of its steps so `parseSteps` maps it to `part_label` (Expansion §3.1.2).
 */
function flattenInstructionNodes(nodes: unknown[]): string[] {
  const steps: string[] = []
  for (const node of nodes) {
    if (node && typeof node === 'object' && !Array.isArray(node)) {
      const obj = node as Record<string, unknown>
      const nested = getNestedInstructionElements(obj)
      if (nested) {
        const innerSteps = flattenInstructionNodes(nested)
        if (innerSteps.length > 0 && typeof obj['name'] === 'string') {
          const sectionLabel = cleanText(obj['name']).replace(/:\s*$/, '').slice(0, 40).trim()
          if (sectionLabel.length > 0) {
            steps.push(`## ${sectionLabel}`)
          }
        }
        steps.push(...innerSteps)
        continue
      }
      if (isHowToSection(obj) && typeof obj['name'] === 'string') {
        const sectionLabel = cleanText(obj['name']).replace(/:\s*$/, '').slice(0, 40).trim()
        if (sectionLabel.length > 0) {
          steps.push(`## ${sectionLabel}`)
        }
        if (typeof obj['text'] === 'string') {
          steps.push(obj['text'])
        }
        continue
      }
    }
    const text = stepTextOf(node)
    if (text) steps.push(text)
  }
  return steps
}

function extractStepTexts(instructions: unknown): string[] {
  if (instructions == null) return []

  if (typeof instructions === 'string') {
    return splitPlainInstructionText(instructions)
  }

  if (Array.isArray(instructions)) {
    if (instructions.every((i) => typeof i === 'string')) {
      return (instructions as string[]).flatMap((s) => splitPlainInstructionText(s))
    }
    return flattenInstructionNodes(instructions).map(cleanText).filter(Boolean)
  }

  // A single HowToStep/HowToSection object at the top level.
  return flattenInstructionNodes([instructions]).map(cleanText).filter(Boolean)
}

function toStringArray(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string')
  return []
}

function extractIngredientLines(node: RecipeNode): string[] {
  const raw = node['recipeIngredient'] ?? node['ingredients']
  return toStringArray(raw)
    .map((s) => s.trim())
    .filter(Boolean)
}

/**
 * Titles get the same `cleanText` treatment as instruction text, not a bare
 * `.trim()`. Found live rather than in review: Budget Bytes publishes
 * `"Quick &amp; Easy Garlic Noodles"` in its JSON-LD, and an entity left
 * undecoded here would be stored as the recipe's actual title and rendered
 * literally everywhere in the library. Entities in `name` are common — any
 * title containing "&" is a candidate.
 */
function extractName(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = cleanText(value)
    return trimmed || null
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = extractName(item)
      if (found) return found
    }
    return null
  }
  if (value && typeof value === 'object') {
    const val = (value as Record<string, unknown>)['@value']
    if (typeof val === 'string') return extractName(val)
  }
  return null
}

function extractImageUrl(image: unknown): string | null {
  if (typeof image === 'string') {
    const trimmed = image.trim()
    return trimmed || null
  }
  if (Array.isArray(image)) {
    for (const item of image) {
      const found = extractImageUrl(item)
      if (found) return found
    }
    return null
  }
  if (image && typeof image === 'object') {
    const obj = image as Record<string, unknown>
    if (typeof obj['url'] === 'string') return extractImageUrl(obj['url'])
    if (typeof obj['contentUrl'] === 'string') return extractImageUrl(obj['contentUrl'])
  }
  return null
}

export function extractOgImage(html: string): string | null {
  const forward = /<meta[^>]+(?:property|name)=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["']/i
  const backward = /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']og:image(?::secure_url)?["']/i
  const m = html.match(forward) ?? html.match(backward)
  if (!m) return null
  const trimmed = decodeHtmlEntities(m[1]).trim()
  return trimmed || null
}

function extractSourceUrl(node: RecipeNode): string | null {
  if (typeof node['url'] === 'string' && node['url'].trim()) return node['url']
  const mainEntityOfPage = node['mainEntityOfPage']
  if (typeof mainEntityOfPage === 'string' && mainEntityOfPage.trim()) return mainEntityOfPage
  if (mainEntityOfPage && typeof mainEntityOfPage === 'object') {
    const id = (mainEntityOfPage as Record<string, unknown>)['@id']
    if (typeof id === 'string' && id.trim()) return id
  }
  return null
}

function extractNotes(node: RecipeNode): string | null {
  const raw = node['description']
  if (typeof raw !== 'string') return null
  const cleaned = cleanText(raw)
  return cleaned || null
}

/**
 * Parses `recipeYield` into a serving count. Real-world shapes: a plain
 * number, a numeric string, a string with trailing words ("4 servings"), a
 * range ("Serves 4-6" — takes the first number), or an array mixing any of
 * those (schema.org technically allows `QuantitativeValue` too, but no
 * source we've seen actually emits it) — takes the first candidate in the
 * array that yields a number.
 */
function parseServings(value: unknown): number | null {
  const candidates: unknown[] = Array.isArray(value) ? value : [value]
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate
    if (typeof candidate === 'string') {
      const match = candidate.match(/\d+(\.\d+)?/)
      if (match) return Number(match[0])
    }
  }
  return null
}

const ISO_DURATION_RE = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/

/**
 * ISO-8601 duration → whole minutes, rounded. Also accepts a bare number
 * (some sites put a plain minute count in a duration field, technically
 * invalid schema.org but common) and treats it as already-minutes. Returns
 * `null` for anything absent, unparseable, or a duration with no actual
 * component (`"P"`/`"PT"` alone).
 */
export function parseIsoDuration(value: unknown): number | null {
  if (value == null) return null
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string') return null

  const trimmed = value.trim()
  if (!trimmed) return null
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed)

  const match = ISO_DURATION_RE.exec(trimmed)
  if (!match) return null

  const [, days, hours, minutes, seconds] = match
  if (!days && !hours && !minutes && !seconds) return null

  const totalMinutes =
    (days ? Number(days) * 24 * 60 : 0) + (hours ? Number(hours) * 60 : 0) + (minutes ? Number(minutes) : 0) + (seconds ? Number(seconds) / 60 : 0)
  return Math.round(totalMinutes)
}

/**
 * Extracts a schema.org Recipe from HTML5 Microdata (e.g. itemprop="recipeIngredient",
 * itemprop="recipeInstructions", itemprop="name", etc.) when JSON-LD is absent or incomplete.
 */
export function extractMicrodataRecipe(html: string): RecipeNode | null {
  if (!/(?:recipeIngredient|ingredients|recipeInstructions|HowToStep|HowToSection)/i.test(html)) {
    return null
  }

  function getAttr(tag: string, attr: string): string | null {
    const re = new RegExp(`\\b${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
    const m = tag.match(re)
    if (!m) return null
    return m[1] ?? m[2] ?? m[3] ?? null
  }

  // 1. Ingredients
  const ingredientLines: string[] = []
  const ingRegex = /<([a-z0-9]+)[^>]*\bitemprop\s*=\s*["'](?:recipeIngredient|ingredients)["'][^>]*>([\s\S]*?)<\/\1>/gi
  let ingMatch: RegExpExecArray | null
  while ((ingMatch = ingRegex.exec(html)) !== null) {
    const cleaned = cleanText(ingMatch[2])
    if (cleaned) ingredientLines.push(cleaned)
  }
  if (ingredientLines.length === 0) {
    const metaIngRegex = /<meta[^>]*\bitemprop\s*=\s*["'](?:recipeIngredient|ingredients)["'][^>]*>/gi
    let metaMatch: RegExpExecArray | null
    while ((metaMatch = metaIngRegex.exec(html)) !== null) {
      const content = getAttr(metaMatch[0], 'content')
      if (content) {
        const cleaned = cleanText(content)
        if (cleaned) ingredientLines.push(cleaned)
      }
    }
  }

  // 2. Instructions (including HowToSection detection)
  const instructionNodes: unknown[] = []

  // Check for HowToSection blocks
  const sectionRegex = /<([a-z0-9]+)[^>]*\bitemtype\s*=\s*["'][^"']*HowToSection["'][^>]*>([\s\S]*?)<\/\1>/gi
  let secMatch: RegExpExecArray | null
  while ((secMatch = sectionRegex.exec(html)) !== null) {
    const sectionHtml = secMatch[2]
    const nameMatch = sectionHtml.match(/<([a-z0-9]+)[^>]*\bitemprop\s*=\s*["']name["'][^>]*>([\s\S]*?)<\/\1>/i)
    const secName = nameMatch ? cleanText(nameMatch[2]) : undefined

    const secSteps: string[] = []
    const stepRegex = /<([a-z0-9]+)[^>]*\b(?:itemprop\s*=\s*["'](?:itemListElement|recipeInstructions|text)["']|itemtype\s*=\s*["'][^"']*HowToStep["'])[^>]*>([\s\S]*?)<\/\1>/gi
    let stepM: RegExpExecArray | null
    while ((stepM = stepRegex.exec(sectionHtml)) !== null) {
      const text = cleanText(stepM[2])
      if (text) secSteps.push(text)
    }

    if (secSteps.length > 0) {
      instructionNodes.push({
        '@type': 'HowToSection',
        name: secName,
        itemListElement: secSteps.map((s) => ({ '@type': 'HowToStep', text: s })),
      })
    }
  }

  // If no sections were found, extract regular instruction steps
  if (instructionNodes.length === 0) {
    const instRegex = /<([a-z0-9]+)[^>]*\bitemprop\s*=\s*["'](?:recipeInstructions|instruction)["'][^>]*>([\s\S]*?)<\/\1>/gi
    let instMatch: RegExpExecArray | null
    while ((instMatch = instRegex.exec(html)) !== null) {
      const innerHtml = instMatch[2]
      // Check for <h3>, <h4>, or <strong> headers indicating multi-part sections when HowToSection is missing
      const hasSectionHeaders = /<(h[34]|strong)[^>]*>/i.test(innerHtml)
      if (hasSectionHeaders) {
        const itemRegex = /<(h[34]|strong|li|p)[^>]*>([\s\S]*?)<\/\1>/gi
        let itemMatch: RegExpExecArray | null
        const items: string[] = []
        while ((itemMatch = itemRegex.exec(innerHtml)) !== null) {
          const tag = itemMatch[1].toLowerCase()
          const rawContent = cleanText(itemMatch[2])
          if (!rawContent) continue
          if (tag === 'h3' || tag === 'h4') {
            const label = rawContent.replace(/:\s*$/, '').slice(0, 40).trim()
            if (label) items.push(`## ${label}`)
          } else if (tag === 'strong') {
            if (
              rawContent.length <= 35 &&
              (rawContent.endsWith(':') || /^(?:for the\s+)?[a-z0-9 &/-]+(?:\s*:|\s*[-–—]\s*)?$/i.test(rawContent))
            ) {
              const label = rawContent.replace(/:\s*$/, '').replace(/^for the\s+/i, '').slice(0, 40).trim()
              if (label) items.push(`## ${label}`)
            } else {
              items.push(rawContent)
            }
          } else {
            items.push(rawContent)
          }
        }
        if (items.length > 0) {
          for (const item of items) instructionNodes.push(item)
          continue
        }
      }

      const listItems = innerHtml.match(/<li[^>]*>([\s\S]*?)<\/li>/gi)
      if (listItems && listItems.length > 1) {
        for (const li of listItems) {
          const t = cleanText(li)
          if (t) instructionNodes.push(t)
        }
      } else {
        const paragraphs = innerHtml.match(/<p[^>]*>([\s\S]*?)<\/p>/gi)
        if (paragraphs && paragraphs.length > 1) {
          for (const p of paragraphs) {
            const t = cleanText(p)
            if (t) instructionNodes.push(t)
          }
        } else {
          const t = cleanText(innerHtml)
          if (t) instructionNodes.push(t)
        }
      }
    }
  }

  // Also check for individual HowToStep items if still empty
  if (instructionNodes.length === 0) {
    const stepRegex = /<([a-z0-9]+)[^>]*\bitemtype\s*=\s*["'][^"']*HowToStep["'][^>]*>([\s\S]*?)<\/\1>/gi
    let stepM: RegExpExecArray | null
    while ((stepM = stepRegex.exec(html)) !== null) {
      const t = cleanText(stepM[2])
      if (t) instructionNodes.push(t)
    }
  }

  if (ingredientLines.length === 0 && instructionNodes.length === 0) {
    return null
  }

  // 3. Name / Title
  let name: string | null = null
  const hNameMatch = html.match(/<(h[1-3])[^>]*\bitemprop\s*=\s*["']name["'][^>]*>([\s\S]*?)<\/\1>/i)
  if (hNameMatch) {
    name = cleanText(hNameMatch[2])
  } else {
    const genNameMatch = html.match(/<([a-z0-9]+)[^>]*\bitemprop\s*=\s*["']name["'][^>]*>([\s\S]*?)<\/\1>/i)
    if (genNameMatch) {
      name = cleanText(genNameMatch[2])
    } else {
      const metaNameMatch = html.match(/<meta[^>]*\bitemprop\s*=\s*["']name["'][^>]*>/i)
      if (metaNameMatch) {
        const content = getAttr(metaNameMatch[0], 'content')
        if (content) name = cleanText(content)
      }
    }
  }

  // 4. Yield / Servings
  let recipeYield: string | null = null
  const yieldMatch = html.match(/<([a-z0-9]+)[^>]*\bitemprop\s*=\s*["'](?:recipeYield|yield)["'][^>]*>(?:[\s\S]*?<\/\1>)?/i)
  if (yieldMatch) {
    recipeYield = getAttr(yieldMatch[0], 'content')
    if (!recipeYield && yieldMatch[0].includes('</')) {
      const inner = yieldMatch[0].replace(/^<[^>]+>/, '').replace(/<\/[^>]+>$/, '')
      recipeYield = cleanText(inner)
    }
  }

  // 5. Times
  function extractTime(prop: string): string | null {
    const m = html.match(new RegExp(`<([a-z0-9]+)[^>]*\\bitemprop\\s*=\\s*["']${prop}["'][^>]*>`, 'i'))
    if (!m) return null
    return getAttr(m[0], 'content') ?? getAttr(m[0], 'datetime') ?? null
  }
  const cookTime = extractTime('cookTime')
  const prepTime = extractTime('prepTime')
  const totalTime = extractTime('totalTime')

  // 6. Image
  let image: string | null = null
  const imgMatch = html.match(/<(?:img|meta|link)[^>]*\bitemprop\s*=\s*["']image["'][^>]*>/i)
  if (imgMatch) {
    image = getAttr(imgMatch[0], 'src') ?? getAttr(imgMatch[0], 'href') ?? getAttr(imgMatch[0], 'content') ?? null
  }
  if (!image) {
    image = extractOgImage(html)
  }

  // 7. Description
  let description: string | null = null
  const descMatch = html.match(/<([a-z0-9]+)[^>]*\bitemprop\s*=\s*["']description["'][^>]*>(?:[\s\S]*?<\/\1>)?/i)
  if (descMatch) {
    description = getAttr(descMatch[0], 'content')
    if (!description && descMatch[0].includes('</')) {
      const inner = descMatch[0].replace(/^<[^>]+>/, '').replace(/<\/[^>]+>$/, '')
      description = cleanText(inner)
    }
  }

  return {
    '@type': 'Recipe',
    name,
    recipeIngredient: ingredientLines,
    recipeInstructions: instructionNodes,
    recipeYield,
    cookTime,
    prepTime,
    totalTime,
    image,
    description,
  }
}

/**
 * Normalizes a found Recipe node into the draft shape the import route
 * hands to the confirmation screen.
 *
 * `cookTimeMinutes` means **total time to put the dish on the table** — that
 * is what §4.5's four Notion buckets measured, and what the existing 232
 * rows' midpoints stand for, so an imported value has to mean the same
 * thing or the library's cook-time filter starts comparing two different
 * quantities.
 *
 * Resolution order, most authoritative first:
 *   1. `totalTime` — the site said it outright.
 *   2. `cookTime + prepTime` — sum whichever are present.
 *   3. whichever single value exists.
 *
 * An earlier revision summed cook+prep only when BOTH existed and otherwise
 * fell through to `totalTime`, which meant a page publishing only
 * `cookTime: PT45M` produced `null` — discarding the one real number
 * available. Flagged during review rather than found in production.
 */
function resolveTotalMinutes(cookTime: number | null, prepTime: number | null, totalTime: number | null): number | null {
  if (totalTime !== null) return totalTime
  if (cookTime !== null && prepTime !== null) return cookTime + prepTime
  return cookTime ?? prepTime
}

export function toDraft(node: RecipeNode, html?: string): ScrapedDraft {
  const cookTime = parseIsoDuration(node['cookTime'])
  const prepTime = parseIsoDuration(node['prepTime'])
  const totalTime = parseIsoDuration(node['totalTime'])
  const imageUrl = extractImageUrl(node['image']) ?? (html ? extractOgImage(html) : null)

  return {
    title: extractName(node['name']),
    sourceUrl: extractSourceUrl(node),
    servings: parseServings(node['recipeYield']),
    cookTimeMinutes: resolveTotalMinutes(cookTime, prepTime, totalTime),
    prepTimeMinutes: prepTime,
    ingredientLines: extractIngredientLines(node),
    stepTexts: extractStepTexts(node['recipeInstructions']),
    imageUrl,
    notes: extractNotes(node),
  }
}
