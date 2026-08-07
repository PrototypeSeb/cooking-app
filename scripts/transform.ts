/**
 * The real §9.3 transform — npm run db:load.
 *
 * Replaces Phase 0's scripts/seed-raw.ts, which was deliberately minimal
 * scaffolding for the backup/restore proof (title + slug only, see its
 * own header comment). This is the actual migration: unifies Meals +
 * Meal Components into `recipes`, converts cook-time buckets to minutes,
 * splits Tags into attributes/equipment, resolves the 5-meal component
 * discrepancy and the 10 "orphaned" components, parses the 59 real
 * cookbook/authored bodies (52 meals + 7 components) for quantities and
 * steps, and populates `recipe_ingredients` from Notion's ingredient
 * relations — still largely amount-free outside those 59, since §9.2's
 * AI enrichment (which fills the rest) is explicitly out of scope for
 * this read-only-browse phase. See docs/PROGRESS.md for that call.
 *
 * Run `npm run extract` first for a fresh snapshot. This script always
 * wipes the transform-owned tables and reloads from scratch — local D1's
 * Phase 0 raw-loaded rows (title/slug only, no notion_page_id) are
 * discarded, not built on top of, exactly as planned. Since Phase 2 (see
 * `assertSafeToWipe` below), it refuses to run at all once real
 * `meal_plans`/`grocery_lists` rows exist — rerunning would reassign every
 * recipe id out from under them — unless `--force` is passed explicitly.
 * It does NOT touch `users`, `meal_plans`, `meal_plan_entries`, `grocery_lists`,
 * `grocery_items`, or `grocery_item_sources` — those are Phase 2+.
 *
 * `images` IS wiped and reloaded here too, even though scripts/images.ts
 * owns populating it: recipe ids are reassigned every run (see below), so
 * any previous images rows would otherwise point at now-deleted recipes.
 * Run `npm run images:upload` again after every `db:load`.
 *
 * Recipe and ingredient ids are assigned explicitly in this script, not
 * left to AUTOINCREMENT, because recipe_ingredients/recipe_components/etc.
 * need to reference the right id *before* any INSERT has actually run
 * (this generates one offline SQL script, it doesn't query D1 back
 * mid-run). SQLite permits explicit values on an AUTOINCREMENT column —
 * it just remembers the high-water mark for future auto-assigned rows.
 *
 * Execution model matches seed-raw.ts: batched SQL through
 * `wrangler d1 execute --file`, `--local` by default, `--remote` opt-in,
 * with the same Windows execFileSync quoting workaround (shell:true does
 * not escape args itself). Statements are chunked into multiple files —
 * one big multi-thousand-statement file risks hitting D1's per-request
 * body-size limit once this is pointed at `--remote`.
 */
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

import {
  type NotionPage,
  checkboxOf,
  multiSelectOf,
  relationIds,
  richTextOf,
  selectOf,
  titleOf,
} from './transform/notion-props.ts'
import { slugifyAll } from './transform/slug.ts'
import {
  cookTimeBucketToMinutes,
  mapDefaultStore,
  mapUsageFrequency,
  splitRecipeLink,
  splitTags,
} from './transform/taxonomy.ts'
import { type ParsedCookbookBody, parseCookbookBody } from './transform/cookbook-parser.ts'
import { buildRecipeIngredientRows } from './transform/recipe-ingredients.ts'

type Body = { markdown: string; truncated: boolean }

// ── SQL literal helpers ────────────────────────────────────────────────

function sqlLiteral(value: string | number | boolean | null): string {
  if (value === null) return 'NULL'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'boolean') return value ? '1' : '0'
  return `'${value.replace(/'/g, "''")}'`
}

// Returns a plain JSON string (not yet SQL-quoted) — `insert()`'s own
// sqlLiteral() call does that quoting/escaping, same as every other
// string value. A JSON literal only ever contains double quotes, so
// there's no single-quote collision to worry about here.
function jsonLiteral(arr: string[]): string {
  return JSON.stringify(arr)
}

function insert(table: string, row: Record<string, string | number | boolean | null>): string {
  const cols = Object.keys(row)
  const vals = cols.map((c) => sqlLiteral(row[c]))
  return `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${vals.join(', ')});`
}

// ── Snapshot loading ────────────────────────────────────────────────────

async function latestSnapshotDir(): Promise<string> {
  const base = path.join('data', 'notion-export')
  const latest = (await readFile(path.join(base, 'LATEST'), 'utf8')).trim()
  return path.join(base, latest)
}

