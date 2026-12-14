# Cooking App

An offline-first meal planning, recipe management, pantry tracking, and store-routed grocery PWA built on a **$0/month single-origin Cloudflare stack** (React + TypeScript + Vite + Tailwind + Cloudflare Workers + D1 + R2).

**Live Interactive Demo:** [https://cooking-demo.sebastianmoronta.com](https://cooking-demo.sebastianmoronta.com) *(no login required — backed by a curated read-only D1 dataset with full browser-local editing and 1-click reset)*

---

## Why I Built This

This app replaced a multi-database Notion meal-planning system that broke down under real household use:

- **Grocery lists had no quantities** and failed to pull ingredients from batch-prepped sub-recipes (components).
- **Mobile browsing in dead-zone grocery aisles** was slow and required live network connectivity.
- **Pantry state went stale** because keeping it accurate required manual audits instead of updating from actual shopping trips.
- **Dietary constraints were advisory**, not enforced structurally during meal planning.

Cooking App models the household's real cooking rhythm — a **non-expiring pool of meals** (not a rigid day-by-day calendar), a **guided picker** with hard dietary rules, a **store-routed grocery list** that works offline in the store, and a **kitchen-ready Cook Mode**.

---

## Architecture

```mermaid
flowchart LR
  subgraph Client["React + Vite PWA (Mobile & Desktop)"]
    UI["Pages & Cook Mode"]
    IDB["IndexedDB Cache + LWW Mutation Outbox"]
    SW["Workbox Service Worker (Precached Shell + Self-Hosted Fonts)"]
  end

  subgraph Edge["Single-Origin Cloudflare Worker"]
    ASSETS["ASSETS Binding (dist/)"]
    API["REST API + /api/ops Batch Engine"]
    AUTH["HMAC-SHA256 HttpOnly Cookie Auth / DEMO_MODE"]
    CRON["Nightly Backup Cron (08:00 UTC)"]
  end

  subgraph Data["Cloudflare Storage"]
    D1["Cloudflare D1 (SQLite — 16 Migrations)"]
    R2["Cloudflare R2 (WebP Variants + JSON Backups)"]
    AI["Workers AI (Recipe OCR & Social Extraction — Prod Only)"]
  end

  UI <--> IDB
  UI <--> SW
  IDB <-->|"POST /api/ops (LWW + Idempotent)"| API
  Client -->|"Same-Origin HTTPS"| ASSETS
  Client -->|"Same-Origin HTTPS"| AUTH
  AUTH --> API
  API <--> D1
  API <--> R2
  API -.-> AI
  CRON --> D1
  CRON --> R2
```

### Production vs. Public Demo Isolation

The live demo (`cooking-demo.sebastianmoronta.com`) runs as a **separate Cloudflare Worker environment (`env.demo`)** bound to an isolated D1 database (`cooking-app-demo-db`, seeded via `scripts/seed-demo.ts` with 29 photographed recipes and 79 canonical ingredients) with `DEMO_MODE="true"`:

- **Zero access to household production data** — separate Worker, separate D1 database, no backup cron, and no Workers AI binding (zero public AI spend).
- **Full interactive exploration** — checking off grocery items, adding/removing meals, toggling pantry stock, and trying recipe import all work instantaneously in a browser-local IndexedDB sandbox with a persistent **Reset demo** button.

---

## Key Engineering Highlights

- **Offline-First LWW Sync Queue (`src/lib/offline/`, `workers/api/src/routes/ops.ts`):**
  - Cache-first reads for active plan and grocery list (`< 1s` cold launch in weak-network aisles).
  - Persistent IndexedDB outbox supporting batched mutations, optimistic local patching, negative temporary ID folding for offline manual grocery additions, client timestamp skew clamping, and clean `401` / terminal `4xx` recovery.
- **Same-Dimension Unit Aggregation & Nutrition (`workers/api/src/shared/units.ts`, `shared/nutrition.ts`):**
  - Exact normalization across mass (`mg`/`g`/`kg`/`oz`/`lb`) and volume (`tsp`/`tbsp`/`fl oz`/`cup`/`pt`/`qt`/`gal`/`ml`/`l`), with explicit refusal to fabricate mass↔volume conversions when aggregating grocery lines.
  - Per-serving USDA nutrition calculations backed by `ingredient_unit_weights` density mappings, surfaced strictly as informational recipe metadata.
- **Canonical Ingredient Identity & Culinary Synonym Lexicon (`shared/ingredients.ts`, `shared/ingredient-fuzzy.ts`):**
  - Deterministic `canonical_key` normalization (diacritics, plurals, stop-words, parenthetical stripping) paired with a curated culinary synonym lexicon (e.g., *scallion* ↔ *green onion*, *cilantro* ↔ *fresh coriander*).
  - Indexed $O(n)$ batch duplicate detection engineered to stay well inside Cloudflare Workers' 10 ms free-tier CPU budget (replacing an $O(n^2)$ scan that hit CPU limits at ~500 ingredients).
- **Guided Meal Picker with Hard Constraints (`workers/api/src/pick/`):**
  - Allergen and slot rules run as pre-scoring hard filters that can never be outvoted by variety or pantry scores.
  - Multi-section recommendations with per-card and per-section reroll pinning, standing breakfast rotation, and automatic surfacing of out-of-stock required batch-prep components.
- **Kitchen-Ready Cook Mode (`src/components/CookMode.tsx`, `src/lib/cook/`):**
  - Full-screen portaled step-by-step view with dynamic font sizing, auto-detected inline timers, Web Audio chime, Screen Wake Lock, multi-part recipe orchestration, and on-demand recipe scaling in a Measurements drawer.
- **Security Hardening:**
  - Constant-time HMAC-SHA256 signed `HttpOnly` / `SameSite=Lax` / `Secure` session cookies, SSRF-hardened recipe scraper and photo fetcher (private/loopback/CGNAT/IPv4-mapped IPv6 blocking + manual redirect checking + streaming byte caps), `http:`/`https:` URL sanitization, CSP & security headers, and `BACKUP_SECRET` separation.

---

## Project Structure

```text
src/
  pages/          Home, Grocery, Pantry, RecipeLibrary, RecipeDetail, Pick, Plan,
                  AddRecipe, EditRecipe, IngredientCleanup, IngredientEditor,
                  RecipeGaps, StaplesPass, Settings
  components/     CookMode, MeasurementsDrawer, PlusMenu, QuickAdd, RecipeCard,
                  DemoBanner, DesktopNav, TabBar, ErrorBoundary, etc.
  lib/            api.ts, demo.ts, recipe-filters.ts, grocery-groups.ts,
                  cook/ (timers, chime, parts, session), offline/ (idb, cache, queue, optimistic)
shared/           Pure isomorphic modules shared by client, Worker, and scripts
                  (ingredients, ingredient-fuzzy, durations, scale, convert, nutrition, url)
workers/api/
  src/            Cloudflare Worker entry, auth, backup, pick/, grocery/, import/,
                  ingredients/, pantry/, routes/
  migrations/     16 ordered D1 SQLite migrations (0001 through 0016)
scripts/          Demo seeder (seed-demo.ts), image pipeline, backup restore,
                  and one-shot migration / backfill utilities
docs/             PRD.md (full product & architectural spec), PROGRESS.md (build log)
```

---

## Local Development

### Prerequisites

- Node.js 22+ (tested on Node 24)
- npm

### Quick Start (Local Curated Demo)

```bash
npm install
npm run db:migrate            # Apply all 16 D1 migrations locally
npm run db:seed:demo          # Seed the curated demo dataset into local D1
npm run dev                   # Start Vite dev server
```

In a second terminal, run the Worker locally with Wrangler:

```bash
npx wrangler dev -c workers/api/wrangler.jsonc --env demo --local
```

### Verification & Deploy Commands

```bash
npm run check                 # Typecheck (client + Worker + scripts) + oxlint + Vitest (100 files / 1,683 tests)
npm run build                 # Production client + Workbox service worker build (dist/)
npm run test                  # Run full Vitest suite
npm run lint                  # Run oxlint
npm run deploy:demo           # Build and deploy public demo Worker (env.demo)
npm run deploy                # Build and deploy private household Worker
```

### Environment Variables & Secrets

See [.env.example](.env.example) for local variables. Production secrets are managed via Wrangler (`wrangler secret put APP_PASSCODE`, `wrangler secret put BACKUP_SECRET`) and never committed to git.

---

## Documentation

- [docs/PRD.md](docs/PRD.md) — Full product requirements, data model, offline spec, and numbered architectural decision log (`D-1` through `D-45`).
- [PRODUCT.md](PRODUCT.md) — Product principles, household operating context, and hard constraints.
- [DESIGN.md](DESIGN.md) — Visual system ("Blend" direction), typography, WCAG AA token splits, and responsive layout rules.
- [AGENTS.md](AGENTS.md) — Engineering invariants and D1/SQLite operational lessons learned.
