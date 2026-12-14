/**
 * Read-only real-catalog duplicate candidate calibration script for Phase 3.
 *
 * Queries `ingredients` (with recipe usage counts) and
 * `ingredient_duplicate_dismissals` from local or remote D1, runs
 * `classifyIngredientPair` across all pairs, prints every surfaced pair
 * (active + dismissed), and logs a sample of raw near-edit-distance pairs
 * blocked by the precision guards.
 *
 * Strictly read-only: performs zero database writes.
 *
 * Usage:
 *   node --env-file=.env scripts/audit-duplicate-candidates.ts [--local|--remote]
 */
import { execFileSync } from 'node:child_process'
import { classifyIngredientPair, damerauLevenshtein, type DuplicateKind } from '../shared/ingredient-fuzzy.ts'
import { canonicalIngredientKey } from '../shared/ingredients.ts'

const CONFIG = ['--config', 'workers/api/wrangler.jsonc']

function q(arg: string): string {
  return `"${arg.replace(/"/g, '\\"')}"`
}

function d1Json(target: string, sql: string): unknown[] {
  const raw = execFileSync(
    'npx',
    ['wrangler', 'd1', 'execute', 'cooking-app-db', target, ...CONFIG, '--command', sql, '--json'].map(q),
    { encoding: 'utf8', shell: true },
  )
  const idx = raw.indexOf('[')
  if (idx === -1) throw new Error(`Unexpected wrangler output: ${raw.slice(0, 200)}`)
  return JSON.parse(raw.slice(idx)) as unknown[]
}

interface IngredientRow {
  id: number
  name: string
  usage_count: number
}

interface DismissalRow {
  ingredient_a_id: number
  ingredient_b_id: number
}

interface CandidatePair {
  kind: DuplicateKind
  a: IngredientRow
  b: IngredientRow
  dismissed: boolean
}

function main() {
  const args = process.argv.slice(2)
  const target = args.includes('--remote') ? '--remote' : '--local'

  const [ingRes, dismissalRes] = [
    d1Json(
      target,
      `SELECT i.id, i.name, (SELECT COUNT(*) FROM recipe_ingredients ri WHERE ri.ingredient_id = i.id) AS usage_count FROM ingredients i ORDER BY i.name;`,
    ) as Array<{ results: IngredientRow[] }>,
    d1Json(target, `SELECT ingredient_a_id, ingredient_b_id FROM ingredient_duplicate_dismissals;`) as Array<{
      results: DismissalRow[]
    }>,
  ]

  const all = ingRes[0].results
  const dismissals = dismissalRes[0].results
  const dismissedSet = new Set(dismissals.map((d) => `${d.ingredient_a_id}:${d.ingredient_b_id}`))
  const isDismissed = (id1: number, id2: number) =>
    dismissedSet.has(`${Math.min(id1, id2)}:${Math.max(id1, id2)}`)

  const surfaced: CandidatePair[] = []
  const blockedNearEdits: Array<{ a: IngredientRow; b: IngredientRow; dist: number }> = []

  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i]
      const b = all[j]
      const kind = classifyIngredientPair(a.name, b.name)
      if (kind !== null) {
        const [first, second] = a.usage_count >= b.usage_count ? [a, b] : [b, a]
        surfaced.push({ kind, a: first, b: second, dismissed: isDismissed(a.id, b.id) })
      } else {
        const ca = canonicalIngredientKey(a.name)
        const cb = canonicalIngredientKey(b.name)
        if (ca && cb && Math.abs(ca.length - cb.length) <= 2) {
          const dist = damerauLevenshtein(ca, cb)
          if (dist > 0 && dist <= 2) {
            blockedNearEdits.push({ a, b, dist })
          }
        }
      }
    }
  }

  const order: Record<DuplicateKind, number> = { identical: 0, contained: 1, synonym: 2, typo: 3 }
  surfaced.sort((x, y) => order[x.kind] - order[y.kind] || x.a.name.localeCompare(y.a.name))

  const active = surfaced.filter((p) => !p.dismissed)
  const skippedDismissed = surfaced.filter((p) => p.dismissed)

  const countByKind = (list: CandidatePair[]) => ({
    identical: list.filter((p) => p.kind === 'identical').length,
    contained: list.filter((p) => p.kind === 'contained').length,
    synonym: list.filter((p) => p.kind === 'synonym').length,
    typo: list.filter((p) => p.kind === 'typo').length,
  })

  console.log(`\nDuplicate Candidate Dry-Run Calibration (${target}):`)
  console.log(`  Master ingredients:      ${all.length}`)
  console.log(`  Stored dismissals:       ${dismissals.length}`)
  console.log(`  Active surfaced pairs:   ${active.length} ${JSON.stringify(countByKind(active))}`)
  console.log(`  Dismissed pairs skipped: ${skippedDismissed.length}`)

  if (active.length === 0) {
    console.log('\n  (No active pairs surfaced.)')
  } else {
    console.log('\n  Active surfaced pairs:')
    for (const p of active) {
      console.log(
        `    [${p.kind.padEnd(9)}] #${p.a.id} "${p.a.name}" (${p.a.usage_count})  <->  #${p.b.id} "${p.b.name}" (${p.b.usage_count})`,
      )
    }
  }

  if (skippedDismissed.length > 0) {
    console.log('\n  Dismissed pairs suppressed:')
    for (const p of skippedDismissed) {
      console.log(
        `    [${p.kind.padEnd(9)}] #${p.a.id} "${p.a.name}" (${p.a.usage_count})  <->  #${p.b.id} "${p.b.name}" (${p.b.usage_count}) [DISMISSED]`,
      )
    }
  }

  console.log(`\n  Raw near-edit-distance (<= 2) pairs blocked by precision guards: ${blockedNearEdits.length}`)
  for (const b of blockedNearEdits.slice(0, 25)) {
    console.log(`    [dist=${b.dist}] #${b.a.id} "${b.a.name}"  =/=  #${b.b.id} "${b.b.name}"`)
  }
}

main()