async function loadJson<T>(dir: string, file: string): Promise<T> {
  return JSON.parse(await readFile(path.join(dir, file), 'utf8')) as T
}

// ── Curated household_rules seed (D6 / CLAUDE.md's hard dietary rules) ──
// Deliberately a hand-checked list, not a name regex — an earlier /pork|
// bacon|ham/i pass over the real ingredient names matched "Graham
// Crackers" as "ham", which is exactly the kind of false positive a
// safety-relevant rule can't tolerate. Verified against the real 389-row
// master before writing this list.
const PORK_INGREDIENTS = ['Pork Shoulder', 'Ground Pork', 'Bacon Fat', 'Ham', 'Pork Sausage', 'Bacon']
const SHRIMP_INGREDIENTS = ['Shrimp']

// ── Report accumulator ───────────────────────────────────────────────────

interface Report {
  warnings: string[]
  counts: Record<string, number>
}

function warn(report: Report, message: string) {
  report.warnings.push(message)
  console.warn(`  ⚠️  ${message}`)
}

// This script always wipes and reassigns ids (see file header). That's free
// while `meal_plans`/`grocery_lists` are empty, but destructive the moment
// Phase 2 has real plan/grocery rows pointing at today's recipe ids — a
// rerun would silently repoint them at the wrong recipes. Refuse unless
// `--force` is passed explicitly, so that's a decision someone makes on
// purpose, not a default.
//
// Phase 4 adds a second, worse case. Everything this script wipes could
// previously be rebuilt from the Notion snapshot, so `--force` cost time and
// nothing else. §6.8's import, clone-and-vary and manual entry create
// recipes that **exist nowhere but this database** — no Notion page, no
// snapshot, no way back. Wiping those is unrecoverable data loss, not an
// expensive rerun, so they get their own named check rather than being
// covered incidentally by the plan/grocery one above (which would stop
// protecting them the moment a plan was ever cleared).
async function assertSafeToWipe(remote: boolean, force: boolean) {
  if (force) return
  const target = remote ? '--remote' : '--local'
  const q = (arg: string) => `"${arg.replace(/"/g, '\\"')}"`
  const output = execFileSync(
    'npx',
    [
      'wrangler', 'd1', 'execute', 'cooking-app-db', target,
      '--config', 'workers/api/wrangler.jsonc', '--json',
      '--command',
      'SELECT (SELECT COUNT(*) FROM meal_plans) meal_plans, (SELECT COUNT(*) FROM grocery_lists) grocery_lists, ' +
        "(SELECT COUNT(*) FROM recipes WHERE origin IN ('Web', 'Manual') OR parent_recipe_id IS NOT NULL) app_created;",
    ].map(q),
    { shell: true },
  ).toString()
  const [{ results }] = JSON.parse(output) as [{ results: [{ meal_plans: number; grocery_lists: number; app_created: number }] }]
  const { meal_plans, grocery_lists, app_created } = results[0]

  // Checked first and reported on its own: this one is not recoverable by
  // re-running anything, so it deserves its own sentence rather than being
  // buried in a list of counts.
  if (app_created > 0) {
    throw new Error(
      `Refusing to run: ${target} D1 holds ${app_created} recipe(s) created in the app — imported from the web, ` +
        'entered by hand, or cloned from another recipe. Those exist nowhere else: there is no Notion page and no ' +
        'extraction snapshot to reload them from, so wiping them loses them permanently. Export them first if you ' +
        'really mean to do this, then pass --force.',
    )
  }

  if (meal_plans > 0 || grocery_lists > 0) {
    throw new Error(
      `Refusing to run: ${target} D1 already has ${meal_plans} meal_plans and ${grocery_lists} grocery_lists row(s). ` +
        'db:load wipes and reassigns recipe ids, which would orphan or silently repoint that plan/grocery data. ' +
        'Pass --force if you really mean to discard it.',
    )
  }
}

