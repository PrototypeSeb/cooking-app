/**
 * GET /api/cleanup/unmatched — Phase 8's ingredient-cleanup queue. Serves
 * the ~151 distinct unmatched-text groups behind Phase 7's headline finding
 * (docs/PROGRESS.md): the grocery list's duplicate/junk lines are 261
 * `recipe_ingredients` rows with `ingredient_id IS NULL`, not bad
 * `ingredients` records. This endpoint groups those rows by normalized text
 * and ranks each group against the ingredient master so the client can offer
 * a one-tap "link" / "never buy" decision per group — see
 * `ingredients/text-rules.ts` for what actually happens when the user picks
 * one.
 *
 * ## One request, no server-side pagination
 *
 * ~151 groups at roughly 200 bytes each is the same scale as the 232-recipe
 * library and the 389-row ingredient master this codebase already fetches
 * whole in one shot (`listRecipes`, `getAllIngredients`) — nowhere near
 * where pagination starts paying for itself. Paginating would cost extra
 * round trips against §8.4a's "fewer round trips on a weak connection"
 * priority, the same reasoning `getIngredientDetail` and `getAllIngredients`
 * already lean on. Worse, offset-based paging over a set the user is
 * actively shrinking (resolving group N removes it from the queue) silently
 * skips whatever slides into the position an already-resolved row vacated —
 * a correctness bug, not just a performance one. The client batches the
 * full list to 20 at a time itself; the server just hands over everything
 * once.
 *
 * ## Why `matchDescriptor` is reused, not reimplemented
 *
 * `import/match.ts`'s docblock explains the design rule this screen is
 * built on: "bias toward asking" — it only auto-links when genuinely
 * confident and surfaces ties instead of resolving them, because a wrong
 * confident match is expensive (a silently incorrect ingredient link) and an
 * `unmatched`/`ambiguous` outcome is cheap (one tap). This cleanup queue is
 * exactly the human-confirmation surface that design was built to feed.
 * Nothing in this file auto-applies a suggestion — every group still needs
 * an explicit `ingredient.link_text` / `text.set_never_purchase` op from the
 * client. That is Sebastian's explicit decision from Phase 8's scoping
 * conversation, not an oversight.
 */
import { matchDescriptor, type MasterIngredient, type MatchConfidence } from '../import/match'
import { textRuleKey } from '../ingredients/text-rules'

interface UnmatchedRow {
  id: number
  display_text: string
  slug: string
  title: string
}

interface IngredientMasterRow {
  id: number
  name: string
  aliases: string
}

interface TextRuleKeyRow {
  normalized_text: string
  action?: string
  ingredient_id?: number | null
}

interface RecipeRef {
  slug: string
  title: string
}

interface Group {
  normalizedText: string
  sampleText: string
  lineCount: number
  recipes: RecipeRef[]
}

const MAX_RECIPES_PER_GROUP = 3

function parseAliases(text: string): string[] {
  try {
    const parsed = JSON.parse(text)
    return Array.isArray(parsed) ? (parsed as string[]) : []
  } catch {
    return []
  }
}

export async function getUnmatchedIngredientText(db: D1Database): Promise<Response> {
  const [unmatchedResult, masterResult, rulesResult] = await Promise.all([
    db
      .prepare(
        `SELECT ri.id, ri.display_text, r.slug, r.title
           FROM recipe_ingredients ri
           JOIN recipes r ON r.id = ri.recipe_id
          WHERE ri.ingredient_id IS NULL AND ri.display_text IS NOT NULL;`,
      )
      .all<UnmatchedRow>(),
    db.prepare(`SELECT id, name, aliases FROM ingredients;`).all<IngredientMasterRow>(),
    // Only suppress 'never_purchase' rules here — never hide unlinked rows
    // whose text happens to match an older 'link' or 'split' rule!
    db.prepare(`SELECT normalized_text, action, ingredient_id FROM ingredient_text_rules;`).all<TextRuleKeyRow>(),
  ])

  const decidedKeys = new Set(
    rulesResult.results
      .filter((r) => r.action === 'never_purchase')
      .map((r) => r.normalized_text),
  )
  const linkRuleTargetByKey = new Map<string, number>(
    rulesResult.results
      .filter((r): r is TextRuleKeyRow & { ingredient_id: number } => r.action === 'link' && typeof r.ingredient_id === 'number')
      .map((r) => [r.normalized_text, r.ingredient_id]),
  )

  // Group by textRuleKey (normalizeForMatch), the SAME normalizer
  // ingredient_text_rules is keyed by — imported, not reimplemented, so a
  // group here always corresponds 1:1 with the rule row a link/never-buy op
  // against it will create or find. See text-rules.ts's header for why this
  // specific normalizer (not grocery/aggregate.ts's weaker display one).
  const groupsByKey = new Map<string, Group>()
  for (const row of unmatchedResult.results) {
    const key = textRuleKey(row.display_text)
    if (decidedKeys.has(key)) continue

    let group = groupsByKey.get(key)
    if (!group) {
      group = { normalizedText: key, sampleText: row.display_text, lineCount: 0, recipes: [] }
      groupsByKey.set(key, group)
    }
    group.lineCount += 1
    if (!group.recipes.some((r) => r.slug === row.slug)) {
      group.recipes.push({ slug: row.slug, title: row.title })
    }
  }

  const master: MasterIngredient[] = masterResult.results.map((r) => ({
    id: r.id,
    name: r.name,
    aliases: parseAliases(r.aliases),
  }))

  const masterById = new Map(master.map((m) => [m.id, m]))

  const groups = Array.from(groupsByKey.values())
    .sort((a, b) => b.lineCount - a.lineCount || a.sampleText.toLowerCase().localeCompare(b.sampleText.toLowerCase()))
    .map((group) => {
      const ruleTargetId = linkRuleTargetByKey.get(group.normalizedText)
      const ruleTarget = ruleTargetId !== undefined ? masterById.get(ruleTargetId) : undefined
      if (ruleTarget) {
        return {
          normalizedText: group.normalizedText,
          sampleText: group.sampleText,
          lineCount: group.lineCount,
          recipes: group.recipes.slice(0, MAX_RECIPES_PER_GROUP),
          confidence: 'alias' as MatchConfidence,
          suggestion: { id: ruleTarget.id, name: ruleTarget.name },
          alternatives: [],
        }
      }
      const { ingredient, confidence, suggestions } = matchDescriptor(group.sampleText, master)
      return {
        normalizedText: group.normalizedText,
        sampleText: group.sampleText,
        lineCount: group.lineCount,
        recipes: group.recipes.slice(0, MAX_RECIPES_PER_GROUP),
        confidence,
        suggestion: ingredient ? { id: ingredient.id, name: ingredient.name } : null,
        alternatives: suggestions.map((s) => ({ id: s.id, name: s.name })),
      }
    })

  const suggestedConfidences: MatchConfidence[] = ['exact', 'alias', 'synonym', 'contained']
  const suggested = groups.filter((g) => suggestedConfidences.includes(g.confidence)).length
  const undecided = groups.length - suggested

  // totals.groups === groups.length is deliberate, not incidental — the
  // client's progress header reads `totals` and its list reads `groups`
  // separately, and those two must never be able to disagree. Both counts
  // are derived from the exact same post-exclusion `groups` array, so they
  // can't drift apart even if a future edit changes what gets excluded
  // above.
  const totals = {
    groups: groups.length,
    lines: groups.reduce((sum, g) => sum + g.lineCount, 0),
    suggested,
    undecided,
  }

  return Response.json({ totals, groups })
}
