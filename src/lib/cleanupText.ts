/**
 * Turning a raw recipe ingredient line into a *proposed* ingredient name.
 *
 * The cleanup queue's remaining backlog is text the importer's matcher
 * could not resolve — `"Thinly sliced scallions"`, `"Black pepper, to
 * taste"`, `"1/2 cup reserved pasta water"`. Two new actions need a
 * starting point from that text: "create as new" needs one name, and
 * "this is two ingredients" needs several.
 *
 * **Everything here produces an editable default, never a committed
 * value.** That is what licenses the guesswork below, and it is also why
 * the guessing is deliberately conservative: a wrong-but-plausible name
 * the user skims past and accepts is worse than an obviously-raw one they
 * fix. So this strips things that are unambiguously *not* part of an
 * ingredient's name — quantities, units, prep notes after a comma,
 * parentheticals, adverb+participle prep pairs — and leaves everything
 * else alone.
 *
 * In particular it does NOT strip a bare leading participle. "Ground
 * beef", "Diced tomatoes", "Toasted Sesame Oil" and "Crushed Red Pepper"
 * are all real ingredients whose names begin with one, and there is no way
 * to tell those from "chopped onion" without knowing the master list. Only
 * the two-word adverb forms ("thinly sliced", "finely chopped") are safe,
 * because no ingredient is named that way.
 */

/** Units seen in the real import data, plus their common abbreviations. */
const UNITS = new Set([
  'cup', 'cups', 'c',
  'tablespoon', 'tablespoons', 'tbsp', 'tbs', 'tb',
  'teaspoon', 'teaspoons', 'tsp', 'ts',
  'ounce', 'ounces', 'oz',
  'pound', 'pounds', 'lb', 'lbs',
  'gram', 'grams', 'g',
  'kilogram', 'kilograms', 'kg',
  'milliliter', 'milliliters', 'ml',
  'liter', 'liters', 'l',
  'quart', 'quarts', 'qt',
  'pint', 'pints', 'pt',
  'gallon', 'gallons', 'gal',
  'clove', 'cloves',
  'can', 'cans',
  'package', 'packages', 'pkg',
  'bunch', 'bunches',
  'slice', 'slices',
  'pinch', 'pinches',
  'dash', 'dashes',
  'stick', 'sticks',
  'sprig', 'sprigs',
  'head', 'heads',
  'piece', 'pieces',
  'bag', 'bags',
  'jar', 'jars',
  'bottle', 'bottles',
])

/** Adverbs that only ever precede a preparation participle. */
const PREP_ADVERBS = new Set(['thinly', 'finely', 'freshly', 'roughly', 'coarsely', 'lightly', 'thickly', 'evenly'])

/** Participles that follow one of the adverbs above. */
const PREP_PARTICIPLES = new Set([
  'sliced', 'chopped', 'minced', 'diced', 'grated', 'shredded', 'crushed',
  'ground', 'torn', 'cut', 'julienned', 'cubed', 'beaten', 'packed',
])

/**
 * Fragments that are instructions to the cook, not ingredients. A comma-
 * separated part matching one of these is dropped rather than proposed as
 * its own ingredient — "Black pepper, to taste" is one ingredient.
 */
const NOISE = [
  /^to taste$/i,
  /^for (garnish|serving|dusting|frying|drizzling|brushing|topping)$/i,
  /^optional$/i,
  /^divided$/i,
  /^plus more\b/i,
  /^or more\b/i,
  /^as needed$/i,
  /^at room temperature$/i,
  /^room temperature$/i,
  /^drained( and rinsed)?$/i,
  /^rinsed$/i,
  /^well[- ]shaken$/i,
]

const LEADING_QUANTITY =
  // "2", "1/2", "1 1/2", "½", "1½", "2-3", "2 to 3", "about 2", "a"
  /^(?:about\s+|approx\.?\s+|roughly\s+)?(?:\d+\s*[-–—]\s*\d+|\d+\s+to\s+\d+|\d+\s+\d+\/\d+|\d+\/\d+|\d*[½⅓⅔¼¾⅛⅜⅝⅞]|\d+(?:\.\d+)?)\s*/

