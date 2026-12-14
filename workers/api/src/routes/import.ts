/**
 * POST /api/import/preview — §6.8's "paste a URL → scraper → parse →
 * confirm" pipeline, up to but NOT including the confirm.
 *
 * **This route writes nothing.** §6.8 is explicit: "Nothing is written until
 * confirmed." So this is a read that happens to take a POST body, exactly
 * like `/api/pick` (see index.ts's note there). The actual write happens
 * later, when the human approves the draft, and it goes through the ordinary
 * `POST /api/ops` path as a `recipe.create` op — so import introduces **no
 * new write path**, the same way guided pick introduced none.
 *
 * What this assembles, in order:
 *   1. `import/scrape.ts`   — fetch the page, pull schema.org JSON-LD out
 *                             with HTMLRewriter (falling back to HTML5 Microdata),
 *                             normalise to a draft.
 *   2. `import/match.ts`    — fuzzy-match each ingredient line against the
 *                             389-row master using names and aliases.
 *   3. `import/steps.ts`    — populate §6.12b/D-21's four timeline fields
 *                             from what the step text actually states, including
 *                             part_label mapping and dependency resets.
 *   4. `import/allergens.ts`— prefill `contains_allergens[]` for ingredients
 *                             that don't exist yet.
 *
 * ## Two things this deliberately refuses to do
 *
 * **It never decides a dietary rule.** Phase 3's migrations 0005/0006 are
 * the reason: an audit correctly found six more pork-containing ingredients,
 * and Sebastian's review then removed four, because only the chorizos
 * actually needed excluding from shared dinners. The audit was right about
 * the ingredients and wrong about the household's rule. So allergens here
 * are a *prefill for confirmation*, and `household_rules` is never touched.
 *
 * **It never silently resolves an ambiguous ingredient match.** Anything
 * uncertain is handed to the confirmation screen as a ranked choice, which
 * §6.8 already requires the screen to have. See `import/match.ts`'s header
 * for why matching against all 389 candidates is a different problem from
 * the per-recipe matching Phase 1 did.
 */
import {
  ImportFetchError,
  extractJsonLdBlocks,
  extractMicrodataRecipe,
  extractOgImage,
  fetchRecipeHtml,
  findRecipeNode,
  toDraft,
  type ScrapedDraft,
} from '../import/scrape'
import { matchIngredientLines, type MasterIngredient, type MatchedLine } from '../import/match'
import { needsTimelineEnrichment, parseSteps, type ParsedStep } from '../import/steps'
import { containsPeanuts, detectAllergens } from '../import/allergens'
import { sanitizeHttpUrl } from '../../../../shared/url'
import { normalizeForMatch } from '../shared/units'
import { parseJsonArray } from './recipe-mappers'

interface MasterRow {
  id: number
  name: string
  aliases: string | null
  contains_allergens: string | null
}

interface TextRuleRow {
  normalized_text: string
  action: string
  ingredient_id: number | null
  ingredient_ids: string | null
}

export interface TextRuleMatch {
  normalizedText: string
  action: 'link' | 'split' | 'never_purchase'
  ingredientId: number | null
  ingredientIds: number[]
}

