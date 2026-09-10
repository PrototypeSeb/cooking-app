/**
 * One-time loader for data/snacks/snack-seed.json — the app's first
 * snack catalogue (see that file's header, and Agent F's task notes in
 * this session). Modelled on scripts/fix-ingredient-duplicates.ts's
 * "self-compute against whichever target it's pointed at" pattern and
 * scripts/transform.ts's insert()/sqlLiteral() helpers, but deliberately
 * NOT a wipe-and-reload like transform.ts — this only ever adds rows.
 *
 * Idempotent by construction, not just by ON CONFLICT:
 *   - Ingredients upsert by `name`. Every seed ingredient gets an
 *     `INSERT ... ON CONFLICT(name) DO NOTHING`, but this script also
 *     computes new-vs-existing client-side first (one SELECT name FROM
 *     ingredients) so the console report and the recipe_ingredients
 *     matching logic below both see accurate state without re-querying
 *     mid-run.
 *   - Every ingredient this script touches (new AND already-present —
 *     covers the case where some already exist from a prior partial run)
 *     gets a `pantry_state` row via a `SELECT id FROM ingredients WHERE
 *     name = ? AND NOT EXISTS (... already has one ...)` guard, so
 *     re-running is a safe no-op and no snack ingredient is ever left
 *     without pantry_state (the exact bug this script's own instructions
 *     call out in the existing recipe.create path).
 *   - Recipes upsert by `slug`. A recipe whose slug already exists is
 *     skipped ENTIRELY — no ON CONFLICT DO NOTHING at the row level would
 *     be enough on its own, because recipe_ingredients/recipe_steps have
 *     no uniqueness to conflict on. So "does this slug already exist" is
 *     decided once, client-side, before generating any SQL, and only
 *     genuinely-new recipes get their ingredient/step children emitted.
 *   - `recipe_ingredients.ingredient_id` is resolved by a `(SELECT id
 *     FROM ingredients WHERE name = ?)` subquery rather than a
 *     client-tracked id, so it correctly sees ingredients this same run
 *     just inserted (statements execute in order within a chunk, and
 *     chunks apply in order). Whether a row gets `ingredient_id` set (and
 *     `display_text` left NULL) or the reverse is decided client-side
 *     against (already-existing names) ∪ (this seed's own ingredient
 *     names) — every recipe ingredient in the shipped seed file resolves
 *     to one or the other, so no row is ever `display_text`-only in
 *     practice, but the fallback exists for whatever gets added later.
 *
 * Execution model matches fix-ingredient-duplicates.ts: shells out to
 * `wrangler d1 execute --file` via execFileSync with the same Windows
 * quoting workaround (shell:true doesn't escape args itself), chunked at
 * 200 statements/file as a conservative margin under D1's remote
 * per-request body-size ceiling (transform.ts uses 400 for a much larger
 * multi-thousand-statement run; this script's whole seed is a few hundred
 * statements total, so 200 is comfortably safe rather than tuned).
 *
 * Usage:
 *   node --env-file=.env scripts/load-snacks.ts [--local|--remote] [--dry-run]
 *     --local is the default. --dry-run computes and prints the report
 *     (new/skipped counts) without writing anything or shelling out to
 *     wrangler at all.
 */
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const CONFIG = ['--config', 'workers/api/wrangler.jsonc']
const SEED_PATH = path.join('data', 'snacks', 'snack-seed.json')
const CHUNK_SIZE = 200

// ── Seed file shape ──────────────────────────────────────────────────────

interface SeedIngredient {
  name: string
  aliases: string[]
  ingredientType: string | null
  groceryLocation: string[]
  defaultStore: string | null
  usageFrequency: string | null
  sourcingType: string | null
  defaultUnit: string | null
  containsAllergens: string[]
  preferredBrand: string | null
  category?: string // review-only; not written to D1
}

interface SeedRecipeIngredient {
  displayText: string
  ingredientName: string
  amount: number | null
  unit: string | null
  prepNote?: string
  ingredientGroup?: string
  isOptional?: boolean
}

