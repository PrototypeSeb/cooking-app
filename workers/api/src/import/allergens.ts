/**
 * Allergen detection for ingredients created by §6.8's importer.
 *
 * ## Why this file is load-bearing
 *
 * D6 ("no peanuts, ever") is enforced by `pick/constraints.ts` as a filter
 * that runs before any scoring. That filter resolves rules through
 * `grocery/rules.ts`'s `matchesRule`, which fires a `never_recommend` rule
 * when the rule's `scope` appears in an ingredient's `contains_allergens[]`.
 * Migration 0004 seeded exactly one such rule, with scope `'peanuts'`.
 *
 * Phase 3 measured that `contains_allergens[]` is `[]` for all 389
 * ingredients — the library is peanut-free *by accident*, not by
 * construction. **The web importer is the first path in this project's
 * history that can introduce a peanut ingredient.** If it fails to populate
 * `contains_allergens[]`, the seeded rule matches nothing, the filter
 * filters nothing, and D6 becomes decorative while still looking enforced —
 * which is worse than not having it, because it reads as protection.
 *
 * So the single most important fact in this file is that `PEANUTS` is
 * exactly the string `'peanuts'`, matching the scope migration 0004 seeded.
 * `allergens.test.ts` asserts that against the real `matchesRule`, not
 * against a copy of the literal, so a rename on either side fails a test
 * rather than silently disarming the rule.
 *
 * ## What this file deliberately does NOT do
 *
 * It never creates or modifies a `household_rules` row, and it never decides
 * that an ingredient should be banned. Phase 3 learned this the hard way
 * across migrations 0005 and 0006: an audit correctly identified six more
 * genuinely-pork ingredients, and Sebastian's review then removed four of
 * them, because **only the chorizos actually needed excluding from shared
 * dinners.** The audit was right about the ingredients and wrong about the
 * household's rule — a distinction no amount of data could have settled.
 *
 * The generalisable lesson, recorded in docs/PROGRESS.md and applied here:
 * *a dietary rule's membership is a household question; an ingredient's
 * composition is not.* Tagging peanut butter as containing peanuts is a
 * fact. Deciding what the household does about it is not this code's call.
 * Everything below is therefore a **suggestion surfaced for confirmation**
 * on the import screen, never a silent write.
 */

/**
 * The exact scope token migration 0004 seeded. Not a display string — this
 * value is compared literally against `household_rules.scope`.
 */
export const PEANUTS = 'peanuts'

export const ALLERGENS = [
  PEANUTS,
  'tree_nuts',
  'milk',
  'eggs',
  'fish',
  'shellfish',
  'soy',
  'wheat',
  'sesame',
] as const

export type Allergen = (typeof ALLERGENS)[number]

/**
 * Word-boundary matched, so "peanut" does not fire on "peanut-free" and
 * "egg" does not fire on "eggplant" — a real false positive this project
 * has already been bitten by once, when Phase 1's pork regex matched
 * "Graham Crackers".
 *
 * Ordering within a pattern doesn't matter; every pattern is tested against
 * the full name.
 */