async function loadMaster(
  db: D1Database,
): Promise<{ master: MasterIngredient[]; allergensById: Map<number, string[]>; textRules: TextRuleMatch[] }> {
  const [res, rulesRes] = await Promise.all([
    db.prepare(`SELECT id, name, aliases, contains_allergens FROM ingredients;`).all<MasterRow>(),
    db.prepare(`SELECT normalized_text, action, ingredient_id, ingredient_ids FROM ingredient_text_rules;`).all<TextRuleRow>(),
  ])
  const master: MasterIngredient[] = []
  const allergensById = new Map<number, string[]>()
  for (const row of res.results) {
    master.push({ id: row.id, name: row.name, aliases: parseJsonArray(row.aliases) })
    allergensById.set(row.id, parseJsonArray(row.contains_allergens))
  }
  const textRules: TextRuleMatch[] = []
  for (const r of rulesRes.results) {
    if (typeof r.normalized_text !== 'string') continue
    if (r.action !== 'link' && r.action !== 'split' && r.action !== 'never_purchase') continue
    let ingredientIds: number[] = []
    if (r.ingredient_ids) {
      try {
        const parsed = JSON.parse(r.ingredient_ids)
        if (Array.isArray(parsed)) ingredientIds = parsed.filter((v): v is number => typeof v === 'number')
      } catch {
        // Ignore malformed JSON
      }
    }
    textRules.push({
      normalizedText: r.normalized_text,
      action: r.action,
      ingredientId: r.ingredient_id ?? null,
      ingredientIds,
    })
  }
  return { master, allergensById, textRules }
}

/** An ingredient line as the confirmation screen needs to render it. */
export interface PreviewLine extends MatchedLine {
  /**
   * For a line that matched nothing, the allergens we'd prefill if the user
   * chooses to create it. Empty for matched lines — those already have
   * whatever the master row carries.
   */
  suggestedAllergens: string[]
  /** Allergens the already-existing matched ingredient carries today. */
  existingAllergens: string[]
}

export interface ImportPreview {
  draft: Omit<ScrapedDraft, 'ingredientLines' | 'stepTexts'>
  /**
   * Always 'imported' — a scraped time is a real number off a source recipe,
   * unlike the four bucket midpoints the existing 232 recipes carry. See
   * migration 0007.
   */
  cookTimeSource: 'imported'
  lines: PreviewLine[]
  steps: ParsedStep[]
  /**
   * True when at least one step states no duration. §9.2 fills these in;
   * surfacing it means the gap is visible rather than silently absent
   * (§6.12b/D-21).
   */
  needsTimelineEnrichment: boolean
  /** Count of lines the user must decide about before saving (§6.8). */
  unresolvedCount: number
  /**
   * Plain-language things the user should see before saving. Peanuts get
   * their own hard warning: D6 says "no peanuts, ever", and this importer is
   * the first path in the project's history that can introduce one.
   */
  warnings: string[]
}

function buildWarnings(lines: PreviewLine[], steps: ParsedStep[], origin: 'web' | 'manual' = 'web'): string[] {
  const warnings: string[] = []

  const peanutLines = lines.filter(
    (l) => containsPeanuts(l.ingredientName ?? l.descriptor) || l.suggestedAllergens.includes('peanuts') || l.existingAllergens.includes('peanuts'),
  )
  if (peanutLines.length > 0) {
    // Deliberately not a block. The library is allowed to hold a peanut
    // recipe; D6 governs what may be RECOMMENDED, and pick/constraints.ts
    // enforces that on its own once contains_allergens is set. Saying so
    // plainly beats a refusal the user can't reason about.
    warnings.push(
      `Contains peanuts (${peanutLines.map((l) => l.descriptor).join(', ')}). It will be saved, but the guided pick will never recommend it.`,
    )
  }

  const unresolved = lines.filter((l) => l.confidence === 'none' || l.confidence === 'ambiguous').length
  if (unresolved > 0) warnings.push(`${unresolved} ingredient${unresolved === 1 ? '' : 's'} need${unresolved === 1 ? 's' : ''} a quick decision below.`)

  // Shared between URL-import and manual-paste — "on that page" only makes
  // sense for the former; the latter has no page, so the copy actively
  // described something that didn't happen there.
  if (steps.length === 0) {
    warnings.push(
      origin === 'web' ? 'No steps found on that page — you can paste or type them in.' : 'No steps yet — you can paste or type them in.',
    )
  }

  return warnings
}

