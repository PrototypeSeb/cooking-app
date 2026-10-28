/**
 * scripts/source-nutrition.ts — PRD-EXPANSION §3.4 & §5 Nutrition sourcing pipeline.
 *
 * Curation pipeline for ingredient nutrition and unit weights.
 *
 * Zero runtime third-party calls: USDA FoodData Central (FDC) is accessed
 * solely via this CLI pipeline.
 *
 * Three subcommands:
 *   node scripts/source-nutrition.ts fetch [--all] [--local|--remote]
 *     — query D1 for ingredients missing nutrition, search USDA FDC,
 *       and save candidates to data/nutrition/candidates.json.
 *   node scripts/source-nutrition.ts review
 *     — generate data/nutrition/review.html with amber flags for cooked/prepared
 *       descriptions and portion/macro inspection.
 *   node scripts/source-nutrition.ts apply [--dry-run] [--local|--remote]
 *     — read data/nutrition/approved.json and write idempotent SQL updates to D1.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { pathToFileURL } from 'node:url'

const execFileAsync = promisify(execFile)

export const OUT_DIR = path.join('data', 'nutrition')
export const CANDIDATES_JSON = path.join(OUT_DIR, 'candidates.json')
export const APPROVED_JSON = path.join(OUT_DIR, 'approved.json')
export const REVIEW_HTML = path.join(OUT_DIR, 'review.html')

const WRANGLER_BIN = path.join('node_modules', 'wrangler', 'bin', 'wrangler.js')
const WRANGLER_CONFIG = path.join('workers', 'api', 'wrangler.jsonc')

export async function runWrangler(args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('node', [WRANGLER_BIN, ...args], { maxBuffer: 1024 * 1024 * 64 })
  return stdout
}

// ── Pure helper functions (tested in scripts/source-nutrition.test.ts) ──

/**
 * Normalizes an ingredient name into a search query suitable for USDA FDC.
 * Strips parentheticals like `(Cloves)`, `(Fresh)`, slashes, and extra punctuation.
 */
export function cleanSearchQuery(name: string): string {
  let s = name
    // Strip parenthetical text, e.g. "Garlic (Cloves)" -> "Garlic"
    .replace(/\([^)]*\)/g, ' ')
    // Replace slashes with space, e.g. "Flank/Strip Steak" -> "Flank Strip Steak"
    .replace(/[/\\_-]/g, ' ')
    // Normalize diacritics
    .normalize('NFKD')
    .replace(/[^\w\s]/g, '')
    .trim()
    .toLowerCase()

  // Collapse consecutive whitespace
  s = s.replace(/\s+/g, ' ')

  // Specific high-precision domain rewrites
  if (s === 'flank strip steak') return 'beef flank steak'
  if (s === 'mexican chorizo' || s === 'mexican chorizo ground') return 'chorizo pork'
  if (s === 'block cream cheese') return 'cream cheese'
  if (s === 'tortillas small' || s === 'tortillas small flour') return 'flour tortilla'
  if (s === 'turkey breast raw' || s === 'turkey breast') return 'turkey breast'
  if (s === 'cornmeal' || s === 'cornmeal fine yellow') return 'yellow cornmeal'
  if (s === 'alcaparrado' || s === 'alcaparrado pimiento stuffed olives') return 'stuffed green olives'
  if (s === 'dominican salami') return 'salami'
  if (s === 'queso de freir') return 'queso blanco'
  if (s === 'yuca' || s === 'yuca cassava') return 'cassava yuca'
  if (s === 'plantains' || s === 'plantains green') return 'green plantain'
  if (s === 'bitter orange' || s === 'bitter orange naranja agria') return 'sour orange juice'

  return s
}

const PREPARED_WORDS_REGEX = /\b(cooked|boiled|prepared|steamed|fried|roasted|baked|braised|simmered|canned|stewed)\b/i

