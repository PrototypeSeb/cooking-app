/**
 * One-time reconciliation for the ingredient-duplication bug traced this
 * session (docs/PROGRESS.md, "Ingredient duplication fix"). Root cause:
 * `scripts/transform/recipe-ingredients.ts`'s `buildRecipeIngredientRows`
 * appends a recipe's Notion-linked ingredients that its cookbook body
 * never matched, as bare rows with no amount/unit — alongside the body's
 * own unmatched-text row for the same real ingredient, whenever
 * `matchDescriptorToIngredient` missed. That matcher was improved this
 * session (`workers/api/src/shared/units.ts`); this script re-runs the
 * *improved* matcher against data already in D1, so the 56 already-loaded
 * recipes get fixed without a full `db:load` re-run (which would also
 * touch unrelated things — image state, Phase 8 cleanup decisions, ids).
 *
 * Per recipe: for every "leftover" row (ingredient_id set, amount/unit/
 * display_text all null — the unmatched-Notion-link shape) try to match
 * it against the recipe's own unlinked text rows (ingredient_id null,
 * display_text set), using the SAME candidate-scoped algorithm
 * `buildRecipeIngredientRows` used originally — just with the better
 * matcher. A match means the unlinked row's `ingredient_id` gets set to
 * the leftover's, and the leftover row is deleted (the amount/prep-note
 * already live on the row that keeps the id). A leftover with no match
 * is left completely untouched — per the "two failure classes" finding,
 * an unresolved leftover isn't necessarily wrong, it needs a human
 * decision (see docs/PROGRESS.md), which this script explicitly refuses
 * to make for you.
 *
 * Modes:
 *   node --env-file=.env scripts/fix-ingredient-duplicates.ts
 *     Dry run (default). Writes the plan (SQL) and a JSON report to
 *     --out (default: the OS temp dir) and prints a console summary.
 *     Touches no database.
 *   ... --apply [--local|--remote]
 *     Runs the same plan through `wrangler d1 execute --file`, --local
 *     by default. Still writes the SQL/report first.
 *
 * Mirrors scripts/restore.ts's execFileSync/wrangler-shelling pattern —
 * see that file's header for why (Windows quoting, --json reads).
 */
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { matchDescriptorToIngredient, type MatchCandidate } from './transform/units.ts'

const CONFIG = ['--config', 'workers/api/wrangler.jsonc']

function q(arg: string): string {
  return `"${arg.replace(/"/g, '\\"')}"`
}

function run(args: string[], opts: { stdio?: 'inherit' } = {}): string {
  return execFileSync('npx', args.map(q), { encoding: 'utf8', shell: true, ...opts })
}

function d1Json(target: string, args: string[]): any {
  return JSON.parse(run(['wrangler', 'd1', 'execute', 'cooking-app-db', target, ...CONFIG, ...args, '--json']))
}

interface Row {
  id: number
  recipe_id: number
  ingredient_id: number | null
  ingredient_name: string | null
  display_text: string | null
  amount: number | null
  unit: string | null
  display_order: number
}

interface RecipeReport {
  recipeId: number
  slug: string
  title: string
  resolved: { unlinkedText: string; matchedTo: string }[]
  stillUnresolved: string[]
}

