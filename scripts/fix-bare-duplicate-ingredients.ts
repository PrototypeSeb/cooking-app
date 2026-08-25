/**
 * One-time reconciliation for the SECOND class of the ingredient-
 * duplication bug (docs/PROGRESS.md, "Ingredient duplication fix"). This
 * is the sequel to `scripts/fix-ingredient-duplicates.ts` — read that
 * file's header first, this one mirrors its structure and conventions.
 *
 * That earlier script fixed one shape: a "leftover" row (ingredient_id
 * set, amount/unit/display_text all null — the unmatched-Notion-link
 * shape) matched against the recipe's own UNLINKED text row
 * (ingredient_id null, display_text set) for the same real ingredient.
 * It never compared a leftover row against a row ALREADY LINKED to the
 * same ingredient_id — so production still has recipes where the same
 * ingredient_id appears twice: once as a real, amount-bearing (or
 * display_text-bearing) row, and once as a second, fully-bare row that
 * carries no information at all. That bare row is what this script finds
 * and deletes — no matching/merging needed, since nothing on the bare row
 * is worth preserving.
 *
 * A row is a deletion candidate only if:
 *   1. ingredient_id IS NOT NULL
 *   2. amount IS NULL
 *   3. unit IS NULL
 *   4. display_text IS NULL
 *   5. prep_note IS NULL OR TRIM(prep_note) = ''
 *   6. is_optional is falsey — an optional bare row carries information
 *      (the recipe explicitly calls out an optional inclusion with no
 *      amount) and is skipped, reported under "optional".
 *   7. Another row in the SAME recipe has the SAME ingredient_id and is
 *      NOT bare by the rules-2-5 test (real survivor). If a recipe has
 *      N>1 bare rows for one ingredient_id and NO non-bare row for it at
 *      all, none of them are touched — that's the earlier script's
 *      "needs a human decision" bucket, reported separately here under
 *      "noSurvivor" so a human can see it.
 *   8. ingredient_group IS NULL. `recipe_ingredients` has one more
 *      content-bearing column beyond amount/unit/display_text/prep_note/
 *      is_optional: `ingredient_group` (a subheading like "For the
 *      sauce"). A bare row that still carries a group name is not
 *      information-free — skipped, reported under "ingredientGroupSet".
 *      `display_order` is NOT treated as content: it is a pure list-
 *      position integer, always populated (default 0, usually
 *      overwritten with the row's real position by the transform), and
 *      deleting a redundant row loses nothing by discarding its position
 *      — the surviving row keeps its own. `recipe_id` and `id` are
 *      structural (grouping key / primary key), not content. That
 *      accounts for every column in the table (see the schema comment
 *      in `RawRow` below).
 *
 * Real examples from the live data (see this task's brief):
 *   - arepitas-de-yuca-cassava-fritters: "Vegetable Oil — 1 cup,
 *     display_text 'vegetable or corn oil', prep_note 'for frying'" AND a
 *     second all-NULL "Vegetable Oil" row. The bare one is garbage — DELETE.
 *   - beef-with-broccoli: "Cornstarch — 0.5 tsp" AND "Cornstarch — 2 tsp,
 *     'cornstarch'". Both real (marinade + sauce), neither bare —
 *     untouched.
 *
 * Query strategy: the earlier script's single unfiltered SELECT over all
 * of `recipe_ingredients` FAILS against --remote (output too large for
 * the wrangler JSON wrapper). This script never fetches the whole table
 * — and a first version of it still generated a Windows "command line too
 * long" error by fetching every bare linked-ingredient row table-wide
 * (1544 of them locally: most recipes have plenty of ordinary single
 * bare rows — "linked ingredient, no amount recorded yet" — that are NOT
 * duplicates of anything and are out of scope entirely). The fix: push
 * the DUPLICATION test itself into SQL first.
 *   query 1: `GROUP BY recipe_id, ingredient_id HAVING COUNT(*) > 1` over
 *     the whole table — cheap (returns only the ~136 group keys, not row
 *     data) and finds every (recipe_id, ingredient_id) pair that appears
 *     more than once in one recipe, which is the only thing this script
 *     is ever allowed to touch (rule 7).
 *   query 2: fetches full row detail (id, amount, unit, display_text,
 *     prep_note, ingredient_group, is_optional) for ONLY those ~136
 *     pairs, via a `WITH pairs(...) AS (VALUES ...)` join built from
 *     integers already read back from the DB in query 1 (never
 *     string-interpolated user input) — a few hundred rows, not the
 *     whole table.
 *   query 3: recipe slug/title for just the affected recipe ids.
 * Bare-vs-survivor classification (rules 2-8) happens entirely in JS
 * against query 2's rows, grouped by (recipe_id, ingredient_id).
 *
 * Modes (mirrors fix-ingredient-duplicates.ts exactly):
 *   node --env-file=.env scripts/fix-bare-duplicate-ingredients.ts [--dry-run]
 *     Dry run (the default — --dry-run is accepted explicitly too, as a
 *     no-op, for symmetry with --apply). Writes the plan (SQL) and a JSON
 *     report to --out (default: the OS temp dir) and prints a console
 *     summary. Touches no database.
 *   ... --apply [--local|--remote] [--limit N] [--i-have-a-backup]
 *     Runs the same plan through `wrangler d1 execute --file`, --local by
 *     default. Still writes the SQL/report first. `--limit N` caps the
 *     plan to the first N planned deletions (sorted by recipe_id, id) for
 *     a cautious first apply. `--apply --remote` is refused unless
 *     `--i-have-a-backup` is ALSO passed — see the printed instruction in
 *     `main()` for how to confirm one exists. This script never takes a
 *     backup itself.
 *
 * Mirrors scripts/restore.ts's and fix-ingredient-duplicates.ts's
 * execFileSync/wrangler-shelling pattern — see either file's header for
 * why (Windows quoting, --json reads). No transaction wrapping is added
 * around the DELETE statements — fix-ingredient-duplicates.ts doesn't
 * add one either, and this script matches that precedent rather than
 * inventing a new mechanism.
 */
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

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