/**
 * D-36: Flag any FDC description containing "cooked", "boiled", or "prepared"
 * in amber. Raw / as-purchased entries are preferred by default.
 */
export function isPreparedDescription(description: string): boolean {
  return PREPARED_WORDS_REGEX.test(description)
}

export interface FdcNutrient {
  nutrientId?: number
  nutrientNumber?: string
  nutrientName?: string
  unitName?: string
  value: number
}

export interface ExtractedMacros {
  kcal: number | null
  protein: number | null
  carbs: number | null
  fat: number | null
  fiber: number | null
}

/**
 * Extracts standard per-100g macros (kcal, protein, carbs, fat, fiber)
 * from USDA nutrient arrays.
 */
export function extractMacros(nutrients: FdcNutrient[]): ExtractedMacros {
  let kcal: number | null = null
  let protein: number | null = null
  let carbs: number | null = null
  let fat: number | null = null
  let fiber: number | null = null

  for (const n of nutrients) {
    const val = typeof n.value === 'number' && !isNaN(n.value) ? Math.round(n.value * 10) / 10 : null
    const num = String(n.nutrientNumber ?? '')
    const name = String(n.nutrientName ?? '').toLowerCase()
    const unit = String(n.unitName ?? '').toUpperCase()

    // Energy (KCAL) - nutrientNumber 208, or name Energy with unit KCAL
    if ((num === '208' || (name.includes('energy') && unit === 'KCAL')) && kcal === null && val !== null) {
      kcal = Math.round(n.value)
    }
    // Protein - nutrientNumber 203
    else if (num === '203' || name === 'protein') {
      if (protein === null && val !== null) protein = val
    }
    // Total lipid (fat) - nutrientNumber 204
    else if (num === '204' || name.includes('total lipid')) {
      if (fat === null && val !== null) fat = val
    }
    // Carbohydrate, by difference - nutrientNumber 205
    else if (num === '205' || name.includes('carbohydrate')) {
      if (carbs === null && val !== null) carbs = val
    }
    // Fiber, total dietary - nutrientNumber 291
    else if (num === '291' || name.includes('fiber')) {
      if (fiber === null && val !== null) fiber = val
    }
  }

  return { kcal, protein, carbs, fat, fiber }
}

export interface FdcPortion {
  id?: number
  amount?: number
  modifier?: string
  measureUnit?: { name?: string; abbreviation?: string }
  portionDescription?: string
  gramWeight: number
}

export interface ExtractedUnitWeight {
  unit: string
  gramsPerUnit: number
}

/**
 * Normalizes USDA portion descriptions into canonical recipe units (clove, cup, tbsp, tsp, each, etc.)
 */
export function extractUnitWeights(portions: FdcPortion[]): ExtractedUnitWeight[] {
  const result: ExtractedUnitWeight[] = []
  const seenUnits = new Set<string>()

  for (const p of portions) {
    if (!p.gramWeight || p.gramWeight <= 0) continue
    const amt = p.amount && p.amount > 0 ? p.amount : 1
    const text = `${p.modifier ?? ''} ${p.measureUnit?.name ?? ''} ${p.portionDescription ?? ''}`.toLowerCase()

    let canonicalUnit: string | null = null
    if (/\bcloves?\b/.test(text)) canonicalUnit = 'clove'
    else if (/\bcups?\b/.test(text)) canonicalUnit = 'cup'
    else if (/\btbsps?\b|\btablespoons?\b/.test(text)) canonicalUnit = 'tbsp'
    else if (/\btsps?\b|\bteaspoons?\b/.test(text)) canonicalUnit = 'tsp'
    else if (/\bslices?\b/.test(text)) canonicalUnit = 'slice'
    else if (/\blea(f|ves)\b/.test(text)) canonicalUnit = 'leaf'
    else if (/\bstalks?\b/.test(text)) canonicalUnit = 'stalk'
    else if (/\bsprigs?\b/.test(text)) canonicalUnit = 'sprig'
    else if (/\bears?\b/.test(text)) canonicalUnit = 'ear'
    else if (/\bcans?\b/.test(text)) canonicalUnit = 'can'
    else if (/\bpackages?\b|\bpkgs?\b/.test(text)) canonicalUnit = 'package'
    else if (/\bbags?\b/.test(text)) canonicalUnit = 'bag'
    else if (/\bscoops?\b/.test(text)) canonicalUnit = 'scoop'
    else if (/\b(medium|large|small|fruit|item|whole|each)\b/.test(text)) canonicalUnit = 'each'

    if (canonicalUnit && !seenUnits.has(canonicalUnit)) {
      seenUnits.add(canonicalUnit)
      const gramsPerUnit = Math.round((p.gramWeight / amt) * 10) / 10
      result.push({ unit: canonicalUnit, gramsPerUnit })
    }
  }

  return result
}

