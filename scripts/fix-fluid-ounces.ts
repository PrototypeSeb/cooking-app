/**
 * Reviewed fluid-ounce reconciliation script (Expansion §3.2.4 & §5.2).
 *
 * Background:
 * `workers/api/src/shared/units.ts` originally mapped every "oz" / "ounce"
 * token to `'oz'` (mass). Across all 55 mass rows in D1 (27 `lb` + 28 `oz`),
 * all 28 `oz` rows were reviewed by hand in Phase E3:
 *   - 27 rows are solid ingredients measured by weight (meats, cheeses,
 *     tofu, noodles, mushrooms, vegetables, dried chiles).
 *   - 1 row is a liquid measured by volume:
 *       `gazpacho` — `48 oz` `Tomato Juice` -> `unit = 'fl_oz'`
 *
 * Matching is keyed by `(recipe.slug, ingredientName, amount)` rather than
 * hardcoded primary keys so local/remote D1 drift never targets the wrong row.
 *
 * Modes:
 *   node scripts/fix-fluid-ounces.ts [--dry-run] [--local|--remote]
 *   node scripts/fix-fluid-ounces.ts --apply [--local|--remote] [--i-have-a-backup]
 *   node scripts/fix-fluid-ounces.ts --revert --apply [--local|--remote] [--i-have-a-backup]
 */

import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const CONFIG = ['--config', 'workers/api/wrangler.jsonc']

export interface FluidOunceTarget {
  recipeSlug: string
  ingredientName: string
  amount: number
}

/**
 * Hand-reviewed fluid-ounce rows from the 28 `oz` rows in D1 (§3.2.4).
 */
export const REVIEWED_FLUID_OUNCE_ROWS: readonly FluidOunceTarget[] = [
  {
    recipeSlug: 'gazpacho',
    ingredientName: 'Tomato Juice',
    amount: 48,
  },
]

interface D1OzRow {
  id: number
  slug: string
  title: string
  amount: number | null
  unit: string
  prep_note: string | null
  ingredient: string
}

function q(arg: string): string {
  return `"${arg.replace(/"/g, '\\"')}"`
}

function run(args: string[], opts: { stdio?: 'inherit' } = {}): string {
  return execFileSync('npx', args.map(q), { encoding: 'utf8', shell: true, ...opts })
}

function d1Json(targetFlag: string, sql: string): D1OzRow[] {
  const singleLineSql = sql.replace(/\s+/g, ' ').trim()
  const raw = run([
    'wrangler',
    'd1',
    'execute',
    'cooking-app-db',
    targetFlag,
    ...CONFIG,
    '--command',
    singleLineSql,
    '--json',
  ])
  const parsed = JSON.parse(raw)
  return parsed[0]?.results ?? []
}

function matchesReviewedTarget(row: D1OzRow, target: FluidOunceTarget): boolean {
  return (
    row.slug === target.recipeSlug &&
    row.ingredient.toLowerCase() === target.ingredientName.toLowerCase() &&
    row.amount === target.amount
  )
}

async function main() {
  const args = process.argv.slice(2)
  const apply = args.includes('--apply')
  const revert = args.includes('--revert')
  const remote = args.includes('--remote')
  const hasBackupFlag = args.includes('--i-have-a-backup')
  const targetFlag = remote ? '--remote' : '--local'

  if (apply && remote && !hasBackupFlag) {
    console.error('Refusing --apply --remote without --i-have-a-backup.')
    process.exit(1)
  }

  const rows = d1Json(
    targetFlag,
    `SELECT ri.id, r.slug, r.title, ri.amount, ri.unit, ri.prep_note,
            COALESCE(i.name, ri.display_text) AS ingredient
       FROM recipe_ingredients ri
       JOIN recipes r ON r.id = ri.recipe_id
       LEFT JOIN ingredients i ON i.id = ri.ingredient_id
      WHERE ri.unit IN ('oz', 'fl_oz')
      ORDER BY ingredient, r.slug;`,
  )

  const fromUnit = revert ? 'fl_oz' : 'oz'
  const toUnit = revert ? 'oz' : 'fl_oz'

  const toUpdate = rows.filter(
    (r) =>
      r.unit === fromUnit &&
      REVIEWED_FLUID_OUNCE_ROWS.some((target) => matchesReviewedTarget(r, target)),
  )
  const alreadyUpdated = rows.filter(
    (r) =>
      r.unit === toUnit &&
      REVIEWED_FLUID_OUNCE_ROWS.some((target) => matchesReviewedTarget(r, target)),
  )

  console.log(`Target: ${targetFlag} | Mode: ${apply ? 'APPLY' : 'DRY-RUN'}${revert ? ' (REVERT)' : ''}`)
  console.log(`Total oz/fl_oz rows inspected: ${rows.length}`)
  console.log(`Rows to update (${fromUnit} -> ${toUnit}): ${toUpdate.length}`)
  console.log(`Rows already at ${toUnit}: ${alreadyUpdated.length}`)

  for (const r of toUpdate) {
    console.log(`  [UPDATE] id=${r.id} (${r.slug}) ${r.amount} ${r.unit} -> ${toUnit} "${r.ingredient}"`)
  }
  for (const r of alreadyUpdated) {
    console.log(`  [SKIP - ALREADY ${toUnit}] id=${r.id} (${r.slug}) ${r.amount} ${r.unit} "${r.ingredient}"`)
  }

  const sqlStatements = toUpdate.map(
    (r) => `UPDATE recipe_ingredients SET unit = '${toUnit}' WHERE id = ${r.id} AND unit = '${fromUnit}';`,
  )

  const outDir = tmpdir()
  const sqlPath = path.join(outDir, 'fix-fluid-ounces.sql')
  const reportPath = path.join(outDir, 'fix-fluid-ounces-report.json')

  await writeFile(sqlPath, sqlStatements.join('\n') + '\n', 'utf8')
  await writeFile(
    reportPath,
    JSON.stringify(
      {
        timestamp: new Date().toISOString(),
        target: targetFlag,
        apply,
        revert,
        inspectedCount: rows.length,
        updatedRows: toUpdate.map((r) => ({
          id: r.id,
          slug: r.slug,
          title: r.title,
          ingredient: r.ingredient,
          amount: r.amount,
          beforeUnit: r.unit,
          afterUnit: toUnit,
        })),
        alreadyUpdatedRows: alreadyUpdated,
      },
      null,
      2,
    ),
    'utf8',
  )

  if (apply && sqlStatements.length > 0) {
    run(['wrangler', 'd1', 'execute', 'cooking-app-db', targetFlag, ...CONFIG, '--file', sqlPath], {
      stdio: 'inherit',
    })
    console.log(`Applied ${sqlStatements.length} update(s) cleanly.`)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
