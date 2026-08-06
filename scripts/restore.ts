/**
 * Restore from an R2 backup (§8.5). npm run backup:restore.
 *
 * "A restore must be tested before Notion is retired." This script is
 * that test's mechanism — Phase 0 isn't done until running this against
 * a real backup, and diffing the row counts before/after, actually
 * happened (see docs/PROGRESS.md for the run log).
 *
 * Approach: pull the backup JSON via `wrangler r2 object get`, wipe every
 * table, reinsert every row, verify counts match the backup exactly.
 * Foreign keys are turned off for the duration of the restore so that
 * delete/insert ordering doesn't have to respect dependency order —
 * they're turned back on before this script exits.
 *
 * Generated columns (e.g. ingredients.is_specialty) can't be targeted by
 * INSERT, so the column list per table is read from `PRAGMA table_xinfo`
 * and filtered to hidden = 0, rather than hardcoding which columns are
 * generated — that hardcoding would silently drift from the schema.
 */
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const CONFIG = ['--config', 'workers/api/wrangler.jsonc']

// execFileSync with shell:true (needed on Windows to resolve npx.cmd) does
// NOT escape args itself — each one needs quoting or an arg containing a
// space (e.g. "PRAGMA table_xinfo(x);") splits into multiple argv entries.
function q(arg: string): string {
  return `"${arg.replace(/"/g, '\\"')}"`
}

function run(args: string[], opts: { stdio?: 'inherit' } = {}): string {
  return execFileSync('npx', args.map(q), { encoding: 'utf8', shell: true, ...opts })
}

function d1Json(args: string[]): any {
  return JSON.parse(run(['wrangler', 'd1', 'execute', 'cooking-app-db', ...CONFIG, ...args, '--json']))
}

function sqlLiteral(value: unknown): string {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number') return String(value)
  return `'${String(value).replace(/'/g, "''")}'`
}

async function main() {
  const args = process.argv.slice(2)
  const target = args.includes('--remote') ? '--remote' : '--local'
  const dateArg = args.find((a) => a.startsWith('--date='))
  const date = dateArg ? dateArg.split('=')[1] : new Date().toISOString().slice(0, 10)
  const key = `backups/${date}.json`

  console.log(`Restoring from cooking-app-images/${key} (${target})`)

  const tmpDir = await mkdtemp(path.join(tmpdir(), 'cooking-app-restore-'))
  const backupFile = path.join(tmpDir, 'backup.json')

  run(['wrangler', 'r2', 'object', 'get', `cooking-app-images/${key}`, target, ...CONFIG, '--file', backupFile], {
    stdio: 'inherit',
  })

  const backup = JSON.parse(await readFile(backupFile, 'utf8')) as {
    exportedAt: string
    tables: Record<string, Record<string, unknown>[]>
  }
  console.log(`Backup was exported at ${backup.exportedAt}`)

  const statements: string[] = ['PRAGMA foreign_keys = OFF;']
  const expectedCounts: Record<string, number> = {}

  for (const [table, rows] of Object.entries(backup.tables)) {
    expectedCounts[table] = rows.length
    statements.push(`DELETE FROM ${table};`)
    if (rows.length === 0) continue

    // Only insertable (non-generated) columns — see file header.
    const xinfo = d1Json(['--command', `PRAGMA table_xinfo(${table});`])
    const insertableCols: string[] = xinfo[0].results.filter((c: any) => c.hidden === 0).map((c: any) => c.name)

    for (const row of rows) {
      const cols = insertableCols.filter((c) => c in row)
      const values = cols.map((c) => sqlLiteral(row[c]))
      statements.push(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${values.join(', ')});`)
    }
  }
  statements.push('PRAGMA foreign_keys = ON;')

  const sqlFile = path.join(tmpDir, 'restore.sql')
  await writeFile(sqlFile, statements.join('\n'))

  console.log(`Applying restore (${statements.length} statements)...`)
  run(['wrangler', 'd1', 'execute', 'cooking-app-db', target, ...CONFIG, '--file', sqlFile], { stdio: 'inherit' })

  console.log('\n── Verifying row counts against the backup ──')
  let allMatch = true
  for (const [table, expected] of Object.entries(expectedCounts)) {
    const result = d1Json(['--command', `SELECT COUNT(*) as n FROM ${table};`])
    const actual = result[0].results[0].n
    const ok = actual === expected
    allMatch = allMatch && ok
    console.log(`  ${ok ? '✅' : '❌'} ${table}: expected ${expected}, got ${actual}`)
  }

  await rm(tmpDir, { recursive: true, force: true })

  if (!allMatch) {
    throw new Error('Restore verification FAILED — at least one table row count did not match the backup.')
  }
  console.log('\n✅ Restore verified: every table matches the backup exactly.')
}

main().catch((err) => {
  console.error(`\n💥 Restore failed: ${err.message}`)
  process.exitCode = 1
})