export interface ApprovedUnitWeight {
  unit: string
  gramsPerUnit: number
  source?: string
}

export interface ApprovedIngredient {
  id?: number
  name: string
  kcalPer100g: number | null
  proteinGPer100g: number | null
  carbsGPer100g: number | null
  fatGPer100g: number | null
  fiberGPer100g: number | null
  source: 'usda_fdc' | 'label' | 'manual'
  fdcId: number | null
  unitWeights: ApprovedUnitWeight[]
}

export interface DbIngredient {
  id: number
  name: string
}

function sqlLiteral(val: string | number | null): string {
  if (val === null || val === undefined) return 'NULL'
  if (typeof val === 'number') return String(val)
  return `'${String(val).replace(/'/g, "''")}'`
}

/**
 * Builds idempotent D1 SQL statements to apply approved nutrition & unit weights.
 * Resolves each approved record's target ID against live database rows by name (or uses id).
 */
export function buildApplySql(approved: ApprovedIngredient[], dbIngredients: DbIngredient[]): string[] {
  const nameToId = new Map(dbIngredients.map((d) => [d.name.toLowerCase().trim(), d.id]))
  const statements: string[] = []

  for (const item of approved) {
    let targetId = item.id
    if (!targetId) {
      targetId = nameToId.get(item.name.toLowerCase().trim())
    }
    if (!targetId) continue

    statements.push(
      `UPDATE ingredients SET ` +
        `kcal_per_100g = ${sqlLiteral(item.kcalPer100g)}, ` +
        `protein_g_per_100g = ${sqlLiteral(item.proteinGPer100g)}, ` +
        `carbs_g_per_100g = ${sqlLiteral(item.carbsGPer100g)}, ` +
        `fat_g_per_100g = ${sqlLiteral(item.fatGPer100g)}, ` +
        `fiber_g_per_100g = ${sqlLiteral(item.fiberGPer100g)}, ` +
        `nutrition_source = ${sqlLiteral(item.source)}, ` +
        `nutrition_fdc_id = ${sqlLiteral(item.fdcId)}, ` +
        `nutrition_updated_at = datetime('now') ` +
        `WHERE id = ${targetId};`,
    )

    for (const uw of item.unitWeights ?? []) {
      statements.push(
        `INSERT INTO ingredient_unit_weights (ingredient_id, unit, grams_per_unit, source, updated_at) ` +
          `VALUES (${targetId}, ${sqlLiteral(uw.unit)}, ${uw.gramsPerUnit}, ${sqlLiteral(uw.source ?? item.source)}, datetime('now')) ` +
          `ON CONFLICT(ingredient_id, unit) DO UPDATE SET ` +
          `grams_per_unit = excluded.grams_per_unit, ` +
          `source = excluded.source, ` +
          `updated_at = excluded.updated_at;`,
      )
    }
  }

  return statements
}

// ── Candidates & Review Generation ──────────────────────────────────────

export interface CandidateItem {
  fdcId: number
  description: string
  dataType: string
  isPrepared: boolean
  macros: ExtractedMacros
  portions: ExtractedUnitWeight[]
}