interface SeedRecipeStep {
  position: number
  text: string
  durationMinutes: number | null
  isPassive: boolean
  station: string | null
  dependsOnSteps?: number[]
}

interface SeedRecipe {
  slug: string
  title: string
  mealType: string
  cuisine: string | null
  cookTimeMinutes: number | null
  prepTimeMinutes: number | null
  servings: number
  attributes: string[]
  equipment: string[]
  origin: string | null
  notes: string | null
  ingredients: SeedRecipeIngredient[]
  steps: SeedRecipeStep[]
}

interface SeedFile {
  generatedAt: string
  note: string
  ingredients: SeedIngredient[]
  recipes: SeedRecipe[]
}

// ── SQL literal helpers (same shape as scripts/transform.ts) ────────────
// Exported for scripts/load-snacks.test.ts — pure, no I/O.

export function sqlLiteral(value: string | number | boolean | null): string {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'boolean') return value ? '1' : '0'
  return `'${value.replace(/'/g, "''")}'`
}

export function jsonLiteral(arr: string[] | number[]): string {
  return JSON.stringify(arr)
}

export function insert(table: string, row: Record<string, string | number | boolean | null>, onConflict?: string): string {
  const cols = Object.keys(row)
  const vals = cols.map((c) => sqlLiteral(row[c]))
  return `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${vals.join(', ')})${onConflict ? ` ${onConflict}` : ''};`
}

/**
 * Client-side new-vs-already-present split, factored out of main() so it
 * can be unit tested without touching D1 or the filesystem. Mirrors the
 * exact logic main() runs against the real `existingNames`/`existingSlugs`
 * sets it gets back from wrangler.
 */
export function classifyIngredients<T extends { name: string }>(
  seedIngredients: T[],
  existingNames: Set<string>,
): { newIngredients: T[]; skippedIngredients: T[] } {
  return {
    newIngredients: seedIngredients.filter((i) => !existingNames.has(i.name)),
    skippedIngredients: seedIngredients.filter((i) => existingNames.has(i.name)),
  }
}

export function classifyRecipes<T extends { slug: string }>(
  seedRecipes: T[],
  existingSlugs: Set<string>,
): { newRecipes: T[]; skippedRecipes: T[] } {
  return {
    newRecipes: seedRecipes.filter((r) => !existingSlugs.has(r.slug)),
    skippedRecipes: seedRecipes.filter((r) => existingSlugs.has(r.slug)),
  }
}

// ── wrangler shelling (same pattern as fix-ingredient-duplicates.ts) ────

function q(arg: string): string {
  return `"${arg.replace(/"/g, '\\"')}"`
}

function run(args: string[], opts: { stdio?: 'inherit' } = {}): string {
  return execFileSync('npx', args.map(q), { encoding: 'utf8', shell: true, ...opts })
}

function d1Json(target: string, args: string[]): any {
  return JSON.parse(run(['wrangler', 'd1', 'execute', 'cooking-app-db', target, ...CONFIG, ...args, '--json']))
}