export function buildPreview(
  draft: ScrapedDraft,
  master: MasterIngredient[],
  allergensById: Map<number, string[]>,
  origin: 'web' | 'manual' = 'web',
  textRules: TextRuleMatch[] = [],
): ImportPreview {
  const matched = matchIngredientLines(draft.ingredientLines, master)
  const steps = parseSteps(draft.stepTexts)

  const masterById = new Map(master.map((m) => [m.id, m]))
  const ruleByText = new Map(textRules.map((r) => [r.normalizedText, r]))

  const resolvedMatched: MatchedLine[] = []
  for (const line of matched) {
    const descKey = normalizeForMatch(line.descriptor)
    const rawKey = normalizeForMatch(line.raw)
    const rule = (descKey ? ruleByText.get(descKey) : undefined) ?? (rawKey ? ruleByText.get(rawKey) : undefined)

    if (rule && rule.action === 'link' && rule.ingredientId !== null) {
      const target = masterById.get(rule.ingredientId)
      if (target) {
        resolvedMatched.push({
          ...line,
          ingredientId: target.id,
          ingredientName: target.name,
          confidence: 'alias',
          suggestions: [],
        })
        continue
      }
    }

    if (rule && rule.action === 'split' && rule.ingredientIds.length >= 2) {
      const targets = rule.ingredientIds.map((id) => masterById.get(id)).filter((m): m is MasterIngredient => m !== undefined)
      if (targets.length >= 2) {
        for (const target of targets) {
          resolvedMatched.push({
            ...line,
            ingredientId: target.id,
            ingredientName: target.name,
            confidence: 'alias',
            suggestions: [],
          })
        }
        continue
      }
    }

    resolvedMatched.push(line)
  }

  const lines: PreviewLine[] = resolvedMatched.map((line) => ({
    ...line,
    // Only suggest allergens for something that doesn't exist yet —
    // re-deriving them for a master row would quietly second-guess a value
    // a human already curated.
    suggestedAllergens: line.ingredientId === null ? detectAllergens(line.descriptor) : [],
    existingAllergens: line.ingredientId === null ? [] : (allergensById.get(line.ingredientId) ?? []),
  }))

  const { ingredientLines: _ignored, stepTexts: _alsoIgnored, ...rest } = draft
  return {
    draft: rest,
    cookTimeSource: 'imported',
    lines,
    steps,
    needsTimelineEnrichment: needsTimelineEnrichment(steps),
    unresolvedCount: lines.filter((l) => l.confidence === 'none' || l.confidence === 'ambiguous').length,
    warnings: buildWarnings(lines, steps, origin),
  }
}

/** Maps a scrape failure onto an honest, actionable message (R4). */
function fetchErrorResponse(err: ImportFetchError): Response {
  const messages: Record<string, string> = {
    invalid_url: "That doesn't look like a web address.",
    blocked_host: "That address isn't a public website.",
    timeout: "That site took too long to respond. Try again, or paste the recipe text instead.",
    too_large: 'That page is unusually large — try pasting the recipe text instead.',
    too_many_redirects: 'That link redirected too many times.',
    http_error: `That site returned an error${err.status ? ` (${err.status})` : ''}.`,
    network_error: "Couldn't reach that site.",
  }
  return Response.json({ error: messages[err.reason] ?? "Couldn't read that page.", reason: err.reason }, { status: 422 })
}