export interface IngredientCandidates {
  ingredientId: number
  ingredientName: string
  query: string
  candidates: CandidateItem[]
}

export function generateReviewHtml(
  candidatesList: IngredientCandidates[],
  approvedMap: Map<string, ApprovedIngredient>,
): string {
  const itemsJson = JSON.stringify(candidatesList)
  const approvedJson = JSON.stringify(Array.from(approvedMap.values()), null, 2)

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Nutrition Curation Review</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #fafafa; color: #171717; margin: 0; padding: 24px; }
    h1 { font-size: 20px; font-weight: 600; margin-bottom: 8px; }
    p.sub { font-size: 14px; color: #737373; margin-top: 0; margin-bottom: 24px; }
    .toolbar { position: sticky; top: 0; background: #fafafa; padding: 12px 0; border-bottom: 1px solid #e5e5e5; display: flex; gap: 16px; align-items: center; z-index: 10; }
    button { background: #047857; color: white; border: none; padding: 8px 16px; font-size: 14px; font-weight: 500; border-radius: 6px; cursor: pointer; }
    button:hover { background: #065f46; }
    .card { background: white; border: 1px solid #e5e5e5; border-radius: 8px; padding: 16px; margin-bottom: 16px; }
    .title { font-size: 16px; font-weight: 600; margin-bottom: 12px; display: flex; justify-content: space-between; }
    .amber { background: #fef3c7; color: #92400e; padding: 2px 8px; border-radius: 4px; font-size: 12px; font-weight: 500; display: inline-block; }
    .candidate { border: 1px solid #f0f0f0; border-radius: 6px; padding: 12px; margin-top: 8px; }
    .candidate.selected { border-color: #047857; background: #f0fdf4; }
    table { width: 100%; font-size: 13px; border-collapse: collapse; margin-top: 8px; }
    th, td { text-align: left; padding: 4px 8px; border-bottom: 1px solid #f5f5f5; }
    th { color: #737373; font-weight: 500; }
    .unit-tag { display: inline-block; background: #e5e5e5; padding: 2px 6px; border-radius: 4px; font-size: 12px; margin-right: 4px; }
  </style>
</head>
<body>
  <h1>Nutrition Curation Review (${candidatesList.length} ingredients)</h1>
  <p class="sub">Review FDC candidates for each ingredient. Amber badges indicate cooked/prepared foods (PRD D-36 prefer raw/as-purchased).</p>
  <div class="toolbar">
    <button id="exportBtn">Export approved.json</button>
    <span id="statusMsg" style="font-size: 14px; color: #047857;"></span>
  </div>

  <div id="content"></div>

  <script>
    const candidates = ${itemsJson};
    const approvedInitial = ${approvedJson};
    const container = document.getElementById('content');

    candidates.forEach(ing => {
      const card = document.createElement('div');
      card.className = 'card';
      let html = '<div class="title"><span>' + ing.ingredientName + ' (ID ' + ing.ingredientId + ')</span><span style="color:#737373;font-size:13px">Query: ' + ing.query + '</span></div>';

      if (!ing.candidates || ing.candidates.length === 0) {
        html += '<p style="color:#dc2626;font-size:13px">No USDA candidates found.</p>';
      } else {
        ing.candidates.forEach((c, idx) => {
          const amber = c.isPrepared ? '<span class="amber">⚠️ Cooked / Prepared</span>' : '';
          html += '<div class="candidate ' + (idx === 0 ? 'selected' : '') + '">';
          html += '<div style="font-weight:500;font-size:14px;display:flex;justify-content:space-between"><span>USDA #' + c.fdcId + ' — ' + c.description + ' (' + c.dataType + ')</span>' + amber + '</div>';
          html += '<table><tr><th>Calories</th><th>Protein</th><th>Carbs</th><th>Fat</th><th>Fiber</th></tr>';
          html += '<tr><td>' + (c.macros.kcal ?? '—') + ' kcal</td><td>' + (c.macros.protein ?? '—') + ' g</td><td>' + (c.macros.carbs ?? '—') + ' g</td><td>' + (c.macros.fat ?? '—') + ' g</td><td>' + (c.macros.fiber ?? '—') + ' g</td></tr></table>';
          if (c.portions && c.portions.length > 0) {
            html += '<div style="margin-top:6px;font-size:12px;color:#525252">Portions: ' + c.portions.map(p => '<span class="unit-tag">1 ' + p.unit + ' = ' + p.gramsPerUnit + 'g</span>').join(' ') + '</div>';
          }
          html += '</div>';
        });
      }
      card.innerHTML = html;
      container.appendChild(card);
    });

    document.getElementById('exportBtn').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(approvedInitial, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'approved.json';
      a.click();
      document.getElementById('statusMsg').textContent = 'Downloaded approved.json!';
    });
  </script>
</body>
</html>`
}

// ── CLI Subcommands ─────────────────────────────────────────────────────

async function cmdFetch(): Promise<void> {
  const remote = process.argv.includes('--remote')
  const target = remote ? '--remote' : '--local'
  const all = process.argv.includes('--all')

  console.log(`Fetching ingredients missing nutrition (${target})...`)

  const sql = all
    ? `SELECT id, name FROM ingredients WHERE kcal_per_100g IS NULL ORDER BY name;`
    : `SELECT DISTINCT i.id, i.name
       FROM recipe_ingredients ri
       JOIN (
         SELECT recipe_id FROM recipe_ingredients
         GROUP BY recipe_id HAVING SUM(amount IS NULL) = 0
       ) fq ON fq.recipe_id = ri.recipe_id
       JOIN ingredients i ON i.id = ri.ingredient_id
       WHERE i.kcal_per_100g IS NULL
       ORDER BY i.name;`

  const out = await runWrangler([
    'd1',
    'execute',
    'cooking-app-db',
    target,
    '--config',
    WRANGLER_CONFIG,
    '--command',
    sql,
    '--json',
  ])

  const parsed = JSON.parse(out)
  const rows: Array<{ id: number; name: string }> = parsed[0]?.results ?? []
  console.log(`Found ${rows.length} ingredients to search.`)

  await mkdir(OUT_DIR, { recursive: true })
  const apiKey = process.env.USDA_FDC_API_KEY || 'DEMO_KEY'

  const candidatesList: IngredientCandidates[] = []

  for (const row of rows) {
    const q = cleanSearchQuery(row.name)
    console.log(`Searching FDC for: "${row.name}" -> query: "${q}"...`)

    let foods: any[] = []
    try {
      // 1. Try Foundation + SR Legacy first
      const searchUrl1 = `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${apiKey}&query=${encodeURIComponent(q)}&dataType=Foundation,SR%20Legacy&pageSize=4`
      const res1 = await fetch(searchUrl1)
      if (res1.ok) {
        const data1 = (await res1.json()) as any
        foods = data1.foods ?? []
      }

      // 2. Fallback to Branded if no results
      if (foods.length === 0) {
        const searchUrl2 = `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${apiKey}&query=${encodeURIComponent(q)}&dataType=Foundation,SR%20Legacy,Branded&pageSize=4`
        const res2 = await fetch(searchUrl2)
        if (res2.ok) {
          const data2 = (await res2.json()) as any
          foods = data2.foods ?? []
        }
      }
    } catch (err) {
      console.warn(`  Warning: Search failed for ${row.name}:`, err)
    }

    const candidateItems: CandidateItem[] = foods.map((f: any) => ({
      fdcId: f.fdcId,
      description: f.description,
      dataType: f.dataType,
      isPrepared: isPreparedDescription(f.description),
      macros: extractMacros(f.foodNutrients ?? []),
      portions: extractUnitWeights(f.foodMeasures ?? f.foodPortions ?? []),
    }))

    candidatesList.push({
      ingredientId: row.id,
      ingredientName: row.name,
      query: q,
      candidates: candidateItems,
    })
  }

  await writeFile(CANDIDATES_JSON, JSON.stringify(candidatesList, null, 2))
  console.log(`✅ Saved ${candidatesList.length} ingredient candidates to ${CANDIDATES_JSON}`)
}

async function cmdReview(): Promise<void> {
  if (!existsSync(CANDIDATES_JSON)) {
    throw new Error(`${CANDIDATES_JSON} does not exist — run \`fetch\` first.`)
  }

  const candidatesList: IngredientCandidates[] = JSON.parse(await readFile(CANDIDATES_JSON, 'utf8'))
  const approvedMap = new Map<string, ApprovedIngredient>()

  if (existsSync(APPROVED_JSON)) {
    const existingApproved: ApprovedIngredient[] = JSON.parse(await readFile(APPROVED_JSON, 'utf8'))
    for (const a of existingApproved) {
      approvedMap.set(a.name.toLowerCase().trim(), a)
    }
  }

  const html = generateReviewHtml(candidatesList, approvedMap)
  await writeFile(REVIEW_HTML, html)
  console.log(`✅ Emitted review UI to ${REVIEW_HTML}`)
}

async function cmdApply(): Promise<void> {
  const remote = process.argv.includes('--remote')
  const dryRun = process.argv.includes('--dry-run')
  const target = remote ? '--remote' : '--local'

  if (!existsSync(APPROVED_JSON)) {
    throw new Error(`${APPROVED_JSON} does not exist — provide approved nutrition data first.`)
  }

  const approved: ApprovedIngredient[] = JSON.parse(await readFile(APPROVED_JSON, 'utf8'))
  console.log(`Loaded ${approved.length} approved ingredients from ${APPROVED_JSON}`)

  // Query live DB to map names to actual IDs in target database
  const out = await runWrangler([
    'd1',
    'execute',
    'cooking-app-db',
    target,
    '--config',
    WRANGLER_CONFIG,
    '--command',
    'SELECT id, name FROM ingredients;',
    '--json',
  ])

  const parsed = JSON.parse(out)
  const dbIngredients: DbIngredient[] = parsed[0]?.results ?? []
  console.log(`Read ${dbIngredients.length} ingredients from live database (${target})`)

  const sqlStatements = buildApplySql(approved, dbIngredients)
  console.log(`Generated ${sqlStatements.length} SQL statements to apply.`)

  if (dryRun) {
    console.log(`[dry-run] Sample statements:`)
    console.log(sqlStatements.slice(0, 5).join('\n'))
    console.log(`... and ${Math.max(0, sqlStatements.length - 5)} more statements.`)
    return
  }

  // Execute in batches to avoid command line limits
  const BATCH_SIZE = 40
  for (let i = 0; i < sqlStatements.length; i += BATCH_SIZE) {
    const batch = sqlStatements.slice(i, i + BATCH_SIZE).join('\n')
    await runWrangler([
      'd1',
      'execute',
      'cooking-app-db',
      target,
      '--config',
      WRANGLER_CONFIG,
      '--command',
      batch,
    ])
    console.log(`Applied statements ${i + 1} to ${Math.min(i + BATCH_SIZE, sqlStatements.length)}...`)
  }

  console.log(`✅ Successfully applied nutrition and unit weights to ${target}!`)
}

async function main() {
  const subcmd = process.argv[2]
  if (subcmd === 'fetch') {
    await cmdFetch()
  } else if (subcmd === 'review') {
    await cmdReview()
  } else if (subcmd === 'apply') {
    await cmdApply()
  } else {
    console.error('Usage: node scripts/source-nutrition.ts <fetch|review|apply> [--dry-run] [--local|--remote] [--all]')
    process.exit(1)
  }
}

// Only execute when run directly
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('💥 source-nutrition failed:', err)
    process.exit(1)
  })
}
