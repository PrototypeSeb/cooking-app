/**
 * Curated static culinary synonym lexicon — zero external dependencies,
 * shared across client (`src/`), Worker (`workers/api/`), and Node scripts
 * (`scripts/`).
 *
 * Design rules:
 * - High precision over aggressive recall: a missed borderline pair is safe;
 *   a false-positive conflation (e.g. `black pepper` ↔ `bell pepper`,
 *   `red onion` ↔ `green onion`, `white vinegar` ↔ `rice vinegar`,
 *   `chicken breast` ↔ `chicken thigh`, `heavy cream` ↔ `sour cream`,
 *   `cilantro` ↔ `culantro`, `basil` ↔ `thai basil`) corrupts grocery lists
 *   and invites irreversible `ingredient.merge` deletions (`D-27`).
 * - Every term is normalized via `canonicalIngredientKey` from `./ingredients.ts`
 *   at module load and asserted disjoint across groups in tests.
 */
import { canonicalIngredientKey, matchesIngredientSearch, normalizeIngredientText } from './ingredients.ts'

export const CULINARY_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  // ── Alliums ───────────────────────────────────────────────────────────────
  ['green onion', 'scallion', 'spring onion', 'salad onion'],
  ['yellow onion', 'brown onion', 'cooking onion'],
  ['spanish onion', 'sweet yellow onion'],
  ['garlic', 'fresh garlic', 'garlic clove'],
  ['chive', 'fresh chive', 'garlic chive'],

  // ── Herbs & Greens ────────────────────────────────────────────────────────
  ['cilantro', 'fresh coriander', 'coriander leaf', 'chinese parsley'],
  ['culantro', 'recao', 'sawtooth coriander', 'long coriander'],
  ['basil', 'fresh basil', 'sweet basil'],
  ['thai basil', 'sweet thai basil', 'horapha'],
  ['parsley', 'fresh parsley', 'flat leaf parsley', 'italian parsley'],
  ['mint', 'fresh mint', 'spearmint'],
  ['tarragon', 'fresh tarragon', 'french tarragon'],
  ['arugula', 'rocket', 'roquette'],
  ['makrut lime leaf', 'kaffir lime leaf'],
  ['salad green', 'mixed salad green', 'spring mix', 'mesclun'],
  ['swiss chard', 'silverbeet', 'chard'],
  ['watercress', 'cress'],

  // ── Peppers & Chiles ──────────────────────────────────────────────────────
  ['bell pepper', 'sweet pepper', 'sweet bell pepper', 'capsicum'],
  ['red bell pepper', 'red capsicum', 'red sweet pepper'],
  ['green bell pepper', 'green capsicum', 'green sweet pepper'],
  ['yellow bell pepper', 'yellow capsicum', 'yellow sweet pepper'],
  ['jalapeno', 'jalapeno pepper', 'jalapeno chile', 'jalapeno chili'],
  ['poblano', 'poblano pepper', 'poblano chile'],
  ['serrano', 'serrano pepper', 'serrano chile'],
  ['habanero', 'habanero pepper', 'habanero chile'],
  ['shishito', 'shishito pepper'],
  ['banana pepper', 'yellow wax pepper'],
  ['thai bird chile', 'bird eye chile', 'bird eye chili', 'thai chili', 'thai chile'],
  ['diced green chili', 'chopped green chili', 'canned green chili'],

  // ── Vegetables & Roots ────────────────────────────────────────────────────
  ['zucchini', 'courgette'],
  ['eggplant', 'aubergine', 'brinjal'],
  ['bok choy', 'pak choi', 'pok choi', 'chinese white cabbage'],
  ['baby bok choy', 'baby pak choi', 'shanghai bok choy'],
  ['chinese broccoli', 'gai lan', 'kai lan'],
  ['napa cabbage', 'chinese cabbage', 'wombok'],
  ['snow pea', 'mangetout', 'sugar pea'],
  ['sugar snap pea', 'snap pea'],
  ['green bean', 'string bean', 'french bean', 'haricot vert'],
  ['roma tomato', 'plum tomato', 'italian plum tomato'],
  ['cherry tomato', 'grape tomato'],
  ['sundried tomato', 'sun dried tomato'],
  ['cremini mushroom', 'crimini mushroom', 'baby bella mushroom', 'chestnut mushroom'],
  ['portobello mushroom', 'portabella mushroom', 'portobello'],
  ['shiitake mushroom', 'fresh shiitake mushroom', 'shiitake'],
  ['kabocha', 'kabocha squash', 'japanese pumpkin'],
  ['butternut squash', 'butternut pumpkin'],
  ['yuca', 'cassava', 'manioc'],
  ['rutabaga', 'swede'],
  ['beet', 'beetroot'],
  ['celery root', 'celeriac'],
  ['daikon', 'daikon radish', 'mooli', 'white radish'],
  ['romaine', 'romaine lettuce', 'cos lettuce'],
  ['corn on the cob', 'sweet corn cob', 'corn cob'],
  ['green pea', 'garden pea', 'english pea'],
  ['mung bean sprout', 'bean sprout'],

  // ── Fruits ────────────────────────────────────────────────────────────────
  ['bitter orange', 'sour orange', 'seville orange', 'naranja agria'],
  ['plantain', 'cooking banana'],
  ['golden raisin', 'sultana'],
  ['dried cranberry', 'craisin'],
  ['cantaloupe', 'rockmelon'],

  // ── Beans, Legumes, Nuts & Seeds ──────────────────────────────────────────
  ['chickpea', 'garbanzo bean', 'garbanzo', 'ceci bean'],
  ['cannellini bean', 'white kidney bean'],
  ['fava bean', 'broad bean'],
  ['lima bean', 'butter bean'],
  ['black eyed pea', 'cowpea'],
  ['pepita', 'pumpkin seed'],
  ['pine nut', 'pignoli', 'pinon'],
  ['alcaparrado', 'pimiento stuffed olive', 'pimento stuffed olive'],

  // ── Baking, Flours & Sweeteners ───────────────────────────────────────────
  ['powdered sugar', 'confectioners sugar', 'icing sugar', '10x sugar'],
  ['granulated sugar', 'white sugar', 'table sugar', 'caster sugar', 'superfine sugar'],
  ['turbinado sugar', 'raw sugar', 'demerara sugar'],
  ['piloncillo', 'panela', 'jaggery'],
  ['cornstarch', 'cornflour', 'corn starch'],
  ['all purpose flour', 'ap flour', 'plain flour'],
  ['bread flour', 'strong flour', 'high gluten flour'],
  ['cake flour', 'pastry flour'],
  ['baking soda', 'bicarbonate of soda', 'sodium bicarbonate', 'bicarb'],
  ['instant yeast', 'rapid rise yeast', 'bread machine yeast', 'quick rise yeast'],
  ['molasses', 'black treacle'],
  ['palm sugar', 'coconut palm sugar'],

  // ── Dairy, Cheese & Yogurt ────────────────────────────────────────────────
  ['heavy cream', 'heavy whipping cream', 'double cream', 'whipping cream'],
  ['cream cheese', 'block cream cheese'],
  ['sour cream', 'soured cream'],
  ['greek yogurt', 'strained yogurt'],
  ['parmesan', 'parmesan cheese', 'parmigiano reggiano', 'parmigiano'],
  ['pecorino romano', 'pecorino'],
  ['mozzarella', 'mozzarella cheese'],
  ['cheddar', 'cheddar cheese'],
  ['feta', 'feta cheese'],
  ['cotija', 'cotija cheese'],
  ['ricotta', 'ricotta cheese'],
  ['provolone', 'provolone cheese'],
  ['monterey jack', 'monterey jack cheese'],
  ['pepper jack', 'pepper jack cheese'],
  ['oaxaca cheese', 'queso oaxaca', 'quesillo'],
  ['chihuahua', 'chihuahua cheese', 'queso chihuahua'],
  ['halloumi', 'halloumi cheese'],
  ['paneer', 'indian cottage cheese'],
  ['ghee', 'clarified butter'],
  ['stick butter', 'unsalted butter', 'butter stick'],

  // ── Oils, Vinegars & Fats ─────────────────────────────────────────────────
  ['extra virgin olive oil', 'evoo'],
  ['vegetable oil', 'neutral oil', 'canola oil', 'rapeseed oil'],
  ['distilled white vinegar', 'white vinegar', 'white distilled vinegar', 'spirit vinegar'],
  ['rice vinegar', 'rice wine vinegar'],
  ['apple cider vinegar', 'cider vinegar', 'acv'],
  ['black vinegar', 'chinkiang', 'chinkiang vinegar', 'zhenjiang vinegar', 'chinese black vinegar'],
  ['bacon fat', 'bacon grease', 'bacon dripping'],
  ['lard', 'pork fat', 'manteca'],

  // ── Condiments, Sauces & Stocks ───────────────────────────────────────────
  ['soy sauce', 'shoyu'],
  ['kecap manis', 'ketjap manis', 'sweet soy sauce'],
  ['fish sauce', 'nam pla', 'nuoc mam', 'patis'],
  ['hoisin', 'hoisin sauce'],
  ['sriracha', 'sriracha sauce'],
  ['sambal oelek', 'sambal'],
  ['mayonnaise', 'mayo'],
  ['ketchup', 'catsup', 'tomato ketchup'],
  ['bbq sauce', 'barbecue sauce'],
  ['worcestershire sauce', 'worcestershire'],
  ['shaoxing wine', 'xiaoxing wine', 'shaoxing rice wine', 'chinese cooking wine'],
  ['chicken stock', 'chicken broth'],
  ['beef stock', 'beef broth'],
  ['vegetable stock', 'vegetable broth'],
  ['dashi', 'hondashi', 'hondashi powder', 'dashi powder'],
  ['chili crisp', 'lao gan ma', 'chile crisp'],
  ['doubanjiang', 'toban djan', 'fermented chile bean paste', 'chili bean paste'],
  ['miso', 'miso paste'],
  ['salsa verde', 'green salsa', 'tomatillo salsa'],
  ['tomato puree', 'passata', 'strained tomato'],
  ['tahini', 'tahina', 'sesame tahini'],
  ['chinese sesame paste', 'zhima jiang'],
  ['beni shoga', 'pickled red ginger'],

  // ── Spices & Seasonings ───────────────────────────────────────────────────
  ['coarse kosher salt', 'kosher salt'],
  ['ground black pepper', 'black pepper', 'cracked black pepper'],
  ['white pepper', 'ground white pepper'],
  ['red pepper flake', 'crushed red pepper', 'crushed red pepper flake', 'red chili flake', 'chili flake'],
  ['gochugaru', 'korean chile flake', 'korean chili flake', 'korean red pepper flake'],
  ['cayenne', 'cayenne pepper', 'cayenne powder', 'ground cayenne'],
  ['smoked paprika', 'pimenton', 'spanish paprika'],
  ['annatto powder', 'powdered annatto', 'ground annatto', 'bija', 'achiote powder'],
  ['ground cumin', 'cumin powder'],
  ['ground coriander', 'coriander powder'],
  ['ground cinnamon', 'cinnamon powder'],
  ['ground nutmeg', 'nutmeg powder'],
  ['ground turmeric', 'turmeric powder', 'turmeric'],
  ['sichuan peppercorn', 'szechuan peppercorn', 'szechwan peppercorn'],
  ['togarashi', 'shichimi togarashi', 'nanami togarashi'],
  ['msg', 'monosodium glutamate', 'ajinomoto'],
  ['sazon', 'sazon seasoning'],
  ['tajin', 'tajin seasoning'],
  ['adobo seasoning', 'adobo'],

  // ── Grains, Pasta & Breads ────────────────────────────────────────────────
  ['short grain rice', 'sushi rice', 'japanese rice'],
  ['rice vermicelli', 'rice stick', 'bihon', 'mai fun'],
  ['shirataki noodle', 'konjac noodle'],
  ['gyoza wrapper', 'dumpling wrapper', 'potsticker wrapper'],
  ['panko', 'panko breadcrumb', 'panko bread crumb'],
  ['breadcrumb', 'bread crumb'],
  ['pan de agua', 'panes de agua'],

  // ── Proteins, Tofu & Seafood ──────────────────────────────────────────────
  ['shrimp', 'prawn'],
  ['imitation crab', 'surimi', 'krab', 'crab stick'],
  ['pork shoulder', 'pork butt', 'boston butt'],
  ['ground beef', 'minced beef', 'beef mince'],
  ['ground pork', 'minced pork', 'pork mince'],
  ['ground chicken', 'minced chicken', 'chicken mince'],
  ['ground turkey', 'minced turkey', 'turkey mince'],
  ['soft tofu', 'silken tofu', 'soft silken tofu'],
  ['fermented black bean', 'douchi'],
  ['katsuobushi', 'bonito flake'],
] as const