const PATTERNS: Array<{ allergen: Allergen; pattern: RegExp }> = [
  // Peanuts get the widest net of any allergen here, deliberately: this is
  // the one absolute rule, and a miss is far more costly than a prompt to
  // confirm something obvious. "Groundnut" and "arachis" are the two names
  // peanuts routinely hide under on ingredient labels and in non-US recipe
  // sources.
  { allergen: PEANUTS, pattern: /\b(peanuts?|groundnuts?|arachis|goober\s*peas?)\b/i },

  { allergen: 'tree_nuts', pattern: /\b(almonds?|cashews?|walnuts?|pecans?|pistachios?|hazelnuts?|macadamias?|brazil\s+nuts?|pine\s+nuts?|praline|marzipan|nutella|frangipane)\b/i },
  // Compound words are listed explicitly. Word-boundary anchoring is what
  // keeps "eggplant" from reading as eggs, but it cuts both ways: `\bmilk\b`
  // cannot match inside "buttermilk" either, and neither can `\bbutter\b`.
  // Caught by a test rather than reasoned about up front. The long tail of
  // cheese names (cheddar, gouda, cotija, …) is knowingly not enumerated —
  // for every allergen except peanuts these tags are a prefill someone
  // confirms on screen, so a miss costs a tick rather than a rule failing.
  { allergen: 'milk', pattern: /\b(milk|buttermilk|butter|cream|cheese|cheesecake|yogh?urt|ghee|custard|casein|whey|mozzarella|parmesan|ricotta|mascarpone|creme\s+fraiche)\b/i },
  { allergen: 'eggs', pattern: /\b(eggs?|eggnog|egg\s*whites?|egg\s*yolks?|mayonnaise|mayo|meringue|aioli|albumin)\b/i },
  { allergen: 'fish', pattern: /\b(anchovy|anchovies|salmon|tuna|cod|haddock|halibut|tilapia|trout|sardines?|mackerel|bass|snapper|fish\s+sauce|worcestershire)\b/i },
  { allergen: 'shellfish', pattern: /\b(shrimps?|prawns?|crabs?|lobsters?|crawfish|crayfish|scallops?|clams?|mussels?|oysters?|squid|calamari|octopus)\b/i },
  { allergen: 'soy', pattern: /\b(soy|soya|soybeans?|tofu|edamame|miso|tempeh|tamari|hoisin)\b/i },
  { allergen: 'wheat', pattern: /\b(wheat|flour|bread|pasta|noodles?|couscous|semolina|farro|barley|rye|panko|breadcrumbs?|seitan|orzo|tortillas?)\b/i },
  { allergen: 'sesame', pattern: /\b(sesame|tahini|halva|benne)\b/i },
]

/**
 * A handful of names that would otherwise trip a pattern above and be
 * plainly wrong. Checked before the patterns run.
 *
 * "Peanut oil" is deliberately NOT here. Phase 1's cookbook parser rewrites
 * the phrase "peanut, rice bran, or other neutral oil" because there the
 * source is listing interchangeable options and the household's choice is
 * the neutral one — that is a statement about a specific recipe's text. A
 * web recipe that calls for peanut oil is calling for peanut oil, and the
 * honest answer is to tag it and let the confirmation screen say so
 * loudly.
 */
const FALSE_POSITIVES: RegExp[] = [
  /\bpeanut[-\s]?free\b/i,
  /\bnut[-\s]?free\b/i,
  /\bdairy[-\s]?free\b/i,
  /\bgluten[-\s]?free\b/i,
  /\begg[-\s]?free\b/i,
  /\beggplants?\b/i,
  /\bbuttern(ut)?\s*squash\b/i,
  /\bbutter\s*lettuce\b/i,
  /\bcocoa\s*butter\b/i,
  /\bshea\s*butter\b/i,
  /\bcoconuts?\b/i, // botanically a drupe; routinely NOT treated as a tree nut
  /\bnutmeg\b/i,
  /\bwater\s*chestnuts?\b/i,
]

/**
 * Best-effort allergen tags for an ingredient name. Returns the tokens that
 * go straight into `ingredients.contains_allergens[]` — but only ever after
 * a human confirms them on the import screen (see this file's header).
 */
export function detectAllergens(name: string): Allergen[] {
  const cleaned = FALSE_POSITIVES.reduce((s, fp) => s.replace(fp, ' '), ` ${name} `)
  const found = new Set<Allergen>()
  for (const { allergen, pattern } of PATTERNS) {
    if (pattern.test(cleaned)) found.add(allergen)
  }
  // Stable order, so a confirmation screen and a stored row never disagree
  // about ordering and look like a change when nothing changed.
  return ALLERGENS.filter((a) => found.has(a))
}

/**
 * D6's tripwire. Kept separate from `detectAllergens` because callers act on
 * it differently: every other allergen is a tag to confirm, this one is a
 * warning to put in front of someone's face before the recipe is saved.
 *
 * Note this answers "does this look like peanuts?", not "may this be
 * imported?" — the library is allowed to *contain* a peanut recipe; D6
 * governs what may be *recommended*, and `pick/constraints.ts` enforces
 * that on its own once the tag is in place.
 */
export function containsPeanuts(name: string): boolean {
  return detectAllergens(name).includes(PEANUTS)
}
