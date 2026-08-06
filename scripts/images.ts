/**
 * Image pipeline — thumbnail generation + R2 upload for the 86 covers
 * extracted in Phase 0 (78 meal + 8 component covers, PRD §4.4).
 *
 * Two subcommands, one file:
 *   npm run images:build            — generate webp variants locally
 *   npm run images:upload [--remote] — push variants to R2 + write `images` rows
 *
 * Split into two steps (rather than doing both in one pass) because they
 * fail differently and recover differently: a bad resize should be fixed
 * and re-run without re-uploading 258 objects, and re-running the upload
 * (e.g. against a different --local/--remote target) shouldn't require
 * re-encoding anything.
 *
 * Source covers are Notion's AI-generated art (§4.4) — expiring signed
 * URLs downloaded in Phase 0's extraction, all 1024×1024 PNG, averaging
 * 1.6 MB (verified: max 2.4 MB, 121 MB total). None of that ships to a
 * phone. Three webp variants per image:
 *   thumb  320w  — the offline cache image (§8.4/R11's ≤40 KB budget)
 *   card   640w  — the library grid, @2x on phone
 *   full  1280w  — the recipe-detail hero
 *
 * R2 layout: `recipes/<notion-page-id>/{thumb,card,full}.webp`. `images.
 * r2_key` stores just the `recipes/<notion-page-id>` prefix — the Worker's
 * `/images/:pageId/:variant` route appends the variant and extension, so
 * no schema change was needed to add variants after the fact.
 */
import { readFile, mkdir, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import sharp from 'sharp'

const execFileAsync = promisify(execFile)

const RAW_DIR = path.join('data', 'images-raw')
const PROCESSED_DIR = path.join('data', 'images-processed')
const THUMB_MAX_BYTES = 40 * 1024

type Variant = { name: 'thumb' | 'card' | 'full'; width: number }
const VARIANTS: Variant[] = [
  { name: 'thumb', width: 320 },
  { name: 'card', width: 640 },
  { name: 'full', width: 1280 },
]

type ManifestEntry = { source: 'meals' | 'components'; pageId: string; file: string }

async function latestSnapshotDir(): Promise<string> {
  const base = path.join('data', 'notion-export')
  const latest = (await readFile(path.join(base, 'LATEST'), 'utf8')).trim()
  return path.join(base, latest)
}

async function loadManifest(): Promise<ManifestEntry[]> {
  const dir = await latestSnapshotDir()
  return JSON.parse(await readFile(path.join(dir, 'image-manifest.json'), 'utf8'))
}

// ── build ─────────────────────────────────────────────────────────────

/** Encodes one variant, stepping quality down until it fits the thumb
 * budget. Only `thumb` has a hard ceiling (§8.4/R11) — card/full are
 * loaded on demand, online, so they're encoded once at a fixed quality. */
async function encodeVariant(inputPath: string, outputPath: string, variant: Variant): Promise<number> {
  const qualities = variant.name === 'thumb' ? [70, 55, 45, 35, 25] : [80]
  let lastSize = Infinity
  for (const quality of qualities) {
    const buffer = await sharp(inputPath)
      .resize({ width: variant.width, withoutEnlargement: true })
      .webp({ quality })
      .toBuffer()
    lastSize = buffer.length
    if (variant.name !== 'thumb' || buffer.length <= THUMB_MAX_BYTES) {
      await writeFile(outputPath, buffer)
      return buffer.length
    }
  }
  throw new Error(
    `${path.basename(inputPath)}: thumb variant still ${lastSize} bytes after dropping to lowest quality — exceeds the ${THUMB_MAX_BYTES}-byte budget (§8.4/R11)`,
  )
}

async function build() {
  const manifest = await loadManifest()
  console.log(`Building webp variants for ${manifest.length} images...`)
  await mkdir(PROCESSED_DIR, { recursive: true })

  let built = 0
  let maxThumbBytes = 0
  for (const entry of manifest) {
    const inputPath = path.join(RAW_DIR, entry.source, entry.file)
    const outDir = path.join(PROCESSED_DIR, entry.pageId)
    await mkdir(outDir, { recursive: true })

    for (const variant of VARIANTS) {
      const outputPath = path.join(outDir, `${variant.name}.webp`)
      const size = await encodeVariant(inputPath, outputPath, variant)
      if (variant.name === 'thumb') maxThumbBytes = Math.max(maxThumbBytes, size)
    }
    built++
    if (built % 20 === 0) console.log(`  ${built}/${manifest.length}`)
  }

  console.log(`✅ Built ${built} images × ${VARIANTS.length} variants = ${built * VARIANTS.length} files.`)
  console.log(`   Largest thumb: ${(maxThumbBytes / 1024).toFixed(1)} KB (budget: ${THUMB_MAX_BYTES / 1024} KB)`)
}

// ── upload ────────────────────────────────────────────────────────────

// `npx wrangler ...` (the pattern every other script in this repo uses)
// resolves and re-checks the package on every single invocation — fine
// for the handful of calls those scripts make, but this script makes one
// per R2 object (258 of them). Measured: ~2.3s/call via npx vs ~1.1s/call
// invoking wrangler's own JS entry point directly with `node`, which also
// sidesteps needing `shell:true` for Windows .cmd resolution entirely.
// Async (execFile, not execFileSync) so mapWithConcurrency below can
// actually overlap several of these — a sync call would block Node's
// single thread and serialize them regardless of "concurrency".
const WRANGLER_BIN = path.join('node_modules', 'wrangler', 'bin', 'wrangler.js')

async function run(args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('node', [WRANGLER_BIN, ...args])
  return stdout
}

function sqlLiteral(value: string | number | null): string {
  if (value === null) return 'NULL'
  if (typeof value === 'number') return String(value)
  return `'${value.replace(/'/g, "''")}'`
}

/** Runs `worker(item)` over `items` with at most `limit` in flight at
 * once. Each wrangler invocation above still costs ~1s of pure process
 * startup regardless of how little work it does, so running 258 of them
 * one at a time (~5 min) is dominated entirely by that overhead, not by
 * actual upload time — modest concurrency turns that into real wall-clock
 * savings instead of a mostly-idle CLI cold-starting itself in a loop. */
async function mapWithConcurrency<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  async function runNext(): Promise<void> {
    const i = next++
    if (i >= items.length) return
    results[i] = await worker(items[i])
    await runNext()
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runNext))
  return results
}