export async function previewImport(db: D1Database, body: Record<string, unknown>): Promise<Response> {
  const url = typeof body.url === 'string' ? body.url.trim() : ''
  if (url.length === 0) return Response.json({ error: 'Paste a recipe link first.', reason: 'invalid_url' }, { status: 400 })

  let html: string
  try {
    html = await fetchRecipeHtml(url)
  } catch (err) {
    if (err instanceof ImportFetchError) return fetchErrorResponse(err)
    throw err
  }

  let node = findRecipeNode(await extractJsonLdBlocks(html))
  let draft = node ? toDraft(node, html) : null

  // Microdata fallback: if JSON-LD is absent or incomplete (no ingredients and no steps)
  if (!draft || (draft.ingredientLines.length === 0 && draft.stepTexts.length === 0)) {
    const microNode = extractMicrodataRecipe(html)
    if (microNode) {
      const microDraft = toDraft(microNode, html)
      if (microDraft.ingredientLines.length > 0 || microDraft.stepTexts.length > 0) {
        node = microNode
        draft = microDraft
      }
    }
  }

  if (draft && !draft.imageUrl) {
    draft.imageUrl = extractOgImage(html)
  }

  if (node === null || draft === null) {
    // R4's mitigation, and §6.8's stated fallback: a site without JSON-LD or Microdata is
    // an expected outcome, not a failure. The client offers paste-text from
    // here, so this must stay a clean, specific answer rather than an error.
    return Response.json(
      { error: "That page doesn't publish its recipe in a readable format. Paste the text instead and we'll parse that.", reason: 'no_recipe_found' },
      { status: 422 },
    )
  }

  if (draft.sourceUrl === null) draft.sourceUrl = url

  const { master, allergensById, textRules } = await loadMaster(db)
  return Response.json(buildPreview(draft, master, allergensById, 'web', textRules))
}

/**
 * §6.8's "Fallbacks: paste raw text." Same pipeline from step 2 onward, so a
 * site that publishes no JSON-LD degrades to a slightly more manual version
 * of the identical flow rather than a dead end.
 */
export async function previewPastedText(db: D1Database, body: Record<string, unknown>): Promise<Response> {
  const title = typeof body.title === 'string' ? body.title.trim() : ''
  const ingredientLines = Array.isArray(body.ingredientLines) ? body.ingredientLines.filter((v): v is string => typeof v === 'string') : []
  const stepTexts = Array.isArray(body.stepTexts) ? body.stepTexts.filter((v): v is string => typeof v === 'string') : []

  const draft: ScrapedDraft = {
    title: title.length > 0 ? title : null,
    sourceUrl: typeof body.sourceUrl === 'string' ? sanitizeHttpUrl(body.sourceUrl) : null,
    servings: typeof body.servings === 'number' ? body.servings : null,
    cookTimeMinutes: typeof body.cookTimeMinutes === 'number' ? body.cookTimeMinutes : null,
    prepTimeMinutes: typeof body.prepTimeMinutes === 'number' ? body.prepTimeMinutes : null,
    ingredientLines,
    stepTexts,
    imageUrl: null,
    notes: typeof body.notes === 'string' ? body.notes : null,
  }

  const { master, allergensById, textRules } = await loadMaster(db)
  return Response.json(buildPreview(draft, master, allergensById, 'manual', textRules))
}

// ---------------------------------------------------------------------------
// Phase E7: OCR & Social Video Ingestion (PRD §6.8, §10.1, §3.6)
// ---------------------------------------------------------------------------

const OCR_RECIPE_PROMPT = `You are an expert recipe OCR transcription assistant.
Examine this image of a cookbook page or printed recipe. Extract the recipe details into a single valid JSON object.
Do NOT include any conversational response or markdown wrapper; output ONLY the raw JSON object.
JSON structure:
{
  "title": string or null,
  "servings": number or null,
  "cookTimeMinutes": number or null,
  "prepTimeMinutes": number or null,
  "ingredientLines": string[],
  "stepTexts": string[],
  "notes": string or null
}

Rules:
- For ingredientLines: Include each ingredient with its amount and unit as a separate string.
- For stepTexts: Break directions into sequential cooking steps. Always preserve multi-part recipe sections (e.g. "Sauce", "Pasta", "Marinade", "Dough", "Filling", "Assembly"). When a section header appears, insert a distinct heading item prefixed with "## " (e.g. "## Sauce:", "## Pasta:") right before that section's steps.
- If servings or times are not mentioned, set them to null.
- Output ONLY the JSON object.`