const NORMALIZED_GROUPS: readonly (readonly string[])[] = CULINARY_SYNONYM_GROUPS.map((group) => {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of group) {
    const key = canonicalIngredientKey(raw)
    if (key && !seen.has(key)) {
      seen.add(key)
      out.push(key)
    }
  }
  return out
})

const TERM_TO_GROUP_ID = new Map<string, number>()
for (let i = 0; i < NORMALIZED_GROUPS.length; i++) {
  for (const term of NORMALIZED_GROUPS[i]) {
    if (!TERM_TO_GROUP_ID.has(term)) {
      TERM_TO_GROUP_ID.set(term, i)
    }
  }
}

function splitParenthetical(name: string): { base: string; inner: string } | null {
  const open = name.indexOf('(')
  const close = name.lastIndexOf(')')
  if (open <= 0 || close <= open + 1) return null
  const base = name.slice(0, open).trim()
  const inner = name.slice(open + 1, close).trim()
  if (!base || !inner) return null
  return { base, inner }
}

/**
 * Resolve an ingredient name (or phrase) to its curated synonym group ID.
 *
 * Parenthetical handling is deliberately conservative:
 * - Reordered `<inner> <base>` is checked (e.g. `Tomato (Roma)` → `roma tomato`,
 *   `Basil (Fresh)` → `fresh basil`, `White Pepper (Ground)` → `ground white pepper`).
 * - Bilingual/translation parentheticals (`Annatto Powder (Bija)`, `Yuca (Cassava)`,
 *   `Culantro (Recao)`) only resolve when BOTH halves exist in the lexicon AND
 *   belong to the exact same group — never blindly stripping `(Inner)`.
 */
