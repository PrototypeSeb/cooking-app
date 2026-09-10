/**
 * GET /api/pantry — §6.6's pantry surface.
 *
 * Grouped by `ingredient_type` rather than returned flat, because §6.6 is
 * explicit about the shape: "Manual pantry audit still exists — as a
 * one-tap, category-by-category sweep, **not a 389-row table**." §4.3 is
 * the evidence for why that matters (308/389 marked out of stock, an audit
 * nobody maintained). A flat list would rebuild the Notion chore this app
 * exists to replace.
 *
 * `sourcing_type` and `manual_override` ride along per ingredient because
 * §6.6 requires them to be reachable ("per-ingredient settings buried in an
 * ingredient's detail view") — the client is responsible for keeping them
 * buried there and out of the planning and shopping screens entirely, per
 * CLAUDE.md's "hide the machinery."
 */
import { findOverdueStaples, type StapleCandidate } from '../pantry/staples'
import { isComponentStocked } from '../pantry/expiry'

/**
 * GET /api/settings — §6.4.1's two settings surfaces: the standing
 * breakfast rotation ("editable in settings rather than re-litigated every
 * Saturday") and the toggles.
 *
 * A separate endpoint rather than piggy-backing on `/api/pantry` because
 * the rotation is not pantry data, and rather than keeping the rotation
 * client-side because CLAUDE.md is explicit that the server is the source
 * of truth and local storage is never authoritative. Writes go through the
 * `rotation.*` / `settings.set` ops like everything else.
 */
export async function getSettings(db: D1Database): Promise<Response> {
  const [settings, rotation] = await Promise.all([
    db.prepare(`SELECT key, value FROM app_settings;`).all<{ key: string; value: string }>(),
    db
      .prepare(
        `SELECT b.recipe_id, b.position, b.auto_joined, r.title, r.slug
           FROM breakfast_rotation b JOIN recipes r ON r.id = b.recipe_id
          ORDER BY b.position, b.recipe_id;`,
      )
      .all<{ recipe_id: number; position: number; auto_joined: number; title: string; slug: string }>(),
  ])

  return Response.json({
    settings: Object.fromEntries(settings.results.map((s) => [s.key, s.value])),
    rotation: rotation.results.map((r) => ({
      recipeId: r.recipe_id,
      position: r.position,
      title: r.title,
      slug: r.slug,
      // §6.4.1's "grows by use, not by administration" — worth showing, so
      // an entry that appeared on its own doesn't look like a bug.
      autoJoined: r.auto_joined === 1,
    })),
  })
}

interface PantryRow {
  ingredient_id: number
  name: string
  ingredient_type: string | null
  status: 'in_stock' | 'out_of_stock' | 'low'
  last_purchased_at: string | null
  last_audited_at: string | null
  manual_override: number
  sourcing_type: string | null
  usage_frequency: string | null
  default_store: string | null
  // Session 9: "when we add Lay's to the list we want to know to get the
  // Barbecue" — surfaced here so it's reachable from the same popup as the
  // other per-ingredient settings, matching `PantryItem`'s shape in
  // src/lib/api.ts.
  preferred_brand: string | null
}

const UNCATEGORIZED = 'Other'

