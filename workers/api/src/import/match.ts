/**
 * Matches an imported recipe's ingredient lines against the 389-row
 * ingredient master (§6.8: "fuzzy-matched against the 389-row ingredient
 * master using the `aliases` field").
 *
 * ## Why this isn't just `matchDescriptorToIngredient`
 *
 * `shared/units.ts` already has a matcher, and Phase 1 used it to link
 * 654 cookbook ingredient lines successfully. But read its doc comment: it
 * is "deliberately scoped by the caller to *this recipe's own linked
 * ingredients* (~10-15 candidates) rather than all 389, which is what makes
 * this precise enough to trust."
 *
 * An imported recipe has no such scope. It arrives from a website with no
 * pre-existing links to anything, so the candidate set is the entire master
 * — the exact situation that matcher's own comment warns it isn't tuned
 * for. Two of its behaviours become actively wrong at 389 candidates:
 *
 *   - `normCand.includes(normDesc)` (candidate contains descriptor) lets a
 *     two-character descriptor match a long ingredient name.
 *   - Silently preferring the longest match hides ties. At 15 candidates a
 *     tie is unlikely; at 389, "chicken" plausibly ties across several rows,
 *     and quietly picking one is how a grocery list ends up wrong in a way
 *     nobody notices.
 *
 * ## The design rule: bias toward asking
 *
 * §6.8 already specifies the safety net — "a confirmation screen shows
 * unmatched ingredients for a one-tap decision. Nothing is written until
 * confirmed." That makes `unmatched` a cheap outcome (one tap) and a wrong
 * confident match an expensive one (a silently incorrect ingredient link on
 * a real recipe, which propagates into grocery lists and pantry state).
 *
 * So this matcher only auto-links when it is genuinely confident, and
 * reports everything else as a ranked suggestion list for a human. An
 * ambiguous tie is deliberately NOT resolved — it is surfaced.
 *
 * Nothing is ever dropped. A line that matches nothing still becomes a real
 * `recipe_ingredients` row via `display_text`, which is the escape hatch
 * migration 0002 added for exactly this and which CLAUDE.md's "a grocery
 * item is never dropped" rule depends on one level down.
 */
import { areCulinarySynonyms, getSynonymGroup } from '../../../../shared/culinary-synonyms.ts'
import { canonicalIngredientKey } from '../../../../shared/ingredients.ts'
import { normalizeForMatch, parseIngredientLine, singularize } from '../shared/units.ts'

export interface MasterIngredient {
  id: number
  name: string
  aliases: string[]
}

export type MatchConfidence =
  /** Descriptor is exactly the ingredient's name. */
  | 'exact'
  /** Descriptor is exactly one of the ingredient's aliases (§6.8's stated mechanism). */
  | 'alias'
  /** Descriptor matches a curated culinary synonym of the ingredient or its aliases. */
  | 'synonym'
  /** The ingredient's name, alias, or synonym appears as a whole phrase inside a longer descriptor. */
  | 'contained'
  /** Two or more different ingredients matched equally well — a human decides. */
  | 'ambiguous'
  /** Nothing matched. Becomes a display-text-only line. */
  | 'none'

export interface MatchedLine {
  /** The original source line, preserved verbatim for the confirm screen. */
  raw: string
  amount: number | null
  unit: string | null
  descriptor: string
  prepNote: string | null
  /** Non-null only when `confidence` is exact | alias | contained. */
  ingredientId: number | null
  ingredientName: string | null
  confidence: MatchConfidence
  /** Ranked alternatives for the confirm screen. Populated for ambiguous and none. */
  suggestions: MasterIngredient[]
}

/** Auto-linking below this length is guesswork — "oil", "egg", "ice". */
const MIN_CONFIDENT_LENGTH = 4

/** How many alternatives to offer a human. More than a handful is a wall, not a choice. */
const MAX_SUGGESTIONS = 5

