# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

React + TypeScript, Vite, installable PWA. Tailwind. One Cloudflare Worker serves both the built SPA (via the `ASSETS` binding) and the API from a single origin — not a separate Pages project (D-22: same-origin is what lets the passcode be a first-party cookie and `<img>` carry auth; Phase 0's Pages project exists but is unused) — backed by D1 (SQLite) and R2 (images). Confirmed in docs/PRD.md §8.1 — not delegated, already decided before this session.

## Users

Two named people, not a market: Sebastian (builder, plans the week) and Maizah (the actual acceptance test — "if a screen needs explaining, it's a bug," PRD §7.1). Both use it on phones primarily; an iPad and desktop get used during the Saturday planning ritual. No accounts and no roles at all — one shared household passcode, see PRD §3, §8.1. (A "who's shopping?" attribution tap was specified and built, then removed on 2026-08-19 at Sebastian's direction; `grocery_items.resolved_by` survives in the schema, never written.)

## Product Purpose

Replaces a Notion meal-planning system that had structurally failed at browsing, grocery quantities, and pantry state (PRD §4's migration audit — 140/193 "recipes" had no actual recipe, no ingredient ever had a quantity, 79% of the pantry was stale). Phases 0–4 (PRD §10) are code-complete and deployed live: recipe library browse/filter/search/detail; meal planning across all four slots with drag-drop days; guided pick (the headline missing feature — a short wizard producing a rerollable/lockable shortlist, replacing "open Notion and scroll"); a grocery list that generates automatically from the plan, works fully offline, and maintains the pantry's stock state without manual audits; and recipe creation (web import, clone & vary, manual entry, Cook Mode, photo capture) so the library is no longer a fixed migration snapshot but grows in normal use. Phase 5 (harden) and later (§10) are not yet built.

## Positioning

Not a recipe-discovery app — a private household tool for two specific people's specific 232 recipes. The differentiator isn't recipe content, it's making an already-owned recipe collection actually usable: real ingredient quantities (most are still catching up, §9.2 is a later phase), automatic pantry/component resolution, and dietary hard-constraints Notion could not enforce (PRD §5.1 D4, D6).

## Operating Context

Two real, recurring rituals this app now runs end-to-end, not abstractions:
- A weekly Saturday planning session, often on iPad/desktop (PRD §7.3) — guided pick through day assignment through a generated grocery list, meant to complete in under 15 minutes (PRD §2.1 G1).
- Fast, one-handed phone use standing in a kitchen or a grocery aisle. The store scene is the hardest version of this and is now the app's active engineering bar: real signal there is usually slow/congested, not absent, so per **D-26** (PRD §8.4a) new offline-adjacent work is measured against a weak-network benchmark (grocery list readable <1s from cold launch, no spinners on check-off) rather than the airplane-mode acceptance test, which passed on real hardware and is retained only as a required regression.

Live and in daily two-person use: deployed at https://cooking.sebastianmoronta.com, gated behind the one shared household passcode, installed to the home screen on both phones (required for the offline cache to survive iOS's 7-day eviction, PRD §8.4). Cook Mode (screen-awake, one step at a time) runs during actual cooking, and recipes now get added in the moment (a web import, a photo of a cookbook page's ingredients, a manual entry) rather than only through the one-time migration.

## Capabilities and Constraints

- Migration baseline (still the floor, not the ceiling, now that recipes are created in-app too): 232 recipes, only ~59 originally had real steps/quantities (cookbook-sourced or the household's own authored text); the rest show an honest "no recipe written yet" state listing known ingredient names — never a fabricated recipe. 86 of 232 originally had a real photo (AI-generated placeholders, queued for replacement with real photography — PRD §9.5); the rest use a clean typographic placeholder, never a broken image or generic stock photo. `recipe_verified` marks cookbook/authored content vs. nothing yet.
- 39 of the 232 are "components" (sub-recipes like sauces/marinades) — real recipes, but surfacing them undifferentiated during casual browsing is the internal-machinery leak PRD §7.1 principle 3 forbids; hidden behind an explicit toggle by default.
- Cook time is minutes-precision for most recipes, but some have none (PRD §4.5) — time filtering has an honest "unknown" bucket, not a silent exclusion or mis-bucketing.
- **Dietary hard rules are enforced, not advisory:** no peanuts, ever; pork only in lunch slots — enforced in `workers/api/src/pick/constraints.ts` as a filter that runs before any scoring (never a weight a strong candidate could outvote). Verified end-to-end against the real library after two gaps were found and closed: no peanut ingredient existed to structurally attach the rule to until migration 0004 seeded one, and six genuinely-pork ingredients were missing from the pork rule until migration 0005.
- **Offline shopping is P0 and passed its real-hardware acceptance test** (two phones, airplane mode, full mock trip, third attempt — PRD §8.4) and is retained as a required regression. Per D-26 it is no longer the active bar for new offline-adjacent work; see Operating Context above.
- Sourcing types, override flags, and relation plumbing are settings-only and never appear during planning or shopping (PRD §6.6, §7.1 principle 3) — enforced as a UI contract, not just a preference.
- A grocery item is never dropped for failing to parse a quantity; it degrades to a name-only line rather than disappearing.
- Never convert mass↔volume when aggregating quantities — show both lines rather than a false unification.

## Brand Commitments

No existing name/logo beyond "Cooking App" (working title, PRD title). No existing visual identity to preserve — this is the first real surface. PRD §7.4 pins a reference, not a brand: **Cook Well** ("generous whitespace, photography-forward cards, restrained type scale, one accent color, no chrome. No ads, no feed, no gamification").

## Evidence on Hand

Real data, not placeholders: 232 real recipe titles/taxonomy at migration, real ingredient lists, ~59 recipes with real authored steps and citations (e.g., "The Dominican Kitchen, p. 118"), and photos already in R2 (originally AI-generated, PRD §9.5 flags these for replacement with real photography). No synthetic/demo content needed anywhere in this build. Since Phase 4, the recipe/photo corpus also grows from real usage — web import, manual entry, clone & vary, and in-app camera capture — so the migration counts above are a floor, not the current total.

## Product Principles

(PRD §7.1, verbatim — these are already-confirmed durable principles, not invented here)

1. Maizah is the acceptance test — any screen she can't use unaided is a bug.
2. Thumb-first — primary actions in the bottom third, nothing critical in a top corner.
3. Hide the machinery — sourcing types, override flags, relation plumbing never appear during normal use.
4. One screen, one job — no Notion-style pages stacking five linked views.
5. Never a dead end — every empty state offers the action that fills it. Now that planning/import/manual-entry ship, a "no recipe yet" state can point at the action that fills it directly (import, clone, or write one) rather than only disclosing the gap.
6. Images carry the browse — choosing dinner is a visual act.

## Accessibility & Inclusion

No formal standard specified. Two real users of ordinary vision/motor ability on phones/tablet/desktop — standard mobile-web touch-target and contrast practice applies; no assistive-tech requirement has been confirmed.
