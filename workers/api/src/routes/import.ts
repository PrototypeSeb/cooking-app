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
 *                             with HTMLRewriter, normalise to a draft.
 *   2. `import/match.ts`    — fuzzy-match each ingredient line against the
 *                             389-row master using names and aliases.
 *   3. `import/steps.ts`    — populate §6.12b/D-21's four timeline fields
 *                             from what the step text actually states.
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
import { ImportFetchError, extractJsonLdBlocks, fetchRecipeHtml, findRecipeNode, toDraft, type ScrapedDraft } from '../import/scrape'
import { matchIngredientLines, type MasterIngredient, type MatchedLine } from '../import/match'
import { needsTimelineEnrichment, parseSteps, type ParsedStep } from '../import/steps'
import { containsPeanuts, detectAllergens } from '../import/allergens'

interface MasterRow {
  id: number
  name: string
  aliases: string | null
  contains_allergens: string | null
}

function parseJsonArray(text: string | null): string[] {
  if (!text) return []
  try {
    const parsed = JSON.parse(text)
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

async function loadMaster(db: D1Database): Promise<{ master: MasterIngredient[]; allergensById: Map<number, string[]> }> {
  const res = await db.prepare(`SELECT id, name, aliases, contains_allergens FROM ingredients;`).all<MasterRow>()
  const master: MasterIngredient[] = []
  const allergensById = new Map<number, string[]>()
  for (const row of res.results) {
    master.push({ id: row.id, name: row.name, aliases: parseJsonArray(row.aliases) })
    allergensById.set(row.id, parseJsonArray(row.contains_allergens))
  }
  return { master, allergensById }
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
): ImportPreview {
  const matched = matchIngredientLines(draft.ingredientLines, master)
  const steps = parseSteps(draft.stepTexts)

  const lines: PreviewLine[] = matched.map((line) => ({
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

  const node = findRecipeNode(await extractJsonLdBlocks(html))
  if (node === null) {
    // R4's mitigation, and §6.8's stated fallback: a site without JSON-LD is
    // an expected outcome, not a failure. The client offers paste-text from
    // here, so this must stay a clean, specific answer rather than an error.
    return Response.json(
      { error: "That page doesn't publish its recipe in a readable format. Paste the text instead and we'll parse that.", reason: 'no_recipe_found' },
      { status: 422 },
    )
  }

  const draft = toDraft(node)
  if (draft.sourceUrl === null) draft.sourceUrl = url

  const { master, allergensById } = await loadMaster(db)
  return Response.json(buildPreview(draft, master, allergensById, 'web'))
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
    sourceUrl: typeof body.sourceUrl === 'string' ? body.sourceUrl : null,
    servings: typeof body.servings === 'number' ? body.servings : null,
    cookTimeMinutes: typeof body.cookTimeMinutes === 'number' ? body.cookTimeMinutes : null,
    prepTimeMinutes: typeof body.prepTimeMinutes === 'number' ? body.prepTimeMinutes : null,
    ingredientLines,
    stepTexts,
    imageUrl: null,
    notes: typeof body.notes === 'string' ? body.notes : null,
  }

  const { master, allergensById } = await loadMaster(db)
  return Response.json(buildPreview(draft, master, allergensById, 'manual'))
}