const SOCIAL_RECIPE_PROMPT = `You are an expert culinary assistant specializing in social media recipe extraction.
Analyze this social video caption or transcript (TikTok, Instagram Reels, YouTube Shorts).
Filter out all emojis, intro banter ("Hey guys!", "Make this tonight!"), outro calls to action ("Like and follow!"), hashtags, and unrelated metadata.
Extract ONLY the actual culinary recipe details into a single valid JSON object.
Do NOT include any conversational response or markdown wrapper; output ONLY the raw JSON object.
JSON structure:
{
  "title": string or null,
  "servings": number or null,
  "cookTimeMinutes": number or null,
  "prepTimeMinutes": number or null,
  "ingredientLines": string[],
  "stepTexts": string[],
  "notes": string or null
}

Rules:
- For ingredientLines: Extract each ingredient with its amount and unit as a separate string.
- For stepTexts: Break directions into sequential cooking steps. Always preserve multi-part recipe sections (e.g. "Sauce", "Pasta", "Marinade", "Dough", "Filling", "Assembly"). When a section header appears, insert a distinct heading item prefixed with "## " (e.g. "## Sauce:", "## Pasta:") right before that section's steps.
- If servings or cook times are not stated, set them to null.
- Output ONLY the JSON object.`

export function extractJsonFromText(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim()
  try {
    return JSON.parse(trimmed)
  } catch {}

  const codeBlockMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/)
  if (codeBlockMatch) {
    try {
      return JSON.parse(codeBlockMatch[1].trim())
    } catch {}
  }

  const firstBrace = trimmed.indexOf('{')
  const lastBrace = trimmed.lastIndexOf('}')
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1))
    } catch {}
  }

  return null
}