// Full recipe_ingredients column list (post-0002 shape, unchanged since —
// verified against every migration under workers/api/migrations/):
//   id, recipe_id, ingredient_id, display_text, amount, unit, prep_note,
//   ingredient_group, is_optional, display_order
// Every one of those is accounted for in the header comment above.
interface DupGroupKey {
  recipe_id: number
  ingredient_id: number
  n: number
}

interface GroupRow {
  id: number
  recipe_id: number
  ingredient_id: number
  ingredient_name: string | null
  display_text: string | null
  amount: number | null
  unit: string | null
  prep_note: string | null
  ingredient_group: string | null
  is_optional: number
  display_order: number
}

interface PlannedDeletion {
  id: number
  recipeId: number
  slug: string
  title: string
  ingredientId: number
  ingredientName: string | null
  survivor: { id: number; amount: number | null; unit: string | null; display_text: string | null; prep_note: string | null }
  otherSurvivorCount: number
}

interface SkippedRow {
  id: number
  recipeId: number
  slug: string
  title: string
  ingredientId: number
  ingredientName: string | null
  reason: 'optional' | 'ingredientGroupSet' | 'noSurvivor'
  detail: string
}

function isBareByRules2to5(r: { amount: number | null; unit: string | null; display_text: string | null; prep_note: string | null }): boolean {
  return (
    r.amount === null &&
    r.unit === null &&
    r.display_text === null &&
    (r.prep_note === null || String(r.prep_note).trim() === '')
  )
}