async function upload() {
  const remote = process.argv.includes('--remote')
  const target = remote ? '--remote' : '--local'
  const manifest = await loadManifest()

  if (!existsSync(PROCESSED_DIR)) {
    throw new Error(`${PROCESSED_DIR} does not exist — run \`npm run images:build\` first.`)
  }

  // Resolve notion_page_id → recipes.id in one bulk query rather than 86
  // round trips — ids are reassigned on every transform.ts run, so this
  // can never be assumed stable and must be looked up fresh each time.
  console.log(`Resolving recipe ids (${target})...`)
  const idsJson = await run([
    'd1', 'execute', 'cooking-app-db', target,
    '--config', 'workers/api/wrangler.jsonc',
    '--command', 'SELECT id, notion_page_id FROM recipes WHERE notion_page_id IS NOT NULL;',
    '--json',
  ])
  const idRows: Array<{ id: number; notion_page_id: string }> = JSON.parse(idsJson)[0].results
  const recipeIdByPageId = new Map(idRows.map((r) => [r.notion_page_id, r.id]))

  console.log(`Uploading ${manifest.length} images × ${VARIANTS.length} variants to R2 (${target})...`)
  let uploaded = 0
  let skipped = 0
  let done = 0

  // Concurrency is a real, safe win against the actual Cloudflare API
  // (--remote, a network call). Against --local it's a different thing
  // entirely: `wrangler r2 object put --local` boots a slice of the
  // Workers runtime (workerd) and opens Miniflare's WAL-mode sqlite-
  // backed state file every single invocation. At concurrency 8 this
  // reproducibly crashed workerd itself ("std::terminate", a libuv
  // assertion, confirmed by reading its own log). At concurrency 3 it
  // didn't crash but was no faster in practice — sqlite's WAL writer
  // still serializes the actual writes, so "concurrent" processes mostly
  // just queue up waiting on the same lock. Sequential for --local
  // trades a few extra minutes, once, for a local dev proof, in exchange
  // for not fighting Miniflare's local storage locking on Windows.
  const concurrency = remote ? 8 : 1
  const imageRowsNested = await mapWithConcurrency(manifest, concurrency, async (entry) => {
    const recipeId = recipeIdByPageId.get(entry.pageId)
    if (recipeId === undefined) {
      console.warn(`  ⚠️  ${entry.pageId} not found in recipes (run npm run db:load first?) — skipped`)
      skipped++
      return null
    }

    for (const variant of VARIANTS) {
      const localPath = path.join(PROCESSED_DIR, entry.pageId, `${variant.name}.webp`)
      const key = `recipes/${entry.pageId}/${variant.name}.webp`
      await run([
        'r2', 'object', 'put', `cooking-app-images/${key}`,
        target, '--config', 'workers/api/wrangler.jsonc',
        '--file', localPath, '--content-type', 'image/webp',
      ])
      uploaded++
    }
    done++
    if (done % 10 === 0) console.log(`  ${done}/${manifest.length} images uploaded`)

    return `INSERT INTO images (recipe_id, r2_key, is_hero, source) VALUES (${sqlLiteral(recipeId)}, ${sqlLiteral(`recipes/${entry.pageId}`)}, 1, 'ai');`
  })
  const imageRows = imageRowsNested.filter((r): r is string => r !== null)

  console.log(`  ${uploaded} objects uploaded, ${skipped} skipped`)

  console.log(`Writing ${imageRows.length} \`images\` rows (${target})...`)
  const tmpDir = await mkdtemp(path.join(tmpdir(), 'cooking-app-images-'))
  const sqlFile = path.join(tmpDir, 'images.sql')
  await writeFile(sqlFile, imageRows.join('\n'))
  await run(['d1', 'execute', 'cooking-app-db', target, '--config', 'workers/api/wrangler.jsonc', '--file', sqlFile])
  await rm(tmpDir, { recursive: true, force: true })

  console.log(`✅ ${imageRows.length} images rows loaded (source='ai', is_hero=1 — §9.5 point 4: retained, queued for replacement).`)
  console.log(`   The other ${idRows.length - imageRows.length} recipes have no images row — the client renders a placeholder card for those (§9.5 point 3).`)
}

async function main() {
  const cmd = process.argv[2]
  if (cmd === 'build') await build()
  else if (cmd === 'upload') await upload()
  else throw new Error('Usage: node scripts/images.ts <build|upload> [--remote]')
}

main().catch((err) => {
  console.error(`\n💥 Image pipeline failed: ${err.message}`)
  process.exitCode = 1
})
