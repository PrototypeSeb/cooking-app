/**
 * Pre-migration and post-migration data hygiene & audit for Phase 2's
 * canonical ingredient identity (`0016_ingredient_canonical_identity.sql`).
 *
 * Audits:
 *   1. `LOWER(TRIM(name))` collisions in `ingredients`.
 *   2. `canonicalIngredientKey(name)` collisions in `ingredients`.
 *   3. Exact case-insensitive / canonical matches for unlinked
 *      `recipe_ingredients` rows (`ingredient_id IS NULL AND display_text IS NOT NULL`)
 *      against existing master `ingredients.name` or unambiguous `aliases`.
 *   4. Unnormalized `recipe_ingredients.unit` values (`canonicalizeUnit(unit) !== unit`).
 *   5. `ingredients.canonical_key` backfill (when column exists and 0 canonical
 *      collisions exist).
 *
 * Usage:
 *   node --env-file=.env scripts/audit-ingredient-canonical-keys.ts [--local|--remote] [--dry-run|--apply] [--i-have-a-backup] [--out <dir>]
 */
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { canonicalIngredientKey, canonicalizeUnit, normalizeIngredientText } from '../shared/ingredients.ts'

const CONFIG = ['--config', 'workers/api/wrangler.jsonc']

function q(arg: string): string {
  return `"${arg.replace(/"/g, '\\"')}"`
}

function run(args: string[], opts: { stdio?: 'inherit' } = {}): string {
  return execFileSync('npx', args.map(q), { encoding: 'utf8', shell: true, ...opts })
}

function d1Json(target: string, sql: string): unknown[] {
  const raw = run(['wrangler', 'd1', 'execute', 'cooking-app-db', target, ...CONFIG, '--command', sql, '--json'])
  const idx = raw.indexOf('[')
  if (idx === -1) throw new Error(`Unexpected wrangler output: ${raw.slice(0, 200)}`)
  return JSON.parse(raw.slice(idx)) as unknown[]
}

function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

interface IngredientRow {
  id: number
  name: string
  aliases: string
  canonical_key?: string | null
}

interface UnlinkedRow {
  id: number
  recipe_id: number
  display_text: string
}

interface UnitRow {
  id: number
  unit: string
}