export function getSynonymGroupId(name: string): number | null {
  const direct = canonicalIngredientKey(name)
  if (!direct) return null
  const directHit = TERM_TO_GROUP_ID.get(direct)
  if (directHit !== undefined) return directHit

  const parts = splitParenthetical(name)
  if (!parts) return null

  const reordered = canonicalIngredientKey(`${parts.inner} ${parts.base}`)
  if (reordered) {
    const reorderedHit = TERM_TO_GROUP_ID.get(reordered)
    if (reorderedHit !== undefined) return reorderedHit
  }

  const baseKey = canonicalIngredientKey(parts.base)
  const innerKey = canonicalIngredientKey(parts.inner)
  if (baseKey && innerKey) {
    const baseHit = TERM_TO_GROUP_ID.get(baseKey)
    const innerHit = TERM_TO_GROUP_ID.get(innerKey)
    if (baseHit !== undefined && baseHit === innerHit) {
      return baseHit
    }
  }

  return null
}

/** Return all canonicalized synonym terms in the same group as `name`, or null. */
export function getSynonymGroup(name: string): readonly string[] | null {
  const id = getSynonymGroupId(name)
  return id === null ? null : NORMALIZED_GROUPS[id]
}

/**
 * True when `a` and `b` denote distinct phrasings of the same culinary ingredient
 * in our curated lexicon (or the same canonical phrase within a known group).
 */
