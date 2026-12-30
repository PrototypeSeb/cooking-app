/**
 * §6.4 guided pick — "the headline missing feature", and §6.4.1's breakfast
 * rotation + nudge.
 *
 * `POST /api/pick` is a READ. It writes nothing, holds no session, and
 * returns a shortlist that is a pure function of (library, rules, plan,
 * inputs, seed). Reroll and lock are the same endpoint called again with a
 * different seed and an updated `locked`/`exclude` — which is why "reroll
 * any single card without losing the others" needs no server-side wizard
 * state and no cleanup path for abandoned picks. Accepting a shortlist
 * writes through the existing `plan.add_entry` op (routes/ops.ts): guided
 * pick introduces no new write path at all.
 *
 * It is also deliberately online-only. The recommender needs the whole
 * library, and §8.4 explicitly excludes the full library from the offline
 * cache — so the client fails fast with the same honest `OfflineError`
 * message the Recipes tab uses, rather than hanging (docs/PROGRESS.md's
 * Phase 2B Addendum 2).
 */
import { getOrCreateCurrentPlan } from '../grocery/plan-lookup'
import type { DietaryRule } from '../grocery/rules'
import { isComponentStocked } from '../pantry/expiry'
import { autoFillBreakfasts, selectNudge, type RotationEntry, type SuggestionRecord } from '../pick/breakfast'
import { buildShortlist, type LockedCard, type ShortlistCard } from '../pick/shortlist'
import { DEFAULT_INPUTS, effortTier, type Candidate, type PickInputs, type Slot } from '../pick/types'

/**
 * §6.4's `reasons` exist to make ranking legible — "why this one" — which
 * only works when a reason actually distinguishes a card from its
 * neighbors. `staleness` (`last_planned_at`) scores maximally for every
 * recipe the household has never cooked (score.ts's `stalenessScore`), so
 * on a brand-new install — no real cooking history anywhere yet — it
 * trivially fires on every single candidate. Shown unconditionally, that
 * reads as a real signal on 100% of cards instead of the noise it actually
 * is. Stripped only when it's universal across THIS shortlist, so it comes
 * back on its own the moment real usage makes it a genuine differentiator
 * — no flag, no follow-up cleanup required.
 */
export function suppressUniversalStaleness<T extends { reasons: string[] }>(cards: T[]): T[] {
  if (cards.length === 0 || !cards.every((c) => c.reasons.includes('staleness'))) return cards
  return cards.map((c) => ({ ...c, reasons: c.reasons.filter((r) => r !== 'staleness') }))
}