/**
 * Every string this ingredient can be recognised by, tagged with how strong
 * a match on it counts as.
 *
 * **The base-name key exists because of a measurement, not a hunch.** Against
 * the real 389-row master:
 *
 *   - `aliases` is `[]` for **all 389 rows**. §6.8 specifies matching
 *     "using the `aliases` field" — that field has never been populated, so
 *     the alias tier cannot fire against today's library at all. Exactly the
 *     shape of the `contains_allergens` finding Phase 3 made about D6: a
 *     mechanism that looks implemented and is enforced by nothing.
 *   - **53 of 389 names carry a parenthetical qualifier** — "Garlic
 *     (Cloves)", "Basil (Fresh)", "Avocado (Frozen)", "Almond Milk
 *     (Unsweetened)". That is the master's naming convention.
 *
 * A recipe says "garlic", never "garlic cloves", so without this the
 * importer missed one of the most common ingredients in cooking — caught by
 * running a real Budget Bytes URL through the pipeline, not by unit tests,
 * which used a fixture master with tidy names.
 *
 * The parenthetical is a qualifier on an ingredient, not a different
 * ingredient, so its base name is treated as an implicit alias — which is
 * precisely what it is. If two rows ever share a base name ("Almonds (Raw)"
 * vs "Almonds (Roasted)"), they tie, and `matchDescriptor` surfaces the
 * choice instead of guessing.
 */
function baseName(name: string): string | null {
  const cut = name.indexOf('(')
  if (cut <= 0) return null
  const base = name.slice(0, cut).trim()
  return base.length > 0 ? base : null
}

interface NameKey {
  key: string
  tier: 'exact' | 'alias'
}

function normalizedNames(ingredient: MasterIngredient): NameKey[] {
  const keys: NameKey[] = []
  const push = (raw: string, tier: NameKey['tier']) => {
    const key = normalizeForMatch(raw)
    if (key.length > 0 && !keys.some((k) => k.key === key)) keys.push({ key, tier })
  }

  push(ingredient.name, 'exact')
  const base = baseName(ingredient.name)
  if (base !== null) push(base, 'alias')
  for (const alias of ingredient.aliases) push(alias, 'alias')

  return keys
}

/**
 * Whole-phrase containment, so "corn" does not match inside "cornstarch".
 *
 * Each word of the haystack is singularized before comparing, because
 * source lines are almost always plural ("3 scallions", "2 onions") while
 * master names almost always aren't ("Green Onion"). Found by a test, not
 * anticipated: without it, an alias as ordinary as "scallion" failed to
 * match the line "3 scallions" at all.
 */
function containsPhrase(haystack: string, needle: string): boolean {
  if (needle.length === 0) return false
  const words = haystack.split(' ')
  const needleWords = singularize(needle).split(' ')
  for (let i = 0; i + needleWords.length <= words.length; i++) {
    let all = true
    for (let j = 0; j < needleWords.length; j++) {
      if (singularize(words[i + j]) !== needleWords[j]) {
        all = false
        break
      }
    }
    if (all) return true
  }
  return false
}

/** Exact match, tolerant of the source line's plural. */
function equalsPhrase(a: string, b: string): boolean {
  if (a === b) return true
  return a.split(' ').map(singularize).join(' ') === b.split(' ').map(singularize).join(' ')
}

interface Scored {
  ingredient: MasterIngredient
  /** Length of the matched token — longer means more specific. */
  length: number
  kind: 'exact' | 'alias' | 'synonym' | 'contained'
}

const MATCH_RANK: Record<Scored['kind'], number> = {
  exact: 4,
  alias: 3,
  synonym: 2,
  contained: 1,
}