async function main() {
  const args = process.argv.slice(2)
  const dryRun = args.includes('--dry-run')
  const target = args.includes('--remote') ? '--remote' : '--local'

  const seed: SeedFile = JSON.parse(await readFile(SEED_PATH, 'utf8'))
  console.log(`Loaded ${SEED_PATH}: ${seed.ingredients.length} ingredients, ${seed.recipes.length} recipes (generated ${seed.generatedAt})`)

  console.log(`\nReading existing state from D1 (${target})...`)
  const existingIngredientNames = new Set<string>(
    (d1Json(target, ['--command', 'SELECT name FROM ingredients;'])[0].results as { name: string }[]).map((r) => r.name),
  )
  const existingRecipeSlugs = new Set<string>(
    (d1Json(target, ['--command', 'SELECT slug FROM recipes;'])[0].results as { slug: string }[]).map((r) => r.slug),
  )

  // ── Classify ingredients: new vs. already present ─────────────────────
  const { newIngredients, skippedIngredients } = classifyIngredients(seed.ingredients, existingIngredientNames)

  // Every name this seed knows about will exist in D1 after this run
  // (already there, or about to be inserted) — used to resolve
  // recipe_ingredients.ingredient_id vs. display_text below.
  const resolvableNames = new Set<string>([...existingIngredientNames, ...seed.ingredients.map((i) => i.name)])

  // ── Classify recipes: new vs. already present ──────────────────────────
  const { newRecipes, skippedRecipes } = classifyRecipes(seed.recipes, existingRecipeSlugs)

  let unresolvedIngredientRefs = 0
  for (const r of newRecipes) {
    for (const ri of r.ingredients) {
      if (!resolvableNames.has(ri.ingredientName)) unresolvedIngredientRefs++
    }
  }

  const newStepCount = newRecipes.reduce((n, r) => n + r.steps.length, 0)
  const newRecipeIngredientCount = newRecipes.reduce((n, r) => n + r.ingredients.length, 0)

  console.log('\n── Report ──')
  console.log(`Ingredients: ${newIngredients.length} new, ${skippedIngredients.length} already present`)
  console.log(`Recipes:     ${newRecipes.length} new, ${skippedRecipes.length} already present`)
  console.log(`  -> would insert ${newRecipeIngredientCount} recipe_ingredients rows, ${newStepCount} recipe_steps rows`)
  if (unresolvedIngredientRefs > 0) {
    console.log(`  ⚠️  ${unresolvedIngredientRefs} recipe_ingredients row(s) reference an ingredient name not found anywhere — will be inserted as display_text-only.`)
  }

  if (dryRun) {
    console.log('\nDry run only — nothing written to the database. Re-run without --dry-run to apply.')
    return
  }

  const nowIso = new Date().toISOString()
  const statements: string[] = []

  // ── 1. Ingredients (upsert by name) ────────────────────────────────────
  for (const ing of seed.ingredients) {
    statements.push(
      insert(
        'ingredients',
        {
          name: ing.name,
          aliases: jsonLiteral(ing.aliases ?? []),
          ingredient_type: ing.ingredientType,
          grocery_location: jsonLiteral(ing.groceryLocation ?? []),
          default_store: ing.defaultStore,
          cooking_roles: jsonLiteral([]),
          usage_frequency: ing.usageFrequency,
          sourcing_type: ing.sourcingType,
          default_unit: ing.defaultUnit,
          contains_allergens: jsonLiteral(ing.containsAllergens ?? []),
          substitutes: jsonLiteral([]),
          never_purchase: 0,
          updated_at: nowIso,
          preferred_brand: ing.preferredBrand,
        },
        'ON CONFLICT(name) DO NOTHING',
      ),
    )
  }

  // ── 2. pantry_state safety net — every seed ingredient, new or old ─────
  // Real bug precedent (see task notes): recipe.create's write path can
  // create an ingredient with no matching pantry_state row. Guard against
  // that here for every ingredient this script touches, not just the
  // ones it inserts this run.
  for (const ing of seed.ingredients) {
    statements.push(
      `INSERT INTO pantry_state (ingredient_id, status, updated_at) ` +
        `SELECT id, 'out_of_stock', ${sqlLiteral(nowIso)} FROM ingredients WHERE name = ${sqlLiteral(ing.name)} ` +
        `AND NOT EXISTS (SELECT 1 FROM pantry_state ps WHERE ps.ingredient_id = ingredients.id);`,
    )
  }

  // ── 3. Recipes + children (only for genuinely new slugs) ───────────────
  for (const r of newRecipes) {
    statements.push(
      insert(
        'recipes',
        {
          slug: r.slug,
          title: r.title,
          meal_type: r.mealType,
          cuisine: r.cuisine,
          cook_time_minutes: r.cookTimeMinutes,
          prep_time_minutes: r.prepTimeMinutes,
          servings: r.servings,
          attributes: jsonLiteral(r.attributes ?? []),
          equipment: jsonLiteral(r.equipment ?? []),
          origin: r.origin,
          notes: r.notes,
          recipe_verified: 1, // hand-authored this pass, not an AI draft awaiting review
        },
        'ON CONFLICT(slug) DO NOTHING',
      ),
    )

    for (const ri of r.ingredients) {
      const matched = resolvableNames.has(ri.ingredientName)
      const ingredientIdExpr = matched ? `(SELECT id FROM ingredients WHERE name = ${sqlLiteral(ri.ingredientName)})` : 'NULL'
      const displayText = matched ? null : ri.displayText
      statements.push(
        `INSERT INTO recipe_ingredients (recipe_id, ingredient_id, display_text, amount, unit, prep_note, ingredient_group, is_optional, display_order) ` +
          `SELECT (SELECT id FROM recipes WHERE slug = ${sqlLiteral(r.slug)}), ${ingredientIdExpr}, ${sqlLiteral(displayText)}, ` +
          `${sqlLiteral(ri.amount)}, ${sqlLiteral(ri.unit)}, ${sqlLiteral(ri.prepNote ?? null)}, ${sqlLiteral(ri.ingredientGroup ?? null)}, ` +
          `${ri.isOptional ? 1 : 0}, ${r.ingredients.indexOf(ri)};`,
      )
    }

    for (const step of r.steps) {
      statements.push(
        `INSERT INTO recipe_steps (recipe_id, step_number, text, duration_minutes, is_passive, depends_on_steps, station) ` +
          `SELECT (SELECT id FROM recipes WHERE slug = ${sqlLiteral(r.slug)}), ${step.position}, ${sqlLiteral(step.text)}, ` +
          `${sqlLiteral(step.durationMinutes)}, ${step.isPassive ? 1 : 0}, ${sqlLiteral(jsonLiteral(step.dependsOnSteps ?? []))}, ${sqlLiteral(step.station)};`,
      )
    }
  }

  // ── 4. Apply ─────────────────────────────────────────────────────────
  console.log(`\n── Applying ${statements.length} statements to D1 (${target}) ──`)
  const tmpDir = await mkdtemp(path.join(tmpdir(), 'cooking-app-load-snacks-'))
  const chunks: string[][] = []
  for (let i = 0; i < statements.length; i += CHUNK_SIZE) chunks.push(statements.slice(i, i + CHUNK_SIZE))

  for (const [i, chunk] of chunks.entries()) {
    const file = path.join(tmpDir, `chunk-${i}.sql`)
    await writeFile(file, chunk.join('\n'))
    run(['wrangler', 'd1', 'execute', 'cooking-app-db', target, ...CONFIG, '--file', file], { stdio: 'inherit' })
    console.log(`  chunk ${i + 1}/${chunks.length} applied`)
  }
  await rm(tmpDir, { recursive: true, force: true })

  // ── 5. Summary ───────────────────────────────────────────────────────
  console.log('\n── Summary ──')
  console.log(`Ingredients added: ${newIngredients.length} (skipped ${skippedIngredients.length} already present)`)
  console.log(`Recipes added:     ${newRecipes.length} (skipped ${skippedRecipes.length} already present)`)
  console.log(`recipe_ingredients inserted: ${newRecipeIngredientCount}`)
  console.log(`recipe_steps inserted:       ${newStepCount}`)
  console.log('\n✅ Snacks loaded.')
}

// Only auto-run when executed directly (`node .../load-snacks.ts`), not
// when imported — scripts/load-snacks.test.ts imports the pure helpers
// above and must not trigger a real wrangler/D1 call as a side effect of
// that import.
const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  main().catch((err) => {
    console.error(`\n💥 Failed: ${err.message}`)
    if (err.stderr) console.error(err.stderr.toString())
    if (err.stdout) console.error(err.stdout.toString())
    process.exitCode = 1
  })
}
