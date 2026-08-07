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
  /** True exactly when `durationMinutes` was read from the text (§9.2 still
   * owns anything genuinely inferred — this module never guesses). */
  durationInferred: boolean
}

// ── duration ────────────────────────────────────────────────────────────

// Ordered from most to least specific. A range and an "N hour(s) M
// minute(s)" combination both contain a plain number-plus-unit substring
// that would otherwise satisfy the "plain minutes" rule below (e.g. the
// "2" in "1-2 hours", or the "30" in "1 hour 30 minutes") — checking the
// more specific shapes first is what stops those from being misread as a
// short, wrong duration instead of the real, longer one.
const RANGE_RE =
  /(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)\s*(hours?|hrs?|hr|minutes?|mins?|min|seconds?|secs?|sec)\b/
const HOUR_MIN_RE =
  /(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|hr)\b(?:\s*(?:and\s+)?(\d+(?:\.\d+)?)\s*(?:minutes?|mins?|min)\b)?/
const HALF_HOUR_RE = /\bhalf\s+(?:an|a)\s+hour\b/
const BARE_HOUR_RE = /\ban?\s+hour\b/
const PLAIN_MINUTES_RE = /(\d+(?:\.\d+)?)\s*(?:minutes?|mins?|min)\b/
const PLAIN_SECONDS_RE = /(\d+(?:\.\d+)?)\s*(?:seconds?|secs?|sec)\b/

function unitToMinutes(value: number, unit: string): number {
  const first = unit[0]
  if (first === 'h') return Math.round(value * 60)
  if (first === 'm') return Math.round(value)
  // Seconds — round up, never down to 0. A stated "45 seconds" is real
  // time on the timeline, and a 0-minute step would collapse to nothing.
  return Math.max(1, Math.ceil(value / 60))
}

/**
 * Extracts a stated duration in whole minutes, or `null` if the text
 * states none. Never invents a number — see this file's header comment.
 *
 * "for 5-7 minutes" resolves to the upper bound (7): a step that might
 * take 7 minutes occupies 7 minutes of a timeline slot, so the pessimistic
 * end is the honest one to schedule against, not the average.
 */
function parseDurationMinutes(text: string): number | null {
  const lower = text.toLowerCase()

  const range = lower.match(RANGE_RE)
  if (range) return unitToMinutes(Number(range[2]), range[3])

  const hourMin = lower.match(HOUR_MIN_RE)
  if (hourMin) {
    const hours = Number(hourMin[1])
    const minutes = hourMin[2] ? Number(hourMin[2]) : 0
    return Math.round(hours * 60 + minutes)
  }

  // "let rest for half an hour" / "proof for an hour" — a stated duration
  // that never spells out a digit. Checked after the digit-based forms
  // (so "1 hour" etc. take the digit path) but before plain minutes/
  // seconds, which don't apply here at all.
  if (HALF_HOUR_RE.test(lower)) return 30
  if (BARE_HOUR_RE.test(lower)) return 60

  const min = lower.match(PLAIN_MINUTES_RE)
  if (min) return Math.round(Number(min[1]))

  const sec = lower.match(PLAIN_SECONDS_RE)
  if (sec) return unitToMinutes(Number(sec[1]), 'seconds')

  return null
}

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
 * fields per step, plus the raw text and step number.
 *
 * `dependsOnSteps` defaults to strictly sequential — step N depends on
 * [N-1], step 1 on []. That's the only dependency a flat instruction list
 * actually states; real parallelism ("while the rice cooks, make the
 * sauce") is exactly what §6.12b's Phase 7 UI is for, and prose alone
 * can't tell us which steps are truly independent without guessing.
 */
export function parseSteps(stepTexts: string[]): ParsedStep[] {
  return stepTexts.map((text, i) => {
    const stepNumber = i + 1
    const durationMinutes = parseDurationMinutes(text)
    return {
      stepNumber,
      text,
      durationMinutes,
      isPassive: classifyPassive(text),
      dependsOnSteps: stepNumber === 1 ? [] : [stepNumber - 1],
      station: classifyStation(text),
      durationInferred: durationMinutes !== null,
    }
  })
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
