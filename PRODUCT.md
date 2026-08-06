# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

React + TypeScript, Vite, installable PWA. Tailwind v4. Cloudflare Pages/Workers/D1/R2. Confirmed in docs/PRD.md §8.1 — not delegated, already decided before this session.

## Users

Two named people, not a market: Sebastian (builder, plans the week) and Maizah (the actual acceptance test — "if a screen needs explaining, it's a bug," PRD §7.1). Both use it on phones primarily; an iPad and desktop get used during the Saturday planning ritual. No accounts, no roles beyond a lightweight "who's shopping?" attribution tap — see PRD §3, §8.1.

## Product Purpose

Replaces a Notion meal-planning system that has structurally failed at browsing, grocery quantities, and pantry state (PRD §4's migration audit — 140/193 "recipes" have no actual recipe, no ingredient ever has a quantity, 79% of the pantry is stale). This phase (Phase 1, PRD §10) ships the read-only recipe library: browse, filter, search, and view detail for all 232 recipes (193 meals + 39 components), with real photos where they exist and an honest "no recipe yet" state where they don't.

## Positioning

Not a recipe-discovery app — a private household tool for two specific people's specific 232 recipes. The differentiator isn't recipe content, it's making an already-owned recipe collection actually usable: real ingredient quantities (most are still catching up, §9.2 is a later phase), automatic pantry/component resolution, and dietary hard-constraints Notion could not enforce (PRD §5.1 D4, D6).

## Operating Context

Two real, recurring rituals this app must fit into, not abstractions:
- A weekly Saturday planning session, often on iPad/desktop (PRD §7.3).
- Fast, one-handed phone use standing in a kitchen or a grocery aisle — the offline grocery list (a later phase) is the hardest version of this, but recipe browsing/detail already needs to work thumb-first on a phone (PRD §7.1 principle 2).

This phase is read-only: browse, filter, search, view detail. No planning, no grocery list, no pantry actions, no cook mode, no photo capture yet — those are later phases and their affordances are absent, not stubbed, in this phase's UI (PRD §10, this session's plan).

## Capabilities and Constraints

- 232 recipes total; only ~59 currently have real steps/quantities (cookbook-sourced or the household's own authored text). The other ~173 show an honest "no recipe written yet" state listing known ingredient names — never a fabricated recipe.
- 86 of 232 have a real photo (AI-generated placeholders, queued for replacement with real photography later — PRD §9.5). The other 146 need a clean typographic placeholder, not a broken image or a generic stock photo.
- `recipe_verified` marks cookbook/authored content vs. nothing yet — there is no "AI draft" state in this phase (that's §9.2, a later phase), so the UI must not imply one exists.
- 39 of the 232 are "components" (sub-recipes like sauces/marinades) — real recipes, but surfacing them undifferentiated during casual browsing is exactly the kind of internal-machinery leak PRD §7.1 principle 3 forbids; they're hidden behind an explicit toggle by default.
- Cook time is minutes-precision for most recipes, but 11 have none (PRD §4.5) — a time filter must have an honest "unknown" bucket, not silently exclude or mis-bucket those.
- No component library exists yet; this is the first real UI this project ships (prior state was a one-screen placeholder).

## Brand Commitments

No existing name/logo beyond "Cooking App" (working title, PRD title). No existing visual identity to preserve — this is the first real surface. PRD §7.4 pins a reference, not a brand: **Cook Well** ("generous whitespace, photography-forward cards, restrained type scale, one accent color, no chrome. No ads, no feed, no gamification").

## Evidence on Hand

Real data, not placeholders: 232 real recipe titles/taxonomy, 86 real (if AI-generated) food photos already in R2, real ingredient lists, and ~59 recipes with real authored steps and citations (e.g., "The Dominican Kitchen, p. 118"). No synthetic/demo content needed anywhere in this build.

## Product Principles

(PRD §7.1, verbatim — these are already-confirmed durable principles, not invented here)

1. Maizah is the acceptance test — any screen she can't use unaided is a bug.
2. Thumb-first — primary actions in the bottom third, nothing critical in a top corner.
3. Hide the machinery — sourcing types, override flags, relation plumbing never appear during normal use.
4. One screen, one job — no Notion-style pages stacking five linked views.
5. Never a dead end — every empty state offers the action that fills it (adapted this phase: since planning/import don't exist yet, the "no recipe yet" empty state is informational, not actionable — it's honest about the gap rather than pointing at a feature that doesn't exist yet).
6. Images carry the browse — choosing dinner is a visual act.

## Accessibility & Inclusion

No formal standard specified. Two real users of ordinary vision/motor ability on phones/tablet/desktop — standard mobile-web touch-target and contrast practice applies; no assistive-tech requirement has been confirmed.