export function heuristicExtractSocialRecipe(text: string): Record<string, unknown> {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  const ingredientLines: string[] = []
  const stepTexts: string[] = []
  let title: string | null = null

  // Clean lines of common social hashtags and emoji noise
  const cleanLine = (l: string) => l.replace(/#[a-zA-Z0-9_]+/g, '').replace(/[\u0080-\uFFFF]/g, ' ').trim()

  const ingredientIndicators = /^\s*(?:[-*•]\s*)?(?:\d+[\d/.,]*\s*(?:cup|cups|tbsp|tsp|tablespoon|teaspoon|oz|ounce|lb|pound|gram|g|kg|clove|cloves|can|cans|pinch|slice|slices|bunch)\b|\d+\s+)/i
  const stepIndicators = /^\s*(?:step\s*\d+|\d+[.)]|\b(?:heat|stir|cook|bake|whisk|simmer|roast|fry|combine|mix|chop|dice|pour|serve|season|place|drain|preheat)\b)/i

  for (const raw of lines) {
    const cleaned = cleanLine(raw)
    if (!cleaned) continue

    // Detect section headers like "Sauce:", "Filling:", "## Sauce", "For the Sauce:", "**Sauce**:"
    if (
      /^[a-zA-Z\s]{2,30}:$/.test(cleaned) ||
      /^##\s+[a-zA-Z\s]{2,30}$/.test(cleaned) ||
      /^(?:For the\s+)?[a-zA-Z\s]{2,30}(?:\s*:|\s*[-–—]\s*)$/i.test(cleaned) ||
      /^\*\*[^*]{2,30}\*\*:?$/.test(cleaned)
    ) {
      const label = cleaned.replace(/[:#*]/g, '').replace(/^For the\s+/i, '').replace(/[-–—]$/, '').trim()
      stepTexts.push(`## ${label}`)
      continue
    }

    if (ingredientIndicators.test(cleaned)) {
      ingredientLines.push(cleaned.replace(/^[-*•]\s*/, ''))
    } else if (stepIndicators.test(cleaned)) {
      stepTexts.push(cleaned.replace(/^\d+[.)]\s*/, ''))
    } else if (!title && cleaned.length > 3 && cleaned.length < 60 && !/follow|tiktok|instagram|recipe|subscribe/i.test(cleaned)) {
      title = cleaned
    }
  }

  return {
    title,
    servings: null,
    cookTimeMinutes: null,
    prepTimeMinutes: null,
    ingredientLines,
    stepTexts,
    notes: null,
  }
}

/**
 * POST /api/import/ocr — Cookbook page vision OCR via Workers AI vision model.
 * Invariants (PRD-EXPANSION §3.6):
 * 1. Prompts contain zero household data.
 * 2. Models have no tools or system access.
 * 3. Model output is strictly an uncommitted draft rendered on the confirmation screen.
 */
export async function previewOcr(db: D1Database, ai: Ai | undefined, body: Record<string, unknown>): Promise<Response> {
  let imageBase64 = typeof body.image === 'string' ? body.image : (typeof body.imageBase64 === 'string' ? body.imageBase64 : '')
  if (!imageBase64) {
    return Response.json({ error: 'No image data provided for OCR.', reason: 'invalid_image' }, { status: 400 })
  }

  // Strip data URL prefix if present
  if (imageBase64.includes(',')) {
    imageBase64 = imageBase64.slice(imageBase64.indexOf(',') + 1)
  }

  // Reject oversized payloads (>4 MB decoded, ~5.4 MB base64) before allocating
  // an array of numbers for Workers AI vision input.
  const MAX_OCR_BYTES = 4 * 1024 * 1024
  if (imageBase64.length > Math.ceil((MAX_OCR_BYTES * 4) / 3) + 64) {
    return Response.json(
      { error: 'Image is too large for OCR (max 4 MB). Try a compressed photo.', reason: 'invalid_image' },
      { status: 413 },
    )
  }

  let bytes: Uint8Array
  try {
    const binary = atob(imageBase64)
    if (binary.length > MAX_OCR_BYTES) {
      return Response.json(
        { error: 'Image is too large for OCR (max 4 MB). Try a compressed photo.', reason: 'invalid_image' },
        { status: 413 },
      )
    }
    bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i)
    }
  } catch {
    return Response.json({ error: 'Invalid base64 image data.', reason: 'invalid_image' }, { status: 400 })
  }

  if (!ai) {
    return Response.json({ error: 'Workers AI vision service is currently unavailable.', reason: 'ai_unavailable' }, { status: 503 })
  }

  let aiResult: { response?: string }
  try {
    aiResult = (await ai.run('@cf/meta/llama-3.2-11b-vision-instruct', {
      prompt: OCR_RECIPE_PROMPT,
      image: Array.from(bytes),
      max_tokens: 2048,
    })) as { response?: string }
  } catch {
    return Response.json(
      { error: 'OCR extraction failed. Try a clearer photo or enter the recipe manually.', reason: 'ocr_failed' },
      { status: 502 },
    )
  }

  const parsed = extractJsonFromText(aiResult.response ?? '')
  if (!parsed) {
    return Response.json(
      { error: 'Could not extract structured recipe text from that photo. Try a clearer or closer shot.', reason: 'ocr_failed' },
      { status: 422 },
    )
  }

  const ingredientLines = Array.isArray(parsed.ingredientLines)
    ? parsed.ingredientLines.filter((l): l is string => typeof l === 'string' && l.trim().length > 0)
    : []
  const stepTexts = Array.isArray(parsed.stepTexts)
    ? parsed.stepTexts.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : []

  if (ingredientLines.length === 0 && stepTexts.length === 0) {
    return Response.json(
      { error: 'No ingredients or steps could be read from that photo. Try a clearer shot or enter it manually.', reason: 'ocr_failed' },
      { status: 422 },
    )
  }

  const draft: ScrapedDraft = {
    title: typeof parsed.title === 'string' && parsed.title.trim().length > 0 ? parsed.title.trim() : null,
    sourceUrl: null,
    servings: typeof parsed.servings === 'number' && Number.isFinite(parsed.servings) ? parsed.servings : null,
    cookTimeMinutes: typeof parsed.cookTimeMinutes === 'number' && Number.isFinite(parsed.cookTimeMinutes) ? parsed.cookTimeMinutes : null,
    prepTimeMinutes: typeof parsed.prepTimeMinutes === 'number' && Number.isFinite(parsed.prepTimeMinutes) ? parsed.prepTimeMinutes : null,
    ingredientLines,
    stepTexts,
    imageUrl: null,
    notes: typeof parsed.notes === 'string' && parsed.notes.trim().length > 0 ? parsed.notes.trim() : null,
  }

  const { master, allergensById, textRules } = await loadMaster(db)
  return Response.json(buildPreview(draft, master, allergensById, 'manual', textRules))
}

