/**
 * Minimal raw loader — npm run db:seed.
 *
 * NOT the §9.3 transform. This exists for exactly one reason: Phase 0's
 * exit criterion is "restore proven" (PRD §10), and proving a restore
 * needs real rows in D1, not synthetic ones. This script does the
 * smallest honest thing that satisfies that — title + slug only, straight
 * from the latest Notion extraction snapshot. No unit normalization, no
 * cuisine cleanup, no component reconciliation, no ingredient linking.
 * All of that is real Phase 1 work and doing a shortcut version of it
 * here would just have to be redone properly later.
 *
 * Loads into D1 by shelling out to `wrangler d1 execute` — there's no
 * Node-native way to hit a D1 binding outside the Workers runtime, and
 * that's exactly what Wrangler's CLI is for.
 */
import { readFile, writeFile, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

type NotionPage = { id: string; properties: Record<string, any> }

function titleOf(page: NotionPage): string {
  for (const val of Object.values(page.properties)) {
    if (val.type === 'title') {
      const text = val.title.map((t: any) => t.plain_text).join('')
      return text.trim()
    }
  }
  return ''
}

function slugify(title: string, fallbackId: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return base.length > 0 ? base : `untitled-${fallbackId.slice(0, 8)}`
}

function sqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

async function latestSnapshotDir(): Promise<string> {
  const base = path.join('data', 'notion-export')
  const latest = (await readFile(path.join(base, 'LATEST'), 'utf8')).trim()
  return path.join(base, latest)
}

async function main() {
  const dir = await latestSnapshotDir()
  console.log(`Loading raw data from ${dir}`)

  const meals: NotionPage[] = JSON.parse(await readFile(path.join(dir, 'meals.json'), 'utf8'))
  const components: NotionPage[] = JSON.parse(await readFile(path.join(dir, 'components.json'), 'utf8'))
  const ingredients: NotionPage[] = JSON.parse(await readFile(path.join(dir, 'ingredients.json'), 'utf8'))

  const statements: string[] = []
  const usedSlugs = new Set<string>()
  let blankTitles = 0

  function uniqueSlug(title: string, id: string): string {
    let slug = slugify(title, id)
    let i = 2
    while (usedSlugs.has(slug)) {
      slug = `${slugify(title, id)}-${i++}`
    }
    usedSlugs.add(slug)
    return slug
  }

  for (const page of [...meals, ...components]) {
    const isComponent = components.includes(page)
    const title = titleOf(page)
    if (title.length === 0) blankTitles++
    const displayTitle = title.length > 0 ? title : `Untitled (${page.id.slice(0, 8)})`
    const slug = uniqueSlug(title, page.id)
    statements.push(
      `INSERT INTO recipes (slug, title, is_component) VALUES (${sqlString(slug)}, ${sqlString(displayTitle)}, ${isComponent ? 1 : 0});`,
    )
  }

  const usedNames = new Set<string>()
  let blankIngredientNames = 0
  for (const page of ingredients) {
    let name = titleOf(page)
    if (name.length === 0) {
      blankIngredientNames++
      name = `Untitled ingredient (${page.id.slice(0, 8)})`
    }
    // ingredients.name is UNIQUE — Notion data could theoretically collide
    // (it doesn't, in practice, per §4 audit, but degrade safely rather
    // than let one collision abort the whole load).
    let finalName = name
    let i = 2
    while (usedNames.has(finalName)) finalName = `${name} (${i++})`
    usedNames.add(finalName)
    statements.push(`INSERT INTO ingredients (name) VALUES (${sqlString(finalName)});`)
  }

  console.log(
    `Prepared ${statements.length} inserts: ${meals.length} meals + ${components.length} components → recipes, ${ingredients.length} → ingredients.`,
  )
  if (blankTitles > 0) console.log(`  (${blankTitles} recipe(s) had a blank Notion title — loaded as "Untitled (...)")`)
  if (blankIngredientNames > 0)
    console.log(`  (${blankIngredientNames} ingredient(s) had a blank Notion title — loaded as "Untitled ingredient (...)")`)

  const tmpDir = await mkdtemp(path.join(tmpdir(), 'cooking-app-seed-'))
  const sqlFile = path.join(tmpDir, 'seed.sql')
  await writeFile(sqlFile, statements.join('\n'))

  const target = process.argv.includes('--remote') ? '--remote' : '--local'
  console.log(`Applying to D1 (${target})...`)
  // shell:true (needed on Windows to resolve npx.cmd) doesn't escape args
  // itself, so any arg with a space has to be quoted or it splits in two.
  const q = (arg: string) => `"${arg.replace(/"/g, '\\"')}"`
  execFileSync(
    'npx',
    ['wrangler', 'd1', 'execute', 'cooking-app-db', target, '--config', 'workers/api/wrangler.jsonc', '--file', sqlFile].map(
      q,
    ),
    { stdio: 'inherit', shell: true },
  )

  console.log('✅ Raw seed loaded.')
}

main().catch((err) => {
  console.error(`💥 Seed failed: ${err.message}`)
  process.exitCode = 1
})
