/**
 * Step-level timeline extraction for the recipe importer (§6.12b, D-21).
 *
 * `recipe_steps` carries four fields — `duration_minutes`, `is_passive`,
 * `depends_on_steps[]`, `station` — that exist purely to feed the Phase 7
 * timeline UI, but D-21 requires them to be populated at import time, not
 * later: "the single most expensive ordering mistake available in this
 * project" is retrofitting them, which means regenerating every recipe a
 * second time. This module is what makes that populate-now approach cheap:
 * a pure, dependency-free extractor the importer calls once per step while
 * it already has the raw instruction text in hand.
 *
 * It is deliberately conservative. §9.2 (the later AI enrichment pass) is
 * what's allowed to *infer* a duration a text doesn't state, or resolve a
 * station the text leaves ambiguous — this module only ever reads what's
 * actually on the page. A gap here (`durationMinutes: null`, `station:
 * null`) is real information, not a failure: it is what tells the importer
 * (via `needsTimelineEnrichment`) that a recipe still needs §9.2's pass
 * before the timeline can render it. Inventing a plausible-looking number
 * to avoid that flag would be strictly worse than the honest gap — the
 * same principle as CLAUDE.md's grocery-line rule in a different spot
 * (never drop, never guess).
 */

export interface ParsedStep {
  stepNumber: number
  text: string
  durationMinutes: number | null
  isPassive: boolean
  dependsOnSteps: number[]
  station: string | null
  /** Multi-part Cook Mode (Expansion §2.2, §3.1.2, D-40). NULL = single-part or before the first header. */
  partLabel: string | null
  /** True exactly when `durationMinutes` was read from the text (§9.2 still
   * owns anything genuinely inferred — this module never guesses). */
  durationInferred: boolean
}

/**
 * Header grammar (Expansion §3.1.2, §4.5): a markdown heading (`#`–`###`),
 * bold markdown (`**Header**`), culinary section prefixes (`For the Sauce:`,
 * `Glaze -`), or a short colon-terminated line (1–40 chars) with no sentence punctuation.
 * Verified against all 325 existing steps in D1 (0 matches).
 */
export const PART_HEADER_RE =
  /^\s*(?:#{1,3}\s+(.{1,40}?)|(?:\*\*(.{2,35})\*\*:?)|(?:(?:For the\s+)?([A-Za-z0-9 &/-]{2,35})(?:\s*:|\s*[-–—]\s*))|([^.!?:]{1,40}):)\s*$/i

export function parsePartHeader(line: string): string | null {
  const match = PART_HEADER_RE.exec(line)
  if (!match) return null
  const raw = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? '').replace(/:\s*$/, '').trim()
  if (raw.length < 1 || raw.length > 40) return null
  return raw
}

// ── duration ────────────────────────────────────────────────────────────
//
// Shared with the client (Expansion §2.4.5): `shared/durations.ts` owns the
// duration regexes, `parseDurationMinutes` (upper-bound scheduling rule for
// timelines), and `detectTimerSpans` (lower-bound alarm rule for Cook Mode).
import { parseDurationMinutes } from '../../../../shared/durations.ts'

// ── word matching ──────────────────────────────────────────────────────
//
// Both the active/passive call and the station call work the same way:
// scan the text for a set of literal words/phrases and find the earliest
// one that appears. Two things below are deliberate, not stylistic:
//
// - Every verb is listed as its full set of inflected forms (chop/chops/
//   chopping/chopped) rather than matched via a stem + wildcard suffix.
//   A handful of these verbs drop their final "e" in the -ing form
//   (marinate → marinating, not "marinatEing"), which a naive stem match
//   would either miss or — worse — silently over-match on an unrelated
//   word that merely starts with the same letters. Spelling every form
//   out is more text but has no false-positive surface.
// - Matching uses an explicit ASCII-alnum boundary check instead of
//   regex `\b`. `\b` is defined in terms of `\w`, which does not include
//   accented letters — `\bsauté\b` silently fails to match "sauté "
//   because JS regex doesn't treat the trailing "é" as a word character,
//   so the boundary assertion right after it never fires. The lookaround
//   form below only cares whether the character immediately outside the
//   match is plain ASCII alphanumeric, which both correctly matches
//   "sauté" and correctly rejects "pan" inside "pandemic"/"pancake".

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function boundaryPattern(term: string): string {
  const escaped = term.split(' ').map(escapeRegex).join('\\s+')
  return `(?<![a-zA-Z0-9])${escaped}(?![a-zA-Z0-9])`
}