async function main() {
  const remote = process.argv.includes('--remote')
  const force = process.argv.includes('--force')
  await assertSafeToWipe(remote, force)
  const dir = await latestSnapshotDir()
  console.log(`Transforming snapshot: ${dir}\n`)

  const meals = await loadJson<NotionPage[]>(dir, 'meals.json')
  const components = await loadJson<NotionPage[]>(dir, 'components.json')
  const ingredientPages = await loadJson<NotionPage[]>(dir, 'ingredients.json')
  const mealBodies = await loadJson<Record<string, Body>>(dir, 'meal-bodies.json')
  const componentBodies = await loadJson<Record<string, Body>>(dir, 'component-bodies.json')

  const report: Report = { warnings: [], counts: {} }
  const statements: string[] = []

  // ── 1. Wipe every transform-owned table ────────────────────────────
  statements.push('PRAGMA foreign_keys = OFF;')
  for (const table of [
    'household_rules',
    'component_stock',
    'pantry_state',
    'images',
    'recipe_steps',
    'recipe_components',
    'recipe_ingredients',
    'recipes',
    'ingredients',
  ]) {
    statements.push(`DELETE FROM ${table};`)
  }

  // ── 2. Ingredients ──────────────────────────────────────────────────
  console.log('── Ingredients ──')
  const ingredientLocalId = new Map<string, number>() // notion page id -> local id
  const ingredientName = new Map<string, string>() // notion page id -> name
  let nextIngredientId = 1
  let blankIngredientNames = 0
  const usedIngredientNames = new Set<string>()

  for (const page of ingredientPages) {
    const id = nextIngredientId++
    ingredientLocalId.set(page.id, id)

    let name = titleOf(page, 'Name')
    if (name.length === 0) {
      blankIngredientNames++
      name = `Untitled ingredient (${page.id.slice(0, 8)})`
    }
    let finalName = name
    let i = 2
    while (usedIngredientNames.has(finalName)) finalName = `${name} (${i++})`
    usedIngredientNames.add(finalName)
    ingredientName.set(page.id, finalName)

    const ingredientTypes = multiSelectOf(page, 'Ingredient Type')
    if (ingredientTypes.length > 1) {
      warn(report, `Ingredient "${finalName}" has ${ingredientTypes.length} Ingredient Type values — using the first`)
    }

    statements.push(
      insert('ingredients', {
        id,
        name: finalName,
        aliases: jsonLiteral([]), // none exist in Notion; §9.2's job to seed real ones
        ingredient_type: ingredientTypes[0] ?? null,
        grocery_location: jsonLiteral(multiSelectOf(page, 'Grocery Location')),
        default_store: mapDefaultStore(selectOf(page, 'Store')),
        cooking_roles: jsonLiteral(multiSelectOf(page, 'Cooking Role(s)')),
        // "How often I use these" is a Notion multi_select (confirmed via
        // the raw snapshot), not a select — reading it with selectOf()
        // silently returned null for all 389 rows (a real Phase 1 bug,
        // caught in Phase 2 before any plan data existed to make this
        // destructive to fix). Only the first value is used; the schema
        // column is single-valued and no ingredient in the live data
        // actually carries more than one.
        usage_frequency: mapUsageFrequency(multiSelectOf(page, 'How often I use these')[0] ?? null),
        sourcing_type: selectOf(page, 'Sourcing Type'),
        default_unit: null, // does not exist in Notion (§15)
        contains_allergens: jsonLiteral([]), // none exist in Notion; see peanut finding below
        substitutes: jsonLiteral([]), // §9.2's job
        notion_page_id: page.id,
      }),
    )

    statements.push(
      insert('pantry_state', {
        ingredient_id: id,
        status:
          selectOf(page, 'Stock Status') === 'In Stock'
            ? 'in_stock'
            : selectOf(page, 'Stock Status') === 'Out of Stock'
              ? 'out_of_stock'
              : 'out_of_stock', // 1 unset row (§4.6) — defaults to the column's own default
        manual_override: checkboxOf(page, 'Manual Override'),
      }),
    )
  }
  report.counts.ingredients = ingredientPages.length
  if (blankIngredientNames > 0) warn(report, `${blankIngredientNames} ingredient(s) had a blank title, loaded as "Untitled ingredient (...)"`)
  console.log(`  ${ingredientPages.length} ingredients, ${ingredientPages.length} pantry_state rows`)

  // ── 3. Recipes (meals + components unified, D1/D8) ─────────────────
  console.log('\n── Recipes ──')
  const allPages = [...meals, ...components]
  const componentPageIds = new Set(components.map((c) => c.id))

  const slugs = slugifyAll(allPages.map((p) => ({ title: titleOf(p), pageId: p.id })))
  const recipeLocalId = new Map<string, number>()
  let nextRecipeId = 1
  for (const page of allPages) recipeLocalId.set(page.id, nextRecipeId++)

  let blankTitles = 0
  let structuredCount = 0
  let freeTextCount = 0
  const cuisineSeen = new Set<string>()
  const mealTypeSeen = new Set<string>()

  // Deferred so recipe_ingredients/recipe_steps/recipe_components can be
  // built after every recipe has a local id (a component can be
  // referenced by a meal that appears earlier in the array).
  const deferredIngredientWork: Array<{ pageId: string; parsed: ParsedCookbookBody | null }> = []
  const deferredComponentLinks: Array<{ mealPageId: string; componentPageIds: string[]; isRequired: boolean }> = []

  for (const page of allPages) {
    const isComponent = componentPageIds.has(page.id)
    const localId = recipeLocalId.get(page.id)!
    const title = titleOf(page)
    if (title.length === 0) blankTitles++
    const displayTitle = title.length > 0 ? title : `Untitled (${page.id.slice(0, 8)})`

    const cuisine = selectOf(page, 'Cuisine')
    if (cuisine) cuisineSeen.add(cuisine)
    const mealType = selectOf(page, 'Meal Type')
    if (mealType) mealTypeSeen.add(mealType)

    const { attributes, equipment } = splitTags(multiSelectOf(page, 'Tags'))
    const { sourceCitation, sourceUrl } = splitRecipeLink(richTextOf(page, 'Recipe Link'))
    const cookTimeMinutes = cookTimeBucketToMinutes(selectOf(page, 'Cook Time'))

    const body = isComponent ? componentBodies[page.id] : mealBodies[page.id]
    const parsed = body && body.markdown.trim().length > 0 ? parseCookbookBody(body.markdown) : null
    if (parsed?.hasStructuredContent) structuredCount++
    else if (body && body.markdown.trim().length > 0) freeTextCount++

    let notes: string | null = null
    if (parsed?.notes) {
      notes = parsed.notes
    } else if (parsed && !parsed.hasStructuredContent && body) {
      // True free-text body (no headings at all) — the whole thing goes
      // to notes verbatim rather than being pretended into steps (§9.3
      // finding: this is the source of Phase 0's 65-vs-53 body-count gap).
      notes = body.markdown.trim()
    }

    statements.push(
      insert('recipes', {
        id: localId,
        slug: slugs.get(page.id)!,
        title: displayTitle,
        notion_page_id: page.id,
        meal_type: mealType,
        cuisine,
        cook_time_minutes: cookTimeMinutes,
        prep_time_minutes: parsed?.prepMinutes ?? null,
        servings: parsed?.servings ?? 2,
        attributes: jsonLiteral(attributes),
        equipment: jsonLiteral(equipment),
        origin: selectOf(page, 'Origin'),
        source_citation: sourceCitation,
        source_url: sourceUrl,
        is_component: isComponent,
        // A recipe is "verified" here if it carries real authored content
        // (a cookbook body or the household's own free-text notes) rather
        // than being an AI draft — no §9.2 generation has run yet, so
        // `false` for everything else means "no recipe written", not
        // "unconfirmed AI draft". The UI must render those as two
        // different states; see docs/PROGRESS.md.
        recipe_verified: parsed?.hasStructuredContent ?? false,
        notes,
        created_at: page.created_time,
      }),
    )

    deferredIngredientWork.push({ pageId: page.id, parsed })

    if (!isComponent) {
      const linkedComponentIds = relationIds(page, '🥩 Meal Components')
      if (linkedComponentIds.length > 0) {
        deferredComponentLinks.push({
          mealPageId: page.id,
          componentPageIds: linkedComponentIds,
          isRequired: checkboxOf(page, 'Requires Component?'),
        })
      }
    } else {
      statements.push(insert('component_stock', { recipe_id: localId, in_stock: checkboxOf(page, 'In Stock') }))
    }
  }
  report.counts.recipes = allPages.length
  if (blankTitles > 0) warn(report, `${blankTitles} recipe(s) had a blank title, loaded as "Untitled (...)" — needs manual cleanup in Notion`)
  console.log(`  ${allPages.length} recipes (${meals.length} meals + ${components.length} components)`)
  console.log(`  ${structuredCount} with real parsed content (steps + ingredients), ${freeTextCount} with free-text notes only`)

  // ── 4. recipe_components — resolves the 5-meal discrepancy ─────────
  // The link is the truth; `Requires Component?` becomes is_required.
  // All 45 link rows load regardless of the checkbox (§9.3 reconciliation).
  console.log('\n── recipe_components ──')
  let componentLinkCount = 0
  const seenLinks = new Set<string>()
  for (const { mealPageId, componentPageIds: linkedIds, isRequired } of deferredComponentLinks) {
    const mealLocalId = recipeLocalId.get(mealPageId)!
    for (const componentPageId of linkedIds) {
      const componentLocalId = recipeLocalId.get(componentPageId)
      if (componentLocalId === undefined) {
        warn(report, `Meal ${mealPageId} links to unknown component page ${componentPageId} — skipped`)
        continue
      }
      const key = `${mealLocalId}|${componentLocalId}`
      if (seenLinks.has(key)) continue
      seenLinks.add(key)
      statements.push(
        insert('recipe_components', {
          recipe_id: mealLocalId,
          component_recipe_id: componentLocalId,
          is_required: isRequired,
        }),
      )
      componentLinkCount++
    }
  }
  report.counts.recipe_components = componentLinkCount
  console.log(`  ${componentLinkCount} links`)

  // ── 5. recipe_ingredients + recipe_steps ────────────────────────────
  console.log('\n── recipe_ingredients + recipe_steps ──')
  let relationLinkRows = 0
  let extraDisplayTextRows = 0
  let stepRows = 0
  let recipesWithSteps = 0
  let danglingIngredientLinks = 0
  let zeroIngredientRecipes = 0

  for (const page of allPages) {
    const localId = recipeLocalId.get(page.id)!
    const linked = relationIds(page, 'Ingredients')
      .map((pageId) => {
        const id = ingredientLocalId.get(pageId)
        if (id === undefined) {
          danglingIngredientLinks++
          return null
        }
        return { id, name: ingredientName.get(pageId)! }
      })
      .filter((x): x is { id: number; name: string } => x !== null)

    if (linked.length === 0) zeroIngredientRecipes++

    const parsed = deferredIngredientWork.find((w) => w.pageId === page.id)!.parsed
    const rows = buildRecipeIngredientRows(linked, parsed)

    for (const row of rows) {
      if (row.ingredientId !== null) relationLinkRows++
      else extraDisplayTextRows++
      statements.push(
        insert('recipe_ingredients', {
          recipe_id: localId,
          ingredient_id: row.ingredientId,
          display_text: row.displayText,
          amount: row.amount,
          unit: row.unit,
          prep_note: row.prepNote,
          ingredient_group: row.ingredientGroup,
          is_optional: row.isOptional,
          display_order: row.displayOrder,
        }),
      )
    }

    if (parsed?.hasStructuredContent && parsed.steps.length > 0) {
      recipesWithSteps++
      parsed.steps.forEach((text, i) => {
        stepRows++
        statements.push(insert('recipe_steps', { recipe_id: localId, step_number: i + 1, text }))
      })
    }
  }
  report.counts.recipe_ingredients_from_relations = relationLinkRows
  report.counts.recipe_ingredients_extra = extraDisplayTextRows
  report.counts.recipe_steps = stepRows
  console.log(`  ${relationLinkRows} rows from Notion's Ingredients relation, ${extraDisplayTextRows} extra display_text-only rows from cookbook bodies`)
  console.log(`  ${stepRows} recipe_steps rows across ${recipesWithSteps} recipes`)
  if (danglingIngredientLinks > 0) warn(report, `${danglingIngredientLinks} ingredient relation link(s) pointed at an unknown page — skipped`)
  if (zeroIngredientRecipes !== 2) {
    warn(report, `Expected exactly 2 recipes with zero linked ingredients (§4.8), found ${zeroIngredientRecipes}`)
  }

  // ── 6. household_rules (D6) ─────────────────────────────────────────
  console.log('\n── household_rules (D6 dietary hard rules) ──')
  let rulesInserted = 0

  const peanutIngredient = [...ingredientName.values()].find((n) => /peanut/i.test(n))
  if (!peanutIngredient) {
    warn(
      report,
      'No ingredient named after peanuts exists in the 389-row ingredients master. ' +
        'The D6/CLAUDE.md "no peanuts, ever" rule CANNOT be structurally enforced until one ' +
        'is added and a household_rules row (never_recommend) references it. Not inserted as ' +
        'a null-ingredient_id placeholder — that would look like enforcement exists when it ' +
        "doesn't. (The cookbook bodies do mention peanuts — as one of several optional oil " +
        'choices, and twice as an explicitly omitted allergen — both handled safely by the ' +
        'parser; see scripts/transform/cookbook-parser.ts.)',
    )
  }

  for (const name of PORK_INGREDIENTS) {
    const pageId = [...ingredientName.entries()].find(([, n]) => n === name)?.[0]
    if (!pageId) {
      warn(report, `household_rules: expected pork-adjacent ingredient "${name}" not found in master`)
      continue
    }
    statements.push(
      insert('household_rules', {
        rule_type: 'solo_lunch_only',
        ingredient_id: ingredientLocalId.get(pageId)!,
        scope: null,
        note: 'Pork only in lunch slots (CLAUDE.md non-negotiable)',
      }),
    )
    rulesInserted++
  }
  for (const name of SHRIMP_INGREDIENTS) {
    const pageId = [...ingredientName.entries()].find(([, n]) => n === name)?.[0]
    if (!pageId) {
      warn(report, `household_rules: expected ingredient "${name}" not found in master`)
      continue
    }
    statements.push(
      insert('household_rules', {
        rule_type: 'minimize',
        ingredient_id: ingredientLocalId.get(pageId)!,
        scope: null,
        note: 'Minimize shrimp (Sebastian + Maizah preference)',
      }),
    )
    rulesInserted++
  }
  report.counts.household_rules = rulesInserted
  console.log(`  ${rulesInserted} rules inserted (pork solo_lunch_only ×${PORK_INGREDIENTS.length}, shrimp minimize ×${SHRIMP_INGREDIENTS.length})`)

  statements.push('PRAGMA foreign_keys = ON;')

  // ── 7. Fail loudly on drift from §4's audited counts ────────────────
  console.log('\n── Verifying against §4 audit numbers ──')
  const expectations: Array<[string, number, number]> = [
    ['recipes', report.counts.recipes, 232],
    ['ingredients', report.counts.ingredients, 389],
    ['recipe_components', report.counts.recipe_components, 45],
    ['recipe_ingredients (from relations)', report.counts.recipe_ingredients_from_relations, 1994],
  ]
  let allMatch = true
  for (const [label, actual, expected] of expectations) {
    const ok = actual === expected
    allMatch = allMatch && ok
    console.log(`  ${ok ? '✅' : '❌'} ${label}: expected ${expected}, got ${actual}`)
  }
  if (!allMatch) {
    throw new Error('Transform aborted — at least one headline count drifted from the §4 audit. Fix before loading.')
  }
  if (cuisineSeen.size > 20) warn(report, `Saw ${cuisineSeen.size} distinct cuisine values, expected ≤20 live values (§4.6)`)
  console.log(`  (${cuisineSeen.size} distinct cuisines, ${mealTypeSeen.size} distinct meal types seen — informational)`)

  // ── 8. Apply ─────────────────────────────────────────────────────────
  const target = remote ? '--remote' : '--local'
  console.log(`\n── Applying ${statements.length} statements to D1 (${target}) ──`)

  const tmpDir = await mkdtemp(path.join(tmpdir(), 'cooking-app-transform-'))
  const q = (arg: string) => `"${arg.replace(/"/g, '\\"')}"`
  const CHUNK_SIZE = 400 // conservative — D1's remote HTTP execute has a request-size ceiling
  const chunks: string[][] = []
  for (let i = 0; i < statements.length; i += CHUNK_SIZE) chunks.push(statements.slice(i, i + CHUNK_SIZE))

  for (const [i, chunk] of chunks.entries()) {
    const file = path.join(tmpDir, `chunk-${i}.sql`)
    await writeFile(file, chunk.join('\n'))
    execFileSync(
      'npx',
      ['wrangler', 'd1', 'execute', 'cooking-app-db', target, '--config', 'workers/api/wrangler.jsonc', '--file', file].map(q),
      { stdio: 'inherit', shell: true },
    )
    console.log(`  chunk ${i + 1}/${chunks.length} applied`)
  }
  await rm(tmpDir, { recursive: true, force: true })

  // ── 9. Summary ───────────────────────────────────────────────────────
  console.log('\n── Summary ──')
  console.log(JSON.stringify(report.counts, null, 2))
  if (report.warnings.length > 0) {
    console.log(`\n${report.warnings.length} warning(s):`)
    for (const w of report.warnings) console.log(`  - ${w}`)
  }
  console.log('\n✅ Transform loaded.')
}

main().catch((err) => {
  console.error(`\n💥 Transform failed: ${err.message}`)
  // execFileSync captures the child's stdout/stderr onto the thrown error
  // rather than printing it — surface it, or a wrangler-side failure (auth,
  // network, a bad query) shows only the generic "Command failed" message.
  if (err.stderr) console.error(err.stderr.toString())
  if (err.stdout) console.error(err.stdout.toString())
  process.exitCode = 1
})
