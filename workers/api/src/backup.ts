/**
 * Nightly backup, §8.5: "Nightly automated export of the full database to
 * JSON, retained in R2. A restore must be tested before Notion is retired."
 *
 * Reuses the cooking-app-images bucket under a `backups/` key prefix
 * rather than provisioning a second bucket — the household's whole
 * Cloudflare footprint was scoped to exactly one Pages project, one D1
 * database, and one R2 bucket (CLAUDE.md's explicit-namespacing rule).
 * Trivial to split into a dedicated bucket later if that gets crowded.
 */
import type { Env } from './types'

const EXCLUDED_TABLES = new Set(['d1_migrations', '_cf_METADATA', 'sqlite_sequence'])

async function listTables(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all<{ name: string }>()
  return results.map((r) => r.name).filter((name) => !EXCLUDED_TABLES.has(name))
}

export interface BackupResult {
  key: string
  tableCount: number
  rowCount: number
}

export async function runNightlyBackup(env: Env): Promise<BackupResult> {
  const tables = await listTables(env.DB)
  const snapshot: Record<string, unknown[]> = {}
  let rowCount = 0

  for (const table of tables) {
    // `table` comes only from sqlite_master, never external input.
    const { results } = await env.DB.prepare(`SELECT * FROM ${table}`).all()
    snapshot[table] = results
    rowCount += results.length
  }

  const now = new Date()
  const key = `backups/${now.toISOString().slice(0, 10)}.json`
  await env.IMAGES.put(
    key,
    JSON.stringify({ exportedAt: now.toISOString(), tables: snapshot }),
    { httpMetadata: { contentType: 'application/json' } },
  )

  return { key, tableCount: tables.length, rowCount }
}
