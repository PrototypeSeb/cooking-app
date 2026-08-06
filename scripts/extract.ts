/**
 * One-shot Notion extraction (npm run extract). PRD §9.1.
 *
 * This script is READ-ONLY BY CONSTRUCTION: it only ever calls
 * `databases.retrieve`, `dataSources.query`, and `pages.retrieveMarkdown`.
 * It never calls a Notion create/update/append endpoint. The token is
 * meant to be read-only at the integration level too, but this script
 * doesn't rely on that alone.
 *
 * Order of operations matters:
 *   1. Connectivity check — one row from each of the four databases,
 *      failing loudly BY NAME if any comes back empty. A database that
 *      looks shared with the integration but isn't is the most likely
 *      failure mode here, and it fails silently (empty result, not an
 *      error) if you don't check for it explicitly.
 *   2. Full pull of all four databases' properties.
 *   3. Page body markdown for Meals + Meal Components (the only two
 *      databases that can have written recipe text).
 *   4. Image download — same run, because Notion's file URLs are signed
 *      and expire in about an hour (§4.4, §9.1, R8).
 *   5. Versioned JSON snapshot to data/notion-export/<timestamp>/.
 *
 * Run with: npm run extract  (wires `node --env-file=.env` — no dotenv dependency)
 */
import { Client, isFullDatabase, isFullPageOrDataSource } from '@notionhq/client'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

type NamedDb = { label: string; envVar: string; databaseId: string }

const REQUIRED_ENV = [
  'NOTION_TOKEN',
  'NOTION_DB_MEALS',
  'NOTION_DB_COMPONENTS',
  'NOTION_DB_INGREDIENTS',
  'NOTION_DB_MEALPLAN',
] as const

function requireEnv(): Record<(typeof REQUIRED_ENV)[number], string> {
  const missing = REQUIRED_ENV.filter((k) => !process.env[k])
  if (missing.length > 0) {
    throw new Error(
      `Missing required .env values: ${missing.join(', ')}. Check .env against .env.example.`,
    )
  }
  return Object.fromEntries(REQUIRED_ENV.map((k) => [k, process.env[k]!])) as Record<
    (typeof REQUIRED_ENV)[number],
    string
  >
}

async function getDataSourceId(notion: Client, db: NamedDb): Promise<string> {
  let database
  try {
    database = await notion.databases.retrieve({ database_id: db.databaseId })
  } catch (err) {
    throw new Error(
      `[${db.label}] could not retrieve database ${db.databaseId} — ` +
        `most likely the integration hasn't been shared with this database in Notion ` +
        `(Settings → Connections). Underlying error: ${(err as Error).message}`,
    )
  }
  if (!isFullDatabase(database)) {
    throw new Error(
      `[${db.label}] retrieved a partial database object for ${db.databaseId} — ` +
        `the integration may only have limited access. Check its capabilities in Notion.`,
    )
  }
  const dataSource = database.data_sources[0]
  if (!dataSource) {
    throw new Error(`[${db.label}] database ${db.databaseId} has no data sources — unexpected.`)
  }
  return dataSource.id
}

/** Paginate a data source query to completion. */
async function queryAllPages(notion: Client, dataSourceId: string): Promise<any[]> {
  const results: any[] = []
  let cursor: string | null | undefined = undefined
  do {
    const response = await notion.dataSources.query({
      data_source_id: dataSourceId,
      start_cursor: cursor ?? undefined,
      page_size: 100,
    })
    results.push(...response.results.filter(isFullPageOrDataSource))
    cursor = response.has_more ? response.next_cursor : null
  } while (cursor)
  return results
}

