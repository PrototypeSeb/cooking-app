# Product

<!-- impeccable:product-schema 1 -->

## Platform

web (installable mobile-first PWA + responsive desktop layout)

## Stack

React + TypeScript, Vite, Tailwind CSS, Workbox service worker. One Cloudflare Worker serves both the built SPA (via the `ASSETS` binding) and the REST API from a single origin (`D-22`: same-origin enables `HttpOnly` first-party cookies and direct `<img>` loading for R2 recipe photos), backed by Cloudflare D1 (SQLite, 16 migrations) and R2 (WebP photo variants + nightly JSON backups). A separate Cloudflare Worker environment (`env.demo`) powers the passcode-free public portfolio demo at `https://cooking-demo.sebastianmoronta.com` against a dedicated curated D1 database (`cooking-app-demo-db`) and client-side sandbox.

## Users

Two real household users: Sebastian (builder, weekly planner) and Maizah (the acceptance test — *"if a screen needs explaining, it's a bug,"* PRD §7.1). Both use the app primarily on phones in the kitchen and grocery store, with tablet/desktop used for planning and recipe management. No accounts or roles — one shared household passcode (PRD §3, §8.1). Public portfolio visitors explore the isolated `cooking-demo.sebastianmoronta.com` sandbox without a passcode.

## Product Purpose

Replaces a Notion meal-planning system that structurally failed at browsing, grocery quantities, component ingredient rollups, and pantry state. All core workflows are shipped and in daily use:

- **Recipe library** with search, multi-facet filtering, cuisine/type/time grouping, recipe detail with USDA nutrition & Measurements scaling drawer, web/photo/social import, manual authoring, and clone & vary.
- **Meal pool & guided picker** — a non-expiring pool of meals (no rigid day-by-day calendar, `D-33`/`D-34`) paired with a multi-section picker enforcing dietary hard constraints, per-card/section rerolling, standing breakfast rotation, and out-of-stock required component surfacing.
- **Offline-first grocery list** — auto-generated from the active pool with exact same-dimension unit aggregation (`D-38`), store/aisle routing, pantry-covered line transparency (`D-35`), offline LWW sync queue (`D-26`), and automatic pantry state updates from real shopping trips.
- **Pantry & ingredient hygiene** — binary Have / Out tracking with category sweeps, fridge/freezer batch-prep tracking, canonical ingredient identity (`D-43`), culinary synonym lexicon (`D-45`), and indexed $O(n)$ duplicate/cleanup tooling.
- **Cook Mode** — full-screen step-by-step kitchen guide with Screen Wake Lock, auto-detected inline timers, audio chimes, multi-part recipe orchestration, and on-demand scaling.

## Operating Context

Two recurring real-world rituals govern every engineering decision:

1. **Weekly planning session** (mobile, tablet, or desktop) — guided pick → pool management → auto-generated grocery list in under 15 minutes.
2. **One-handed phone use in the kitchen or grocery aisle** — weak/congested store signal is the active performance bar (`D-26`, PRD §8.4a): grocery list readable `< 1s` from cold launch, zero spinners on check-off, full offline operation with automatic background reconciliation.

## Hard Product Constraints

- **Dietary hard rules are enforced pre-scoring, never advisory:** no peanuts ever; pork restricted to lunch slots (`workers/api/src/pick/constraints.ts`).
- **Hide the machinery (PRD §7.1):** sourcing types, override flags, and database plumbing stay out of planning and shopping views.
- **Never drop a grocery item** for an unparseable quantity (degrade cleanly to a name-only line), and **never fabricate mass↔volume conversions** when aggregating (`D-39` restricts `ingredient_unit_weights` strictly to nutrition math).
- **Informational macros only (`D-36`):** per-serving nutrition appears on recipes only — no daily targets, calorie counters, or pool totals.
- **Keep recipe detail amount-free (`D-37`):** ingredient chips show names/prep; amounts live in step prose and the dedicated Measurements & scaling drawer.

## Product Principles (PRD §7.1)

1. **Maizah is the acceptance test** — any screen that needs explaining is a bug.
2. **Thumb-first** — primary actions in the bottom third on phones.
3. **Hide the machinery** — internal rules and plumbing stay behind the curtain.
4. **One screen, one job** — no Notion-style pages stacking five unrelated views.
5. **Never a dead end** — every empty state offers the action that fills it.
6. **Images carry the browse** — choosing dinner is a visual act.