function parseJsonArray(text: string | null): string[] {
  if (!text) return []
  try {
    const parsed = JSON.parse(text)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

interface RecipeRow {
  id: number
  slug: string
  title: string
  meal_type: string | null
  cuisine: string | null
  cook_time_minutes: number | null
  attributes: string
  equipment: string
  is_component: number
  last_planned_at: string | null
  times_cooked: number
  hero_image_key: string | null
}

export interface PickContext {
  candidates: Candidate[]
  rules: DietaryRule[]
  planId: number
  alreadyPlanned: number[]
  rotation: RotationEntry[]
  suggestions: SuggestionRecord[]
  settings: Map<string, string>
}

/**
 * Loads every input the recommender needs, in one round of parallel
 * queries. Same shape as grocery/generate.ts's `buildGenerateInput`: the
 * tables are small enough (232 recipes, 389 ingredients, 2253
 * recipe_ingredients) to fetch whole and join in JS rather than build a
 * dynamic `IN (...)` per request.
 */
export async function loadPickContext(db: D1Database, now: Date): Promise<PickContext> {
  const plan = await getOrCreateCurrentPlan(db)

  const [recipes, recipeIngredients, ingredients, componentLinks, componentStock, rules, planned, rotation, suggestions, settings] =
    await Promise.all([
      db
        .prepare(
          `SELECT r.id, r.slug, r.title, r.meal_type, r.cuisine, r.cook_time_minutes, r.attributes,
                  r.equipment, r.is_component, r.last_planned_at, r.times_cooked,
                  (SELECT r2_key FROM images WHERE recipe_id = r.id AND is_hero = 1 LIMIT 1) AS hero_image_key
             FROM recipes r;`,
        )
        .all<RecipeRow>(),
      db
        .prepare(`SELECT recipe_id, ingredient_id FROM recipe_ingredients WHERE ingredient_id IS NOT NULL;`)
        .all<{ recipe_id: number; ingredient_id: number }>(),
      db.prepare(`SELECT id, contains_allergens FROM ingredients;`).all<{ id: number; contains_allergens: string | null }>(),
      db
        .prepare(`SELECT recipe_id, component_recipe_id FROM recipe_components WHERE is_required = 1;`)
        .all<{ recipe_id: number; component_recipe_id: number }>(),
      db
        .prepare(`SELECT recipe_id, in_stock, expires_at FROM component_stock;`)
        .all<{ recipe_id: number; in_stock: number; expires_at: string | null }>(),
      db.prepare(`SELECT rule_type, ingredient_id, scope FROM household_rules;`).all<{
        rule_type: string
        ingredient_id: number | null
        scope: string | null
      }>(),
      db
        .prepare(`SELECT recipe_id FROM meal_plan_entries WHERE plan_id = ? AND status != 'skipped';`)
        .bind(plan.id)
        .all<{ recipe_id: number }>(),
      db.prepare(`SELECT recipe_id, position FROM breakfast_rotation;`).all<{ recipe_id: number; position: number }>(),
      db
        .prepare(`SELECT recipe_id, suggested_at, outcome FROM breakfast_suggestions;`)
        .all<{ recipe_id: number; suggested_at: string; outcome: string | null }>(),
      db.prepare(`SELECT key, value FROM app_settings;`).all<{ key: string; value: string }>(),
    ])

  const allergensByIngredient = new Map<number, string[]>()
  for (const row of ingredients.results) {
    allergensByIngredient.set(row.id, parseJsonArray(row.contains_allergens))
  }

  const ingredientsByRecipe = new Map<number, { id: number; containsAllergens: string[] }[]>()
  for (const row of recipeIngredients.results) {
    if (!ingredientsByRecipe.has(row.recipe_id)) ingredientsByRecipe.set(row.recipe_id, [])
    ingredientsByRecipe
      .get(row.recipe_id)!
      .push({ id: row.ingredient_id, containsAllergens: allergensByIngredient.get(row.ingredient_id) ?? [] })
  }

  // Expiry is applied here, once, so every downstream consumer of
  // `requiredComponents[].inStock` sees the derived truth rather than the
  // raw column (see pantry/expiry.ts's header).
  const stocked = new Set(
    componentStock.results
      .filter((r) => isComponentStocked({ recipeId: r.recipe_id, inStock: r.in_stock === 1, expiresAt: r.expires_at }, now))
      .map((r) => r.recipe_id),
  )

  const componentsByRecipe = new Map<number, { recipeId: number; inStock: boolean }[]>()
  for (const link of componentLinks.results) {
    if (!componentsByRecipe.has(link.recipe_id)) componentsByRecipe.set(link.recipe_id, [])
    componentsByRecipe.get(link.recipe_id)!.push({ recipeId: link.component_recipe_id, inStock: stocked.has(link.component_recipe_id) })
  }

  const candidates: Candidate[] = recipes.results.map((r) => ({
    recipeId: r.id,
    slug: r.slug,
    title: r.title,
    mealType: r.meal_type,
    cuisine: r.cuisine,
    cookTimeMinutes: r.cook_time_minutes,
    attributes: parseJsonArray(r.attributes),
    equipment: parseJsonArray(r.equipment),
    isComponent: r.is_component === 1,
    heroImageKey: r.hero_image_key,
    lastPlannedAt: r.last_planned_at,
    timesCooked: r.times_cooked ?? 0,
    ingredients: ingredientsByRecipe.get(r.id) ?? [],
    requiredComponents: componentsByRecipe.get(r.id) ?? [],
  }))

  return {
    candidates,
    rules: rules.results.map((r) => ({
      ruleType: r.rule_type as DietaryRule['ruleType'],
      ingredientId: r.ingredient_id,
      scope: r.scope,
    })),
    planId: plan.id,
    alreadyPlanned: planned.results.map((p) => p.recipe_id),
    rotation: rotation.results.map((r) => ({ recipeId: r.recipe_id, position: r.position })),
    suggestions: suggestions.results.map((s) => ({
      recipeId: s.recipe_id,
      suggestedAt: s.suggested_at,
      outcome: s.outcome as SuggestionRecord['outcome'],
    })),
    settings: new Map(settings.results.map((s) => [s.key, s.value])),
  }
}

function cardView(card: ShortlistCard) {
  return {
    slot: card.slot,
    recipeId: card.candidate.recipeId,
    slug: card.candidate.slug,
    title: card.candidate.title,
    heroImageKey: card.candidate.heroImageKey,
    mealType: card.candidate.mealType,
    cuisine: card.candidate.cuisine,
    cookTimeMinutes: card.candidate.cookTimeMinutes,
    effort: card.effort,
    locked: card.locked,
    // §6.4's ranking made legible — "why this one" without exposing the
    // machinery (CLAUDE.md: sourcing types and relation plumbing never
    // appear during planning). Only the named reasons surface, not scores.
    reasons: Object.keys(card.breakdown).filter((k) => card.breakdown[k] > 0),
    /** Required components that are NOT stocked — drives §6.7's batch-prep prompt. */
    missingComponents: card.candidate.requiredComponents.filter((c) => !c.inStock).map((c) => c.recipeId),
  }
}

interface PickRequestBody extends Partial<PickInputs> {
  seed?: number
  locked?: LockedCard[]
  exclude?: number[]
  surprise?: boolean
}

export async function postPick(db: D1Database, body: PickRequestBody, now = new Date()): Promise<Response> {
  const ctx = await loadPickContext(db, now)

  const inputs: PickInputs = {
    ...DEFAULT_INPUTS,
    ...body,
    // Clamp rather than reject: a wizard that errors on a fat-fingered count
    // fails the Maizah test harder than one that quietly caps it.
    dinners: clamp(body.dinners ?? DEFAULT_INPUTS.dinners, 0, 14),
    lunches: clamp(body.lunches ?? DEFAULT_INPUTS.lunches, 0, 14),
    batchPrep: clamp(body.batchPrep ?? DEFAULT_INPUTS.batchPrep, 0, 7),
    // Session 9: breakfast SUGGESTIONS and snacks, both new wizard inputs —
    // same clamp-rather-than-reject reasoning as the three above.
    breakfasts: clamp(body.breakfasts ?? DEFAULT_INPUTS.breakfasts, 0, 14),
    snacks: clamp(body.snacks ?? DEFAULT_INPUTS.snacks, 0, 14),
    mealTypes: Array.isArray(body.mealTypes) ? body.mealTypes.filter((v): v is string => typeof v === 'string') : [],
    // Explicit rather than left to the spread above: a body that carries
    // the key with an `undefined` value would otherwise overwrite the
    // default with `undefined`, and every downstream check is `!== null`.
    maxCookTime: body.maxCookTime ?? null,
  }

  const seed = body.seed ?? Math.floor(Math.random() * 1_000_000)

  const shortlist = buildShortlist({
    candidates: ctx.candidates,
    rules: ctx.rules,
    inputs,
    alreadyPlanned: ctx.alreadyPlanned,
    locked: body.locked ?? [],
    // Session 9: the standing breakfast rotation (below) is excluded from
    // the general shortlist too, so a breakfast SUGGESTION card never shows
    // the same dish the rotation strip already shows — "the section never
    // shows the same dish twice." Safe to fold into the one shared
    // `exclude` list rather than scoping it to the breakfast slot alone:
    // a rotation entry's mealType is always 'Breakfast', which
    // `pick/constraints.ts`'s SLOT_MEAL_TYPES already makes ineligible for
    // every other slot, so this can never accidentally exclude a dinner/
    // lunch/batch_prep/snack candidate.
    exclude: [...(body.exclude ?? []), ...ctx.rotation.map((r) => r.recipeId)],
    seed,
    now,
    surprise: body.surprise === true,
  })

  // §6.4.1: the standing rotation auto-fills regardless of what the wizard
  // asked for — `breakfasts` in the response below is this array, NOT the
  // shortlist's breakfast-slot cards. Session 9 added breakfast
  // SUGGESTIONS underneath it (`inputs.breakfasts`, via the shortlist
  // above) without replacing this: the rotation is "no questions asked",
  // the suggestions are the wizard's answer to §6.4.1's own worry that a
  // rotation nobody revisits calcifies. Both are returned; see
  // `PickResult`'s docblock in `src/lib/api.ts`.
  const breakfastIds = autoFillBreakfasts(ctx.rotation, ctx.rotation.length === 0 ? 0 : Math.min(ctx.rotation.length, 7))
  const byId = new Map(ctx.candidates.map((c) => [c.recipeId, c]))
  const breakfasts = breakfastIds
    .map((id) => byId.get(id))
    .filter((c): c is Candidate => c !== undefined)
    .map((c) => ({
      recipeId: c.recipeId,
      slug: c.slug,
      title: c.title,
      heroImageKey: c.heroImageKey,
      cookTimeMinutes: c.cookTimeMinutes,
    }))

  const nudgeCandidate = selectNudge({
    candidates: ctx.candidates,
    rotation: ctx.rotation,
    suggestions: ctx.suggestions,
    alreadyPlanned: ctx.alreadyPlanned,
    enabled: ctx.settings.get('breakfast_nudge_enabled') !== 'false',
    now,
  })

  return Response.json({
    planId: ctx.planId,
    seed,
    cards: suppressUniversalStaleness(shortlist.cards.map(cardView)),
    shortfalls: shortlist.shortfalls,
    breakfasts,
    nudge:
      nudgeCandidate === null
        ? null
        : {
            recipeId: nudgeCandidate.recipeId,
            slug: nudgeCandidate.slug,
            title: nudgeCandidate.title,
            heroImageKey: nudgeCandidate.heroImageKey,
            cookTimeMinutes: nudgeCandidate.cookTimeMinutes,
          },
  })
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min
  return Math.max(min, Math.min(max, Math.round(n)))
}

/**
 * The wizard's input vocabulary, read from live data rather than hardcoded
 * in the client — §4.6 found 15 dead cuisine options in Notion, and a
 * hardcoded chip list would reintroduce exactly that drift.
 */
export async function getPickOptions(db: D1Database): Promise<Response> {
  const [cuisines, mealTypes, equipment, recipes] = await Promise.all([
    db
      .prepare(`SELECT cuisine, COUNT(*) AS n FROM recipes WHERE is_component = 0 AND cuisine IS NOT NULL GROUP BY cuisine ORDER BY n DESC;`)
      .all<{ cuisine: string; n: number }>(),
    db
      .prepare(`SELECT meal_type, COUNT(*) AS n FROM recipes WHERE is_component = 0 AND meal_type IS NOT NULL GROUP BY meal_type ORDER BY n DESC;`)
      .all<{ meal_type: string; n: number }>(),
    db.prepare(`SELECT equipment FROM recipes WHERE is_component = 0;`).all<{ equipment: string }>(),
    db
      .prepare(`SELECT attributes, cook_time_minutes FROM recipes WHERE is_component = 0;`)
      .all<{ attributes: string; cook_time_minutes: number | null }>(),
  ])

  const equipmentCounts = new Map<string, number>()
  for (const row of equipment.results) {
    for (const item of parseJsonArray(row.equipment)) {
      equipmentCounts.set(item, (equipmentCounts.get(item) ?? 0) + 1)
    }
  }

  // How many recipes sit in each effort tier, so the wizard can keep the
  // effort-mix control honest about a shallow tier instead of offering a
  // choice the library cannot fill (only 6 recipes are `project`).
  const effortCounts = { low: 0, medium: 0, project: 0 }
  for (const row of recipes.results) {
    effortCounts[effortTier({ attributes: parseJsonArray(row.attributes), cookTimeMinutes: row.cook_time_minutes })]++
  }

  return Response.json({
    cuisines: cuisines.results.map((c) => ({ name: c.cuisine, count: c.n })),
    mealTypes: mealTypes.results.map((m) => ({ name: m.meal_type, count: m.n })),
    equipment: [...equipmentCounts.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
    effortCounts,
    slots: ['dinner', 'lunch', 'batch_prep', 'breakfast', 'snack'] satisfies Slot[],
  })
}