function parseAliases(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

async function main() {
  const args = process.argv.slice(2)
  const remote = args.includes('--remote')
  const apply = args.includes('--apply')
  const hasBackup = args.includes('--i-have-a-backup')
  const outIdx = args.indexOf('--out')
  const outDir = outIdx !== -1 && args[outIdx + 1] ? args[outIdx + 1] : tmpdir()
  const target = remote ? '--remote' : '--local'

  if (apply && remote && !hasBackup) {
    throw new Error(
      'Refusing --apply --remote without --i-have-a-backup. Export a D1 backup first (wrangler d1 export cooking-app-db --remote ...), then re-run with --i-have-a-backup.',
    )
  }

  const schemaInfo = d1Json(target, 'PRAGMA table_info(ingredients);') as Array<{ results: Array<{ name: string }> }>
  const hasCanonicalKeyCol = schemaInfo[0].results.some((c) => c.name === 'canonical_key')

  const ingSelect = hasCanonicalKeyCol
    ? 'SELECT id, name, aliases, canonical_key FROM ingredients ORDER BY id;'
    : 'SELECT id, name, aliases FROM ingredients ORDER BY id;'

  const [ingRes, unlinkedRes, unitRes] = [
    d1Json(target, ingSelect) as Array<{ results: IngredientRow[] }>,
    d1Json(target, 'SELECT id, recipe_id, display_text FROM recipe_ingredients WHERE ingredient_id IS NULL AND display_text IS NOT NULL ORDER BY id;') as Array<{
      results: UnlinkedRow[]
    }>,
    d1Json(target, 'SELECT id, unit FROM recipe_ingredients WHERE unit IS NOT NULL ORDER BY id;') as Array<{ results: UnitRow[] }>,
  ]

  const ingredients = ingRes[0].results
  const unlinked = unlinkedRes[0].results
  const unitRows = unitRes[0].results

  // 1. Check LOWER(TRIM(name)) collisions
  const byLowerName = new Map<string, IngredientRow[]>()
  for (const row of ingredients) {
    const key = row.name.trim().toLowerCase()
    if (!byLowerName.has(key)) byLowerName.set(key, [])
    byLowerName.get(key)!.push(row)
  }
  const lowerCollisions = [...byLowerName.entries()].filter(([, list]) => list.length > 1)

  // 2. Check canonicalIngredientKey(name) collisions
  const byCanonKey = new Map<string, IngredientRow[]>()
  for (const row of ingredients) {
    const key = canonicalIngredientKey(row.name)
    if (!byCanonKey.has(key)) byCanonKey.set(key, [])
    byCanonKey.get(key)!.push(row)
  }
  const canonCollisions = [...byCanonKey.entries()].filter(([, list]) => list.length > 1)

  // 3. Identify unlinked recipe_ingredients matching master name or unambiguous alias
  const exactNameMap = new Map<string, IngredientRow>()
  for (const row of ingredients) {
    const lower = row.name.trim().toLowerCase()
    if (!exactNameMap.has(lower)) exactNameMap.set(lower, row)
  }
  const aliasCanonMap = new Map<string, IngredientRow[]>()
  for (const row of ingredients) {
    for (const alias of parseAliases(row.aliases)) {
      const k = canonicalIngredientKey(alias)
      if (!k) continue
      if (!aliasCanonMap.has(k)) aliasCanonMap.set(k, [])
      const list = aliasCanonMap.get(k)!
      if (!list.some((existing) => existing.id === row.id)) list.push(row)
    }
  }

  const linkUpdates: Array<{ rowId: number; recipeId: number; displayText: string; ingredientId: number; ingredientName: string; via: string }> = []
  for (const row of unlinked) {
    const lower = row.display_text.trim().toLowerCase()
    const direct = exactNameMap.get(lower)
    if (direct) {
      linkUpdates.push({
        rowId: row.id,
        recipeId: row.recipe_id,
        displayText: row.display_text,
        ingredientId: direct.id,
        ingredientName: direct.name,
        via: 'exact_nocase_name',
      })
      continue
    }
    const norm = normalizeIngredientText(row.display_text)
    const canon = canonicalIngredientKey(row.display_text)
    const nameCanonMatches = canon ? byCanonKey.get(canon) ?? [] : []
    if (nameCanonMatches.length === 1) {
      linkUpdates.push({
        rowId: row.id,
        recipeId: row.recipe_id,
        displayText: row.display_text,
        ingredientId: nameCanonMatches[0].id,
        ingredientName: nameCanonMatches[0].name,
        via: norm === nameCanonMatches[0].name.trim().toLowerCase() ? 'norm_name' : 'canonical_name',
      })
      continue
    }
    const aliasMatches = canon ? aliasCanonMap.get(canon) ?? [] : []
    if (aliasMatches.length === 1) {
      linkUpdates.push({
        rowId: row.id,
        recipeId: row.recipe_id,
        displayText: row.display_text,
        ingredientId: aliasMatches[0].id,
        ingredientName: aliasMatches[0].name,
        via: 'canonical_alias',
      })
    }
  }

  // 4. Normalize recipe_ingredients.unit
  const unitUpdates: Array<{ rowId: number; from: string; to: string }> = []
  for (const row of unitRows) {
    const canon = canonicalizeUnit(row.unit)
    if (canon !== null && canon !== row.unit) {
      unitUpdates.push({ rowId: row.id, from: row.unit, to: canon })
    }
  }

  // 5. canonical_key backfill when column exists and 0 collisions
  const canonicalKeyUpdates: Array<{ id: number; name: string; from: string | null; to: string }> = []
  if (hasCanonicalKeyCol && canonCollisions.length === 0) {
    for (const row of ingredients) {
      const key = canonicalIngredientKey(row.name)
      if ((row.canonical_key ?? null) !== key) {
        canonicalKeyUpdates.push({ id: row.id, name: row.name, from: row.canonical_key ?? null, to: key })
      }
    }
  }

  const statements: string[] = [
    ...linkUpdates.map((u) => `UPDATE recipe_ingredients SET ingredient_id = ${u.ingredientId} WHERE id = ${u.rowId};`),
    ...unitUpdates.map((u) => `UPDATE recipe_ingredients SET unit = ${sqlString(u.to)} WHERE id = ${u.rowId};`),
    ...canonicalKeyUpdates.map((u) => `UPDATE ingredients SET canonical_key = ${sqlString(u.to)} WHERE id = ${u.id};`),
  ]

  const sqlFile = path.join(outDir, 'audit-ingredient-canonical-keys.sql')
  const reportFile = path.join(outDir, 'audit-ingredient-canonical-keys-report.json')
  await writeFile(sqlFile, statements.join('\n') + (statements.length ? '\n' : ''))
  await writeFile(
    reportFile,
    JSON.stringify(
      {
        target,
        hasCanonicalKeyCol,
        ingredientCount: ingredients.length,
        lowerCollisions,
        canonCollisions,
        linkUpdates,
        unitUpdates,
        canonicalKeyUpdatesCount: canonicalKeyUpdates.length,
      },
      null,
      2,
    ),
  )

  console.log(`\nIngredient Canonical Identity Audit (${target}):`)
  console.log(`  Master ingredients:                ${ingredients.length}`)
  console.log(`  LOWER(TRIM(name)) collisions:      ${lowerCollisions.length}`)
  console.log(`  canonicalIngredientKey collisions: ${canonCollisions.length}`)
  console.log(`  Unlinked rows auto-linkable:       ${linkUpdates.length}`)
  console.log(`  Unit strings to normalize:         ${unitUpdates.length}`)
  console.log(
    `  canonical_key rows to backfill:    ${hasCanonicalKeyCol ? canonicalKeyUpdates.length : '(column not added yet — run migration 0016 first)'}`,
  )
  if (lowerCollisions.length > 0) {
    console.log('\n  ⚠️  Case-insensitive name collisions found:')
    for (const [k, list] of lowerCollisions) console.log(`    - "${k}": ${list.map((r) => `${r.id}:"${r.name}"`).join(', ')}`)
  }
  if (canonCollisions.length > 0) {
    console.log('\n  ⚠️  Canonical key collisions found:')
    for (const [k, list] of canonCollisions) console.log(`    - "${k}": ${list.map((r) => `${r.id}:"${r.name}"`).join(', ')}`)
  }
  console.log(`\nSQL plan: ${sqlFile} (${statements.length} statements)`)
  console.log(`Report:   ${reportFile}`)

  if (!apply) {
    console.log('\nDry run only — nothing written to the database.')
    return
  }

  if (lowerCollisions.length > 0 || canonCollisions.length > 0) {
    throw new Error('Cannot apply while canonical_key or LOWER(TRIM(name)) collisions exist. Merge colliding ingredients first.')
  }

  if (statements.length === 0) {
    console.log('\nNothing to apply — database is already clean.')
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