/** Index of the earliest occurrence of any term in `lower`, or -1. */
function earliestIndex(lower: string, terms: string[]): number {
  let best = -1
  for (const term of terms) {
    const m = lower.match(new RegExp(boundaryPattern(term), 'i'))
    if (m && m.index !== undefined && (best === -1 || m.index < best)) best = m.index
  }
  return best
}

function inflect(base: string, extra: string[] = []): string[] {
  // Regular -s/-ing/-ed forms cover most of the list's verbs. Two English
  // spelling rules this does NOT attempt, because getting them wrong
  // silently (rather than just missing a form) is the worse failure mode:
  //   - CVC consonant-doubling ("stir" → "stirring", not "stiring")
  //   - the "-es" plural after s/x/z/ch/sh ("toss" → "tosses", not "tosss")
  // Verbs that need either rule are spelled out as literal forms at their
  // call site instead of routed through this helper.
  const stem = base.endsWith('e') ? base.slice(0, -1) : base
  return [base, `${base}s`, `${stem}ing`, base.endsWith('e') ? `${base}d` : `${base}ed`, ...extra]
}

// ── active vs. passive ─────────────────────────────────────────────────

// Task-spec word lists (verbatim), each expanded to its inflected forms.
const PASSIVE_TERMS = [
  ...inflect('simmer'),
  ...inflect('bake'),
  ...inflect('roast'),
  ...inflect('rest'),
  ...inflect('chill'),
  ...inflect('marinate'),
  ...inflect('refrigerate', ['refrigerator']),
  ...inflect('freeze', ['froze', 'frozen']),
  ...inflect('proof'),
  ...inflect('rise', ['rose', 'risen']),
  ...inflect('soak'),
  ...inflect('brine'),
  ...inflect('cool'),
  ...inflect('reduce'),
  ...inflect('steep'),
  'slow cook', 'slow cooks', 'slow cooking', 'slow cooked',
  'let stand', 'let it stand',
  'set aside', 'sets aside', 'setting aside',
]
const ACTIVE_TERMS = [
  // chop/stir/toss double their final consonant in the -ing/-ed form and
  // toss also takes "-es" for the plural — both spelled out directly
  // rather than forced through `inflect` (see its comment).
  'chop', 'chops', 'chopping', 'chopped',
  ...inflect('dice'),
  ...inflect('mince'),
  'stir', 'stirs', 'stirring', 'stirred',
  ...inflect('whisk'),
  ...inflect('sear'),
  ...inflect('fold'),
  ...inflect('knead'),
  ...inflect('assemble'),
  ...inflect('season'),
  ...inflect('drain'),
  'toss', 'tosses', 'tossing', 'tossed',
  // Two common spellings, both irregular enough to spell out directly
  // rather than force through `inflect`.
  'sauté', 'sautés', 'sautéing', 'sautéed',
  'saute', 'sautes', 'sauteing', 'sauteed',
]

/**
 * True for passive steps (simmering, resting — "free" time per §6.12b),
 * false for active ones.
 *
 * **Tie-break: when a step names both an active and a passive verb, active
 * wins.** Not because it is more often right — word order is arguably the
 * better linguistic guess — but because the two ways of being wrong cost
 * wildly different amounts.
 *
 * §6.12b's whole purpose is rendering passive steps as visibly free time
 * the cook can schedule something else into. Mislabel an active step as
 * passive and the timeline invites you to walk away from a pan that needs
 * attention. Mislabel a passive step as active and the timeline is merely
 * conservative — it shows less parallelism than really exists, and you
 * stand in the kitchen a few minutes longer than necessary.
 *
 * This project has already made this exact trade once, in the same
 * direction: `pick/types.ts`'s `effortTier` maps an unmeasured cook time to
 * `medium`, **never** `low`, on the reasoning that an unmeasured recipe is
 * not evidence of a quick one. An ambiguous step is not evidence of a free
 * twenty minutes.
 *
 * A step naming no verb from either list defaults to active for the same
 * reason — least-committal in the safe direction, not a claim about the
 * step.
 */
export function classifyPassive(text: string): boolean {
  const lower = text.toLowerCase()
  const hasActive = earliestIndex(lower, ACTIVE_TERMS) !== -1
  const hasPassive = earliestIndex(lower, PASSIVE_TERMS) !== -1

  if (hasActive) return false
  return hasPassive
}

// ── station ────────────────────────────────────────────────────────────