export async function getPantry(db: D1Database, now = new Date()): Promise<Response> {
  const [rows, componentStock, settings] = await Promise.all([
    db
      .prepare(
        // Phase 8 (migration 0008) — `never_purchase = 1` is an explicit
        // household decision that this ingredient is not something they
        // ever shop for; it hides the row from Pantry entirely, same as it
        // already hides the row from grocery generation
        // (grocery/generate.ts's isNeverPurchased). This is a product
        // decision, not an inference: a never-buy ingredient (e.g. one
        // that's always on hand, or a mislinked master row someone flagged
        // to stop seeing) has no useful "in stock / out of stock" state to
        // track here. This filter also changes the per-category counts
        // below — that's correct, not a side effect to work around: a
        // hidden row must not be counted toward "12 out of stock" either.
        `SELECT p.ingredient_id, i.name, i.ingredient_type, p.status, p.last_purchased_at, p.last_audited_at,
                p.manual_override, i.sourcing_type, i.usage_frequency, i.default_store, i.preferred_brand
           FROM pantry_state p JOIN ingredients i ON i.id = p.ingredient_id
          WHERE i.never_purchase = 0
          ORDER BY i.ingredient_type, i.name;`,
      )
      .all<PantryRow>(),
    db
      .prepare(
        `SELECT cs.recipe_id, cs.in_stock, cs.made_at, cs.expires_at, r.title, r.slug, r.keeps_days
           FROM component_stock cs JOIN recipes r ON r.id = cs.recipe_id
          ORDER BY r.title;`,
      )
      .all<{
        recipe_id: number
        in_stock: number
        made_at: string | null
        expires_at: string | null
        title: string
        slug: string
        keeps_days: number | null
      }>(),
    db.prepare(`SELECT key, value FROM app_settings;`).all<{ key: string; value: string }>(),
  ])

  const settingsMap = new Map(settings.results.map((s) => [s.key, s.value]))

  const staples: StapleCandidate[] = rows.results.map((r) => ({
    ingredientId: r.ingredient_id,
    name: r.name,
    sourcingType: r.sourcing_type,
    usageFrequency: r.usage_frequency,
    lastPurchasedAt: r.last_purchased_at,
    status: r.status,
  }))
  // §6.6's "probably out" flag. Expect this to be empty for a while — see
  // pantry/staples.ts's header for the measured reason.
  const overdue = settingsMap.get('staple_overdue_hint_enabled') === 'false' ? [] : findOverdueStaples(staples, now)
  const overdueIds = new Set(overdue.map((o) => o.ingredientId))

  const byCategory = new Map<string, PantryRow[]>()
  for (const row of rows.results) {
    const key = row.ingredient_type ?? UNCATEGORIZED
    if (!byCategory.has(key)) byCategory.set(key, [])
    byCategory.get(key)!.push(row)
  }

  const categories = [...byCategory.entries()]
    .map(([name, items]) => ({
      name,
      inStock: items.filter((i) => i.status === 'in_stock').length,
      low: items.filter((i) => i.status === 'low').length,
      outOfStock: items.filter((i) => i.status === 'out_of_stock').length,
      probablyOut: items.filter((i) => overdueIds.has(i.ingredient_id)).length,
      items: items.map((i) => ({
        ingredientId: i.ingredient_id,
        name: i.name,
        status: i.status,
        lastPurchasedAt: i.last_purchased_at,
        lastAuditedAt: i.last_audited_at,
        manualOverride: i.manual_override === 1,
        sourcingType: i.sourcing_type,
        usageFrequency: i.usage_frequency,
        defaultStore: i.default_store,
        preferredBrand: i.preferred_brand,
        probablyOut: overdueIds.has(i.ingredient_id),
      })),
    }))
    .sort((a, b) => a.name.localeCompare(b.name))

  return Response.json({
    categories,
    overdue,
    // §6.1's freezer strip data, from the pantry's own point of view.
    // `inStock` is the DERIVED value (pantry/expiry.ts) — an expired
    // component reads as out of stock here even if its row still says 1.
    components: componentStock.results.map((c) => ({
      recipeId: c.recipe_id,
      slug: c.slug,
      title: c.title,
      inStock: isComponentStocked({ recipeId: c.recipe_id, inStock: c.in_stock === 1, expiresAt: c.expires_at }, now),
      expired: c.in_stock === 1 && !isComponentStocked({ recipeId: c.recipe_id, inStock: true, expiresAt: c.expires_at }, now),
      madeAt: c.made_at,
      expiresAt: c.expires_at,
      keepsDays: c.keeps_days,
    })),
    settings: Object.fromEntries(settingsMap),
  })
}
