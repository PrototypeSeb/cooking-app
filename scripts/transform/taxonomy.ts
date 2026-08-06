/**
 * §9.3 taxonomy mapping — cook-time buckets, tag splitting, citation
 * branching, and the enum spelling mismatches found while writing this
 * transform (real data disagrees with §5.2's schema in two small,
 * verified ways — see the comments below).
 */

// D3: bucket → integer-minute midpoint. Real refinement per recipe is
// §9.2's job — this is only a seed so cook-time filtering (§6.2) has
// something to filter on before that pass runs. `null` in, `null` out:
// the 11 recipes with no bucket set stay unset rather than guessed.
const COOK_TIME_MIDPOINTS: Record<string, number> = {
  'Under 30 Min': 25,
  '30-60 Min': 45,
  '60-120 Min': 90,
  '120+ Min': 150,
}

export function cookTimeBucketToMinutes(bucket: string | null): number | null {
  if (bucket === null) return null
  return COOK_TIME_MIDPOINTS[bucket] ?? null
}

// §9.3's Tags table: split the 10-option, three-purpose field into
// attributes[] (the 8 §5.2 enumerates) and equipment[] (Blackstone).
// §9.3 also says to "drop Recently Added" from this field — verified
// against live data that this is stale: `Recently Added` is a separate
// checkbox property, not a Tag option, so it never appears here at all.
// Nothing to drop; "recently added" is derived from created_at instead
// (§6.2's "recently added" sort).
const ATTRIBUTE_TAGS = new Set([
  'Healthy', 'Treat', 'Protein', 'Fast', 'Heavy', 'Weekend', 'Uses Leftovers', 'Gluten Free',
])
const EQUIPMENT_TAGS = new Set(['Blackstone'])

export function splitTags(tags: string[]): { attributes: string[]; equipment: string[] } {
  const attributes: string[] = []
  const equipment: string[] = []
  const unknown: string[] = []
  for (const tag of tags) {
    if (ATTRIBUTE_TAGS.has(tag)) attributes.push(tag)
    else if (EQUIPMENT_TAGS.has(tag)) equipment.push(tag)
    else unknown.push(tag)
  }
  if (unknown.length > 0) {
    // Not fatal — Notion taxonomy can grow between extractions — but
    // worth surfacing rather than silently dropping a new tag value.
    console.warn(`  ⚠️  Unrecognized Tag value(s), dropped: ${unknown.join(', ')}`)
  }
  return { attributes, equipment }
}

// `Recipe Link` is a citation field for cookbook entries ("The Dominican
// Kitchen, p. 118") and a real URL for the handful of web imports (§4.1
// note). Branch on whether it parses as a URL.
export function splitRecipeLink(link: string): { sourceCitation: string | null; sourceUrl: string | null } {
  const trimmed = link.trim()
  if (trimmed.length === 0) return { sourceCitation: null, sourceUrl: null }
  if (/^https?:\/\//i.test(trimmed)) return { sourceCitation: null, sourceUrl: trimmed }
  return { sourceCitation: trimmed, sourceUrl: null }
}

// ingredients.default_store: the schema's CHECK constraint (0001) spells
// this "Sam's Club" per §4.7's table. Live Notion data has "Sams Club"
// (no apostrophe) on all 10 rows — confirmed by querying every distinct
// Store value, not assumed. Mapped here so the load doesn't fail its own
// constraint on every one of those 10 ingredients.
const STORE_FIXUPS: Record<string, string> = {
  'Sams Club': "Sam's Club",
}

export function mapDefaultStore(store: string | null): string | null {
  if (store === null) return null
  return STORE_FIXUPS[store] ?? store
}

// ingredients.usage_frequency: the schema allows `Rare`; Notion's live
// value is `Couple times a year` (confirmed via the full distinct-value
// query in scripts/transform.test data). Same fixup pattern as store.
const FREQUENCY_FIXUPS: Record<string, string> = {
  'Couple times a year': 'Rare',
}

export function mapUsageFrequency(freq: string | null): string | null {
  if (freq === null) return null
  return FREQUENCY_FIXUPS[freq] ?? freq
}