/**
 * POST /api/import/extract-text — Social media caption/transcript extraction via Workers AI LLM.
 * Falls back to heuristic extraction if AI is unavailable.
 */
const MAX_SOCIAL_TEXT_CHARS = 16_000

export async function previewSocialText(db: D1Database, ai: Ai | undefined, body: Record<string, unknown>): Promise<Response> {
  const text = typeof body.text === 'string' ? body.text.trim() : ''
  if (!text) {
    return Response.json({ error: 'Paste a caption or transcript first.', reason: 'empty_text' }, { status: 400 })
  }
  if (text.length > MAX_SOCIAL_TEXT_CHARS) {
    return Response.json(
      { error: `Text is too long (max ${MAX_SOCIAL_TEXT_CHARS.toLocaleString()} characters). Trim extra commentary and try again.`, reason: 'too_large' },
      { status: 413 },
    )
  }

  let parsed: Record<string, unknown> | null = null

  if (ai) {
    try {
      const aiResult = (await ai.run('@cf/meta/llama-3.1-8b-instruct-fp8', {
        prompt: `${SOCIAL_RECIPE_PROMPT}\n\nSocial Caption / Transcript:\n${text}`,
        max_tokens: 2048,
      })) as { response?: string }
      parsed = extractJsonFromText(aiResult.response ?? '')
    } catch {
      // Gracefully fall through to heuristic parser
    }
  }

  if (!parsed) {
    parsed = heuristicExtractSocialRecipe(text)
  }

  const ingredientLines = Array.isArray(parsed.ingredientLines)
    ? parsed.ingredientLines.filter((l): l is string => typeof l === 'string' && l.trim().length > 0)
    : []
  const stepTexts = Array.isArray(parsed.stepTexts)
    ? parsed.stepTexts.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : []

  if (ingredientLines.length === 0 && stepTexts.length === 0) {
    return Response.json(
      { error: 'Could not extract ingredients or directions from that text. Try pasting lines directly.', reason: 'no_recipe_found' },
      { status: 422 },
    )
  }

  const draft: ScrapedDraft = {
    title: typeof parsed.title === 'string' && parsed.title.trim().length > 0 ? parsed.title.trim() : null,
    sourceUrl: typeof body.sourceUrl === 'string' ? sanitizeHttpUrl(body.sourceUrl) : null,
    servings: typeof parsed.servings === 'number' && Number.isFinite(parsed.servings) ? parsed.servings : null,
    cookTimeMinutes: typeof parsed.cookTimeMinutes === 'number' && Number.isFinite(parsed.cookTimeMinutes) ? parsed.cookTimeMinutes : null,
    prepTimeMinutes: typeof parsed.prepTimeMinutes === 'number' && Number.isFinite(parsed.prepTimeMinutes) ? parsed.prepTimeMinutes : null,
    ingredientLines,
    stepTexts,
    imageUrl: null,
    notes: typeof parsed.notes === 'string' && parsed.notes.trim().length > 0 ? parsed.notes.trim() : null,
  }

  const { master, allergensById, textRules } = await loadMaster(db)
  return Response.json(buildPreview(draft, master, allergensById, 'manual', textRules))
}

/**
 * Canned sample preview returned in `DEMO_MODE` for URL, OCR, and social-text
 * imports so portfolio visitors can experience the full parse-and-confirm UX
 * (ingredient matching, multi-part section badges, allergen warnings) with
 * zero Workers AI spend and zero external server-side fetches.
 */