async function main() {
  const args = process.argv.slice(2)
  const apply = args.includes('--apply')
  const target = args.includes('--remote') ? '--remote' : '--local'
  const outDir = args.find((a) => a.startsWith('--out='))?.split('=')[1] ?? tmpdir()
  const limitArg = args.find((a) => a.startsWith('--limit='))
  const limit = limitArg ? Number.parseInt(limitArg.split('=')[1], 10) : undefined
  const hasBackupFlag = args.includes('--i-have-a-backup')

  if (apply && target === '--remote' && !hasBackupFlag) {
    console.error(
      '\n💥 Refusing --apply --remote without --i-have-a-backup.\n\n' +
        'Before applying against production, confirm a recent nightly backup\n' +
        'exists (workers/api/src/backup.ts runs it nightly at ~08:00 UTC into\n' +
        'the cooking-app-images R2 bucket under backups/<date>.json). Check with:\n\n' +
        '  npx wrangler r2 object get cooking-app-images/backups/<YYYY-MM-DD>.json \\\n' +
        '    --remote --config workers/api/wrangler.jsonc --file <somewhere>.json\n\n' +
        'and confirm it restores cleanly, e.g. against local:\n\n' +
        '  npm run backup:restore -- --date=<YYYY-MM-DD> --local\n\n' +
        'Once you have verified a usable backup exists, re-run with\n' +
        '--i-have-a-backup added. This script does not take the backup for you.\n',
    )
    process.exitCode = 1
    return
  }

  console.log(`Finding duplicated (recipe_id, ingredient_id) pairs (${target})...`)
  // Cheap and small: group keys only, not row data. This is the ONLY
  // thing that scopes what this script is allowed to touch — rule 7.
  const dupGroupsResult = d1Json(target, [
    '--command',
    `SELECT recipe_id, ingredient_id, COUNT(*) AS n FROM recipe_ingredients WHERE ingredient_id IS NOT NULL GROUP BY recipe_id, ingredient_id HAVING COUNT(*) > 1 ORDER BY recipe_id, ingredient_id;`,
  ])
  const dupGroups: DupGroupKey[] = dupGroupsResult[0].results

  if (dupGroups.length === 0) {
    console.log('\nNo recipe has the same ingredient_id more than once. Nothing to do.')
    return
  }

  const pairKey = (recipeId: number, ingredientId: number) => `${recipeId}:${ingredientId}`
  const pairValues = dupGroups.map((g) => `(${g.recipe_id},${g.ingredient_id})`).join(',')

  console.log(`Reading full row detail for ${dupGroups.length} duplicated pairs (${target})...`)
  // Scoped to exactly the duplicated pairs found above — a few hundred
  // rows at most, never the whole table. Bare/non-bare classification and
  // rules 6-8 all happen in JS below, against this one result set.
  const rowsResult = d1Json(target, [
    '--command',
    `WITH pairs(recipe_id, ingredient_id) AS (VALUES ${pairValues}) SELECT ri.id, ri.recipe_id, ri.ingredient_id, i.name AS ingredient_name, ri.display_text, ri.amount, ri.unit, ri.prep_note, ri.ingredient_group, ri.is_optional, ri.display_order FROM recipe_ingredients ri JOIN pairs p ON p.recipe_id = ri.recipe_id AND p.ingredient_id = ri.ingredient_id LEFT JOIN ingredients i ON i.id = ri.ingredient_id ORDER BY ri.recipe_id, ri.ingredient_id, ri.id;`,
  ])
  const rows: GroupRow[] = rowsResult[0].results

  const rowsByPair = new Map<string, GroupRow[]>()
  for (const r of rows) {
    const key = pairKey(r.recipe_id, r.ingredient_id)
    if (!rowsByPair.has(key)) rowsByPair.set(key, [])
    rowsByPair.get(key)!.push(r)
  }

  const recipeIds = [...new Set(dupGroups.map((g) => g.recipe_id))]
  const recipesResult = d1Json(target, [
    '--command',
    `SELECT id, slug, title FROM recipes WHERE id IN (${recipeIds.join(',')});`,
  ])
  const recipeMeta = new Map<number, { slug: string; title: string }>(
    recipesResult[0].results.map((r: any) => [r.id, { slug: r.slug, title: r.title }]),
  )

  const planned: PlannedDeletion[] = []
  const skipped: SkippedRow[] = []

  for (const group of dupGroups) {
    const key = pairKey(group.recipe_id, group.ingredient_id)
    const groupRows = rowsByPair.get(key) ?? []
    const meta = recipeMeta.get(group.recipe_id)!

    const bareRows = groupRows.filter(isBareByRules2to5)
    const nonBareRows = groupRows.filter((r) => !isBareByRules2to5(r))

    if (nonBareRows.length === 0) {
      // Rule 7: N bare rows, no real survivor — human decision territory,
      // same bucket the earlier script leaves alone. Reported, not acted on.
      for (const c of bareRows) {
        skipped.push({
          id: c.id,
          recipeId: c.recipe_id,
          slug: meta.slug,
          title: meta.title,
          ingredientId: c.ingredient_id,
          ingredientName: c.ingredient_name,
          reason: 'noSurvivor',
          detail: `${bareRows.length} bare rows share ingredient_id ${c.ingredient_id} in this recipe and none of them has a non-bare sibling. Needs a human call.`,
        })
      }
      continue
    }

    const survivor = [...nonBareRows].sort((a, b) => a.id - b.id)[0]

    for (const c of bareRows) {
      if (c.is_optional) {
        skipped.push({
          id: c.id,
          recipeId: c.recipe_id,
          slug: meta.slug,
          title: meta.title,
          ingredientId: c.ingredient_id,
          ingredientName: c.ingredient_name,
          reason: 'optional',
          detail: 'is_optional = 1 on an otherwise-bare row — carries information, left alone.',
        })
        continue
      }

      if (c.ingredient_group !== null) {
        skipped.push({
          id: c.id,
          recipeId: c.recipe_id,
          slug: meta.slug,
          title: meta.title,
          ingredientId: c.ingredient_id,
          ingredientName: c.ingredient_name,
          reason: 'ingredientGroupSet',
          detail: `ingredient_group = "${c.ingredient_group}" on an otherwise-bare row — carries information, left alone.`,
        })
        continue
      }

      planned.push({
        id: c.id,
        recipeId: c.recipe_id,
        slug: meta.slug,
        title: meta.title,
        ingredientId: c.ingredient_id,
        ingredientName: c.ingredient_name,
        survivor: {
          id: survivor.id,
          amount: survivor.amount,
          unit: survivor.unit,
          display_text: survivor.display_text,
          prep_note: survivor.prep_note,
        },
        otherSurvivorCount: nonBareRows.length - 1,
      })
    }
  }

  planned.sort((a, b) => a.recipeId - b.recipeId || a.id - b.id)

  const limited = typeof limit === 'number' && Number.isFinite(limit) ? planned.slice(0, limit) : planned
  const wasLimited = limited.length < planned.length

  const statements = limited.map((p) => `DELETE FROM recipe_ingredients WHERE id = ${p.id};`)

  const recipesAffected = new Set(limited.map((p) => p.recipeId)).size
  const skipCounts = {
    optional: skipped.filter((s) => s.reason === 'optional').length,
    ingredientGroupSet: skipped.filter((s) => s.reason === 'ingredientGroupSet').length,
    noSurvivor: skipped.filter((s) => s.reason === 'noSurvivor').length,
  }
  const noSurvivorRecipes = new Set(skipped.filter((s) => s.reason === 'noSurvivor').map((s) => s.recipeId)).size

  const sqlFile = path.join(outDir, 'fix-bare-duplicate-ingredients.sql')
  const reportFile = path.join(outDir, 'fix-bare-duplicate-ingredients-report.json')
  await writeFile(sqlFile, statements.join('\n') + (statements.length ? '\n' : ''))
  await writeFile(
    reportFile,
    JSON.stringify(
      {
        target,
        duplicatedPairs: dupGroups.length,
        planned: limited,
        plannedButNotIncludedDueToLimit: wasLimited ? planned.slice(limited.length) : [],
        skipped,
        skipCounts: { ...skipCounts, noSurvivorRecipes },
      },
      null,
      2,
    ),
  )

  console.log(`\n${dupGroups.length} (recipe, ingredient) pairs have the same ingredient_id more than once.`)
  console.log(`  ${planned.length} bare rows pass every rule and are planned for deletion, across ${new Set(planned.map((p) => p.recipeId)).size} recipes.`)
  if (wasLimited) {
    console.log(`  --limit ${limit} applied: writing ${limited.length} of those ${planned.length} to the SQL plan (recipes affected in this run: ${recipesAffected}).`)
  }
  console.log(`  Skipped — optional: ${skipCounts.optional}`)
  console.log(`  Skipped — ingredient_group set: ${skipCounts.ingredientGroupSet}`)
  console.log(`  Skipped — no survivor in group (needs a human call): ${skipCounts.noSurvivor}, across ${noSurvivorRecipes} recipes`)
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