export function areCulinarySynonyms(a: string, b: string): boolean {
  const idA = getSynonymGroupId(a)
  if (idA === null) return false
  const idB = getSynonymGroupId(b)
  return idB !== null && idA === idB
}

/**
 * Expand a search query into its canonical key plus all curated synonym group
 * terms. When `canonQuery.length >= 3` and there is no exact group match, also
 * includes groups where any member starts with `canonQuery` so partial prefix
 * typing (e.g. `"scalli"`) finds `"Green Onion"`.
 */
export function expandSynonymTerms(query: string): string[] {
  const canon = canonicalIngredientKey(query)
  if (!canon) return []
  const result = new Set<string>([canon])

  const groupId = getSynonymGroupId(query)
  if (groupId !== null) {
    for (const term of NORMALIZED_GROUPS[groupId]) result.add(term)
    return [...result]
  }

  if (canon.length >= 3) {
    for (const group of NORMALIZED_GROUPS) {
      if (group.some((term) => term.startsWith(canon))) {
        for (const term of group) result.add(term)
      }
    }
  }

  return [...result]
}

/**
 * Alias-aware and culinary-synonym-aware ingredient search matcher for both
 * Worker `searchIngredients` and client offline fallback.
 *
 * Score tiers (exact/primary matches always outrank synonyms):
 *   100/80/60/40 — primary name match (`matchesIngredientSearch`)
 *   90/70/50/30  — alias match (`matchesIngredientSearch`)
 *   85           — direct culinary synonym with `ingredient.name`
 *   75           — direct culinary synonym with an `ingredient.aliases` entry
 *   65 / 45      — expanded synonym/prefix match (exact / partial)
 */
export function matchesIngredientSearchWithSynonyms(
  ingredient: { name: string; aliases?: readonly string[] },
  query: string,
): { matched: boolean; score: number } {
  const normQuery = normalizeIngredientText(query)
  if (normQuery.length < 2) return { matched: false, score: 0 }

  let best = matchesIngredientSearch(ingredient, query).score

  if (areCulinarySynonyms(query, ingredient.name)) {
    if (85 > best) best = 85
  }

  for (const alias of ingredient.aliases ?? []) {
    if (areCulinarySynonyms(query, alias)) {
      if (75 > best) best = 75
    }
  }

  const canonQuery = canonicalIngredientKey(query)
  const expanded = expandSynonymTerms(query)
  for (const term of expanded) {
    if (term === canonQuery) continue
    if (areCulinarySynonyms(term, ingredient.name)) {
      if (65 > best) best = 65
      continue
    }
    const sub = matchesIngredientSearch(ingredient, term)
    if (sub.matched) {
      const scaled = sub.score >= 80 ? 65 : 45
      if (scaled > best) best = scaled
    }
  }

  return { matched: best > 0, score: best }
}