export async function demoImportPreview(
  db: D1Database,
  source: 'url' | 'ocr' | 'social',
): Promise<Response> {
  const drafts: Record<'url' | 'ocr' | 'social', ScrapedDraft> = {
    url: {
      title: 'Honey-Garlic Glazed Salmon Bowls',
      sourceUrl: 'https://example.com/recipes/honey-garlic-salmon-bowls',
      servings: 2,
      cookTimeMinutes: 25,
      prepTimeMinutes: 10,
      ingredientLines: [
        '1 lb salmon fillets',
        '3 cloves garlic, minced',
        '2 tbsp soy sauce',
        '2 tbsp honey',
        '1 tbsp rice vinegar',
        '1 cup jasmine rice',
        '2 green onions, thinly sliced',
        '1 tbsp toasted sesame oil',
      ],
      stepTexts: [
        '## Glaze',
        'Whisk 2 tbsp soy sauce, 2 tbsp honey, 1 tbsp rice vinegar, and 3 minced garlic cloves in a small bowl.',
        '## Salmon & Rice',
        'Rinse 1 cup jasmine rice and simmer covered for 15 minutes until tender.',
        'Pat salmon dry, sear skin-side down in toasted sesame oil for 4 minutes, flip, pour in glaze, and simmer 3 minutes until glossy.',
        'Serve glazed salmon over warm jasmine rice topped with sliced green onions.',
      ],
      imageUrl: null,
      notes: 'Sample imported draft shown in Live Demo mode (external scraping is disabled in the public sandbox).',
    },
    ocr: {
      title: 'Weeknight Crispy Smashed Potatoes',
      sourceUrl: null,
      servings: 4,
      cookTimeMinutes: 40,
      prepTimeMinutes: 10,
      ingredientLines: [
        '1.5 lb Yukon gold potatoes',
        '3 tbsp extra virgin olive oil',
        '1 tsp kosher salt',
        '1/2 tsp black pepper',
        '2 cloves garlic, finely grated',
        '2 tbsp fresh parsley, chopped',
      ],
      stepTexts: [
        'Boil potatoes in salted water for 15 minutes until fork-tender, then drain and steam dry for 3 minutes.',
        'Heat oven to 425°F. Smash each potato flat on a greased sheet pan, brush with olive oil, salt, and pepper, and roast for 22 minutes until deeply golden and crisp.',
        'Toss warm potatoes with grated garlic and chopped parsley before serving.',
      ],
      imageUrl: null,
      notes: 'Sample cookbook OCR draft shown in Live Demo mode (Workers AI vision calls are mocked in the public sandbox).',
    },
    social: {
      title: '15-Minute Chili Crisp Peanut-Free Noodles',
      sourceUrl: null,
      servings: 2,
      cookTimeMinutes: 15,
      prepTimeMinutes: 5,
      ingredientLines: [
        '8 oz udon noodles',
        '2 tbsp soy sauce',
        '1 tbsp black vinegar',
        '1 tbsp chili crisp',
        '1 tsp toasted sesame oil',
        '3 green onions, sliced',
        '2 cloves garlic, minced',
      ],
      stepTexts: [
        '## Sauce',
        'Combine soy sauce, black vinegar, chili crisp, toasted sesame oil, and minced garlic in a serving bowl.',
        '## Noodles',
        'Boil udon noodles for 3 minutes until chewy, reserving 1/4 cup cooking water.',
        'Toss hot noodles into the sauce with a splash of cooking water and finish with sliced green onions.',
      ],
      imageUrl: null,
      notes: 'Sample social caption extraction shown in Live Demo mode (Workers AI LLM calls are mocked in the public sandbox).',
    },
  }

  const { master, allergensById, textRules } = await loadMaster(db)
  return Response.json(buildPreview(drafts[source], master, allergensById, source === 'url' ? 'web' : 'manual', textRules))
}