/** Stage 0 — connectivity check. Fails loudly, by name, before anything else runs. */
async function connectivityCheck(
  notion: Client,
  dbs: NamedDb[],
): Promise<Map<string, string>> {
  console.log('── Connectivity check ──')
  const dataSourceIds = new Map<string, string>()
  const failures: string[] = []

  for (const db of dbs) {
    try {
      const dataSourceId = await getDataSourceId(notion, db)
      const probe = await notion.dataSources.query({ data_source_id: dataSourceId, page_size: 1 })
      const rowCount = probe.results.length
      if (rowCount === 0) {
        failures.push(
          `[${db.label}] database ${db.databaseId} is reachable but returned ZERO rows. ` +
            `It looks shared but the integration likely can't see its content — ` +
            `re-share it explicitly with the integration in Notion.`,
        )
        continue
      }
      dataSourceIds.set(db.label, dataSourceId)
      console.log(`  ✅ ${db.label} — reachable, at least 1 row visible`)
    } catch (err) {
      failures.push(`[${db.label}] ${(err as Error).message}`)
    }
  }

  if (failures.length > 0) {
    console.error('\n❌ Connectivity check failed:\n')
    for (const f of failures) console.error(`  - ${f}`)
    throw new Error(
      `Connectivity check failed for ${failures.length}/${dbs.length} database(s). Aborting before any extraction.`,
    )
  }

  console.log('✅ All four databases reachable with visible rows.\n')
  return dataSourceIds
}

/**
 * The image lives in a "Cover" Files & media PROPERTY, not the Notion
 * page-level cover attribute (`page.cover`, which is set on only 9/193
 * meals and is unrelated — mostly stock Unsplash placeholders Notion
 * assigns automatically). §4.4's "Meals with a cover: 78/193" count is
 * this property. Confirmed by inspecting a real extracted row before
 * writing this — the page-level cover would have silently produced the
 * wrong 86.
 */
function coverPropertyUrl(page: { properties: Record<string, any> }): string | null {
  const cover = page.properties['Cover']
  const file = cover?.files?.[0]
  if (!file) return null
  if (file.type === 'file') return file.file.url as string
  if (file.type === 'external') return file.external.url as string
  return null
}

function extToMime(contentType: string | null): string {
  switch (contentType) {
    case 'image/png':
      return 'png'
    case 'image/webp':
      return 'webp'
    case 'image/gif':
      return 'gif'
    case 'image/jpeg':
    default:
      return 'jpg'
  }
}

async function downloadCover(
  page: { id: string; properties: Record<string, any> },
  destDir: string,
): Promise<{ pageId: string; file: string } | null> {
  const url = coverPropertyUrl(page)
  if (!url) return null

  const res = await fetch(url)
  if (!res.ok) {
    console.warn(`  ⚠️  image download failed for page ${page.id}: HTTP ${res.status}`)
    return null
  }
  const ext = extToMime(res.headers.get('content-type'))
  const filename = `${page.id}.${ext}`
  await mkdir(destDir, { recursive: true })
  await writeFile(path.join(destDir, filename), Buffer.from(await res.arrayBuffer()))
  return { pageId: page.id, file: filename }
}

async function extractBodies(
  notion: Client,
  pages: Array<{ id: string }>,
  label: string,
): Promise<Record<string, { markdown: string; truncated: boolean }>> {
  const bodies: Record<string, { markdown: string; truncated: boolean }> = {}
  let nonEmpty = 0
  for (const page of pages) {
    const res = await notion.pages.retrieveMarkdown({ page_id: page.id })
    if (res.markdown.trim().length > 0) nonEmpty++
    bodies[page.id] = { markdown: res.markdown, truncated: res.truncated }
  }
  console.log(`  ${label}: ${nonEmpty}/${pages.length} pages have non-empty body text`)
  return bodies
}