async function main() {
  const args = process.argv.slice(2)
  const apply = args.includes('--apply')
  const target = args.includes('--remote') ? '--remote' : '--local'
  const outDir = (args.find((a) => a.startsWith('--out='))?.split('=')[1]) ?? tmpdir()

  console.log(`Reading recipe_ingredients (${target})...`)
  const rowsResult = d1Json(target, [
    '--command',
    `SELECT ri.id, ri.recipe_id, ri.ingredient_id, i.name as ingredient_name, ri.display_text, ri.amount, ri.unit, ri.display_order FROM recipe_ingredients ri LEFT JOIN ingredients i ON i.id = ri.ingredient_id ORDER BY ri.recipe_id, ri.display_order;`,
  ])
  const rows: Row[] = rowsResult[0].results

  const recipesResult = d1Json(target, ['--command', `SELECT id, slug, title FROM recipes;`])
  const recipeMeta = new Map<number, { slug: string; title: string }>(
    recipesResult[0].results.map((r: any) => [r.id, { slug: r.slug, title: r.title }]),
  )

  const byRecipe = new Map<number, Row[]>()
  for (const row of rows) {
    if (!byRecipe.has(row.recipe_id)) byRecipe.set(row.recipe_id, [])
    byRecipe.get(row.recipe_id)!.push(row)
  }

  const statements: string[] = []
  const reports: RecipeReport[] = []

  for (const [recipeId, recipeRows] of byRecipe) {
    // Scoped to recipes that have BOTH a real body-derived (amount-bearing)
    // block AND a leftover Notion-linked block — the exact two-block
    // signature `buildRecipeIngredientRows` produces on a matcher miss (see
    // this file's header). A recipe with only null-amount linked rows and
    // no body at all (the ordinary "no recipe written yet" shape, or a
    // Web/Manual import nobody's added amounts to) is NOT this bug — it
    // has one block, not two — and must be left alone entirely.
    if (!recipeRows.some((r) => r.amount !== null)) continue
    const leftovers = recipeRows.filter(
      (r) => r.ingredient_id !== null && r.amount === null && r.unit === null && r.display_text === null,
    )
    if (leftovers.length === 0) continue

    const unlinked = recipeRows.filter((r) => r.ingredient_id === null && r.display_text !== null)
    // `MatchCandidate.id` has to be `ingredients.id` — it's what ends up
    // written straight into `recipe_ingredients.ingredient_id`, an FK to
    // that table, NOT the leftover row's own `recipe_ingredients.id`.
    // (Caught in review: an earlier version used the row id here, which
    // either hit the FK constraint outright or, worse, could have quietly
    // linked to whatever unrelated ingredient happened to own that id.)
    const candidates: MatchCandidate[] = leftovers.map((l) => ({ id: l.ingredient_id!, name: l.ingredient_name! }))
    const remaining = new Map(candidates.map((c) => [c.id, c]))

    const resolved: RecipeReport['resolved'] = []

    for (const line of unlinked) {
      const pool = [...remaining.values()]
      const match = matchDescriptorToIngredient(line.display_text!, pool)
      if (!match) continue
      const leftoverRow = leftovers.find((l) => l.ingredient_id === match.id)!
      statements.push(`UPDATE recipe_ingredients SET ingredient_id = ${match.id} WHERE id = ${line.id};`)
      statements.push(`DELETE FROM recipe_ingredients WHERE id = ${leftoverRow.id};`)
      resolved.push({ unlinkedText: line.display_text!, matchedTo: leftoverRow.ingredient_name! })
      remaining.delete(match.id)
    }

    const stillUnresolved = [...remaining.values()].map((c) => c.name)
    const meta = recipeMeta.get(recipeId)!
    reports.push({ recipeId, slug: meta.slug, title: meta.title, resolved, stillUnresolved })
  }

  const sqlFile = path.join(outDir, 'fix-ingredient-duplicates.sql')
  const reportFile = path.join(outDir, 'fix-ingredient-duplicates-report.json')
  await writeFile(sqlFile, statements.join('\n') + '\n')
  await writeFile(reportFile, JSON.stringify(reports, null, 2))

  const totalResolved = reports.reduce((n, r) => n + r.resolved.length, 0)
  const totalUnresolved = reports.reduce((n, r) => n + r.stillUnresolved.length, 0)
  const recipesWithUnresolved = reports.filter((r) => r.stillUnresolved.length > 0).length

  console.log(`\n${reports.length} recipes had at least one leftover row.`)
  console.log(`  ${totalResolved} auto-resolved (matched + merged) via the improved matcher.`)
  console.log(`  ${totalUnresolved} still unresolved across ${recipesWithUnresolved} recipes — left untouched, see the report.`)
  console.log(`\nSQL plan: ${sqlFile} (${statements.length} statements)`)
  console.log(`Report:   ${reportFile}`)

  if (!apply) {
    console.log('\nDry run only — nothing written to the database. Re-run with --apply to execute the SQL plan above.')
    return
  }

  if (statements.length === 0) {
    console.log('\nNothing to apply.')
    return
  }

  console.log(`\nApplying ${statements.length} statements to ${target}...`)
  run(['wrangler', 'd1', 'execute', 'cooking-app-db', target, ...CONFIG, '--file', sqlFile], { stdio: 'inherit' })
  console.log('\n✅ Applied.')
}

main().catch((err) => {
  console.error(`\n💥 Failed: ${err.message}`)
  process.exitCode = 1
})