function scoreCandidates(descriptor: string, master: MasterIngredient[]): Scored[] {
  const norm = normalizeForMatch(descriptor)
  if (norm.length === 0) return []
  const canonNormLen = canonicalIngredientKey(norm).length || norm.length

  const scored: Scored[] = []
  for (const ingredient of master) {
    const names = normalizedNames(ingredient)
    let best: Scored | null = null

    const consider = (kind: Scored['kind'], length: number) => {
      if (
        best === null ||
        MATCH_RANK[kind] > MATCH_RANK[best.kind] ||
        (MATCH_RANK[kind] === MATCH_RANK[best.kind] && length > best.length)
      ) {
        best = { ingredient, length, kind }
      }
    }

    names.forEach(({ key: candidate, tier }) => {
      if (equalsPhrase(candidate, norm)) {
        consider(tier, candidate.length)
      } else if (candidate.length >= MIN_CONFIDENT_LENGTH && containsPhrase(norm, candidate)) {
        consider('contained', candidate.length)
      }
      // Note the deliberate omission: the reverse direction (candidate
      // contains descriptor) is NOT a match here. `shared/units.ts` allows
      // it because its candidate set is already scoped to one recipe; at
      // 389 candidates it is how "oil" links itself to "Truffle Oil".
    })

    if (
      areCulinarySynonyms(norm, ingredient.name) ||
      ingredient.aliases.some((alias) => areCulinarySynonyms(norm, alias))
    ) {
      consider('synonym', canonNormLen)
    }

    const synGroup = getSynonymGroup(ingredient.name)
    if (synGroup) {
      for (const synTerm of synGroup) {
        if (synTerm.length >= MIN_CONFIDENT_LENGTH && containsPhrase(norm, synTerm)) {
          consider('contained', synTerm.length)
        }
      }
    }

    if (best !== null) scored.push(best)
  }

  return scored.sort((a, b) => MATCH_RANK[b.kind] - MATCH_RANK[a.kind] || b.length - a.length)
}

/**
 * Match one already-parsed descriptor. Exported mainly so the confirm
 * screen can re-run a match after someone edits a line.
 */
export function matchDescriptor(descriptor: string, master: MasterIngredient[]): {
  ingredient: MasterIngredient | null
  confidence: MatchConfidence
  suggestions: MasterIngredient[]
} {
  const scored = scoreCandidates(descriptor, master)
  if (scored.length === 0) return { ingredient: null, confidence: 'none', suggestions: [] }

  const top = scored[0]

  // A tie at the top means two genuinely different ingredients fit equally
  // well. Picking one would be a coin flip presented as an answer.
  const tied = scored.filter((s) => MATCH_RANK[s.kind] === MATCH_RANK[top.kind] && s.length === top.length)
  if (tied.length > 1) {
    return { ingredient: null, confidence: 'ambiguous', suggestions: tied.slice(0, MAX_SUGGESTIONS).map((s) => s.ingredient) }
  }

  return { ingredient: top.ingredient, confidence: top.kind, suggestions: scored.slice(1, MAX_SUGGESTIONS + 1).map((s) => s.ingredient) }
}

/**
 * The importer's entry point: raw source lines in, decisions out.
 *
 * Every input line produces exactly one output line. That invariant is
 * tested, because it is what "never dropped" means in practice — a line
 * this matcher cannot understand is still a line the recipe called for.
 */
export function matchIngredientLines(rawLines: string[], master: MasterIngredient[]): MatchedLine[] {
  return rawLines.map((raw) => {
    const parsed = parseIngredientLine(raw)
    const { ingredient, confidence, suggestions } = matchDescriptor(parsed.descriptor, master)
    return {
      raw,
      amount: parsed.amount,
      unit: parsed.unit,
      descriptor: parsed.descriptor,
      prepNote: parsed.prepNote,
      ingredientId: ingredient?.id ?? null,
      ingredientName: ingredient?.name ?? null,
      confidence,
      suggestions,
    }
  })
}

/** Lines needing a human decision on the §6.8 confirmation screen. */
export function needsConfirmation(lines: MatchedLine[]): MatchedLine[] {
  return lines.filter((l) => l.confidence === 'none' || l.confidence === 'ambiguous')
}