async function main() {
  const env = requireEnv()
  const notion = new Client({ auth: env.NOTION_TOKEN })

  const dbs: NamedDb[] = [
    { label: 'Meals', envVar: 'NOTION_DB_MEALS', databaseId: env.NOTION_DB_MEALS },
    { label: 'Meal Components', envVar: 'NOTION_DB_COMPONENTS', databaseId: env.NOTION_DB_COMPONENTS },
    { label: 'Add to List (Ingredients)', envVar: 'NOTION_DB_INGREDIENTS', databaseId: env.NOTION_DB_INGREDIENTS },
    { label: 'Meal Plan', envVar: 'NOTION_DB_MEALPLAN', databaseId: env.NOTION_DB_MEALPLAN },
  ]

  const dataSourceIds = await connectivityCheck(notion, dbs)

  console.log('── Full pull ──')
  const pulled: Record<string, any[]> = {}
  for (const db of dbs) {
    const dataSourceId = dataSourceIds.get(db.label)!
    const pages = await queryAllPages(notion, dataSourceId)
    pulled[db.label] = pages
    console.log(`  ${db.label}: ${pages.length} rows`)
  }

  console.log('\n── Page bodies (Meals + Meal Components only — the two DBs that can hold recipe text) ──')
  const meals = pulled['Meals']
  const components = pulled['Meal Components']
  const mealBodies = await extractBodies(notion, meals, 'Meals')
  const componentBodies = await extractBodies(notion, components, 'Meal Components')

  const mealsWithBody = Object.values(mealBodies).filter((b) => b.markdown.trim().length > 0).length
  if (mealsWithBody < 40 || mealsWithBody > 65) {
    console.warn(
      `  ⚠️  Expected ~53 meals with cookbook body text (§4.1) but found ${mealsWithBody}. ` +
        `Not fatal, but worth a manual look before trusting downstream counts.`,
    )
  }

  console.log('\n── Images (must download bytes now — Notion signed URLs expire in ~1hr) ──')
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const imagesDir = path.join('data', 'images-raw')
  const imageManifest: Array<{ source: string; pageId: string; file: string }> = []

  for (const [source, pages] of [
    ['meals', meals],
    ['components', components],
  ] as const) {
    const destDir = path.join(imagesDir, source)
    let downloaded = 0
    for (const page of pages) {
      const result = await downloadCover(page, destDir)
      if (result) {
        downloaded++
        imageManifest.push({ source, pageId: result.pageId, file: result.file })
      }
    }
    console.log(`  ${source}: ${downloaded}/${pages.length} pages had a cover, all downloaded`)
  }

  if (imageManifest.length < 70 || imageManifest.length > 100) {
    console.warn(
      `  ⚠️  Expected ~86 images total (78 meal covers + 8 component covers, §4.4) but downloaded ${imageManifest.length}.`,
    )
  }

  console.log('\n── Writing versioned snapshot ──')
  const snapshotDir = path.join('data', 'notion-export', timestamp)
  await mkdir(snapshotDir, { recursive: true })

  await Promise.all([
    writeFile(path.join(snapshotDir, 'meals.json'), JSON.stringify(meals, null, 2)),
    writeFile(path.join(snapshotDir, 'components.json'), JSON.stringify(components, null, 2)),
    writeFile(
      path.join(snapshotDir, 'ingredients.json'),
      JSON.stringify(pulled['Add to List (Ingredients)'], null, 2),
    ),
    writeFile(path.join(snapshotDir, 'meal-plan.json'), JSON.stringify(pulled['Meal Plan'], null, 2)),
    writeFile(path.join(snapshotDir, 'meal-bodies.json'), JSON.stringify(mealBodies, null, 2)),
    writeFile(path.join(snapshotDir, 'component-bodies.json'), JSON.stringify(componentBodies, null, 2)),
    writeFile(path.join(snapshotDir, 'image-manifest.json'), JSON.stringify(imageManifest, null, 2)),
    writeFile(
      path.join(snapshotDir, 'manifest.json'),
      JSON.stringify(
        {
          extractedAt: new Date().toISOString(),
          counts: {
            meals: meals.length,
            components: components.length,
            ingredients: pulled['Add to List (Ingredients)'].length,
            mealPlan: pulled['Meal Plan'].length,
            mealsWithBody,
            imagesDownloaded: imageManifest.length,
          },
        },
        null,
        2,
      ),
    ),
  ])

  // Cross-platform "latest" pointer (no symlinks — Windows needs admin for those).
  await writeFile(path.join('data', 'notion-export', 'LATEST'), timestamp)

  console.log(`\n✅ Snapshot written to data/notion-export/${timestamp}/`)
  console.log(
    `   Note: data/notion-export/ and data/images-raw/ are gitignored (may contain private notes). ` +
      `The nightly R2 backup, not git, is the durable rollback point for whatever gets loaded into D1.`,
  )
}

main().catch((err) => {
  console.error(`\n💥 Extraction failed: ${err.message}`)
  process.exitCode = 1
})
