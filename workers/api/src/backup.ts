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

/**
 * Real remote D1 also has internal Cloudflare-managed tables that Phase 0's
 * local-only testing never saw (local Miniflare emulation doesn't have
 * them) — `_cf_KV` is one, confirmed by hitting it against the real
 * database: `SELECT * FROM _cf_KV` errors "access to _cf_KV.key is
 * prohibited: SQLITE_AUTH". Rather than chase each one by name as
 * Cloudflare adds more, exclude the whole `_cf_*` namespace — this is
 * exactly the kind of drift a "prove it against the real thing" backup
 * script exists to catch before Notion gets retired.
 */
export function isExcludedTable(name: string): boolean {
  return EXCLUDED_TABLES.has(name) || name.startsWith('_cf_')
}

async function listTables(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all<{ name: string }>()
  return results.map((r) => r.name).filter((name) => !isExcludedTable(name))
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