function isNoise(text: string): boolean {
  return NOISE.some((re) => re.test(text.trim()))
}

/** Title Case, matching how the ingredients master is written ("Green Onion"). */
function titleCase(text: string): string {
  const minor = new Set(['and', 'or', 'of', 'with', 'in', 'the', 'a', 'an'])
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((word, i) => {
      const lower = word.toLowerCase()
      if (i > 0 && minor.has(lower)) return lower
      // Leave an already-capitalised interior letter alone — "GMart",
      // "McCormick", "half-and-half" should survive intact.
      if (/[A-Z]/.test(word.slice(1))) return word
      return lower.charAt(0).toUpperCase() + lower.slice(1)
    })
    .join(' ')
}

/**
 * A proposed ingredient name for one raw ingredient line.
 *
 * Returns an empty string when nothing survives — the caller shows an empty
 * field rather than an invented name.
 */
export function suggestIngredientName(sampleText: string): string {
  let text = sampleText.trim()
  if (text === '') return ''

  // Parentheticals are always asides: "(about 2 cups)", "(optional)".
  text = text.replace(/\([^)]*\)/g, ' ')

  // Everything after the first comma is a prep note in this data set.
  const comma = text.indexOf(',')
  if (comma !== -1) text = text.slice(0, comma)

  text = text.trim().replace(/\s+/g, ' ')
  const withoutQuantity = text.replace(LEADING_QUANTITY, '')
  const hadQuantity = withoutQuantity !== text
  text = withoutQuantity

  // A unit is only stripped when something follows it, OR when a quantity
  // preceded it. "Cloves" on its own is a real ingredient and must survive;
  // the "cloves" in "2 cloves" is a unit with its noun left implicit, and
  // proposing "Cloves" for it would be wrong in the other direction. The
  // quantity is what tells the two apart.
  const words = text.split(' ').filter(Boolean)
  if ((words.length > 1 || hadQuantity) && UNITS.has(words[0]?.toLowerCase().replace(/\.$/, '') ?? '')) words.shift()
  if (words.length > 1 && words[0].toLowerCase() === 'of') words.shift()

  // "thinly sliced scallions" → "scallions". Only the adverb+participle
  // pair, never a bare participle — see the file header.
  if (
    words.length > 2 &&
    PREP_ADVERBS.has(words[0].toLowerCase()) &&
    PREP_PARTICIPLES.has(words[1].toLowerCase())
  ) {
    words.splice(0, 2)
  }

  const result = words.join(' ').trim()
  return result === '' ? '' : titleCase(result)
}

/**
 * A raw line's best guess at the several ingredients it names.
 *
 * "White vinegar and Thai chile flakes" → ["White Vinegar", "Thai Chile
 * Flakes"]. A first guess only: every part is editable and removable in the
 * UI, and the user can add parts the splitter missed.
 *
 * Returns a single-element array when the text names one thing, so the
 * caller can tell "nothing to split" from "two parts" by length.
 */
export function splitCompoundText(sampleText: string): string[] {
  const withoutParens = sampleText.replace(/\([^)]*\)/g, ' ')

  const parts = withoutParens
    .split(/\s+and\s+|\s*&\s*|\s*\+\s*|\s*,\s*|\s*;\s*/i)
    .map((p) => p.trim())
    .filter((p) => p !== '' && !isNoise(p))
    .map(suggestIngredientName)
    .filter((p) => p !== '')

  // De-duplicate while preserving order — "salt and salt" is a typo, not
  // two ingredients.
  const seen = new Set<string>()
  const unique = parts.filter((p) => {
    const key = p.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })

  if (unique.length === 0) {
    // Nothing survived the split — fall back to treating the whole line as
    // one name, unless the whole line was noise to begin with ("to taste").
    if (isNoise(sampleText)) return []
    const single = suggestIngredientName(sampleText)
    return single === '' ? [] : [single]
  }
  return unique
}