// The schema's actual CHECK constraint (workers/api/migrations/
// 0001_initial_schema.sql, recipe_steps.station) — verified rather than
// assumed, per the task brief.
export type Station = 'stove' | 'oven' | 'prep' | 'grill' | 'blackstone'
const STATIONS: Station[] = ['stove', 'oven', 'prep', 'grill', 'blackstone']

const STATION_TERMS: Record<Station, string[]> = {
  oven: ['oven', 'ovens', ...inflect('bake'), ...inflect('roast'), ...inflect('broil')],
  grill: ['grill', 'grills', 'grilling', 'grilled', 'barbecue', 'barbecues', 'barbecuing', 'barbecued', 'bbq'],
  blackstone: ['blackstone', 'flat top', 'flat-top', ...inflect('griddle')],
  stove: [
    'skillet', 'skillets', 'pan', 'pans', 'pot', 'pots', 'saucepan', 'saucepans',
    'stovetop', 'stove',
    ...inflect('simmer'), ...inflect('sear'), ...inflect('boil'),
  ],
  prep: [
    'chop', 'chops', 'chopping', 'chopped', // doubled consonant, see ACTIVE_TERMS
    ...inflect('dice'),
    'mix', 'mixes', 'mixing', 'mixed', // "-es" plural, see ACTIVE_TERMS's comment
    ...inflect('whisk'),
    ...inflect('combine'), ...inflect('season'), ...inflect('mince'), ...inflect('slice'),
  ],
}

/**
 * Maps equipment/verb language to one of the schema's five stations, or
 * `null` when the text doesn't clearly point at exactly one.
 *
 * Deliberately returns `null` rather than picking whenever a step names
 * language from more than one station (e.g. "sear in a skillet, then
 * transfer to the oven and roast" is genuinely both stove and oven) — the
 * task brief is explicit that guessing between two plausible stations is
 * worse than an honest gap, since Phase 7's UI already has to handle
 * `null`. Only a single, unambiguous match resolves to a station.
 */
export function classifyStation(text: string): Station | null {
  const lower = text.toLowerCase()
  const matched: Station[] = []
  for (const station of STATIONS) {
    if (earliestIndex(lower, STATION_TERMS[station]) !== -1) matched.push(station)
  }
  return matched.length === 1 ? matched[0] : null
}

// ── entry point ────────────────────────────────────────────────────────

/**
 * Parses a recipe's ordered step texts into the four §6.12b/D-21 timeline
 * fields per step, `partLabel` (Expansion §2.2, §3.1.2), and the raw text
 * and global `stepNumber`.
 *
 * Header lines matching `PART_HEADER_RE` (`Sauce:` or `## Pasta & bake`) are
 * not saved as steps — they set `partLabel` for the steps that follow.
 *
 * `dependsOnSteps` defaults to sequential within each part: step N depends on
 * `[N-1]`, while step 1 and the first step of each new part get `[]` (§2.2, D-40).
 */
export function parseSteps(stepTexts: string[]): ParsedStep[] {
  const normalizedInputs: string[] = []
  for (const raw of stepTexts) {
    if (raw.includes('\n')) {
      const lines = raw.split(/\r?\n/)
      if (lines.some((l) => parsePartHeader(l) !== null)) {
        for (const l of lines) {
          if (l.trim().length > 0) normalizedInputs.push(l)
        }
        continue
      }
    }
    normalizedInputs.push(raw)
  }

  const results: ParsedStep[] = []
  let currentPartLabel: string | null = null
  let isFirstStepOfPart = true

  for (const text of normalizedInputs) {
    const header = parsePartHeader(text)
    if (header !== null) {
      currentPartLabel = header
      isFirstStepOfPart = true
      continue
    }

    const stepNumber = results.length + 1
    const durationMinutes = parseDurationMinutes(text)
    const dependsOnSteps = stepNumber === 1 || isFirstStepOfPart ? [] : [stepNumber - 1]
    isFirstStepOfPart = false

    results.push({
      stepNumber,
      text,
      durationMinutes,
      isPassive: classifyPassive(text),
      dependsOnSteps,
      station: classifyStation(text),
      partLabel: currentPartLabel,
      durationInferred: durationMinutes !== null,
    })
  }

  return results
}

/**
 * True when any step in the list is missing a stated duration. The
 * importer uses this to flag the recipe for §9.2 enrichment instead of
 * leaving the gap invisible — per this file's header, a null here is
 * information the importer must act on, not silently swallow.
 */
export function needsTimelineEnrichment(steps: ParsedStep[]): boolean {
  return steps.some((step) => step.durationMinutes === null)
}
