# Progress

## Session 24 — App-Wide Base UI Drawer/Dialog Rollout & Real-Photo Sourcing Hardening (2026-12-30, deployed `1b33bcd1`)

### Shipped

- **Baseline committed & pushed:** Verified and pushed Session 23 to `origin/main` as `ab070e8`.
- **7 bottom sheets upgraded to `@base-ui/react/drawer`:**
  - `src/components/PlusMenu.tsx` (swipe-down, focus trap, scroll lock, mobile drag handle).
  - `src/components/AddToPlanSheet.tsx` (single `Drawer.Root` covering both slot picker and `componentPrompt` batch-prep follow-up).
  - `src/components/MeasurementsDrawer.tsx` (plus `<AnimatedNumber />` on integer servings; kept `toLocaleString()` on whole-dish kcal).
  - `src/components/NutritionGapsSheet.tsx` (retained `<h2>` heading so `aria-label="Nutrition data and gaps"` is not overridden by Base UI's `aria-labelledby`).
  - `src/components/QuickAdd.tsx` (preserved `useVisualViewport()` sizing for iOS software keyboard).
  - `src/components/IngredientDetailModal.tsx` (preserved `useVisualViewport()` and `window` Escape listener).
  - `SubstitutePicker` in `src/pages/Grocery.tsx` (preserved `useVisualViewport()`).
- **Desktop Recipe Peek upgraded to `@base-ui/react/dialog` (`src/App.tsx`):**
  - Replaced the hand-rolled `fixed inset-0` peek overlay with `Dialog.Root`/`Portal`/`Backdrop`/`Viewport`/`Popup`, preserving `lg:left-60`, full-viewport scroll, `aria-label="Recipe details"`, and history-back close.
  - Added `data-cook-mode="true"` and `if (e.defaultPrevented) return` on `Escape` in `src/components/CookMode.tsx`, plus a nested-Escape guard in `App.tsx` so Escape closes Cook Mode (or its inner sheet) first without closing the underlying peek dialog.
  - Added a focused desktop peek Escape-to-close test in `src/App.test.tsx`.
- **Live Grocery counters:** Wrapped store, aisle, and nested aisle unchecked count badges with `<AnimatedNumber />` in `src/pages/Grocery.tsx`.
- **Real-photo sourcing script hardened (`scripts/source-images.ts`, `scripts/source-images.test.ts`):**
  - Added Node `.env` auto-loading (never prints secret values), exported `withTimeout` (+ 2 unit tests), sent `Connection: 'close'` on fetches to prevent Node 24 undici keep-alive stalls, canceled unused/429/error response bodies, bounded text/json/buffer reads, added a 25s per-recipe watchdog timeout, and checkpoint-saved `data/images-sourced/candidates.json` every 15 recipes.
  - Real-photo candidate fetch: stopped cleanly at item 19/131 after anonymous Openverse/Commons began timing out on every item from 10–18 (25s watchdog). Regenerated `data/images-sourced/review.html` from the 5 checkpointed recipes in `candidates.json` (`Cajun Chicken Pasta`, `Turkey Hash`, `Trail Mix in a Glass`, `White Bean Chicken Chili`, `Top O' The Mornin'`). Setting a free `PEXELS_API_KEY` or `UNSPLASH_ACCESS_KEY` in `.env` will bypass anonymous rate limits for full coverage. Strictly human approval per `D-6` / `D-32` (no images auto-applied).
- **Legacy ingredients cleaned up in remote D1 (`#390–393`):** Updated `#390` (`. ground coriander` → `Ground Coriander`, `Spices`), `#391` (`yellow onion` → `Yellow Onion`, `Vegetable`), `#392` (`fresh red chiles` → `Fresh Red Chiles`, `Vegetable`), and `#393` (`c. tomato puree` → `Tomato Puree`, `Flavors`, canonical key `tomato puree`) with `default_store = 'Food Lion'`, `grocery_location`, and backfilled `pantry_state` (`status = 'out_of_stock'`). Verified **`0` ingredients missing `pantry_state`** across all `529` master ingredients (preserving all 76 recipe refs and 2 grocery refs).

### Verification & Deploy

- `npm run check`: **0 TS errors** (client, worker, scripts), **0 oxlint errors**, **101/101 test files, 1,705/1,705 tests passed**.
- `npm run build`: **528ms**, **37 precached entries (1,013.00 KiB)**.
- `npm run deploy`: **Worker version `1b33bcd1-97eb-4442-925a-7a5ac1b55470`** (zero D1 migrations, zero IndexedDB changes).

---

## Session 23 — Meal Type Filter, Pantry CategoryGrid, Grocery Staples Drawer & Meal Prep Manual Bulk Import (2026-12-30, deployed `17cf83f6`)

### Shipped

- **UI libraries (`package.json`):** Installed `@base-ui/react` (`1.10.0`), `sonner`, and `@number-flow/react`.
  - `src/components/AnimatedNumber.tsx`: rolling numeric counter in real browsers; renders bare text node in SSR/jsdom/`prefers-reduced-motion` so text assertions remain intact.
  - `src/components/Toast.tsx` & `src/App.tsx`: mounted `<Toaster />` from `sonner` with stacked Undo action pills while retaining the `role="status"` polite live region for accessibility and existing unit tests.
- **Comprehensive Meal Type filter (Pick + Recipes):**
  - `workers/api/src/pick/types.ts`, `constraints.ts`, `shortlist.ts`, `routes/pick.ts`: added `mealTypes: string[]` as a pre-scoring filter (dietary hard rules always checked first, `batch_prep` exempt, dropped under `surprise: true`) and live `mealTypes` counts on `GET /api/pick/options`.
  - `src/components/PickFilterTiles.tsx`, `src/pages/Pick.tsx`, `src/lib/pickSession.ts` (`v5`): split the `Meal Type` tile panel into **Dish Style** (`Soup`, `Sandwich/Wrap`, `Pasta/Noodle`, `Bowl`, `Salad`, `Pizza`, `Main`, `Breakfast`, `Snack`, `Side`, `Dessert`) and **Meal Slot**, with smart slot auto-scoping so picking dish styles without explicit slots avoids bogus Breakfast/Snack shortfalls.
  - `src/lib/recipe-filters.ts`, `src/components/RecipeControlsMenu.tsx`, `src/pages/RecipeLibrary.tsx`: upgraded `mealType` to multi-select `mealTypes: string[]` with graceful migration from older single-select `sessionStorage`.
- **Shared `CategoryGrid` + Pantry (Option A) + Grocery Staples Companion + `StaplesPass`:**
  - `src/components/CategoryGrid.tsx`: responsive 3-col mobile / 4-col sm / 6-col lg selector ordered by kitchen zone with category icons, `locationTint` coding, WCAG AA light-ground labels, and `AnimatedNumber` counts.
  - `src/pages/Pantry.tsx`: replaced horizontal scrolling pill bar with `CategoryGrid` + inline panel below + `All / Out / Have` filter chips + Undo toasts on bulk sweeps.
  - `workers/api/src/routes/grocery.ts`, `src/components/StaplesDrawer.tsx` (`@base-ui/react/drawer`), `src/pages/Grocery.tsx`: added `ingredientType` to `GET /api/grocery-list`; Grocery's collapsed `"Staples you may be out of (N)"` now opens a `CategoryGrid` and taps into a swipeable A–Z `StaplesDrawer` with checkbox + one-tap `"Have it"` (with Undo toast) + `Full audit →` link. Header counter, offline check-off, and `allDone` invariants preserved.
  - `src/pages/StaplesPass.tsx`: upgraded accordion list to the same shared `CategoryGrid` + inline panel + Undo toasts.
- **Real-photo sourcing upgrades (`D-6` / `D-32`, strictly real photos only):**
  - `src/components/PhotoStrip.tsx`: added inline `"Paste URL"` form calling existing SSRF-hardened `uploadRecipePhoto(slug, { imageUrl })`.
  - `scripts/source-images.ts` & `scripts/source-images.test.ts`: added optional `PEXELS_API_KEY` and `UNSPLASH_ACCESS_KEY` adapters plus `buildDishCoreQuery()` stripping equipment/marketing prefixes, keeping the human approval gate intact.
- **Meal Prep Manual bulk import (`scripts/import-mealprepmanual.ts` + `scripts/import-mealprepmanual.test.ts`, `npm run import:mpm`):**
  - Robots.txt-compliant HTML archive crawler (never hits disallowed `/wp-json/`). Reuses `workers/api/src/import/steps.ts`, `match.ts`, and `shared/units.ts` (updated relative `.ts` extensions in `steps.ts` and `match.ts` for Node/scripts typechecking).
  - Stripped WPRM `\u2063` invisible Unicode chars, split `"Salt and pepper"` compound lines, reused `matchDescriptor` with qualifier fallback (**84% auto-matched**: 4,249 / 5,081 lines), promoted unmatched non-pork rows only at `>= 5` uses (**38 new master ingredients**, all with companion `pantry_state` rows).
  - Enforced D6 safety: auto-excluded 32 peanut recipes; tagged 8 genuine pork new master ingredients with `contains_allergens: ['pork']` (`Turkey Kielbasa Sausage` excluded via updated `NON_PORK_SUBSTITUTE_RE`).
  - Classified 6 `Buffet Prep` recipes as `is_component = 1` (`keeps_days = 5`, `component_stock` rows created); kept 354 `Freezer Friendly` meals/snacks as `is_component = 0` with `Freezer Friendly` / `Batch Prep` attributes and yield/freezer/reheat notes.
  - **Applied live to remote R2 + D1:** 368/369 WebP hero image sets uploaded to R2 first, then 9,746 SQL statements executed in 39 chunks with 0 errors.
- **Deployed:** Worker version `17cf83f6-23da-4863-88b3-40e7a97bab73` (`cooking-app-api`).
- **Verification:** `npm run check` passed (101/101 test files, 1,702/1,702 tests, 0 TS errors across client/worker/scripts, 0 lint errors). Live remote D1 audit: **622 recipes** (577 meals + 45 components), **491 / 622 hero photos (79% coverage)**, 0 components missing `component_stock`, 529 ingredients (4 pre-existing legacy rows `#390–393` lack `pantry_state`; 0 missing from new import).

### Note / Follow-up

- `npm run images:source -- fetch` (without Pexels/Unsplash keys) stalled after item 10/131 on Openverse/Wikimedia backoff (`data/images-sourced/candidates.json` from Session 9 remains intact). Recommend adding a free `PEXELS_API_KEY` or `UNSPLASH_ACCESS_KEY` to `.env` and adding a per-recipe timeout before re-running `images:source -- fetch`.
- Optional follow-up: clean up the 4 pre-existing legacy `ingredients` rows (`#390–393`: `". ground coriander"`, `"yellow onion"`, `"fresh red chiles"`, `"c. tomato puree"`) missing `pantry_state`.

## Phase 0 — Foundation (2026-08-06)

### Shipped

**Repo.** Committed and pushed to `https://github.com/PrototypeSeb/cooking-app`.
The remote had a pre-existing GitHub-generated placeholder commit (a
one-line `README.md`); rebased Phase 0's commit on top rather than force-
pushing over it, keeping the real README. `.env`, `workers/api/.dev.vars`,
`data/notion-export/`, and `data/images-raw/` were confirmed absent from
`git status` before every commit in this phase, and the actual token/
passcode values were grepped for in the committed diff before pushing —
verified by hand each time, not assumed.

**Scaffold.** Vite + React + TS + Tailwind v4 (`@tailwindcss/vite`), Vitest +
Testing Library wired to `npm run test`. `manifest.json` declares
`"display": "standalone"` with valid 192/512 PNG icons — build and test
both verified passing. Icons are hand-generated placeholders (flat accent
square, no branding) via a zero-dependency PNG encoder
(`node:zlib` + hand-built chunks) — real icons are a Phase 5/design-pass
concern, not Phase 0's. No service worker / offline caching yet — that's
Phase 2 per the roadmap; Phase 0 only needed the manifest + installability.

**Cloudflare.** Namespaced explicitly, no defaults accepted:

- Pages project `cooking-app` — created, nothing deployed to it.
- D1 database `cooking-app-db` — created; schema migrated **locally only**
  (`--local`); remote is untouched (no deploy this session).
- Worker `cooking-app-api` — code written and tested via `wrangler dev
  --local`, never deployed. Bindings: `DB` (D1), `IMAGES` (R2),
  `APP_PASSCODE` (secret, local `.dev.vars` only — gitignored).
- R2 bucket `cooking-app-images` — created, after the user enabled R2 on
  the account (a one-time manual dashboard step only the account owner
  could do). Everything that depends on R2 (the nightly backup, the
  restore proof) was built and proven against Wrangler's **local** R2
  emulation first, before the real bucket existed — the bucket itself is
  currently empty; nothing's been pushed to it remotely yet since this
  session never deployed the Worker. Next session that touches remote
  data should re-run `npm run backup:restore -- --remote` once there's
  real remote D1 data worth backing up, to prove the same thing against
  the real bucket, not just local emulation.

**D1 schema** (`workers/api/migrations/0001_initial_schema.sql`) — all 15
tables from PRD §5.2, including the four `recipe_steps` timeline fields
(`duration_minutes`, `is_passive`, `depends_on_steps[]`, `station`) per
§6.12b/D-21. A few things beyond a literal transcription, all verified
working against real data, not just applied cleanly:

- `ingredients.is_specialty` is a real `GENERATED ALWAYS AS (...) VIRTUAL`
  column (`default_store IN ('GMart', 'Compare Foods')`) rather than an
  app-computed field — confirmed via query, and confirmed the restore
  script correctly excludes it from `INSERT`s (generated columns can't be
  targeted; the loader/restore scripts read `PRAGMA table_xinfo` to find
  insertable columns rather than hardcoding which ones are generated).
- Two triggers enforce "a component link must point at a recipe with
  `is_component = 1`" (`recipe_components`, `component_stock`) — tested,
  confirmed it rejects a bad insert. This is the exact drift class §4.8
  found in Notion (10 orphaned components, a 5-meal discrepancy); it's now
  structurally impossible in the new schema.
- `grocery_items` deliberately has **no** `UNIQUE(list_id, ingredient_id)`
  — §5.3 requires mismatched-unit lines to render separately ("5 cloves +
  1 tbsp minced"), so that constraint would have silently broken a
  requirement. Worth remembering if anyone's tempted to add it later.
- `unit` columns are deliberately unconstrained (no CHECK) — §5.3 specifies
  canonical-enum-plus-freeform-fallback, so constraining them would fight
  the spec.
- Two dietary-rule mechanisms exist in the schema and their interaction
  isn't resolved here: `ingredients.contains_allergens[]` (broad, any
  ingredient with an allergen) and `household_rules` (specific rule →
  specific ingredient). **Phase 3 (guided pick) needs to decide how these
  combine** — flagging now rather than guessing.

**Notion extraction** (`npm run extract`) — connectivity check first
(fails loudly by name), then full pull, page bodies, images, versioned
snapshot. Actually run against live Notion, twice:

- Counts matched the PRD's audit exactly: 193 meals, 39 components, 389
  ingredients, 1 meal-plan row.
- **Found and fixed a real bug before trusting the data:** the extraction
  initially read `page.cover` (Notion's page-level cover attribute) for
  images and got 9/193 meal covers instead of the expected 78. The actual
  image lives in a Files & Media **property** literally named `"Cover"`,
  not the page attribute — confirmed by inspecting a raw extracted row.
  Fixed and re-run: **78 meal + 8 component covers = 86/86**, matching
  §4.4 exactly. All 86 downloaded, verified non-empty, spot-checked one
  (a real food photo, not garbage/placeholder bytes).
- Page-body extraction uses `pages.retrieveMarkdown` (not manual block
  walking) for both Meals and Meal Components. 65/193 meals came back
  with non-empty body text against the PRD's stated ~53 "cookbook-sourced"
  count — not a bug, a looser definition (any non-empty markdown vs. the
  PRD's stricter "ingredients+quantities+numbered directions"). Flagging
  the gap rather than silently reconciling it; Phase 1's transform should
  look at what's actually in those extra ~12 before deciding if they're
  real recipes or stray notes.
- Uses `@notionhq/client` v5's newer `dataSources.query` API
  (`databases.query` no longer exists in this SDK version — databases now
  hold one or more data sources, queried separately). Confirmed by reading
  the installed SDK's type definitions rather than assuming the older API
  shape still worked.
- `data/notion-export/` and `data/images-raw/` are gitignored (pre-existing
  decision, not overridden) even though PRD §9.1 calls the JSON snapshot
  "the rollback point ... in the repo." The gitignore's own comment
  ("may contain private notes") is the more defensible call — the nightly
  R2 backup is the real durable rollback point instead, once R2 exists.

**Minimal raw loader** (`npm run db:seed`, `scripts/seed-raw.ts`) —
deliberately *not* the §9.3 transform (no unit normalization, no
cuisine cleanup, no component reconciliation, no ingredient-linking).
Just `title`/`slug` → `recipes`, `name` → `ingredients`, straight from the
latest extraction snapshot, so the backup/restore proof below has real
rows to work with instead of synthetic ones. Loaded 232 recipes (193
meals + 39 components) and 389 ingredients into local D1; one meal had a
blank Notion title and degraded to `"Untitled (<id>)"` rather than
crashing the load — same "never drop it" instinct as the grocery-list
parsing rule, applied here too.

**Backup + restore (§8.5) — actually proven, not just written.** Nightly
backup lives as a Cron Trigger (`0 8 * * *`, i.e. ~3am ET) in
`workers/api/src/backup.ts`, exporting every D1 table to JSON and writing
it to `cooking-app-images/backups/<date>.json` (reusing the images bucket
under a prefix rather than provisioning a second bucket — see the R2 note
above for why a second bucket wasn't created either way). Proof, run
against the real loaded data:

1. Fired the actual `scheduled()` handler via Wrangler's local cron
   simulator (`/cdn-cgi/local/scheduled`), not a hand-rolled substitute.
2. Confirmed the backup JSON landed in local R2 with all 15 tables and
   correct counts (232 recipes, 389 ingredients, 2 users).
3. **Deliberately deleted** all rows from `recipes`, `ingredients`, and
   `users` in local D1 — confirmed counts at zero.
4. Ran `npm run backup:restore` (`scripts/restore.ts`) — pulls the R2
   backup, wipes every table, reinserts every row, verifies row counts
   against the backup.
5. All 15 tables matched exactly. Spot-checked actual content, not just
   counts: `"Cajun Chicken Pasta"`, `"Greek Pizza Night"` and the one
   blank-title row all came back correctly, including the degraded title.

This is the strongest evidence Phase 0 has that the backup story isn't
theoretical — it was actually broken on purpose and actually recovered.

### Explicitly deferred (flagged, not forgotten)

- **Auth / passcode gate** — PRD §10's Phase 0 roadmap row lists "auth" as
  content, but there's no API surface yet to protect it. Deferred to when
  real routes exist (Phase 1+), per explicit confirmation this session.
  The one place a secret check already exists (`/internal/backup`, a
  manual trigger route) is gated on `APP_PASSCODE` as a stopgap, not a
  real auth system.
- **§9.3 transform** (unit normalization, cuisine dedup, component
  reconciliation, ingredient linking) — Phase 1 work, per explicit
  confirmation this session. The raw loader above is scaffolding for the
  restore proof only, not a shortcut version of this.

### What Phase 1 needs to know

- Real DB IDs and extraction mechanics all work — `npm run extract` is
  safe to re-run anytime (read-only, idempotent, versions each run).
- The `"Cover"` property gotcha (see above) — if anyone touches image
  handling again, remember it's a Files & Media property, not
  `page.cover`.
- The two dietary-rule mechanisms (`contains_allergens[]` vs
  `household_rules`) need a decision before the guided-pick recommender
  (Phase 3) is built, but that's not blocking Phase 1's read-only library.
- The 65-vs-53 body-count gap is worth a look before assuming all "has
  body" recipes are real cookbook recipes.
- Local D1 currently holds the raw-loaded data (232 recipes, 389
  ingredients, 2 users) from the minimal loader — Phase 1's real transform
  should probably wipe and reload from a fresh `npm run extract` snapshot
  rather than building on top of the raw-loaded rows.

## Phase 1 — Read-only recipe library (2026-08-06)

**Exit criterion met:** both phones can browse all 193 recipes — the app is
live at `https://cooking-app-api.<account>.workers.dev`, passcode-gated,
verified end-to-end against real remote data (not just local).

### Shipped

**Migration 0002** (`workers/api/migrations/0002_transform_support.sql`) —
`recipe_ingredients.ingredient_id` made nullable + `display_text` added
(cookbook ingredient lines that don't match the 389-row master, e.g.
"dashi", now get a real row instead of being dropped or fabricated into the
master); `notion_page_id` added to `recipes`/`ingredients` for future
upsert-based reruns. Hit and fixed a real SQLite quirk before trusting it:
`DROP TABLE recipes` fails ("no such table: main.recipes") while *any*
trigger elsewhere in the schema references `recipes` in its body, even one
that never fires during the migration — reproduced against a scratch DB
first, fixed by dropping and recreating the three affected triggers around
the rebuild.

**The real §9.3 transform** (`npm run db:load`, `scripts/transform.ts` +
`scripts/transform/*`) replaces Phase 0's raw loader. Verified against the
§4 audit exactly: 232 recipes, 389 ingredients, 45 `recipe_components`
links, 1994 relation-sourced `recipe_ingredients` rows. Real reconciliation,
not guessed:

- The 5-meal `Requires Component?` discrepancy: the relation link is
  authoritative, the checkbox becomes `is_required`. All 45 links load.
- The "10 orphaned components" aren't drift — verified Notion's meal↔component
  relation is fully symmetric (45 pairs both directions); they're simply
  components no meal currently uses. Loaded as standalone recipes.
- Two enum mismatches between the schema (§5.2) and live data would have
  failed every affected row's constraint: `"Sams Club"` vs `"Sam's Club"`,
  `"Couple times a year"` vs `"Rare"`. Mapped in `taxonomy.ts`.
- §9.3's "drop `Recently Added` from Tags" was stale — it's a separate
  checkbox property in live data, never a Tag value. Nothing to drop.
- Parses the 59 recipes with real authored content (52 cookbook meals + 7
  cookbook components — not 53; one component body ("Shredded Chicken
  Filling") is a placeholder, "Not captured — page 46 wasn't photographed",
  detected and excluded rather than turned into a fake one-item recipe) into
  real `recipe_ingredients` amounts/units/groups and `recipe_steps`, scoped
  per-recipe to keep ingredient-line matching precise (~10-15 candidates,
  not all 389).
- **Found and fixed a real safety issue while validating the parser against
  actual data, not anticipated up front:** cookbook text contains "peanut,
  rice bran, or other neutral oil" (25×, generic frying-oil guidance) and
  two explicit `~~struck-through~~ (omitted — peanut allergy)` lines. A
  naive parser would have produced a literal "peanut" ingredient entry on
  a real recipe — directly contradicting CLAUDE.md's "no peanuts, ever."
  Fixed in `cookbook-parser.ts`; verified zero "peanut" mentions survive
  anywhere across all 654 parsed ingredient lines.
- **Separately found: no ingredient named after peanuts exists anywhere in
  the 389-row master.** The D6 hard rule has nothing to structurally attach
  to yet. The transform does **not** insert a null-`ingredient_id`
  `household_rules` placeholder (that would look like enforcement exists
  when it doesn't) — it warns loudly instead. **Needs a real ingredient
  added in Notion before Phase 3's recommender can enforce this.**
  `household_rules` did seed 6 pork rows (`solo_lunch_only`) and 1 shrimp
  row (`minimize`) against a hand-verified ingredient list, not a name
  regex — an earlier regex pass matched "Graham Crackers" as pork.
- 1 recipe still has a blank Notion title (`Untitled (...)`) — flagged for
  manual Notion cleanup, not silently patched.
- `scripts/seed-raw.ts` deleted; `npm run db:seed` → `npm run db:load`.

**Image pipeline** (`npm run images:build` / `images:upload`,
`scripts/images.ts`) — 86 source covers (1024×1024 PNG, 121 MB total) →
258 webp variants (thumb 320w / card 640w / full 1280w), thumb capped at
40 KB (§8.4/R11) via stepped-down quality, actual max landed at 32.2 KB.
R2 layout `recipes/<notion-page-id>/{variant}.webp`; `images.r2_key` stores
just the prefix so the Worker resolves the variant — no schema change
needed to add a variant later. Local upload runs sequentially (concurrency
crashed the local `workerd` binary — a real, reproducible native crash,
"std::terminate", when several `wrangler r2 object put --local` processes
open Miniflare's WAL-mode sqlite state concurrently); remote runs at
concurrency 8 against the real API, which is fine and fast.

**Worker API** (`workers/api/src/`) — one Worker now serves the built SPA
(`ASSETS` binding) *and* the API from a single origin, replacing Phase 0's
separate never-deployed Pages project (still exists, unused — same-origin
is what lets the passcode be a first-party cookie and `<img>` tags carry
auth for free). `auth.ts`: HMAC-over-a-fixed-claim session cookie keyed by
`APP_PASSCODE` — no session table, and rotating the passcode invalidates
every existing cookie for free. `routes/recipes.ts` + `routes/images.ts`:
list/detail/image-serving, all gated. Verified live against `wrangler dev`
before deploying: full auth flow (401/200 paths), tampered-cookie rejection
(confirmed via curl, not just `document.cookie` — HttpOnly correctly blocks
JS from touching it at all), real recipe content end-to-end.

**Frontend** (`src/`) — hand-rolled router (no dependency), passcode gate,
photo-forward 2-up library grid with filter sheet (meal type, cuisine,
cook-time slider with an explicit "unknown time" toggle for the 11 unset
recipes, attribute/equipment facets, has-photo/verified/show-components),
client-side search, and a recipe detail view (hero, grouped ingredients
with a serving-count scaler, numbered steps, source citation, required-
component links, an honest "No recipe written yet" state that still shows
known ingredients and any required component). Desktop/tablet gets a
master-detail split per §7.3; phone gets one screen at a time. No bottom
tab bar this phase — deliberate: 4 of 5 destinations don't exist yet, and a
dead-end nav tab is worse than no nav. Components hidden from browsing by
default (toggle to reveal) — they're real recipes now but shouldn't leak
into casual browsing.

Design process: read `docs/PRD.md` §7 first, wrote `PRODUCT.md` from it
directly rather than re-running a fresh interview (the PRD already answers
what init.md asks), confirmed the two genuinely-open choices (accent color:
deep sage; typeface: system stack) with the user in one round rather than
running the full concept-tournament — the brief already pinned Cook Well as
reference, and a pinned brief is exempt from the roll. `DESIGN.md` records
the built system. **Disclosed limitation:** this session's Browser pane
never composited frames (screenshot/click tooling errored consistently), so
the formal pixel-level finish review couldn't run. Verified instead via the
mechanical detector (clean, zero findings), full DOM/content inspection
against real data, and real interaction via dispatched DOM events. A
genuine visual pass — does the accent read right at a glance, is spacing
rhythm consistent — hasn't happened and is worth a short follow-up.

**Remote deploy — done, not simulated.** Both blockers Phase 0 flagged are
now actually exercised:

- `wrangler d1 migrations apply --remote` **fails** on migrations containing
  multi-statement `CREATE TRIGGER ... BEGIN...END;` blocks — a
  request to D1's remote HTTP API errors `incomplete input: SQLITE_ERROR`
  on the very first statement. `wrangler d1 execute --remote --file` (the
  same mechanism `transform.ts`/`restore.ts` already use) handles the same
  file correctly. Worked around by applying both migrations via
  `execute --file` and manually inserting the corresponding
  `d1_migrations` bookkeeping rows so future `migrations apply` runs see
  them as already applied. **If a future migration needs `--remote` and
  contains triggers/multi-statement blocks, use `execute --file`, not
  `migrations apply`, and record it in `d1_migrations` by hand.**
- **Found a second real bug only remote could reveal:** `backup.ts`'s
  table-export loop hit `D1_ERROR: access to _cf_KV.key is prohibited` —
  real D1 has a Cloudflare-internal `_cf_KV` system table that local
  Miniflare emulation doesn't have, so Phase 0's local-only backup/restore
  proof never caught it. Fixed by excluding the whole `_cf_*` namespace
  (not just naming `_cf_KV` specifically — future Cloudflare-internal
  tables should self-exclude). Backup and restore then re-proven against
  the real bucket: triggered a real backup (15 tables, 3709 rows), wiped
  via `backup:restore --remote`, all 15 tables matched exactly.
- `APP_PASSCODE` secret set (value chosen by Sebastian, never written to
  any file — piped directly into `wrangler secret put` via stdin). Flagged
  once that it's a short 4-digit code and there's no rate limiting on
  `/api/session` yet; Sebastian's call to make for a household-only gate.
- Cron trigger (`0 8 * * *`) deployed and confirmed present in the deploy
  output; not fired live this session (next real firing is the actual
  nightly schedule).
- Transient `error code: 1101` / stale `404`s immediately after each deploy
  turned out to be ordinary Cloudflare edge-propagation lag (~60-90s),
  confirmed by cache-busted requests returning correctly immediately and
  everything stabilizing on retry — not a real defect, noted so a future
  session doesn't chase it as one.

### Explicitly deferred (flagged, not forgotten)

- **§9.2 AI enrichment** — quantities/steps for the ~173 still-blank
  recipes, `substitutes[]`, refined `cook_time_minutes`, component
  `yield_*`. Deliberately out of scope: a read-only browse phase doesn't
  need it, and the honest "No recipe written yet" state is a permanent UI
  requirement either way, not a placeholder for this pass alone.
- **§9.5 real photo sourcing** — 146/232 recipes render a typographic
  placeholder card. Curation work, not code.
- **The D6 peanut rule has no ingredient to attach to** (see above) — needs
  a real "Peanuts" or similar ingredient added in Notion, then a
  `household_rules` row, before Phase 3's recommender can enforce it.
- **`contains_allergens[]` vs `household_rules`** — still unresolved from
  Phase 0, still not blocking (no enforcement exists yet either way).
- **The `GET /api/recipes` all-232-in-one-payload design** is a scale
  assumption (~40 KB gzipped today), not a permanent architecture — revisit
  if the library grows past roughly 1000 recipes.
- **No dark mode.** Not in the PRD; not invented. Light mode only.
- **No formal pixel-level visual QA this session** (Browser pane
  limitation, see above) — worth a short follow-up pass.

### What Phase 2 needs to know

- **Recipe ids are not stable across `db:load` reruns** — the transform
  always wipes and reassigns ids. `images.ts` re-resolves recipe ids by
  `notion_page_id` on every upload for exactly this reason; anything Phase
  2 builds that stores a raw `recipe_id` needs the same care, or needs to
  resolve through `notion_page_id` instead.
- **Rerun `images:upload` after every `db:load`** — `db:load` wipes the
  `images` table too (ids would otherwise dangle).
- The single-Worker-serves-everything decision (wrangler.jsonc's `assets`
  binding) means Phase 2's Plan/Grocery/Pantry routes are more `/api/*`
  additions to the same `index.ts`, not a new deploy target.
- Bottom tab bar (§7.2) should land in Phase 2 once Plan/Grocery exist —
  it was deliberately withheld this phase rather than shipped half-dead.
- `PRODUCT.md` and `DESIGN.md` (repo root) now exist — read `DESIGN.md`
  before touching visual work again rather than re-deriving the system.
- The `d1 migrations apply --remote` + trigger-block bug above will bite
  again the moment a Phase 2 migration adds another trigger and needs a
  remote apply — use `execute --file` and hand-record `d1_migrations`.

## Phase 2A — Plan, grocery, shop (online) (2026-08-07)

Roadmap row split into 2A (this session, fully online) and 2B (offline
write queue + install onboarding), confirmed with Sebastian before writing
code — the roadmap's Phase 2 exit criterion (airplane-mode acceptance test)
is 2B's, not this session's. See
`C:\Users\smoro\.claude\plans\this-is-phase-2-optimized-cherny.md` for the
full plan this phase executed against.

### Shipped

**Data fix, landed first, before any Phase 2 code** — `usage_frequency`
was `NULL` for all 389 ingredients since Phase 1: `scripts/transform.ts`
read Notion's `How often I use these` (a `multi_select`) with `selectOf()`
instead of `multiSelectOf()`, silently returning null every time. Fixed to
`multiSelectOf(...)[0]`; re-ran `db:load` local and remote before writing
any code that creates rows referencing recipe ids, since a rerun after
real plan data exists would reassign ids out from under it. `db:load` now
refuses to run (`assertSafeToWipe`) once `meal_plans`/`grocery_lists` have
rows, unless `--force` — this is the permanent guard, not a one-time fix.

**Migration 0003** (`workers/api/migrations/0003_plan_and_shop.sql`) —
`grocery_items.ingredient_id` made nullable + `display_name` added (same
"never drop it" pattern 0002 applied one level up); `updated_at` on
`grocery_items`/`meal_plan_entries` (app-set per write, not trigger-driven
— §8.4's LWW needs the *client's* timestamp, not the server clock);
`substituted_ingredient_id`; new `sync_ops` ledger. No new triggers, by
design — applied cleanly via plain `migrations apply --remote` this time,
confirming the workaround documented above is specifically about
multi-statement `CREATE TRIGGER` blocks, not migrations in general.

**Grocery engine** (`workers/api/src/grocery/`, all pure + unit-tested):
`aggregate.ts` (§5.3 — same-unit sums directly, same-dimension mixed
units convert to a base unit, cross-dimension or count-type units always
split into separate lines, unparsed amounts collapse into one name-only
line never dropped), `routing.ts` (hand-authored store/aisle walk order —
`§6.11`'s real route-learning is P2/deferred, this is the honest
placeholder), `rules.ts` (resolves the two-mechanism dietary-rule
ambiguity flagged since Phase 0: a rule matches an ingredient either by
direct `ingredient_id` or by `contains_allergens[]` scope — dissolves the
"no Peanuts ingredient exists" blocker without needing one), `generate.ts`
(§6.5 steps 1–7 incl. D4 component resolution and rebuild reconciliation),
`substitutes.ts` (§6.5.2's swap-logging), `date.ts` (week boundary),
`plan-lookup.ts` (shared find-or-create for the current plan/list, used
by routes/plans.ts, routes/grocery.ts, *and* routes/ops.ts so a client
action like "quick-add an item" never needs to know a plan/list id first).

**A real bug, found live, not in review** — see "The real bug" below.
Caught during this phase's own Browser-pane verification, not a review
comment; fixed and regression-tested before this phase counted as done.

**API** (`workers/api/src/routes/`): `plans.ts` (`GET /api/plan`
auto-creates the current week, returns the entry pool with day chips and
per-entry `solo_lunch_only` warnings; `GET /api/ingredients?q=` for F9),
`grocery.ts` (`GET /api/grocery-list` auto-creates the active list;
`POST /api/grocery-list/rebuild` — deliberately not an op, see its file
header — §8.4 needs offline *reading*, not offline *generation*),
`ops.ts` (`POST /api/ops` — the single idempotent write path every
mutation goes through, even though 2A is fully online; see "The op-log
contract" below). All wired into the existing `index.ts` `/api/*` block —
same Worker, no new deploy target, per D-22.

**Frontend** (`src/`): four-tab bottom nav (Home · Recipes · Plan ·
Grocery — Pantry withheld until it has a screen, Phase 3, same "no
dead-end tab" call Phase 1 made); `Home` (pool by slot, Tonight callout,
freezer strip, grocery count); `Plan` (all four slots, tap-to-assign day
chips — see "Cut from scope" below for why not drag-and-drop); `Grocery`
(store/aisle groups, specialty badge, shop-mode store filter, collapsed
staples section, bought/skip-have-it/skip-substituting/skip-not-needed
with undo, complete trip, who's-shopping picker); `WhySheet` (§6.5.1,
scoped to the current plan only — the actual Notion fix); `QuickAdd` (F9,
search-and-add only, see cuts below); `AddToPlanSheet` on `RecipeDetail`
(§6.3's missing action, back now that a plan exists) with the §6.7
required-and-out-of-stock-component follow-up prompt (added
`inStock` to `RecipeComponentView`/the recipes API to drive it).

### The real bug — found in this phase's own verification, not by review

`reconcileGroceryItems`'s existing→computed matching used
`lineIdentityKey(ingredientId, displayName, unit)` with no way to tell
apart two *legitimately different* lines that happen to share an
ingredient and a null unit:

1. A meal-driven "needed" line and an Auto-Trigger staple line for the
   *same* ingredient (both render `unit: null` when unparsed) collided —
   the second one built silently overwrote the first in the matching
   `Map`, orphaning the other existing row, which then got deleted as
   "no longer matches" on the very next rebuild. Real household impact:
   Bacon, Chicken Breast, Lemon, Cabbage, Green Onion, Yeast and others
   vanished from a real generated list after one rebuild cycle — exactly
   the "list you stop trusting" failure G2 exists to prevent.
2. The same collision existed between the `'unparsed'` bucket (amount
   couldn't be parsed) and the `'unit:none'` bucket (a real bare-number
   amount with no unit, e.g. "2 onions") — both also emit `unit: null`.

Caught by generating a real list, buying/skipping real items, rebuilding,
and noticing the needed count dropped where it shouldn't have — not
something a code read would have surfaced, since the pure functions are
individually correct; the bug is only visible when two specific line
*kinds* collide on identity. Root-caused by instrumenting the live
Worker (`console.log` in `applyReconciliation`, inspected via
`preview_logs`) and cross-checking against direct D1 queries, then
reproduced deterministically in a vitest test before trusting the fix.

**Fix:** `lineIdentityKey` now takes `kind: 'meal' | 'staple'` and
`hasAmount: boolean`, both required to be correct at every call site
(`generate.ts`'s `reconcileGroceryItems`, keyed off `source` and
`amountTotal !== null` for both existing rows and computed lines).
`ExistingGroceryItem` gained an `amountTotal` field it didn't need before,
specifically to make this disambiguation possible. Two regression tests
added (`aggregate.test.ts`, `generate.test.ts`) reproducing each collision
exactly; re-verified with three consecutive live rebuilds against real
plan data (26 total lines, stable) before trusting it again.
**Worth internalizing for any future line-identity work:** a line's
*kind*, not just its content, is part of its identity — this class of bug
will recur if a future line type (e.g. a Phase 3 recommender suggestion)
reuses `ingredient_id`+`unit` as a key without adding a discriminator.

### The op-log contract (2B needs this)

`POST /api/ops` takes `{ ops: [{ opId, type, payload, clientTs }] }`. Each
op: fast pre-check (`SELECT 1 FROM sync_ops WHERE op_id = ?`), then one
`db.batch()` containing the `sync_ops` insert *and* the op's effects — a
duplicate `op_id` hits the primary key, the whole batch rolls back
(D1 batches are transactional), reported as `applied: true` either way.
Per-item LWW is plain SQL: every mutating `UPDATE` carries
`WHERE ... AND updated_at <= ?clientTs` — a stale write matches zero rows
and is silently a no-op, still reported as applied. **2B's queue just
needs to call this same endpoint with the same `opId`/`clientTs`
contract** — nothing server-side should need to change. `pantry_state` has
no `updated_at` (deliberately — pantry edits are low-frequency, online,
settings-page actions, not part of the offline shopping trip 2B
protects); its op applies unconditionally, last-write-wins by arrival
order. If 2B ever needs offline pantry edits, that's a schema gap to
close first, not a queue-layer problem.

### Explicitly deferred / cut from scope (flagged, not forgotten)

- **Real `lg`+ drag-and-drop on Plan** — cut first, as flagged in the plan
  as the thing to cut if the session ran long, which it did. Tap-to-assign
  day chips work at every breakpoint; a real drag interaction is a
  follow-up, not a gap in functionality.
- **Quick-add inline ingredient creation** (a genuinely-unknown item) —
  search-and-add against the 389-row master ships; creating a brand-new
  ingredient row from Quick Add does not.
- **`grocery.set_amount` op exists server-side with no UI wired to it** —
  manual amount editing on a grocery line has no affordance yet; the op
  was built ahead of the UI per the plan's op-type list, ready for a
  follow-up.
- **`recipes.times_cooked`/`last_planned_at`** — deliberately NOT bumped
  by `plan.set_status → cooked` for a regular meal. §6.6's "non-staple
  ingredients decrement toward out_of_stock" needs a pantry *quantity*
  model this schema doesn't have (`pantry_state.status` is a 3-value enum,
  not a count) — not implemented rather than faked. Component-made *is*
  wired (`component_stock.in_stock`/`made_at`/`expires_at`), since that
  has a real schema field and no ambiguity.
- **F11 store-routing learning** — still P2/deferred per the PRD; 2A's
  `routing.ts` is the hand-authored placeholder, unchanged in kind from
  what the plan always said this phase would ship.
- **`ingredients.substitutes[]`** — still empty except for the two rows
  this session's own browser testing populated (Bell Pepper ⇄ Red Pepper
  Flake, logged via a real skip-substituting action). The mechanism is
  proven live, not just unit-tested; it fills in from real shopping
  decisions from here, same as §6.5.2 describes.
- **Staples (§6.5 step 4)** ship as a separate collapsed section (251 of
  389 ingredients), not interleaved into the aisles — the literal spec
  would have drowned the ~24 meal-driven lines. §6.6's real trigger ("not
  purchased in 3× its frequency window") needs purchase history that
  doesn't exist yet; revisit once a few real trips have run.
- **Deployed live**, confirmed with Sebastian first (`npm run deploy`,
  version `42ddce66-b777-4859-8d70-a221b16288ba`). Smoke-tested post-deploy:
  `/health` OK, `/` 200, `GET /api/plan` correctly 401s with no session.
  Remote `meal_plans`/`grocery_items`/`sync_ops` confirmed empty right
  after deploy — every rebuild/bought/skip/substitute exercised during
  this phase's verification ran against **local** D1 only
  (`wrangler dev --local`), never remote, so the real household's first
  plan starts genuinely fresh, not seeded with test data.
- **`.claude/launch.json`** gained a second entry (`wrangler-api-2a`,
  port 8790) purely so this session's Browser-pane verification didn't
  collide with another session's server already on 8787 — harmless to
  keep, not part of the app itself.

### What Phase 2B needs to know

- The op-log contract above — build the offline queue as a thin wrapper
  around the *same* `POST /api/ops` shape, replaying persisted
  `{opId, type, payload, clientTs}` records on reconnect.
- §8.4's cached set (grocery list, `grocery_item_sources`, this week's
  planned recipes + steps, thumbnails only, ingredient master) still needs
  the actual service worker + IndexedDB cache — nothing from 2A does this
  yet; the app is fully online-only today.
- `pantry_state` has no `updated_at` — see the op-log contract note; if
  offline pantry edits are ever needed, that gap has to close first.
- Recipe/plan/grocery-item ids are still not stable across `db:load`
  reruns (unchanged from Phase 1) — now doubly true, since `db:load`'s new
  guard means a rerun after real plan data exists requires `--force` and
  explicit acknowledgment that plan/grocery history will be discarded.
- The real bug section above is worth a skim before writing any new code
  that keys grocery/plan lines by content — the lesson (a line's *kind* is
  part of its identity) will recur.

## Phase 2B — Offline (2026-08-08)

Closes out Phase 2's roadmap row: service worker, IndexedDB read-through
cache, the offline write queue, a pending-changes indicator, and install
onboarding with browser-tab-mode detection. Plan reviewed and approved with
Sebastian before writing code (`C:\Users\smoro\.claude\plans\inherited-
crunching-unicorn.md`) — five ambiguities the plan doc flagged were resolved
there: read-through cache model (confirmed), always-queue over fallback-queue
(per Sebastian's lean), a persistent-not-blocking install banner (per his
proposal), a global pending count with a terminal `failed` state for genuine
rejections, and excluding `pantry.set_status` from the offline queue entirely
(confirmed — nothing calls it yet either way).

### Dependencies added (flagged and approved in the plan)

- **`vite-plugin-pwa`** (`injectManifest` strategy) — we author
  `src/sw.ts`; the plugin only injects the content-hashed precache manifest
  and owns the install/activate/update lifecycle. Chosen over hand-rolling
  specifically because that lifecycle is where a subtle bug (stale bundle
  stuck forever, orphaned caches blowing the 50MB budget) would be
  catastrophic for a P0 requirement — see the plan doc for the fuller
  reasoning.
- **`fake-indexeddb`** (devDependency) — jsdom has no IndexedDB; this is
  the standard Vitest polyfill, loaded once in `src/test-setup.ts`. No
  runtime footprint.

### Shipped

**IndexedDB layer** (`src/lib/offline/idb.ts`, `cache.ts`) — one database
(`cooking-app-offline`), three stores: whole-document `cache` (`plan`,
`grocery-list`, `ingredients-master`), `recipeCache` (per-recipe detail,
keyed by slug), `outbox` (queued ops). Hand-rolled promise wrapper around
raw IndexedDB, not a library — matches the project's existing zero-dep
calls (the router, the PNG icon encoder) and this scope is mechanical
enough not to need one.

**Read-through cache** (`src/lib/api.ts`) — `fetchPlan`/`fetchGroceryList`/
`fetchIngredientMaster`/`fetchRecipeDetail` try network first, write-through
to the cache on success, fall back to the cache on any failure (rethrowing
only if there's no cached copy at all, or if it's a real 401 — an
`UnauthorizedError` is never masked by a stale cache). `fetchPlan`'s success
path fires `warmPlanRelatedCache` (fire-and-forget): prefetches each
planned entry's full recipe detail and prunes `recipeCache` down to exactly
this week's slugs, and warms/prunes `thumbs-v1` (Cache Storage) down to
exactly this week's thumb URLs — both enforce §8.4's "not cached: the full
library" by construction, not by convention.

**Backend additions** (§8.4 named two things nothing actually returned yet):
`GET /api/ingredients/all` (`workers/api/src/routes/plans.ts`'s
`getAllIngredients`) — the full ~389-row master; `searchIngredients` alone
(3-char minimum, 20-row cap) can't serve "cache the ingredient master."
`GroceryItem.pantryStatus` — `workers/api/src/routes/grocery.ts`'s
`getGroceryList` now returns the `pantry_state` status it was already
querying server-side to compute the list, satisfying "pantry state for
anything on the list" with no new query.

**The write queue** (`src/lib/offline/queue.ts`) — `submitOp` (`api.ts`)
now delegates to `enqueueOp`: writes durably to `outbox`, applies an
optimistic patch to the cached Plan/GroceryList doc
(`src/lib/offline/optimistic.ts` — pure functions, colocated tests, same
style as `grocery/aggregate.ts`), then awaits the flush attempt for up to
1.5s before resolving (see "The real bugs" below for why that await
matters). `flushQueue` POSTs the whole pending outbox as one batch to the
existing `/api/ops`, sorted by `createdAt` — per-op `applied: true` clears
the outbox row; `applied: false` (a genuine rejection — unknown op type or
a thrown handler error, which the endpoint already distinguishes from a
stale-LWW no-op) moves it to a terminal `failed` state and stops retrying
it; a network-level throw leaves everything `pending`, safe to retry since
`/api/ops` is idempotent per `opId`. `reconcileAfterFlush` fires one real
`fetchPlan`+`fetchGroceryList` once the outbox drains from non-empty to
empty — the "signal restored" moment that catches up anything the
optimistic patch couldn't reflect (pantry writes, `substitutes[]` logging,
component stock/freezer effects, real server ids for anything added via
`grocery.add_manual` while offline). `pantry.set_status` bypasses the queue
entirely (`ONLINE_ONLY_OPS`) and fails fast if offline — confirmed nothing
calls it yet. A 20s backstop timer (only while the outbox is non-empty,
`.unref()`'d so it can't wedge a test process) covers iOS's known-flaky
`online` event; a module-load check also flushes immediately if the app
starts up already-online with a leftover pending op from a previous
session — found necessary live, see below.

**Pending indicator** (`src/components/PendingChangesIndicator.tsx`) —
global, not per-page; renders nothing at all when the outbox is empty.
Quiet "N changes pending" pill; switches to a warning "N need(s) attention"
state when any op is `failed`, tap opens a small list with the op's plain-
English label, its error, and a manual Discard.

**Install onboarding** (`src/lib/offline/install-prompt.ts`,
`src/components/InstallBanner.tsx`) — persistent-but-not-blocking banner
whenever `!isStandalone()` (`display-mode: standalone` + iOS's
`navigator.standalone`), matching Sebastian's own proposal over a hard
modal (iOS has no reliable same-session install confirmation; a true block
risks locking Maizah out of the app at the store). Android/Chrome gets a
real "Install" button via the captured `beforeinstallprompt`; iOS gets
manual Share → Add to Home Screen instructions (no programmatic trigger
exists). Dismiss persists one day (`localStorage`), not forever.

**Service worker** (`src/sw.ts`, `vite-plugin-pwa`'s `injectManifest`
strategy, registered from `src/main.tsx` via `register-sw.ts`) — precaches
the app shell (JS/CSS/HTML/icons) so the installed PWA boots with zero
network; a `NavigationRoute` fallback to the precached shell for any
non-precached route (see "The real bugs" below — this was missing at
first); a read-through fetch handler for `/images/*/thumb` only
(network-first, falling back to the app-managed `thumbs-v1` cache) — the
SW never writes to that cache itself, only `src/lib/offline/images.ts`
does, which is what keeps it bounded to planned-recipe thumbs rather than
every thumbnail anyone's ever scrolled past. `sw.ts` needed its own
`tsconfig.sw.json` (`lib: ["WebWorker"]`) since it can't share a
compilation with the DOM-typed rest of `src/` — both declare a conflicting
global `self`.

### The real bugs — found live, not in review

Same pattern as Phase 2A's own "the real bug" section: caught by actually
using the app through the Browser pane (stopping/restarting the local
Worker to simulate airplane mode, since devtools network-throttling isn't
exposed through this session's tooling), not by reading the code.

1. **A race between the optimistic patch and the component's own refetch,
   online.** Every write ends in `await submitOp(...); if (ok) onChanged()`,
   where `onChanged` refetches over the network. With `enqueueOp` originally
   resolving the instant the op was queued (true fire-and-forget), that
   refetch could — and, live, did — land *before* the still-in-flight
   `POST /api/ops` finished, overwriting the just-applied optimistic patch
   with pre-write server state. Checking off "Chicken Breast" visibly did
   nothing. **Fix:** `enqueueOp` now awaits the flush attempt for up to
   1.5s before resolving, so the common (fast, online) case only resolves
   once the write is durable — closing the race outright rather than
   relying on a later correction.
2. **Nothing told an already-mounted page when the cache changed for a
   reason it didn't cause.** Even after fix #1, a background
   `reconcileAfterFlush` (or another screen's write) landing the *correct*
   state in the cache had no way to reach a page whose own `load()` had
   already run. `cache.ts` gained `subscribeCacheChanged` — `setCachedPlan`/
   `setCachedGroceryList` now notify on every write — and `Home.tsx`/
   `Plan.tsx`/`Grocery.tsx` each subscribe, reading straight from the cache
   (not calling their own network `load()` again, which would re-trigger
   its own write-through and loop forever).
3. **The service worker had no SPA navigation fallback.** `precacheAndRoute`
   alone only serves exact matches (plus `/`, via its directory-index
   default) — a full-page load of `/grocery` while the server was
   genuinely unreachable had nothing to catch it and failed outright, never
   reaching React at all. Wrangler's `not_found_handling:
   "single-page-application"` does this same job online; `sw.ts` needed the
   equivalent (`NavigationRoute` → the precached `index.html`) for offline.
4. **`checkSession` had no offline fallback at all.** A network failure
   rejected uncaught, `App.tsx`'s `authState` never left `'checking'`, and
   a fully offline reload hung on a permanently blank screen — the exact
   opposite of the point of installing the app. Since the session cookie is
   HttpOnly (`workers/api/auth.ts`), the client can never verify it locally
   either way; `checkSession` now treats a network failure as "authenticated
   if there's a previously-synced cache," trusting local history instead of
   demanding a passcode the server isn't reachable to check.

Verified after each fix, live: stopped the local Worker entirely (not
devtools throttling — see below), reloaded straight into `/grocery` from
cold with zero network, confirmed the cached list rendered with correct
prior state; checked off/skipped/skip-with-have-it two items offline,
confirmed instant optimistic UI and an accurate "2 changes pending";
restarted the Worker with no further action taken, confirmed the queue
auto-flushed to zero and `pantry_state`/`grocery_items` in D1 matched
exactly (`Lemon` → bought, `Mozzarella` → skipped/have_it, pantry →
`in_stock`) — including the server-side side effects (`pantry_state`), not
just the queued op landing. Also seeded and verified the terminal `failed`
state end-to-end (indicator → detail list → Discard → cleared).

### Explicitly deferred / cut from scope (flagged, not forgotten)

- **`plan.add_entry` is not optimistically applied offline** — it needs
  recipe display data (title/slug/image/cook time) that isn't available
  offline (adding a *new* meal means browsing the library first, which
  §8.4 explicitly excludes from the cache). The op still queues durably and
  applies for real once online; the Plan screen just won't show it locally
  until then. Documented in `optimistic.ts`'s header, not silently missing.
- **Freezer-strip thumbnails aren't warmed offline** — only planned-recipe
  (`meal_plan_entries`) thumbs are, per §8.4's literal wording ("thumbnail
  hero images for planned recipes only"). A freezer item's name still
  renders offline from the cached plan; its image doesn't.
  `grocery.set_amount` still has no UI (unchanged gap from 2A) so there was
  nothing to verify offline for it beyond the unit-tested optimistic patch.
- **Live Browser-pane coverage was grocery ops only** (bought, skip-have-it,
  the failed-state UI) — the highest-value, most complex path
  (`grocery.set_status`'s multiple branches) and the one the acceptance
  test cares most about. `plan.move_entry`/`remove_entry`/`set_status` and
  `grocery.add_manual`/`complete_trip` share the exact same
  enqueue/flush/optimistic-patch machinery, already exercised by
  `optimistic.test.ts`/`queue.test.ts`, but weren't separately clicked
  through live — worth a quick pass if a future session touches that code.
- **No devtools network throttling this session** — the Browser pane's
  network-conditions API isn't exposed through this session's tooling
  (same limitation Phase 1 flagged for screenshots/click compositing, still
  true here for the pane generally). Simulated offline by stopping/starting
  the local Worker entirely instead, which is a *stronger* test in one way
  (proves the app survives the server being genuinely unreachable, not
  just slow) but doesn't prove iOS-specific behavior (Safari's storage
  eviction timer, real backgrounding mid-trip, `navigator.onLine`
  reliability) — none of that is provable from a desktop browser regardless
  of tooling.
- **`.claude/launch.json`** gained a third entry (`wrangler-api-2b`, port
  8791), same reasoning as 2A's own addition — this session's verification
  needed a port another concurrent session wasn't already using. Harmless,
  not part of the app.

### What Phase 3 needs to know

- The three real bugs above are worth a skim before adding any new
  screen that writes through `submitOp` and reads via `fetchX` — the
  pattern (optimistic patch → cache → `subscribeCacheChanged` →
  re-render) is now the load-bearing contract, not just `fetchX`'s
  return value.
- `pantry_state` still has no `updated_at` and `pantry.set_status` is still
  excluded from the offline queue — if Phase 3's pantry screen needs
  offline edits, that schema gap has to close first (unchanged from 2A's
  note).
- Recipe/plan/grocery-item ids are still not stable across `db:load`
  reruns — `pruneRecipeCache`/`warmThumbCache` key off `slug`/image URL,
  not raw ids, specifically to survive a rerun without going stale, but
  any new offline-cached data Phase 3 adds should follow the same rule.
- `IngredientMasterItem`/`fetchIngredientMaster` (`src/lib/api.ts`) is the
  first place ingredient `substitutes[]` reaches the client in bulk — worth
  reusing rather than re-deriving if a future screen needs it.

### Manual acceptance checklist — run this on the real phones

This is §8.4's actual, non-negotiable exit criterion for Phase 2, and it
needs two real phones in real airplane mode — nothing in this session's
verification substitutes for it. **Phase 2 isn't complete until this
passes.**

**Addendum (2026-08-07):** the first real-device attempt at this checklist
failed at step 4 — a cold offline relaunch showed a blank white screen.
Root cause: this session never actually deployed Phase 2B (flagged as
pending above, but not flagged loudly enough to stop the test from being
attempted early) — the live Worker was still serving Phase 1/2A's code,
which has no service worker at all, so there was nothing to boot the app
shell from offline. **Fixed by deploying** (`npm run deploy`, version
`1b6e6f63-b385-4edc-84dd-c7e33e1a9bd9`) — confirmed live via a direct
request to `/sw.js` (real workbox content, not the SPA-fallback HTML it was
serving before) and a post-deploy smoke test (`/health` 200, `/` 200,
`/api/plan` correctly 401s with no session). This was **not** one of the
four bugs found during local verification — the code was already correct;
it simply hadn't shipped. The checklist below needs a full restart from
step 1, since step 2 (one online launch, to register and precache the
service worker for the first time under this deploy) hasn't happened on
either real phone yet.

**Addendum 2 (2026-08-07, same day):** second real-device attempt, past the
deploy fix above — Home worked fine offline, but tapping over to the
Recipes tab (pure client-side routing, no network involved in the tab
switch itself) left the screen stuck on a barely-visible "Loading
recipes…" indefinitely, which read as "all tabs blank, can't move on."
**This is a real bug**, unlike Addendum 1. Two compounding problems, both
fixed:

1. **`fetchRecipes()` had no fast-fail.** §8.4 deliberately never caches
   the full library, so offline is an *expected* dead end there — but the
   only signal it had was waiting for `fetch()` to actually reject, and
   real airplane-mode network-stack behavior can take far longer to reject
   than the "connection refused" this session's local verification used as
   its offline stand-in (stopping a local dev server fails near-instantly;
   real airplane mode does not, apparently). **Fix:** `apiFetch`
   (`src/lib/api.ts`) now checks `navigator.onLine` first and throws a new
   `OfflineError` immediately, before attempting the network at all, plus
   wraps any attempt that does go out in an 8s `AbortController` timeout so
   a merely-slow connection can't hang a screen either. This benefits every
   caller, not just `fetchRecipes` — the cache-fallback paths
   (`fetchPlan`/`fetchGroceryList`/`fetchIngredientMaster`/
   `fetchRecipeDetail`) now fail into their cache faster too.
   `RecipeLibrary.tsx`/`RecipeDetail.tsx` catch `OfflineError` specifically
   for an honest message ("Recipe browsing needs a connection…") instead of
   the generic "check your connection," since this is a known, by-design
   limitation, not a failure.
2. **No error boundary existed anywhere in the app.** This is why one
   screen's problem read as "every tab is blank" — with nothing to catch a
   render-time throw, React would have unmounted the *entire* tree, and
   nothing would ever re-render again without a hard reload. (The actual
   trigger this time turned out to be a hang, not a throw, but the
   underlying fragility was real regardless.) **Fix:** `ErrorBoundary.tsx`,
   wrapping `AppRoutes` in `App.tsx`, keyed by route so switching screens
   always mounts a fresh boundary — a crash on one screen can no longer
   take down the shell (InstallBanner/indicator/TabBar) or any other
   screen.

Verified live (Browser pane, forcing `navigator.onLine = false` directly —
devtools throttling still isn't exposed here, and simply stopping the local
server doesn't change `navigator.onLine`, so it couldn't have caught this
specific bug either): tapping into Recipes now shows the clear message
instantly, and confirmed via network-request inspection that zero requests
to `/api/recipes` are even attempted while offline. Deployed
(`npm run deploy`) and pushed. **Checklist still needs a full restart from
step 1** on the real phones — this was caught on attempt 2, not proven
fixed on real hardware yet.

**Addendum 3 (2026-08-07, same day):** the checklist finally passed on real
hardware — the actual §8.4 exit criterion is met. One caveat reported:
"loaded very slowly," and specifically **persistent** across the whole
trip, not just a one-time cold-start cost. That pointed at something more
fundamental than Addendum 2's fix: `navigator.onLine` is a
well-documented-unreliable API on iOS Safari specifically (can report
`true` regardless of actual connectivity), and while `apiFetch` checked it
first, several *other* raw `fetch()` calls in the offline path had no
bounded timeout at all — the write queue's flush (`queue.ts`'s
`postOpsDirect`/`doFlush`), the service worker's thumb-image fallback
(`sw.ts`), and a pre-existing one in `AddToPlanSheet.tsx` untouched since
2A. If `navigator.onLine` was lying, any of these could hang for a very
long time (no timeout = no upper bound), tying up the browser's limited
per-origin connection pool and queueing up every *other* request behind
them — a coherent explanation for "every tap felt slow, the whole trip,"
not just the Recipes screen from Addendum 2.

**Fix:** centralized a `fetchWithTimeout` helper
(`src/lib/offline/network-status.ts`, 4s bound) and routed every remaining
raw `fetch()` call in the offline-relevant path through it —
`apiFetch`/`checkSession`/`submitPasscode` (`api.ts`), the write queue's
two POSTs (`queue.ts`), thumb warming (`images.ts`), and the service
worker's image fallback (`sw.ts`, a self-contained inline copy — that file
is intentionally isolated with its own `WebWorker`-only tsconfig, so it
doesn't import the DOM-typed `lib/offline` tree). `navigator.onLine` is
now correctly treated as a fast-path optimization only, never the sole
safety net.

Verified live: forced `navigator.onLine = true` while the local server was
genuinely stopped (the exact "lying" scenario) and confirmed a write still
completes correctly — durably queued, optimistic UI intact — with no
unbounded hang. Precise latency wasn't independently measurable in this
environment (the Browser pane's click-compositing limitation plus this
session's own tool round-trip overhead make timing unreliable here), so
the *speed* improvement itself is unverified beyond code review + the
timeout bound being structurally in place — only real-device use will
actually confirm it feels fast. Deployed and pushed.

**Phase 2's real exit criterion is now met** (§8.4's acceptance test
passed on real hardware) — but the "slow" report means it's worth
confirming the trip *feels* fast on a re-run, not just that it doesn't
lose data. If it's still noticeably slow, that's a real follow-up, not a
formality.

1. **Install first, on both phones.** Add to Home Screen (Safari share
   sheet on iOS; the in-app "Install" button, or the Chrome menu, on
   Android). Confirm both launch chrome-free from the home screen icon, not
   as a browser tab — the InstallBanner should be gone on each.
2. **Sync once, online.** Open the app on both, let the grocery list and
   this week's plan load fully (a few seconds is enough — this is what
   populates the offline cache).
3. **Airplane mode, both phones.** Confirm truly no signal (not just Wi-Fi
   off — cellular data off too).
4. **Force-quit and relaunch the app on both, still in airplane mode.**
   This is the part a warm reload can't prove — confirms the installed
   shell survives a cold start with zero network, not just an already-open
   tab.
5. **Full mock shopping trip, split across both phones:**
   - Check off several items as bought on phone A.
   - Skip at least one item as "already have it" and one as "substituting"
     (pick a real substitute) on phone B.
   - Quick-add one item that wasn't on the list, on either phone.
   - Confirm the pending indicator shows an accurate, non-zero count on
     each phone throughout — never a spinner, never stuck at 0 while
     actions are still unsent.
   - Complete the trip (the "Complete trip" button) on phone A.
6. **Restore signal on both.** Don't tap anything — just wait.
7. **Confirm both phones' pending indicators drain to zero on their own**,
   within roughly 30 seconds (the backstop timer's interval), with no
   manual refresh.
8. **Confirm server state matches exactly** — either phone's grocery list
   after reconnecting should show every action from step 5, correctly
   attributed (bought vs. each skip reason vs. the manual add), and the
   trip marked complete. A direct D1 check
   (`npx wrangler d1 execute cooking-app-db --remote --config
   workers/api/wrangler.jsonc --command "SELECT ..."`) against
   `grocery_items`/`sync_ops` is the authoritative check, not just what the
   UI shows.
9. **Nothing lost.** Cross-check the full list of actions taken in step 5
   against what actually landed — this is the test's real point. A
   dropped write is a failure even if everything else above passed.

## Phase 3 — Pick & pantry (2026-08-07)

Guided pick (§6.4), the breakfast rotation + nudge (§6.4.1), and the
remaining pantry automation (§6.6). Plan agreed with Sebastian before any
code; three decisions were resolved there and are recorded below rather
than re-litigated.

### Four measurements taken before writing code — read these first

Each one changed the phase's shape. None is derivable from the code.

1. **`cook_time_minutes` is a bucket midpoint, not a measured number.** All
   232 recipes carry exactly one of `{25, 45, 90, 150, null}` — §9.3 mapped
   Notion's four cook-time buckets to midpoints, and §9.2 (which would
   produce real minutes) is deferred by D-24. Consequences: §6.4.1's literal
   `cook_time_minutes <= 20` filter matches **zero recipes in the library**,
   and §6.4's effort mix can distinguish three tiers, not a continuum.
   **D3's stated payoff — "unlocks real effort filtering, which the guided
   pick flow depends on" — is still owed by §9.2.** Decision (Sebastian):
   accept three tiers, flag §9.2 as the specific blocker. Implemented in
   `pick/types.ts`'s `effortTier`: `Fast` or ≤25 → low, 45 → medium, 90+ →
   project, **null → medium, never low** (an unmeasured recipe is not
   evidence of a quick one). Live counts: 110 low / 77 medium / **6
   project** — the project tier is shallow enough that the wizard warns when
   more are requested than exist.

2. **The §6.4.1 breakfast nudge failed its own pre-declared gate.** §6.4.1
   says to measure before building; measured: 25 breakfasts, **0** at ≤20
   min, **5** tagged `Fast` — a pool of 5 against the PRD's own ~8 go/no-go
   threshold. Decision (Sebastian): build it, run it **monthly**, which is
   the PRD's stated fallback for exactly this result. One constant,
   `NUDGE_INTERVAL_DAYS` in `pick/breakfast.ts` — flip it to 7 once the
   breakfast library is deliberately expanded (§6.8's web import is the
   PRD's own suggested route). Nothing else changes.

3. **Staleness had no signal at all.** `last_planned_at` was NULL and
   `times_cooked` was 0 for all 232 recipes — Phase 2A never wrote either.
   §6.4's staleness weight is the main anti-repetition force, so every
   candidate tied and a plain sort would return the same cards forever.
   Both are now wired (see below), but for the first few weeks the term
   still contributes nothing, which is why `score.ts`'s seeded `jitter`
   tiebreak exists — it is load-bearing, not cosmetic. Verified live: 60
   seeds × 6 dinners surfaced **110 distinct recipes**, not the same six.

4. **D6's peanut rule was enforced by nothing.** `contains_allergens[]` is
   `[]` for all 389 ingredients and no `never_recommend` row existed, so the
   library was peanut-free *by accident*, not by construction — in the very
   phase that ships a recommender. Migration 0004 seeds a scope-matched
   `never_recommend`/`peanuts` rule. It needs no "Peanuts" ingredient to
   exist first (that is exactly what Phase 2A's `grocery/rules.ts`
   allergen-scope matching bought), so it will fire the moment §9.2 or Phase
   4's importer introduces one. **This closes the §13 open question that has
   been carried since Phase 0.**

Also measured, and the reason two §6.6 rows behave the way they do:
`usage_frequency` is NULL for 219/389 ingredients and `last_purchased_at`
is set on only **7** — so the staple-overdue rule is near-silent by
construction for now (see `pantry/staples.ts`'s header).

### Shipped

**Migration 0004** (`0004_pick_and_pantry.sql`) — `pantry_state.updated_at`;
`breakfast_rotation`; `breakfast_suggestions`; `app_settings` (k/v, two
keys); the D6 peanut rule seed. No triggers, applies via plain
`migrations apply`.

`pantry_state.updated_at` survives on a **different argument than the one
in the plan**. The plan justified it via the cooked-meal decrement, which
Sebastian then cut. Re-checking turned up a standing reason instead:
`grocery.set_status` → bought / skip-have-it already writes `pantry_state`
as a side effect (`routes/ops.ts`) with **no LWW guard**, and it is an
offline-queued op — so two phones shopping offline could already land
pantry writes in arrival order, older one winning. The column is what lets
that write carry the same `WHERE updated_at <= ?clientTs` as every other
write. Verified live: a replayed 2020-dated pantry op reports
`applied: true` and changes nothing.

**Migrations 0005 + 0006 — the pork rule, widened then corrected.** Read as
one story; 0005 on its own is misleading.

0005 (`0005_pork_rule_coverage.sql`) was written during live verification:
the `solo_lunch_only` rule covered 6 ingredients, and auditing the full
master turned up six more pork-containing ones with no rule attached — Spam,
Pepperoni, Salami, Dominican Salami, Mexican Chorizo (Ground), Spanish
Chorizo (Cured). Invisible until Phase 3, because until Phase 3 nothing
enforced the rule at all. Deliberately *not* added, checked and rejected by
name: Beef Sausage, Turkey Bacon, Turkey Sausage, and Graham Crackers
(Phase 1's original regex false positive).

0006 (`0006_pork_rule_correction.sql`) removes four of those six, per
Sebastian's review: **only the chorizos actually need excluding from shared
dinners.** The audit was right about the ingredients and wrong about the
household's rule — a distinction the data could not have settled either way.
**The live rule set is 8 ingredients**: Phase 1's original six plus the two
chorizos.

Released back to dinner recommendation by 0006: Italian Sandwich, Kimchi and
Spam Fried Rice, Mangú con los Tres Golpes, Pizza. Still lunch-only: BLT
Salad, Chicken Club, Chofán, Chorizo Taco Dip, Criossandwich, Kimchi Fried
Rice, Sausegganchee, Western Omelet.

The generalizable lesson, worth carrying into Phase 4's importer: a dietary
rule's *membership* is a household question, not an ingredient-classification
question. Flag candidates for review rather than inferring them, however
unambiguous the ingredient looks.

**The recommender** (`workers/api/src/pick/`, pure + colocated tests):

- `constraints.ts` — hard rules as a **filter that runs to completion
  before any scoring**. This is the whole design: a ban expressed as a large
  negative weight can be outvoted by a strong enough candidate, so it is not
  implemented as one. Reuses `grocery/rules.ts`'s `matchesRule` unchanged.
  Slot eligibility is deliberately **stricter than §6.7's manual rules** —
  §6.7 governs what a human may choose ("breakfast for dinner is a
  feature"), §6.4 governs what the machine may propose ("a breakfast never
  gets recommended for Thursday dinner"). Sides and Desserts are
  recommendable for no slot.
- `score.ts` — §6.4's weights in one `WEIGHTS` block, plus `jitter` (see
  measurement 3).
- `shortlist.ts` — pure function of its request, so reroll is "same
  endpoint, new seed, rejected card in `exclude`, everything else in
  `locked`". No server-side wizard state, no abandoned-pick cleanup. Effort
  mix applies to **dinners only** (the input is one pair of counts against
  three slot counts; any other reading contradicts itself). A thin tier
  backfills from the general pool rather than returning fewer cards.
- `breakfast.ts` — rotation auto-fill, the monthly nudge, the
  accepted-and-cooked-twice promotion.

**Pantry** (`workers/api/src/pantry/`): `expiry.ts` — §6.6's "component
expires → out of stock", **derived at read time, not stored**, which makes
it reversible and explainable by construction (R5) with no event log. Phase
2A wrote `expires_at` and nothing ever read it, so an expired component
stayed listed as stocked forever — and, worse, D4 kept its ingredients off
the grocery list indefinitely. `staples.ts` — §6.6's "not purchased in 3× its
frequency window", which correctly says nothing about an ingredient with no
purchase history (382 of 389 today; flagging them would be a wall of noise).

**API**: `POST /api/pick` (a read — writes nothing), `GET /api/pick/options`
(live taxonomy, so a hardcoded chip list can't reintroduce §4.6's 15 dead
cuisines), `GET /api/pantry`, `GET /api/settings`. **Accept emits existing
`plan.add_entry` ops — guided pick introduces no new write path.**

**Automation wired into `ops.ts`**: `last_planned_at` on add (guarded so a
replayed op can't move it backwards); `times_cooked` on cooked; the §6.4.1
promotion; expiry swept nightly from the existing cron (bookkeeping only —
correctness never depends on it having run). New ops:
`pantry.bulk_set_status` (the §6.6 category sweep is **one** op with one
`op_id`, not N writes that can partially land), `breakfast.resolve_suggestion`,
`rotation.add`/`remove`/`reorder`, `settings.set` (allow-listed keys).

**`ONLINE_ONLY_OPS` is now empty.** It held `pantry.set_status` solely
because `pantry_state` had no `updated_at`; 0004 removes the reason rather
than working around it.

**Frontend**: `Pick.tsx` (one scrolling sheet — §6.4's seven inputs as seven
modal steps would mean seven taps before the app says anything, which fails
the Maizah test harder than the Notion flow it replaces), `Pantry.tsx` +
the fifth tab (withheld since Phase 1 exactly until it had a screen),
`Settings.tsx`, `IngredientMultiSelect.tsx`. Home gets "Pick this week's
meals" as its primary action. Pick/Pantry/Settings are **online-only** and
say so honestly via the existing `OfflineError` path — the recommender needs
the whole library, which §8.4 excludes from the cache.

### The real bug — found live, and it was a hard failure

Same pattern as 2A and 2B: caught by using the app, not by reading it.

**Every grocery-list rebuild was returning a 500**, and had been since Phase
2A, whenever a plan contained **two meals requiring the same out-of-stock
component**. `grocery_item_sources` enforces
`UNIQUE (grocery_item_id, recipe_id)`; `buildMealDrivenLines` resolved a
required component once *per requesting meal*, producing two `Contribution`s
carrying the same `recipeId` (attribution is to the component itself), which
landed in one aggregated line, which emitted two source rows for one recipe,
which rejected the batch. Barbacoa Nachos + Birria Tacos both require
Barbacoa — completely ordinary — so this was reachable from day one; it just
needed a plan holding the pair. The symptom is nasty: the list silently
**stops updating at all**, which is precisely the "list you stop trusting"
failure G2 exists to prevent.

Nearly missed it. The first two experiments both returned "no change," and
both times that answer was *correct for the wrong reason* — the components
under test (Barbacoa's Beef Chuck and White Onion) were already direct
ingredients of their own parent meals, so expiry genuinely added no lines.
Only instrumenting the live Worker and reading `preview_logs` — 2A's own
technique — showed the component path emitting contributions correctly while
the write downstream threw.

**Fix, in two layers.** Upstream: each out-of-stock component resolves
**once per rebuild**, carrying the earliest requesting meal's day chip
(§6.5.1). That is also the semantically correct quantity today —
`component_stock.in_stock` is a boolean, not a count, so the whole app
already assumes one batch; §6.10 (P1) is where yields make "one batch or
two?" answerable. Downstream: `toSources` merges contributions sharing a
`recipeId`, because the blast radius of getting this wrong again (no list at
all) far exceeds the cost of being defensive. Six regression tests in
`generate.test.ts`. Re-verified live: rebuild 200s, all four ingredients of
an expired component correctly attributed to it, zero duplicate
`(grocery_item_id, recipe_id)` pairs anywhere.

### Verification actually run

- **D6, end to end against the real stack, not just unit tests:** temporarily
  tagged White Onion (52 recipes) `contains_allergens: ["peanuts"]`, then
  swept 60 seeds × all slots × **both ranked and surprise-me** — 1920 cards,
  **zero** violations; distinct recipes dropped 133 → 110 exactly as
  expected. Tag reverted; 0 ingredients carry an allergen now.
- **Pork rule:** 800 dinner cards across ranked + surprise, zero violations;
  the same recipes still surface for lunch.
- Reroll: exactly one card changed, six preserved. Lock: carried through,
  never re-picked elsewhere. Already-planned exclusion: 420 cards, zero
  repeats.
- Accept → 7 entries landed unassigned; `last_planned_at` written for exactly
  those 7.
- Category sweep: 5 rows updated under **one** `pantry.bulk_set_status` op.
- Stale pantry op: `applied: true`, changed nothing.
- Component expiry: dropped from the freezer strip, `expired: true` in the
  pantry, ingredients returned to the grocery list — with `in_stock` still 1,
  proving the derivation is independent of the sweep.
- §6.4.1 promotion: cook #1 → `times_cooked=1`, not in rotation; cook #2 →
  in rotation with `auto_joined=1`, and Settings renders it as "·auto".
- Nudge off switch silences it; unknown settings key rejected with a clear
  error. 331 tests pass.

All verification ran against **local** D1 only. Synthetic rows were removed
afterwards (rotation, suggestions, `times_cooked`, the directly-inserted plan
entries, component stock restored). The Fat/Oil pantry sweep was a real UI
action and was left in place, local only.

### Explicitly deferred / cut from scope (flagged, not forgotten)

- **§6.6's "meal marked cooked → non-staple ingredients decrement toward
  out_of_stock" stays unwired — Sebastian's explicit call this phase**, after
  being offered a status-ladder model (`in_stock → low → out_of_stock`,
  no new schema) and a real quantity model. The pantry still self-repairs
  from shopping (§6.5.2), which is where the household has ground truth.
  Consequences: `pantry_events` and the broad pantry-automation kill switch
  D-3/R5 called for were **dropped from the migration**, since with the
  decrement gone the only remaining automatic mutation is component expiry —
  and that is derived, not stored, so it is inherently reversible. Only the
  staple-overdue hint kept a toggle, being the one thing left that can
  generate unprompted noise.
- **A pork breakfast can never be recommended at all** — after 0006, that is
  Western Omelet (bacon) and Sausegganchee (pork sausage). Falls out of
  §5.1's "pork only in lunch slots" applied to a breakfast slot, so neither
  the rotation nor the §6.4.1 nudge will ever surface them. Faithful to the
  rule and conservative in the safe direction; both remain manually
  plannable. Worth a word with Sebastian if it grates. (Mangú con los Tres
  Golpes was in this list under 0005 and is no longer — it was caught by
  Dominican Salami, which 0006 removed.)
- **`rotation.reorder` has an op and no UI** — the Settings rotation editor
  adds and removes but doesn't drag to reorder. Same pattern as 2A's
  `grocery.set_amount`.
- **Equipment has exactly one live value** (`Blackstone`), so §6.4's input 6
  is effectively a single toggle. Matches the PRD's own phrasing; not a bug.
- **Guided pick has no offline story at all, deliberately.** §8.4 excludes
  the library from the cache, so the screen fails fast with an honest message
  rather than pretending.
- **No visual/design pass on the three new screens.** They follow
  `DESIGN.md`'s existing system, but the pixel-level review Phase 1 flagged as
  outstanding is still outstanding, now across five more surfaces.
- **Deployed** — version `a1a6b901-61c2-42ad-8f35-3abfcee28219`, commit
  `26beec8`. Migrations 0004/0005 applied to remote D1 *before* the code that
  reads their tables, then 0006 after Sebastian's pork-rule review (data
  only, so no redeploy — the Worker reads `household_rules` per request).
  Remote data verified intact across all three: 232 recipes, 3 plan entries,
  282 grocery items, 21 ops. Post-deploy smoke: `/health` and `/` 200, all
  five new `/api/*` routes correctly 401 without a session, `/sw.js` serving
  real workbox content rather than the SPA fallback (Phase 2B Addendum 1's
  check). **Guided pick has still never run against remote D1 or on a
  phone** — every functional verification above was local.
- **The live plan was never hit by the rebuild 500.** Checked rather than
  assumed: the three planned dinners (Cajun Chicken Pasta, Greek Pizza Night,
  Pollo Guisado) share no required out-of-stock component, and remote has
  zero duplicate `(grocery_item_id, recipe_id)` pairs. The bug was latent in
  production, not active.

### What Phase 4 needs to know

- **The exit criterion is behavioral** — "Sebastian stops opening Notion to
  choose meals." It can only be judged by using it for a real Saturday. The
  machinery is verified; the habit is not.
- **§9.2 is now the named blocker for real effort filtering** (measurement 1).
  Phase 4's importer will produce recipes with *real* cook times, which means
  the library will hold a mix of measured minutes and bucket midpoints with
  nothing distinguishing them. Worth deciding how to mark that before it
  becomes 232 rows of ambiguity.
- **Phase 4's web import is the first path that can introduce a peanut
  ingredient.** The rule is seeded and tested (`constraints.test.ts`), but it
  only fires if the importer actually populates `contains_allergens[]` — that
  mapping is Phase 4's responsibility, and it is the difference between D6
  being structural and being decorative.
- The recommender is a pure function over `Candidate[]`; anything new that
  should affect ranking belongs in `score.ts`'s `WEIGHTS`, and anything that
  must never be recommended belongs in `constraints.ts` — never as a weight.
- The grocery bug above is worth a skim before touching `generate.ts` or
  `aggregate.ts`. Combined with 2A's own note, the lesson has now bitten
  twice: **a grocery line's identity and its attribution are both easy to
  get subtly wrong, and both failures are near-invisible until real plan data
  hits them.**

## Phase 4 — Create

Plan agreed with Sebastian before any code
(`C:\Users\smoro\.claude\plans\phase-4-create.md`). Four decisions were
settled there and are not re-litigated below: the importer is built on
Workers' native **HTMLRewriter** (no new runtime dependency), a
**`cook_time_source`** column will distinguish real minutes from §9.3's
bucket midpoints, imported steps **parse what the text states and flag the
rest** rather than leaving D-21's four fields unaddressed, and `db:load`
will **refuse to run** once app-created recipes exist.

### Workstream 0 — the grocery rebuild failure (shipped first, on its own)

Reported as: guided pick works on the phone, but selecting meals and
tapping **Rebuild from plan** lands on a white screen reading "Couldn't
load the grocery list. Check your connection and reload."

**This was not a 500, and not Phase 3's UNIQUE-constraint bug recurring.**
Diagnosed from real remote rows before writing any code — remote D1 held
the evidence directly:

| list | source | rows | `updated_at` range |
| --- | --- | --- | --- |
| 2 (previous week) | staple | 247 | 04:03 → 06:48 |
| 2 | from_meal | 26 | 06:48 |
| **3 (current)** | **staple** | **66** | **14:26 → 15:05** |
| **3** | **from_meal** | **4** | **15:05** |

Eight plan entries, but list 3 held four meal lines against list 2's 26,
and 66 staples against 247 — with **two** distinct timestamp clusters, one
per attempt. The list wasn't failing to build; it was being built
**partway and then cut off**, twice. Zero duplicate
`(grocery_item_id, recipe_id)` pairs anywhere, which ruled out Phase 3's
bug immediately.

**Root cause, three layers deep:**

1. `reconcileGroceryItems` pushed **every** matched row into `toUpdate`
   unconditionally — there was no "did anything actually change?" check. A
   real list is ~250-310 staples that change essentially never (a staple
   line carries no amount, no unit and no sources; only its store/aisle can
   move, and only if the ingredient master is edited). All of them were
   rewritten on every rebuild.
2. `applyReconciliation` wrote them **one round trip at a time** — an
   `UPDATE`, a sources `DELETE`, and a `batch()` per item, each its own
   `await`. That is 700-1000 sequential hops to D1.
3. `rebuildGroceryList` went through `apiFetch` → `fetchWithTimeout`, whose
   default bound is **4000 ms** — the bound Phase 2B Addendum 3 introduced
   for offline-path *reads* during a shopping trip. It was correct there and
   silently wrong here.

At 4s the client aborted. **Cloudflare cancels a Worker invocation the
moment the client disconnects**, so the abort didn't merely fail the
request — it killed the write loop mid-flight, leaving the half-built list
above. `handleRebuild`'s bare `catch` then set the same error flag a failed
*initial load* uses, which is what turned a partially-completed background
write into a full-screen "couldn't load."

**Why every previous phase missed it.** Local D1 round trips are ~0.1 ms, so
the same rebuild that needs >4s remotely finishes in ~0.4s locally — 2A's
and 3's live verification both ran against `wrangler dev --local`, where
this is structurally invisible. Exactly the shape of Phase 2B's "connection
refused is not airplane mode" lesson, one layer down: **local D1 is not
remote D1, and the difference is latency, not behaviour.**

**Fix, in four parts:**

- `reconcileGroceryItems` now skips a matched row whose rewrite would be a
  no-op (`isUnchanged` in `grocery/generate.ts`). `ExistingGroceryItem`
  gained `store`, `aisle` and `hasSources` purely to make that decision
  possible — `hasSources` is what makes skipping the sources `DELETE` safe
  rather than merely probably-safe. **A skipped row still counts as
  matched**, which is the load-bearing invariant: if a skipped row ever fell
  through to `toDeleteIds`, every unchanged staple would be deleted on every
  rebuild — far worse than the original bug.
- `applyReconciliation` is now chunked `db.batch()` calls instead of a
  per-item loop. The old file header claimed a batch couldn't work because a
  new row's id has to be read back before its `grocery_item_sources` rows
  can reference it. **That premise was wrong**: `batch()` returns
  per-statement results, so a batch of `INSERT ... RETURNING id` hands back
  every new id at once. Both the `IN (...)` delete list and the batches
  themselves are chunked (D1 caps bound parameters per statement).
- `apiFetch` gained an optional `timeoutMs`; `rebuildGroceryList` passes
  `REBUILD_TIMEOUT_MS` (30s). **The 4s default is unchanged everywhere
  else** — it is load-bearing for the airplane-mode acceptance test that
  passed on real hardware, and nothing in the offline path was touched.
- `Grocery.tsx` no longer destroys a valid screen on a failed rebuild: a
  dismissible inline banner over the still-rendered list, with distinct copy
  for a timeout vs. any other failure, and a "Try again". The timeout copy
  deliberately does **not** claim the list is unchanged — a rebuild that ran
  out of time may have partly applied, which is precisely what happened
  here. `AbortError` is detected by `name`, not `instanceof DOMException`,
  since DOMException doesn't inherit from Error in every browser and this
  has to be right on iOS Safari, where it can't be tested from here.

### Verification actually run

Against **local** D1 holding real data (232 recipes, 11 plan entries, 317
grocery items of which 243 staples) via a throwaway `wrangler dev` given a
passcode chosen for the run — the real `APP_PASSCODE` was never read:

- Three consecutive rebuilds: **200, 0.45s / 0.40s / 0.41s.**
- **The skip provably fires against real D1, not just in unit tests:** after
  the third rebuild the 243 staples' newest `updated_at` was still
  `05:35:39` from a previous session, while the 71 meal rows moved to the
  new timestamp. Every staple was skipped entirely — zero writes.
- Integrity after the run: 0 duplicate `(grocery_item_id, recipe_id)` pairs,
  0 orphaned source rows, 0 source rows pointing at a missing recipe, and
  **0 meal-driven rows without sources** — that last one is the direct
  evidence that reading new ids back out of the insert batch actually works,
  since getting it wrong would silently orphan every source row.
- **Convergence proven, not assumed:** two consecutive rebuilds produce
  identical output once normalised.
- Merge-not-clobber survived the rewrite: statuses set in earlier sessions
  ("already had it", "using Red Pepper Flake instead") were still intact
  after three rebuilds.
- End-to-end through the real UI (Browser pane): tapping **Rebuild from
  plan** → `POST /api/grocery-list/rebuild` 200, no console errors, no
  banner. The Browser pane still can't composite frames for screenshots
  (unchanged limitation since Phase 1), so this was verified via DOM and
  network inspection, not visually.
- 352 tests pass (up from 331). New: eight in `grocery/generate.test.ts` for
  the skip behaviour, six in a new `routes/grocery.test.ts` asserting the
  **shape of the write traffic** against a recording fake D1 — a future
  refactor that reintroduces a per-item `await` would still produce a
  correct list and still pass every other test, so that file is the only
  thing standing in its way — and seven client-side.

### Still open after Workstream 0

- ~~Only the client's bound was raised; the server's speed was never
  measured remotely.~~ **Closed.** Deployed as version
  `6664860a-1277-4933-8e46-311230c29e5a` (commit `2824cce`) and confirmed by
  Sebastian on a real phone: the rebuild works and is, in his words,
  "remarkably" faster. The half-built list 3 converged on that rebuild.
  This is the first Phase 4 change verified on real hardware rather than
  locally — which, given that the bug itself was invisible locally, is the
  only verification that counted.
- **The same 4s bound still wraps two other bulk writes**, flagged and
  deliberately not changed: `queue.ts`'s `doFlush` bounds the *entire*
  batched `/api/ops` POST regardless of how many ops accumulated offline,
  and a large `pantry.bulk_set_status` category sweep rides that same path.
  Neither is known to have failed. Changing `doFlush` touches the exact code
  the airplane-mode acceptance test validated on real hardware, so it needs
  its own decision rather than a drive-by fix.
- `requestPick` is also bound at 4s, but it is a stateless computation — an
  abort wastes work and cannot corrupt server state.

### Workstream 1 — the import pipeline (server side)

Built but **not deployed**, and no UI yet (that's Workstream 2). Migration
0007 is applied **locally only**.

**Shipped:** `workers/api/src/import/` — `scrape.ts` (bounded fetch with an
SSRF host-block re-checked on every redirect, HTMLRewriter JSON-LD
extraction, schema.org normalisation), `match.ts` (ingredient matching),
`steps.ts` (§6.12b/D-21's four timeline fields), `allergens.ts` (D6),
`create-recipe.ts` (the write path). Plus `routes/import.ts`
(`POST /api/import/preview`, `POST /api/import/paste`) and three new ops.
`shared/units.ts` now holds Phase 1's ingredient-line parser, with
`scripts/transform/units.ts` reduced to a re-export shim so the Worker and
the transform script share one parser rather than two that must agree.

**Import adds no new write path.** `recipes.slug` and `ingredients.name` are
both UNIQUE, so a dependent insert resolves its foreign key with
`(SELECT id FROM recipes WHERE slug = ?)` **inside the same `db.batch()`** as
the recipe insert. The route that reads a URL writes nothing (§6.8: "nothing
is written until confirmed"); the confirmed draft goes through the ordinary
`POST /api/ops` as `recipe.create`. Same idempotency, same atomicity,
replayable offline — exactly what guided pick managed in Phase 3.

#### Two measurements taken against the real master — read these first

1. **`ingredients.aliases` is `[]` for all 389 rows.** §6.8 specifies that
   import matching works "using the `aliases` field". That field has never
   been populated, so the alias mechanism was enforced by nothing — the same
   shape of finding Phase 3 made about `contains_allergens` and D6.
2. **53 of 389 names carry a parenthetical qualifier** — "Garlic (Cloves)",
   "Basil (Fresh)", "Avocado (Frozen)", "Almond Milk (Unsweetened)". That
   convention *is* the de-facto alias set, so `match.ts` treats a name's base
   (text before the parenthesis) as an implicit alias. Found by running a
   real URL through the pipeline: the descriptor "garlic" matched **nothing**
   before this, on one of the most common ingredients in cooking.

#### D6 — the thing that made this phase's peanut rule real

`grocery/rules.ts`'s `matchesRule` compares `household_rules.scope` against
`contains_allergens[]` with an **exact string comparison**, and migration
0004 seeded scope `'peanuts'`. So `'Peanuts'` or `'peanut'` would look
entirely correct and silently disarm D6. `allergens.test.ts` therefore
asserts a detected peanut fires **the real `matchesRule`**, not a copy of the
literal — a rename on either side now fails a test instead of production.

Per Phase 3's 0005/0006 lesson, the importer **never** writes a
`household_rules` row and never infers rule membership. It tags composition
(a fact) and surfaces it for confirmation; the household owns the rule.
`rules.ts`'s header, which still claimed the peanut rule wasn't seeded, was
corrected — that claim would have misled the next session on the one rule
that matters most.

#### Found live, against real websites — not in unit tests

The pipeline was run end-to-end against two real recipe sites (Budget Bytes,
Serious Eats), 200 in ~0.35s each. Three defects that 94 passing fixture
tests did not catch:

- **HTML entities weren't decoded in the title.** Budget Bytes publishes
  `"Quick &amp; Easy Garlic Noodles"`; that would have been stored as the
  recipe's actual title and rendered literally everywhere. Step text was
  already decoded — only `name` was missed.
- **The parenthetical-name gap above** (measurement 2).
- **Plural source lines matched nothing.** "3 scallions" failed against a
  "scallion" alias. Recipe lines are almost always plural and master names
  almost never are; `singularize` was already in `shared/units.ts` and simply
  wasn't being used by the new matcher. Caught by a test, not review.

Live match rates after the fixes: **6/8** and **9/10** lines auto-linked. Every
remaining unresolved line is correctly unresolved, and one validates a
deliberate design choice: **"butter" stays unmatched because the master holds
"Stick Butter", "Buttermilk" and "Butternut Squash"**. `match.ts` disables
reverse containment (candidate contains descriptor) precisely so a short
descriptor can't claim a long name — without it, "butter" would have
auto-linked to *Butternut Squash* on a real recipe. `shared/units.ts`'s
matcher allows that direction because its candidate set is one recipe's ~15
ingredients; at 389 it is a liability. That is why there are two matchers.

#### One CHECK that could have lost a whole recipe

`recipe_ingredients` carries
`CHECK (ingredient_id IS NOT NULL OR display_text IS NOT NULL)` (migration
0002), and D1 batches are transactional. A line linked by *name* resolves
through a subquery, and a subquery that finds nothing yields NULL rather than
failing — so one unresolvable name would trip the CHECK and **roll back the
entire recipe**, after the user had finished a confirmation screen, with an
opaque SQL error. Closed from both ends: a name-linked line always carries
the name as `display_text` too, and `validateCreatePayload` rejects a line
with no link and no text, naming which line. The CHECK is now unreachable
from any input.

#### Decisions and their consequences

- **`cook_time_source`** (migration 0007) backfilled all 232 existing recipes
  to `'bucket'` — verified as exactly the four §9.3 midpoints
  (129×25, 74×45, 10×90, 8×150) with the 11 unknown-time rows left NULL,
  independently reconfirming Phase 3's measurement 1. Imports write
  `'imported'`. **A deliberately-omitted column:** "these steps still need
  §9.2 enrichment" is derivable (`EXISTS (... duration_minutes IS NULL)`), so
  following Phase 3's `pantry/expiry.ts` precedent it is derived at read time
  rather than stored.
- **Cook time means total time to table** (§4.5), resolved as `totalTime` →
  else `cookTime + prepTime` → else whichever exists. An earlier revision
  summed only when *both* were present and otherwise fell through, so a page
  publishing only `cookTime` produced null, discarding the one real number it
  had.
- **Passive/active tie-break: active wins**, regardless of word order. Not
  the better linguistic guess, but the errors are asymmetric — mislabelling
  an active step passive tells §6.12b's timeline you're free to walk away
  from a pan that needs you. Same trade, same direction, as
  `pick/types.ts`'s `effortTier` mapping an unmeasured cook time to `medium`
  and never `low`.
- **`recipe_verified` is hardcoded 0** on create and clone, never read from
  the payload — R1's mitigation. Every imported recipe is an unconfirmed
  draft until someone cooks it.
- **`db:load` now refuses** when any recipe has `origin IN ('Web','Manual')`
  or a `parent_recipe_id`, with its own error message ahead of the existing
  plan/grocery check. That case is *unrecoverable* — no Notion page, no
  snapshot — unlike the plan/grocery one where `--force` only costs time.

#### What Workstream 2 needs to know

- `POST /api/import/preview` returns `PreviewLine[]` already carrying
  `confidence`, ranked `suggestions`, `suggestedAllergens` (new ingredients
  only — an existing master row's curated value is never second-guessed) and
  `existingAllergens`. The confirmation screen's job is the `none` and
  `ambiguous` lines; `unresolvedCount` is precomputed.
- A site with no JSON-LD returns a specific `no_recipe_found` rather than a
  generic error, because §6.8/R4 make paste-text a first-class fallback, not
  a dead end. `POST /api/import/paste` runs the identical pipeline from
  matching onward.
- `recipe.update` uses `COALESCE(?, column)`, so an omitted field is
  preserved but an explicit null **cannot currently clear** a field (e.g.
  emptying `notes`). Flagged rather than fixed — no edit UI exists yet to
  say which behaviour is wanted.

#### Deployed

Version `83643f19-67fa-47db-8a6f-67761be9ce44`, commit `b37d18e`. Migration
0007 applied to remote **before** the code reading `cook_time_source`
shipped, per Phase 3's ordering. No triggers in it, so plain
`migrations apply --remote` worked — the `execute --file` workaround remains
specific to multi-statement `CREATE TRIGGER` blocks.

Remote backfill matches local exactly (129×25, 74×45, 10×90, 8×150, 11 NULL)
and remote data is intact: 232 recipes, 389 ingredients, 9 plan entries, 577
grocery items, 72 ops. That item count is itself worth noting — it was 344
while the rebuild was broken, so **list 3 converged to a full list**,
independently confirming Workstream 0's fix on real data.

Post-deploy smoke: `/health` and `/` 200, `/api/import/preview` and
`/api/import/paste` correctly 401 without a session (registered and gated,
not 404), `/sw.js` still serving real workbox content.

#### The one thing the live test did NOT prove

**Every scrape so far went out from this machine's IP, not from Cloudflare's
edge.** `wrangler dev` runs the Worker locally, so its outbound `fetch` comes
from a residential address; a deployed Worker's comes from Cloudflare. Recipe
sites commonly run bot protection that treats datacenter traffic differently,
so a URL that imports cleanly in local verification can return 403 in
production. This is the same class of gap as Phase 2B's "connection refused
is not airplane mode" and Workstream 0's "local D1 is not remote D1" — the
third time this project has been bitten by a local stand-in behaving
unlike the real thing.

Nothing here is a reason to change the code yet. It IS a reason to treat the
first real import from a phone as a genuine test rather than a formality,
and to read a 403 as "this site blocks Cloudflare" rather than "the scraper
is broken." §6.8's paste-text fallback (`/api/import/paste`, already built
and running the identical pipeline from matching onward) is the designed
answer if a favourite site turns out to block.

### Workstream 2 — import & create UI

**Phase 4's exit criterion is met.** A recipe was added from a URL, end to
end through the real UI, in well under a minute — and the resulting rows were
checked in D1 rather than trusted from the screen.

Built inline rather than by subagent: the agent doing this work died on an
account session limit mid-task, and re-spawning would have hit the same wall.
Noted only so the commit history's shape makes sense.

**Shipped:** `src/pages/AddRecipe.tsx` (one confirmation screen, three ways
in — URL, pasted text, manual), `src/lib/slug.ts`, a `/add` route, an "Add
recipe" affordance in the Recipes header (**not** a sixth tab — five is the
limit §7.2 set, and adding a recipe is an errand, not a place you live),
clone & vary on `RecipeDetail`, and the R1 draft badge. `api.ts` gained
`importFromUrl`/`importFromText` with `IMPORT_TIMEOUT_MS` (15s — the server
fetches a third-party site inside that request, so the 4s offline-path
default is the wrong bound, same reasoning as `REBUILD_TIMEOUT_MS`).

#### Verified live, then verified in the database

Imported `budgetbytes.com/garlic-noodles` through the actual UI:

- 6 of 8 ingredients auto-linked; the 2 that didn't were offered as taps.
  Tapping "Add angel hair pasta" created it with a **pre-ticked "Contains
  wheat"** chip, and the pending count dropped 2 → 1.
- Saved via **one `recipe.create` op** — confirmed in `sync_ops`. No new
  write path, exactly as guided pick managed.
- Row: `origin='Web'`, `cook_time_source='imported'`, `recipe_verified=0`,
  servings 4, source_url preserved.
- **All four D-21 timeline fields populated on all four steps** — durations
  where the text stated one (10, 2) and null where it didn't, sequential
  `depends_on_steps`, stations where unambiguous. This is the first recipe in
  the project's history created with those fields intact at write time.
- **`contains_allergens: ["wheat"]` on the new ingredient** — the first
  non-empty value in that column ever, which is what turns D6 from
  decorative into structural.
- 7 of 8 lines linked to master ids; "butter" saved as text only, never
  dropped.
- Clone & vary: `parent_recipe_id` set, 8 ingredients and 4 steps copied with
  timeline fields intact, `times_cooked` reset.
- **The `db:load` guard was tested with real app-created rows present**, not
  just written: it refused by name and count, then the test rows were removed
  and local D1 returned to 232 recipes / 389 ingredients.

#### One defect found by importing a real page, not by tests

Budget Bytes embeds per-ingredient costs and footnote markers directly in its
ingredient text: `"8 oz angel hair pasta*** ($0.54)"`. Saving `displayText:
line.raw` — which is what the first version did — would have stored a price
and a stray `***` as the ingredient's name forever, **and duplicated the
amount**, since `amount`/`unit` already have their own columns; the recipe
would have rendered `8 oz | 8 oz angel hair pasta*** ($0.54)`. Now the
descriptor is used (the server's parser already strips parentheticals) with
trailing footnote markers removed. Regression-tested.

Also worth knowing for any future live UI check: **`wrangler dev` serves the
built `dist`, and the service worker precaches it.** A client change needs
`npm run build` AND an unregister-plus-cache-clear before the browser will
show it — twice during this session a fix looked like it hadn't worked when
it had.

#### Deliberate limitations

- **Steps are read-only on the confirmation screen.** They arrive already
  carrying the four timeline fields, parsed server-side from the step text;
  letting someone edit the text here without re-parsing would leave those
  fields describing a sentence that no longer exists — silently corrupting
  the exact data D-21 exists to protect. Authoring happens in the
  paste/manual step. Editing a saved recipe is `recipe.update`, which has a
  handler and no UI.
- **An undecided ingredient line defaults to plain text** rather than
  blocking the save. Nothing is lost and the save is never gated on a
  judgement the user may not want to make; the row stays visibly highlighted
  until they do.
- Cook Mode and photo capture (§6.3) are **not built** — they were the
  planned cut order if the session ran long, and it did. Phase 4's roadmap
  row is not fully complete without them.
- No visual/design pass on this screen, consistent with every screen since
  Phase 1. It follows `DESIGN.md`'s existing tokens but has not been reviewed
  at pixel level.

### Workstream 3 — Cook Mode and photo capture (§6.3)

The two features cut from Workstream 2, built to close out Phase 4's roadmap
row. §6.3 is now complete except "edit", which has a `recipe.update` handler
and no UI.

**Cook Mode** (`src/components/CookMode.tsx`) — full-screen overlay, one step
at a time at `text-3xl`/`text-4xl`, "Step N of M", large tap targets, arrow
keys and Escape. Shows a step's duration and passivity as one line ("20 min ·
hands off") when known and nothing when not — most steps have no duration and
a placeholder would be noise. **No timer and no timeline**: that is Phase 7
(§6.12b), and the four fields it will need are already in the data.

The screen-wake-lock detail worth keeping: a wake lock is **released
automatically whenever the page is hidden and never comes back on its own**,
so a `visibilitychange` listener re-requests it. Without that the feature
quietly stops working the first time the cook checks a message — which is
precisely when they'd notice. Every call is guarded (`'wakeLock' in
navigator`) and wrapped in try/catch, since the API is absent in some browsers
and can reject even where present; a missing lock degrades silently rather
than breaking the screen.

**Photo capture** (`workers/api/src/routes/photos.ts`, `src/lib/photo.ts`,
`src/components/PhotoStrip.tsx`) — camera or roll → three webp variants
resized client-side → R2 → an `images` row. §9.5's answer to the 146 recipes
sitting on a typographic placeholder, and R2's stated real fix.

- **Resizing is client-side** because Workers have no image processing without
  the paid Images product, and the whole §8.2 cost argument is free tiers.
  The browser's canvas already does it, and the 4 MB that never leaves the
  phone is 4 MB not pushed over kitchen wifi.
- **The 40 KB thumb cap is load-bearing, not cosmetic.** R11/§8.4 cache
  thumbnails for offline shopping against Safari's ~50 MB ceiling; a fat user
  photo eats the budget the grocery list depends on at the store. The client
  steps quality down to fit (same ladder as `scripts/images.ts`) **and the
  server enforces it independently**, because the client is the more likely
  thing to change.
- **Key scheme `recipes/user-<uuid>/{variant}.webp`**, with `images.r2_key`
  holding just the prefix — identical in shape to what `scripts/images.ts`
  writes for Notion covers, so `routes/images.ts` serves user photos with **no
  change at all**. Keyed on a fresh uuid deliberately: recipe ids are not
  stable across `db:load` reruns (every phase since 1 has had to respect
  this), and imported recipes have no Notion page id.
- **R2 is written before D1**, on purpose. The wrong order leaves a row
  pointing at bytes that don't exist, which renders as a permanently broken
  image; this order can only leave an orphaned object, which is invisible and
  costs a fraction of a cent.
- §9.5 point 5 ("photos taken in-app always outrank stock and AI") is
  automatic: the first real photograph on a recipe whose cover is AI, stock,
  a placeholder, or absent is promoted to hero without a second tap.

**The upload is the app's second non-op mutation** (after
`grocery-list/rebuild`), and for a stated reason rather than convenience:
image bytes in the offline outbox would mean a few hundred KB of base64
replayed inside one batched POST, putting §8.4's write queue at risk to save a
round trip on an action that needs R2 and is therefore online anyway.
Promoting a photo to hero **is** an op (`recipe.set_hero_image`) — small,
conflict-prone, exactly what the op log is for, and both its statements are
scoped to the recipe that owns the image so a payload naming another
recipe's image corrupts nothing.

#### Verified live

- Photo: generated a real webp with `sharp`, POSTed it, and confirmed the
  `images` row (`source='user_photo'`, `is_hero=1`), all three variants
  serving as `image/webp` through the **unchanged** images route, the gallery
  endpoint returning it, and the recipe page rendering it as the hero (1280px
  `/full` and 320px `/thumb` both loaded in the browser).
- **The 40 KB cap was tested by exceeding it**, not just by reading the code:
  a deliberately incompressible 394 KB thumb was rejected 413 with a plain
  message, and left no orphan row behind.
- Cook Mode: opened on an 8-step recipe, ArrowRight advanced 1→2→3,
  ArrowLeft reversed 3→2→1, it clamped at step 1, and Escape closed it.
  `'wakeLock' in navigator` was true in the verifying browser, so the real
  acquisition path ran rather than only the degradation branch.
- The "Cook" button is hidden when a recipe has no steps — 173 of 232 are in
  that state, and a button opening an empty full-screen reader is worse than
  no button.

#### Still open after Phase 4

- **`recipe.update` has a handler and no UI**, so a saved recipe can't be
  edited yet. Its `COALESCE(?, column)` shape also means an explicit null
  can't currently clear a field (e.g. emptying `notes`) — worth settling when
  the edit screen is designed rather than guessing now.
- **"Mark cooked" from the recipe detail** (§6.3's action list) still only
  exists via the Plan screen's entry status.
- Step text carries raw markdown from Phase 1's cookbook parsing (`**For the
  Beef:**`), visible in both the step list and Cook Mode. Pre-existing data,
  not introduced here, but Cook Mode's large type makes it much more obvious.
- No visual/design pass, unchanged since Phase 1 and now across eleven
  surfaces.

#### Phase 4 shipped

Version `ba7473eb-d737-4bad-8a45-a12188264600`, commit `a1f562c`. No
migration in this workstream — 0007 went out with WS1.

Post-deploy smoke: `/health` and `/` 200; `/api/import/preview`,
`/api/ops` and both `/api/recipes/:slug/photos` methods correctly 401
without a session (registered and gated, not 404); `/sw.js` still real
workbox content. Remote data intact: 232 recipes, 389 ingredients, 86
images, 577 grocery items, 10 plan entries, 85 ops.

**The whole roadmap row is now deployed** — web import, clone & vary,
manual entry, Cook Mode and photo capture. The exit criterion ("a recipe
can be added from a URL in under a minute") was met and verified in the
database, but **only against a locally-run Worker**. See WS1's "the one
thing the live test did NOT prove": every scrape so far went out from a
residential IP, and a deployed Worker fetches from Cloudflare's edge, which
recipe sites may treat differently. **The first real import from a phone is
a genuine test, not a formality.** A 403 there means "this site blocks
Cloudflare", not "the scraper is broken", and `/api/import/paste` is the
designed answer.

Two things worth a real-device check beyond that, neither provable here:
photo capture actually opening the camera (`capture="environment"` is a
hint browsers may ignore, and desktop can only ever show a file picker),
and the wake lock genuinely holding the screen awake through a cook.

## Real-device bug fixes — first phone testing pass (2026-08-07)

Sebastian tested the deployed app on a real iPhone 15 Pro and reported six
issues with screenshots. All six diagnosed against real evidence (screenshots,
remote D1 semantics, or a reproduced regex trace) before touching code —
none guessed.

**Notch/Dynamic Island collision, every page.** `index.html`'s
`apple-mobile-web-app-status-bar-style: black-translucent` + `viewport-fit=
cover` makes the installed app draw full-bleed behind the status bar — which
means the safe area is the app's job, and nothing was reserving it. Fixed at
`body` (`index.css`), which covers every ordinary-flow page header
(Home/Pantry/Grocery/Plan/Settings/AddRecipe) in one place with no per-page
edits. Two things body padding does NOT reach, fixed separately: RecipeLibrary's
header is `position: sticky`, which re-anchors to the raw viewport edge the
instant it actually sticks during scroll — verified live that `top-0` snaps
back under the notch on scroll even with body padding in place, so it needed
its own `top-[env(safe-area-inset-top)]`. `TabBar` and `PendingChangesIndicator`
are `position: fixed`, categorically unreached by body padding, and got their
own explicit insets (bottom and top respectively).

**Recipe search bar compressed to one visible character.** The sort
`<select>` carried `shrink-0` with no width cap — native selects size to
their content's intrinsic width, and "Least recently cooked" was wide enough
to squeeze search down to nothing on a real phone. Capped at `w-28`
(`sm:w-40`); the closed control now truncates long labels while the open
dropdown still shows them in full.

**AddRecipe's Minutes field ran off the right edge.** Two compounding gaps,
both real: the shared `inputClass` had no `w-full` (a bare `<input>` renders
at the browser's ~20-character default, not its container's width — two such
inputs side by side overflow a phone-width row outright), and the Serves/
Minutes flex-1 wrappers had no `min-w-0`. Separately, `inputClass` was
`text-sm` (14px), under iOS Safari's 16px auto-zoom threshold — compounding
the overflow into what looked like the whole layout breaking on tap, not just
looking cramped. Fixed both; bumped to `text-base`.

**`". ground coriander"` and `"skinless"` split off as its own ingredient.**
Root-caused to one regex in `shared/units.ts`: `/^([a-zA-Z.]+)\b/` greedily
tries to include a trailing period in the unit match, but `\b` never holds
between a period and a following space (both non-word characters), so the
match silently backtracks to letters-only — leaving the period as an orphaned
first character of whatever's left. For `"2 tsp. ground coriander"` that's
`". ground coriander"`; for `"2 lb. skinless, boneless chicken breasts"` the
orphaned period lands right before the comma-split, producing a garbage
one-word descriptor `". skinless"` with the real ingredient name demoted to
a prep note. Rewritten to consume the period explicitly rather than lean on
`\b` to do it. Since `shared/units.ts` is the ONE parser both the original
cookbook transform and Phase 4's importer use, this fixes it for both, past
and future. Also added `"c"` → `cup` to the synonym table — directly
observed in the same import ("2½ c. tomato puree" wasn't recognizing a unit
at all before this).

**Home's quick-action buttons needed a scroll to reach.** Moved "Add a meal"
/ "Quick-add item" from below "Pick this week's meals" to directly under the
Grocery list summary, per direct feedback that these are used far more
casually and often than the weekly pick ritual.

**Grocery list "duplicates."** Diagnosed against remote/local D1 directly
rather than assumed: the reported "Ginger" (×3) and "Lemon" (×2) were NOT
from Phase 4's importer at all — they're from the pre-existing 232-recipe
library's real `recipe_ingredients` data, correctly split by
`grocery/generate.ts`'s identity rules (a bare-number line, an unparsed line,
and a real-unit line are different *kinds*, per Phase 2A/3's own hard-won
"never merge different kinds" fix — see this file's Phase 2A section). §5.3/
CLAUDE.md's "never convert mass↔volume, show both lines" makes weakening
that math the wrong fix; it would resurrect exactly the bug those phases
fixed. The actual problem was presentational: the full ingredient name
repeating on every line is what read as duplicates. `grocery-groups.ts`
gained `clusterByName` — a plain consecutive-run scan (items already land
adjacent; this is not a re-sort) that groups a shared name into one heading
with its distinct quantity lines nested under it, each still independently
tappable (Bought/Skip per line, unchanged). Verified live against the real
local grocery list: "Red Onion" and "Eggs" (both genuinely split by the
existing rules) now render as one heading with two sub-lines each, instead
of two full-weight rows that looked unrelated.

### Verification

9 new regression tests (4 in `units.test.ts` reproducing the exact reported
strings, 5 in `grocery-groups.test.ts`), 645 total passing. Live-verified in
the Browser pane: confirmed the sticky-header fix actually holds at a
simulated inset through a 2000px scroll (before this fix it would read 0,
snapped to the raw viewport edge); measured the search bar at 150px wide on
a 375px viewport with the select capped at exactly 112px (previously
reported as compressed to one letter); confirmed clustering renders
correctly against the real local grocery list with zero console errors.
Desktop Chrome cannot report a real device's safe-area-inset values (always
0, no notch) — the notch fix itself is therefore unverifiable end-to-end
from this environment and needs confirmation on the real iPhone 15 Pro/Pro
Max that found it.

## Grocery clustering, round 2 — expanded unit vocabulary

Follow-up to the clustering fix above, per direct feedback that clustering
alone wasn't hygienic enough — attacking the root cause (why lines land in
the unparsed/bare-count buckets at all) rather than only presenting the
result better.

**Checked against the real 389-row master before adding anything**, same
discipline as the earlier "garlic"/"butter" findings: `knob`, `head`,
`stalk`, `rib`, `ear`, `slice`, `sheet`, `envelope`, `packet`, `jar`,
`bottle`, `bag`, `box`, `strip`, `fillet`, `link`, `wedge` added to
`UNIT_SYNONYMS`. **`stick` and `block` deliberately excluded** — the
household's own master has ingredients literally named "Stick Butter" and
"Block Cream Cheese", with the unit-word baked into the name itself.
Recognizing either as a unit would strip that word before matching, turning
a currently-perfect exact match into one that can't match at all (the
resulting descriptor becomes shorter than the candidate name it needs to
contain). Pinned with two tests so a future edit doesn't reintroduce them
without re-deriving this.

Two defensive fixes found while adding the vocabulary, both applied
universally (not just to the new words):

- **"of"-stripping.** Several new words are naturally phrased with "of"
  ("2 ears of corn", "4 slices of bacon") in a way tsp/cup/lb rarely were.
  Left unstripped, "of" sticks to the front of the descriptor — the same
  shape of bug as the orphaned "." from the previous fix, just a different
  leftover token.
- **A comma-immediately-after-unit guard.** Traced through "2 ribs, cut
  into individual pieces" by hand before shipping "rib": the ribs ARE the
  whole ingredient here, but the parser would have consumed "ribs" as a
  unit and left an EMPTY descriptor, with the real ingredient name silently
  gone and only the prep note surviving. This risk existed for every
  pre-existing unit on sufficiently unusual input, not just the new ones —
  closed generally.

26 new tests (46 total in units.test.ts), 671 passing overall.

## Phase 4 follow-up — Cook Mode fit, photo capture fix, weak-network priority, ingredient detail popup (2026-08-08)

Four items from one planning pass (Opus planned, Sonnet built), in priority
order. Not a roadmap phase — a follow-up session on top of the already-
deployed Phase 4. 721 tests passing (up from 671), both `tsc --noEmit`
passes clean, and a live Browser-pane pass against a real local D1/R2
(`wrangler dev`, existing local data — 232 recipes, 389 ingredients)
verified the observable pieces this environment can actually check.

### 1. Cook Mode — measured against the real step-length distribution

Parsed the real step text (267 steps, 59 recipes with steps — matches the
"173 of 232 have none" figure exactly) rather than eyeballing examples:
median step 156 chars, p90 319, max 553. At the old fixed `text-3xl`/
`text-4xl` sizing, roughly 1 step in 5 overflowed on a 15 Pro and closer to
1 in 2 on a smaller phone.

Fix, in `src/components/CookMode.tsx`:

- **Reclaimed chrome**: dropped the decorative 48px step-number circle
  (redundant with "Step N of M" already in the header) and folded the
  meta line (duration/passive/station) into the header instead of below
  the text.
- **Measure-and-fit sizing**: `chooseFontSize` walks a 22px-48px ladder
  (raised from the originally-planned 40px ceiling once Sebastian named
  the iPad/Windows PC as real targets — measurement-based sizing scales up
  automatically on more room, so this was a one-line change) against the
  box's real rendered height. Both `chooseFontSize` and `computeChunks`
  take a measurement callback rather than touching the DOM themselves, so
  the fit algorithms are unit-tested in jsdom (which has no real layout)
  with fake height functions — same pattern as photo.ts's stubbed-canvas
  tests below.
- **Sentence-boundary chunking** (`computeChunks`/`splitSentences`) as the
  fallback for the rare step that still doesn't fit at the floor — verified
  safe because every step over 320 chars in the real library has 2 or
  more sentences. Back navigation lands on the previous step's last chunk
  (`landOnLastChunkRef`), symmetric with how Next walked forward.
- **Real safe-area bug found while building this**: Cook Mode's header had
  no `env(safe-area-inset-top)` — `position: fixed` (`fixed inset-0`)
  isn't reached by `body`'s padding (see the first real-device pass's
  notch fix below in this file), so "Step 3 of 9" sat under the Dynamic
  Island. Fixed with the same `calc(1.25rem + env(...))` pattern the
  footer already used.
- Stray `**`/`~~` markdown artifacts (flagged as a "still open" item in
  the original Phase 4 session) now stripped at render time
  (`stripStepMarkdown`).

Live-verified against a real recipe (4 steps): zero overflow at any step,
chosen sizes 46/34/48/48px — auto-fit is "short steps get bigger, long
steps get smaller," not a uniform shrink. 19 tests in `CookMode.test.tsx`.

### 2. Photo capture — root cause was silent PNG fallback, not the cap

Diagnosed, not guessed: `canvas.toDataURL('image/webp', quality)` silently
returns lossless PNG (ignoring `quality` entirely) on a browser whose
canvas can't encode webp — every rung of the old quality ladder produced
byte-identical, far-too-big PNG. Confirmed the 40KB cap itself is fine by
measuring all 86 real processed cover images (max 32.9KB at 320px,
`scripts/images.ts`'s identical pipeline) — the encoder was the bug, not
the budget.

Fix, in `src/lib/photo.ts`: detect the real format once (`supportedFormat`,
a 1x1 canvas probe), fall back to jpeg (universally supported, honours
quality, compresses photos far better than lossless PNG). Extended the
quality ladder, added a width step-down (320 to 288 to 256) for the thumb
specifically, gave `card`/`full` soft client-side budgets, and made the
thumb path throw a clear, actionable error rather than silently uploading
something that will 413. Server side (`routes/photos.ts`, `routes/
images.ts`): reads the real format off each variant's `data:image/...`
prefix instead of assuming webp, stores it as R2 metadata, and serves the
honest `Content-Type` — fixes a latent mislabeling bug too, not just the
cap rejection. 6 client tests (stubbed canvas), 6 server tests.

### 3. Offline vs. weak network — reframed, not weakened

Read the full Phase 2B history first. Nothing in the offline layer (outbox,
optimistic patches, thumb/recipe cache, `subscribeCacheChanged`) was
removed or weakened — Sebastian's explicit instruction, and the plan this
session followed.

**Decision logged as D-26** (`docs/PRD.md` §13, plus new §8.4a): the §8.4
airplane-mode test stays a required regression, but is no longer the
active bar for new work — weak-network performance is. `CLAUDE.md`'s
non-negotiables section updated to match; its "Current state" block was
also stale (still said Phase 3 wasn't deployed and didn't mention Phase 4
at all) and got refreshed in the same pass.

Concrete engineering changes, in priority order:

- **`fetchPlan`/`fetchGroceryList` are stale-while-revalidate**, not
  network-first (`staleWhileRevalidate` in `src/lib/api.ts`) — the store
  screen used to wait on a full round trip even with a perfect copy
  already in IndexedDB. Reuses `subscribeCacheChanged` (built in Phase 2B
  for the optimistic-patch race) to push the fresh copy in once the
  background refresh lands. A background 401 can't reject anything
  anyone's awaiting, so it's routed through a new `subscribeUnauthorized`
  channel instead (wired once in `App.tsx`) rather than silently lost.
  The reconciler that fires after the write queue drains (`queue.ts`'s
  "signal restored" moment) deliberately calls the network-forcing
  `refreshPlan`/`refreshGroceryList` directly, not the public cache-first
  functions — using the public ones there would have silently defeated
  the one real fetch that moment exists to force.
- **Thumbnails are cache-first in the service worker** (`src/sw.ts`) —
  content-addressed and immutable, so checking the network first before
  falling back only cost latency for zero correctness benefit.
- **Right-sized images**: `RecipeCard` now requests `thumb` (320px, ~19KB)
  instead of `card` (640px, ~69KB) for a tile that renders under 200px;
  `RecipeDetail`'s hero uses `srcSet`/`sizes` (`card` default, `full` for
  wide/high-DPR viewports) instead of unconditionally fetching `full`
  (1280px) even on a phone. Verified live: `RecipeCard` network requests
  now hit `/thumb`, confirmed via the Browser pane.
- **Plan-related prefetch is deferred to idle and throttled**
  (`mapWithConcurrency`, `runWhenIdle` in `api.ts`) — it used to fan out
  up to ~23 simultaneous requests immediately on plan load, competing
  with the foreground fetch for the browser's connection pool. On a
  self-reported slow/data-saving connection it also fetches fewer new
  recipes this pass — but pruning always targets the full plan
  regardless, never just the throttled subset, since narrowing both would
  silently evict an already-cached recipe a previous faster session had
  warmed.
- **Split timeout policy**: cache-backed reads keep the 4s default;
  `fetchRecipes`/`fetchPantry`/`fetchPickOptions`/`requestPick`/
  `fetchSettings` — reads with no offline fallback at all — now get 12s
  (`SLOW_READ_TIMEOUT_MS`), since for those the old bound didn't "fail
  fast into a fallback," it just failed a connection that was genuinely
  working. `RecipeLibrary` shows a "still loading, slow connection" hint
  past 4s rather than leaving an identical-looking skeleton up at 1s and
  at 10s.
- **`doFlush`'s 4s bound now scales with batch size**
  (`opsFlushTimeoutMs`, `queue.ts`) — flagged explicitly open in an
  earlier session. `4000 + 500ms x pending-op-count`, capped at 20s, so a
  small flush (the common case, and what the airplane-mode regression's
  retry cadence depends on) still fails fast while a large post-offline-
  trip batch gets room to actually land on remote D1.
- **Skeleton loading states** (`src/components/Skeleton.tsx`) replace
  barely-visible "Loading..." text on Home/Grocery/Plan/RecipeLibrary —
  the exact failure shape Addendum 2 (first real-device pass) diagnosed
  as reading like "the app is broken."
- **In-app timing readout** (`src/lib/timing.ts`, surfaced in
  `Settings.tsx`'s new "Connection speed" panel) — the last 20 real
  requests, cache vs. network, with duration and pass/fail. This is
  Sebastian's chosen answer to "how do we measure" (over a Mac + Safari
  remote inspector): every prior verdict on real-world speed in this
  project came from manual phone testing, because this environment cannot
  measure real click-to-response latency. Verified live: the panel showed
  real durations (`/api/settings` 22ms, `/api/recipes` 2ms, `/api/session`
  316ms) with no console errors.

**Deliberately deferred, not forgotten**: `/api/recipes`'s payload size
(the `ingredientSearchBlob` field) was never actually measured, and an
ETag/304 path for it was flagged in planning as worth doing but was cut
from this session's scope to avoid under-baking a caching-correctness
feature under time pressure. Worth its own pass.

### 4. Ingredient detail popup (§6.9), read-only

New endpoint `GET /api/ingredients/:id` (`workers/api/src/routes/plans.ts`),
registered in `index.ts` after the existing `/api/ingredients/all` check —
a routing-order trap flagged explicitly in planning, guarded further by
the route's own regex only matching numeric ids. One round trip (three
queries in parallel): the ingredient plus `pantry_state` left join,
resolved substitutes (name + pantry status), and a real
`recipe_ingredients` to `recipes` "used in" join with `GROUP BY r.id` —
that table has no uniqueness on `(recipe_id, ingredient_id)` (divided use,
marinade plus garnish), so a naive join would double-count. `sourcing_type`/
`manual_override` are never selected at all — §6.6 states outright they're
settings-only, and this endpoint is reachable from the grocery list. 7
route tests (`plans.test.ts`) cover the response shape, the hide-the-
machinery contract, 404s, and the empty-substitutes short-circuit — real
join/`GROUP BY` correctness isn't provable with an in-memory fake that
doesn't execute real SQL (same boundary already drawn around every other
join-heavy route handler in this codebase; verified live instead, see
below).

Client: `IngredientDetailModal.tsx` — bottom sheet on phone, centered from
`sm:` up (matches every other overlay in the app; Sebastian confirmed this
over the originally-sketched centered-always spec). Reachable from the
grocery list (`WhySheet`'s new "About X" row, and a same-name cluster's
heading in `Grocery.tsx`, both gated on a non-null `ingredientId`) and from
a recipe's ingredient list (`RecipeDetail.tsx`; required threading
`ingredientId` through `RecipeIngredientView`/`mapRecipeIngredient`
end-to-end, since the SQL already selected it but the mapper dropped it —
only matched lines become buttons, a display-text-only line stays plain
text). Offline: falls back to whatever the ingredient master cache already
has (name/store/aisle/substitute names resolved from the same cached
array) with an honest "the rest needs a connection" line — deliberately
NOT fattening `/api/ingredients/all` to carry every field, since that
payload is refetched on every plan load and item 3 above is trying to
shrink it, not grow it. 6 component tests.

**Two real-data findings from live verification, not assumed**:

- `cooking_roles`'s salt/fat/acid value is stored as `Salt Fat Acid -
  Essential` — the 0001 schema file's own comment spells it
  `Salt-Fat-Acid Essential`, which doesn't match the live, transform-seeded
  data. The relabeling map was keyed off the doc and silently fell
  through to the raw string until caught via a real Browser-pane pass
  (fetching all 389 ingredient-detail rows to collect the actual live
  enum values) and fixed. The schema comment is now known-stale for this
  one value; worth a correction there in its own pass.
- "Stick Butter" (the exact ingredient the previous grocery-clustering
  session deliberately kept `stick`/`block` OUT of the unit vocabulary
  for) renders as a real, correctly-matched, tappable ingredient line on a
  real recipe (`arepitas-de-yuca-cassava-fritters`) — live confirmation
  that decision is still paying off.

### Still open after this session

- `/api/recipes` payload size/ETag — deferred, see above.
- The stale-while-revalidate change (item 3) touches the one code path
  the §8.4 airplane-mode acceptance test depends on for correctness. It's
  reasoned through carefully (the reconciler bypasses it on purpose) and
  unit-tested, but per the original plan's own risk note, a real two-phone
  airplane-mode re-run would be the honest close-out — not done this
  session, this environment can't do it.
- Cook Mode's wake lock and safe-area fixes are unverified on a real
  device beyond code review, same category as every prior safe-area/
  wake-lock finding in this project.
- `IngredientDetailModal` has no focus trap (Tab doesn't cycle within it) —
  matches every other overlay in this app except CookMode, which is the
  only one that ever implemented one; noted as a deliberate scope cut
  rather than an oversight.
- **Grocery's "Staples you may be out of (239)" section is real data, but
  not curated data — filed for a future phase, not fixed this session.**
  An `/impeccable` critique pass on `Grocery.tsx` flagged the badge as
  reading like a data bug (live: expanding it surfaces "Whole Snapper",
  "Goat Meat (Bone-In)"). Investigation traced it end to end:
  `buildStapleLines` (`workers/api/src/grocery/generate.ts:209`) filters on
  a genuine column — `sourcing_type = 'Auto-Trigger' AND status IN
  (out_of_stock, low)` — not a naive "not in stock" query. But
  `sourcing_type` is ported verbatim from Notion (`scripts/transform.ts:259`)
  where, per the schema's own comment, `Auto-Trigger` is a **hidden
  default** (`docs/PRD.md:235`) — new ingredient cards start there, and
  `By Exception` requires deliberate curation that evidently never happened
  for most of the library. `generate.ts`'s own comment already documents
  252/389 ingredients still sitting on `Auto-Trigger` — two independently
  near-universal buckets (that default, and §4.3's 308/389 stuck
  `out_of_stock`) intersecting to ~239 is why specialty proteins show up
  as "staples." The better, genuinely-curated version of this exact
  concept already exists and is tested —
  `findOverdueStaples`/`isOverdue` in `workers/api/src/pantry/staples.ts`,
  Auto-Trigger plus "not purchased in 3× its frequency window" — but it's
  wired into the **Pantry** screen only (`routes/pantry.ts:110-113`), never
  into Grocery's staples section, and it's near-silent today (7/389
  ingredients have `last_purchased_at`). There's also currently no in-app
  way to fix a misclassification: no write endpoint for `sourcing_type`
  exists anywhere in `workers/api/src`, and `Pantry.tsx`'s own docblock
  says the field is meant to *appear* in an ingredient's expanded row, but
  a separate critique pass already found it's fetched and never rendered.
  Recommended for whichever future phase does pantry data-curation work:
  (1) ship the edit control for `sourcing_type` that was already speced so
  a one-time sweep can reclassify the ~200 non-staples, (2) once purchase
  history is non-trivial, swap Grocery's staples source from the raw
  Auto-Trigger set to `findOverdueStaples`, (3) in the meantime, consider
  relabeling the section so it doesn't promise curation that doesn't exist
  yet. Full trace: `.impeccable/critique/2026-08-09T01-59-10Z__src-pages-grocery-tsx.md`,
  Priority Issue #5.

## Design-critique bug fixes — Grocery clustering, aggregation, Recipe Detail duplicates (2026-08-14)

Not a roadmap phase. Closes out the three real data bugs the prior
design-critique pass (`dc31048`, both critique reports under
`.impeccable/critique/`) traced but deliberately left unfixed. Root
causes were re-derived from the actual source and real cookbook-body
text — not guessed from the report summaries — since the reports'
`clusterByName` explanation for the Recipe Detail duplicate ("same root
cause as Grocery's clustering issue") turned out to be a reasonable
hypothesis but not the real mechanism once traced end to end. 3644 tests
passing (up from ~3600), and every fix verified live against the real
232-recipe library via `wrangler dev` + the Browser pane after re-running
`npm run db:load` with the fixed pipeline — not just trusted from unit
tests.

### 1. Grocery same-name clustering order bug

`clusterByName` (`src/lib/grocery-groups.ts`) merged same-name grocery
lines only when they landed *consecutive* in the array, on the documented
assumption that aggregation naturally puts them next to each other. True
enough for most cases, but the server's grocery-list query has no
`ORDER BY`, so two lines for the same ingredient (e.g. a real-amount line
and a separately-bucketed "amount not specified" line — see
`lineIdentityKey`'s `hasAmount` split) can land anywhere relative to each
other. Live-confirmed as "Bell Pepper" rendering as two disconnected full
rows, split by an unrelated item — the exact "duplicate Ginger" symptom
`clusterByName` exists to prevent. Rewritten as a stable full re-group by
name (first-occurrence position, not a re-sort) instead of a
consecutive-run scan. Doesn't touch the math anywhere — same aggregation
rules, same distinct-line identity, only what's grouped on screen.

### 2. Grocery aggregation bug — bad units and a raw parsing fragment

Three independent, real root causes under one live symptom
("neutral oil — 1005½ ml" and "boneless" as bare grocery-list items):

- **`aggregate.ts`'s mixed-unit branch always converted to the fixed base
  unit** (ml for volume, g for mass) regardless of magnitude — a real
  household that shops in quarts and cups never sees "ml" as a primary
  unit anywhere in its own recipe library. `pickDisplayUnit` now steps up
  to the largest imperial unit (quart → cup → tbsp → tsp; lb → oz) the
  total comfortably fits, computed after summing in the base unit, so
  precision is unchanged — only what's displayed. `1005.5 ml` → `1.062
  quart`, live-verified on a real two-recipe grocery rebuild (1 quart
  from Japanese Katsu + Turkey Hash's own contribution → "1.02 quart").
- **`formatAmount` (`src/lib/format.ts`) had no magnitude ceiling on its
  fraction-glyph rendering** — `1005.5` rendered as `"1005½"`. Capped to
  whole parts under 100; at or above, plain rounded decimal.
- **The real "boneless" bug**: `parseIngredientLine`
  (`workers/api/src/shared/units.ts`) split descriptor/prepNote on the
  *first* comma, correct for "large eggs, beaten" but wrong whenever a
  leading clause is itself comma-separated — "boneless, skinless chicken
  breast, cut in 2-inch cubes" produced descriptor `"boneless"` with the
  actual ingredient ("skinless chicken breast") demoted to a prep note
  and never considered for matching. This file's own top-of-file JSDoc
  example already documented the *intended* behavior
  ("bone-in, skinless chicken" → one descriptor, no prep note) — the
  implementation just never matched its own docs, and an existing test
  had locked in the wrong output under a name that claimed the opposite
  ("does not misparse..."). Confirmed against the real cookbook library
  (`data/notion-export/`, not synthesized): this exact phrasing appears
  verbatim in four real recipes. Fixed by keeping a small curated set of
  leading USDA-style meat qualifiers (boneless/skinless/bone-in/skin-on)
  in the descriptor instead of always stopping at the first comma — same
  style as the existing `UNIT_SYNONYMS` vocabulary, zero regressions
  against the "ingredient, prep1, prep2, prep3" shape (`large apple,
  peeled, cored, chopped`), which needs the opposite behavior and still
  gets it.
- **`cookbook-parser.ts`**: "Reserved flour"/"Reserved water" are literal
  bullet lines in Greek Pizza Night's real body — referring to flour/water
  already measured out earlier in the *same* recipe, never something to
  buy. No amount attached, so nothing is lost by dropping them; same
  treatment as the existing `PLACEHOLDER_LINE`/`OMITTED_LINE` patterns
  (`RESERVED_LINE`, `/^reserved\s/i`). Live-confirmed gone from Greek
  Pizza Night's real rendered ingredient list after `db:load`.

### 3. Recipe Detail duplicate-ingredient bug

The critique's own hypothesis ("same root cause as Grocery's clustering
issue") didn't hold up under tracing — direct D1 queries against the real
library (Japanese Katsu, Greek Pizza Night) showed the actual mechanism:
`buildRecipeIngredientRows` (`scripts/transform/recipe-ingredients.ts`)
emits one row per matched body line *and* a separate bare row for every
Notion-linked ingredient the matcher never consumed — so a body line that
*should* match an already-linked ingredient but doesn't produces two rows
for the same real thing: one carrying the real quantity under an
unmatched name, one bare and properly linked. Two concrete, safe
matching-gap fixes in `matchDescriptorToIngredient`/cookbook-parser.ts
(`workers/api/src/shared/units.ts`):

- **Compound-word tokenization**: "panko bread crumbs" (real recipe
  phrasing) never matched "Panko Breadcrumbs" (the master's one-word
  convention) — added a whitespace-insensitive fallback comparison tier,
  only used when the primary checks already failed.
- **The peanut-allergy oil substitution's target text**: the D6 safety
  normalization (`PEANUT_OIL_ALTERNATIVE`) rewrote "peanut, rice bran, or
  other neutral oil" to the vague "neutral oil", which then never matched
  anything. "Vegetable Oil" is confirmed the master's *only* generic,
  non-varietal oil entry (checked against the real 389-row table) and the
  code's own existing comment already asserted every such recipe is
  linked to a generic oil ingredient — so normalizing straight to
  "vegetable oil" lets the ordinary exact-match tier resolve it instead
  of leaning on substring matching to bridge a gap it could never close.

Both live-verified fixed on Japanese Katsu: "Panko Breadcrumbs" and
"Vegetable Oil" each render as one line now, not two.

**One residual case, deliberately left unfixed and documented, not
swept under the rug**: "Steamed white rice" (Japanese Katsu, unmatched)
vs. "Short-Grain Rice (Sushi Rice)" (the linked candidate) and "thinly
sliced red pepper" (Greek Pizza Night, unmatched) vs. "Bell Pepper" share
zero lexical overlap — no safe text-based fix exists without guessing a
semantic equivalence the codebase has no evidence for (same category as
the pre-existing "`aliases` is empty for all 389 rows" gap `import/
match.ts` already documents). Still visibly duplicated on both recipes
after this pass; worth its own future pass once/if alias data exists.

### Deploy

Merged `design-critique-fixes` into `main` (`89ad4e2`), 3644 tests
passing on `main`. `npm run deploy` → version `a68424b2-852c-4452-89b6-
966e53af82c9`. Standard smoke test: `/health` → `{ok:true}`, `/` serves
the passcode gate, `/api/recipes` with no session → 401. All three
verified against the deployed Worker, not just locally.

**Local dev D1 note for the next session**: verifying this pass required
re-running `npm run db:load --force` locally (the fixed pipeline needed
re-deriving `recipe_ingredients` from the cached Notion snapshot to
observe on real data) — this wiped a stray manually-entered local test
recipe ("Dashi") and, because `transform.ts`'s wipe list doesn't cascade
into `meal_plan_entries`/`grocery_items`/`grocery_item_sources`, also
required manually clearing those tables first to avoid a FOREIGN KEY
failure. Both were purely local dev D1 state (`workers/api/.wrangler`),
never remote — but if a future session hits the same FK error re-running
`db:load` locally after accumulating plan/grocery test data, that's why,
and `transform.ts`'s wipe list is the honest place to fix it if it
becomes a recurring friction (not done here — out of scope for this
pass).

## Phase 5 — Harden (2026-08-14)

Plan confirmed with Sebastian before writing code, per the working
agreement (`C:\Users\smoro\.claude\plans\shimmering-coalescing-
mountain.md`). Scoped down from the full §10 checklist after a research
pass found most of it already covered by Phase 2B/the weak-network
follow-up/the design-critique passes — three concrete, still-open gaps
were confirmed in scope; install onboarding and the thumbnail pipeline
got no code changes this session (see "Explicitly out of scope" below).
3645 tests passing (up from 3644), both `tsc --noEmit` clean, live-
verified against real local D1/R2 data via `wrangler dev` + the Browser
pane.

### 1. Error/empty-state consistency pass

`RecipeLibrary.tsx` already had the right pattern (a "Reload" button on
its load-error state, wired to its own `loadRecipes`) — `Home`, `Plan`,
`Pantry`, `Grocery`, `Settings`, and `Pick` did not; each rendered its
top-level load failure as bare text ("Check your connection and
reload.") with no button at all, a real dead end against §7.1 principle
5 on exactly the P0 screen (Grocery) the offline effort exists to
protect. Fixed by replicating RecipeLibrary's pattern on all six —
each already had (or, for Pick, gained) a named `load`/`loadOptions`
callback in scope to wire the button to. Two of the six (`Pantry.tsx`,
`Settings.tsx`) had a related latent bug worth flagging: `load()` never
reset `error`/`offline` state on a fresh attempt, so a successful retry
after a failure would have kept rendering the old error screen forever —
fixed alongside the button (`setError(false)`/`setOffline(false)` at the
top of `load()`), same as `RecipeLibrary.tsx` already did.

`RecipeDetail.tsx` got the same Reload-button treatment on its `'other'`
error branch, plus a real fix: its loading state had regressed to a
plain `<p>Loading…</p>`, the exact "reads as broken on a slow
connection" anti-pattern Phase 2B's Addendum 2 fixed everywhere else via
`Skeleton.tsx` — replaced with a skeleton in the same shape as
Plan/Grocery/RecipeLibrary's. Live-verified: patched `fetch` with an
artificial 15s delay on the recipe-detail endpoint, navigated, and
confirmed `aria-busy="true"`/`aria-label="Loading recipe"` plus real
`animate-pulse` skeleton blocks render mid-flight, not just in code
review.

`RecipeCard.tsx` and `RecipeDetail.tsx`'s hero `<img>` had no `onError`
fallback — a failed/slow image load on a weak connection showed a
broken-image icon instead of the existing `RecipePlaceholderArt`. Both
now flip to the placeholder on error. **Could not be verified live**:
local dev D1's `images` table is currently empty (images:upload hasn't
been re-run locally since the last `db:load --force`, a pre-existing gap
flagged in this file's previous entry) — every local recipe already
renders the placeholder unconditionally, so there was no real photo to
force-fail against. Verified via `tsc`, the existing test suite, and
code review only; same disclosed-limitation category as this project's
prior safe-area/wake-lock findings.

Grocery's empty-list message ("Nothing on the list yet — plan some
meals, then rebuild.") had the "rebuild" half covered by a real button
directly above it, but "plan some meals" had no link — and critically,
tapping Rebuild does nothing useful if nothing's planned yet. Added a
real `<Link to="/plan">`, same pattern as `Home.tsx`'s existing empty-
plan link.

Live-verified end to end (not just unit tests): forced a real load
failure on `Settings` via a fetch patch that rejects exactly once,
confirmed the error message + Reload button render, clicked Reload,
confirmed it recovers to real settings data. `Plan.test.tsx`/
`Grocery.test.tsx` gained matching coverage (mock a rejected fetch once,
resolved the next time, click Reload, assert recovery); `Grocery.test.tsx`
also gained a link-target assertion for the new empty-state Plan link.
Home/Pantry/Pick/RecipeDetail have no dedicated test files at all
(true before this session too — only Grocery/Plan/AddRecipe/App/router
have colocated tests among the touched pages) — relied on the Settings
live-verification pass as the representative case for the identical
mechanical pattern, plus `tsc`/the full suite staying green.

### 2. `/api/recipes` ETag/304

Picked up an explicitly deferred item from the last follow-up session
("`/api/recipes`'s payload size was never actually measured, and an
ETag/304 path... was cut from scope"). Measured this session: ~19KB
gzipped for the raw D1 rows of all 232 recipes (before JSON key-name
overhead and real `hero_image_key` strings, so real-world is a bit
higher, comfortably under the file's old unmeasured "~40KB" guess) —
the payload itself isn't bloated, the actual problem was zero
conditional-request support, so every visit re-sent the whole body even
when nothing changed.

`listRecipes` (`workers/api/src/routes/recipes.ts`) now hashes the
*serialized response body* (SHA-1, `crypto.subtle.digest`) into an
`ETag`, and returns a bodyless `304` when the client's `If-None-Match`
matches — deliberately not a proxy signal off `recipes.updated_at`
(a real trigger-maintained column, `trg_recipes_updated_at`): tracing
`recipe.set_hero_image` (ops.ts) showed a hero-photo swap between two
already-uploaded photos only touches the `images` table (no `updated_at`
column of its own), which a table-timestamp-based hash would have
silently missed, serving a stale 304 that hides a real photo change.
Hashing the actual body sidesteps needing to enumerate every table the
summary depends on. `fetchRecipes` (`src/lib/api.ts`) caches the last
ETag + parsed body in a module-level variable (not IndexedDB — losing it
on reload just costs one full fetch, never staleness) and sends
`If-None-Match` on repeat calls. Live-verified via `read_network_requests`
against real local data: a second in-session fetch of `/api/recipes`
came back `304 Not Modified`.

### 3. Route-level code splitting

`npm run build` showed one 365KB/105KB-gzip JS bundle for the whole app
— confirmed, not assumed. `src/App.tsx` now lazy-loads every page except
`Home` (the default landing route, kept eager) via `React.lazy`, wrapped
in one `<Suspense fallback={null}>` nested inside the existing route-
keyed `ErrorBoundary` (so a chunk-load failure is caught the same way
any other render error already is). Rebuilt: main bundle dropped to
270KB/85KB gzip, with each screen split into its own small chunk
(Settings 2.3KB gzip, Plan 2.6KB, Pantry 2.2KB, AddRecipe 3.0KB, Pick
3.8KB, RecipeLibrary 4.0KB, Grocery 4.1KB, RecipeDetail 6.4KB).
`vite-plugin-pwa`'s `injectManifest` precache picked up every new chunk
automatically (18 entries/416KB vs. the old 8 entries/410KB — no config
change needed). Live-verified: navigated to Settings, Pantry, Recipes,
and a recipe detail page against the real local library and confirmed
each lazy chunk loads and renders correctly.

Also fixed in passing: a harmless-but-noisy Tailwind/lightningcss build
warning (`Unexpected token Delim('.')` on a bogus `.top-[env(...)]`
rule) traced to an abbreviated `top-[env(...)]` example inside a
`RecipeLibrary.tsx` comment — Tailwind's content scanner is regex-based
and doesn't know it's inside a comment, so it tried to generate CSS for
the literal ellipsis. Reworded to spell out the real class name instead
of abbreviating it; confirmed the real `top-[env(safe-area-inset-top)]`
class still compiles correctly (it already did — this was pure log
noise, never a real missing style) and the warning is gone from a clean
build.

### Verification method note

Live verification used the same local-dev auth-bypass pattern as the
prior design-critique sessions (see the `design-critique-auth-bypass-
workflow` memory) — a narrow `IMPECCABLE_DEV_BYPASS` short-circuit added
to `requireSession` and the `GET /api/session` handler, set via an
appended (never read) `.dev.vars` line, `wrangler dev` restarted to pick
it up. Fully reverted before this session ended: both code short-
circuits removed, the `.dev.vars` line stripped via `sed` (never
`cat`/`Read`), `Env.IMPECCABLE_DEV_BYPASS` type removed, server
restarted, and the revert verified with real requests
(`credentials: 'omit'` fetches to `/api/recipes` and `/api/session`
both came back unauthenticated after the restart settled — an initial
check immediately after restart showed a stale `200`, worth remembering
if a future session hits the same thing: give `wrangler dev` a moment
after a restart before trusting an immediate post-revert check).

### Explicitly out of scope this session (confirmed with Sebastian)

- **Install onboarding** — reviewed, not touched. `InstallBanner.tsx`
  already covers persistent-not-blocking prompting, a real Android
  install button, iOS instructions, and browser-tab-mode detection; R10's
  mitigation is in place from Phase 2B.
- **Thumbnail pipeline** — reviewed, not touched. Code-complete
  (`scripts/images.ts`, `photo.ts`, right-sized `srcSet`s, immutable R2
  cache headers). The remaining gap — 147 of 233 recipes still show
  placeholder art (remote-checked this session: `86/233` have a real
  image) — is photo curation, not code; already the intended state per
  PRD R2, and already unblocked by Phase 4's in-app camera capture.

### What the next session needs to know

- Local dev D1's `images` table is still empty (unchanged from the note
  in this file's previous entry) — re-run `npm run images:upload`
  locally before any future session needs to verify anything
  image-related live, including the broken-image fallback this session
  couldn't prove against real data.
- Not deployed this session — everything above is verified locally
  (`wrangler dev` + real local D1/R2 data) and via the full test suite,
  but `npm run deploy` wasn't run. Confirm with Sebastian before
  deploying.
- The ETag work only covers `/api/recipes` — `/api/recipes/:slug` (the
  detail endpoint) has no conditional-request support yet; not flagged
  as broken, just not extended there this session.

---

## Phase 6 — field-report fix pass (2026-08-17)

Eleven issues reported by Sebastian from real daily use of the deployed
app, fixed in one pass. This entry is the record of what changed and,
more importantly, the four decisions that were his rather than derived.

### The four decisions that were the user's call, not the code's

Four of the eleven were ambiguous enough that the answer changes the
work. They were put to him directly and the answers below are his, not
defaults — do not "correct" them back:

1. **Recipe delete is a HARD delete**, chosen over an archive-with-undo
   design. This knowingly overrides CLAUDE.md's "every destructive action
   is undoable" convention. He was told that plainly and chose it anyway.
   Recorded again in the `recipe.delete` handler's docblock.
2. **The cuisine cap applies to dinners only, but always** — regardless
   of how many cuisine chips are selected, or none at all.
3. **Checked grocery items collapse into one drawer named "My Cart"** —
   he explicitly rejected "Got it" as the label.
4. **Photo-less recipes get better placeholder art plus a compact list
   view**, not auto-fetched images. Auto-fetching `og:image` from source
   URLs was offered and not chosen.

### What shipped

- **Home order (§6.1)** — "Pick this week's meals" and the per-slot meal
  sections moved above the Freezer & fridge box. His words: the week's
  meals must be referenceable without scrolling. Pure JSX reordering, no
  behavior change.
- **Tab bar (§7.2)** — reordered to Recipes · Pantry · Home · Plan ·
  Grocery, putting Home centre for thumb reach. Only the array order
  changed; the active-route derivation (detail to library, pick to home,
  settings to pantry) is untouched.
- **Pick's Keep/Swap bug — a real state bug, not a preference.**
  `Pick.tsx` used ONE `locked` array for two jobs that had silently
  diverged: the user's explicit Keep choices, and the transient set of
  recipe ids pinned on the server call so a reroll only moves one card.
  `reroll()` set `locked` to *every other card on screen* — correct as a
  server pin, catastrophic as UI state, because every card then rendered
  as "Kept" and the server echoed `locked: true` back so it stuck. Now
  split: `kept` is written only by `toggleKeep`, the pin list is passed
  call-time-only, and each card's Kept state derives from `kept`, never
  from the server's `card.locked`. **Do not re-collapse these two.** That
  is exactly the trap that produced the bug; the comment above `reroll`
  says so.
- **Cuisine cap + ingredient crossover (§6.4)** —
  `MAX_DINNERS_PER_CUISINE = 3`. Reported symptom: selecting one cuisine
  returned NINE Greek dinners, because `WEIGHTS.cuisineMatch = 3` is the
  largest weight so every Greek recipe outranked everything else.
  `cuisine: null` candidates are exempt (unknown is not a cuisine).
  Locked cards count toward the tally but are never dropped. Alongside
  it, a new greedy ingredient-crossover bonus (0.5 per shared ingredient,
  capped at 2, deliberately below `cuisineMatch`'s 3) prefers later picks
  that share ingredients with what is already selected, to keep the
  grocery trip shorter. Both live in `shortlist.ts` as composition
  constraints, not in `score.ts` as weights — the same precedent that
  file's header already sets for effort mix.
  - **Known and accepted:** the cap applies to every cuisine, so a
    request for N dinners is mathematically unsatisfiable at 3-each
    unless the eligible pool has enough distinct cuisines. It relaxes the
    cap as a last resort rather than emitting a shortfall. Rare against
    the real 232-recipe library; not rare against a thin synthetic pool,
    which is what two shortlist tests had to be rewritten to stop
    tripping.
  - The crossover weight is **untuned** — there is no usage history for
    this app yet (see the `no-usage-history-yet` memory). Expect to
    revisit it after real use.
- **Back button on Recipe Detail** — opening a recipe from the Pick flow
  was a dead end. Added a floating 44px back control over the hero,
  `lg:hidden` (the two-pane layout already shows the library beside it).
  Backed by a new `canGoBack()` in `router.tsx`: a module-level nav-depth
  counter, because `document.referrer` and `history.length` are both
  unreliable in an installed PWA. The counter needs a suppress flag —
  `navigate()` dispatches its own synthetic `popstate`, which would
  otherwise net every navigation to zero.
- **Hard delete (`recipe.delete`)** — test/draft recipes had accumulated
  with no front-end way to remove them. One atomic batch through the
  ordinary op log, clearing `recipe_ingredients`, `recipe_steps`,
  `recipe_components` (BOTH directions), `component_stock`, `images`,
  `meal_plan_entries`, `grocery_item_sources`, `breakfast_rotation`,
  `breakfast_suggestions`, and re-parenting children to NULL *before* the
  recipe row goes (a clone must not vanish with its parent).
  - **Two honest residuals, both stated in the UI rather than hidden:**
    R2 image objects are orphaned (the op log has no R2 binding — only
    the `images` rows go), and because `grocery_items` has no recipe
    column (migration 0003), anything the recipe already put on the
    current grocery list stays there until the next "Rebuild from plan".
    The confirm panel says so.
- **Recipes page** — three fixes. (a) The sticky header's background now
  covers the safe-area band via a `::before` pseudo-element; previously
  the header stuck at the safe-area boundary and left an unpainted strip
  above it that scrolled content showed through, so recipe titles
  rendered under the Dynamic Island. (b) Placeholder art now takes a
  deterministic per-recipe tint (djb2 hash of the title selecting one of
  five palette-derived variants, all at least 5.16:1 contrast). This
  REVERSES that component's original documented argument against
  per-recipe color; the old reasoning is preserved in the docblock
  alongside the override. (c) A grid/list view toggle, persisted in
  `sessionStorage` beside the existing filter/sort keys.
- **Pantry controls** — the three text pills ("Have it"/"Running low"/
  "Out") were eating so much row width that ingredient names truncated to
  3-4 characters ("Almo…", "Pine…"), which is a functional failure in a
  389-ingredient library where near-duplicates are told apart *by* the
  truncated part. Replaced with a filled/half/empty fullness control plus
  one column-header row per category. The 44px touch targets did NOT
  shrink — the button is still 44x44, only the visible glyph got smaller.
  Selected state uses ring + size + weight, never color alone.
- **"My Cart" drawer** — resolved grocery items now leave their aisle
  entirely for one collapsed drawer at the bottom, reproducing the Notion
  sort he actually relied on in-store. Empty aisles/stores stop
  rendering. Resolved staples join the same drawer. Store filter chips
  deliberately stay computed from unfiltered items so the chip row does
  not jitter mid-trip. Clustering (`clusterByName`) survives in both
  places — that was a previously-fixed real bug and has a regression test
  now.
- **iOS keyboard covering sheet search fields** — new
  `src/lib/useVisualViewport.ts`. iOS Safari's keyboard shrinks only the
  *visual* viewport; the layout viewport that `fixed` positioning
  measures against never changes, so a bottom-anchored sheet sits under
  the keyboard. Applied to `RecipePickerSheet` (the reported case,
  reached from Plan's "+ Dinner"), `QuickAdd`, and `SubstitutePicker`.
  Falls back to `window.innerHeight` where `visualViewport` is absent —
  notably jsdom, which every component test runs in.

### Verification — read this before trusting the above

Full suite green — but **the count reported at the time (3693 tests across
227 files) was wrong, inflated roughly 4.5x**, and the corrected figure is
**811 tests across 51 files**. Cause, found during the Phase 7 pass: four
detached-HEAD git worktrees under `.claude/worktrees/` left over from
earlier agent sessions. They are gitignored so they never reach a commit,
but `vite.config.ts` had no vitest `exclude` for them, so the runner was
collecting a stale second copy of many test files from old commits. Those
copies passed against their own old code, which is what made the inflated
number look unremarkable. Everything really did pass both before and after
— no Phase 6 conclusion changes — but the number overstated coverage, and
it is also baked into commit `883db60`'s message, which cannot now be
corrected. Fixed in Phase 7 by adding an explicit vitest `exclude`. Plus a clean
`npm run build` and no new lint warnings. Every fix got new colocated
test coverage, including a direct assertion of the reported Keep/Swap
symptom and the nine-Greek-dinners symptom.

**No live browser verification happened this session, unlike the previous
several.** The local-dev auth bypass documented in the
`design-critique-auth-bypass-workflow` memory was attempted and blocked
by the permission classifier — first the `.dev.vars` write, then
`npm run build` while the bypass code was in the tree. The bypass was
fully reverted rather than routed around (`index.ts`, `types.ts` and
`launch.json` all verified back to a zero diff, no `IMPECCABLE`
references anywhere, `.dev.vars` never written), and `npm run build`
succeeded again immediately afterward — which is itself the confirmation
that the block was specifically about the bypass code.

So: **these eleven fixes are test-verified, not eye-verified.** Two of
them structurally cannot be verified anywhere but real hardware anyway —
the safe-area header fix (the inset is 0 in a desktop browser) and the
iOS keyboard fix (needs a real iOS software keyboard). Both need a pass
on Sebastian's phone.

### What the next session needs to know

- **Highest-value next action: a real-device pass on the deployed
  build**, specifically the Recipes header under the Dynamic Island, the
  Plan tab's "+ Dinner" search field with the keyboard up, and the Pantry
  rows at real width. Those three are the ones tests cannot speak to.
- The crossover-ingredient weight and the 3-per-cuisine cap are both
  first-guess numbers. A week of real picking is the only thing that can
  tune them.
- `recipe.delete` orphans R2 objects. If photo storage ever matters, a
  reaping pass over R2 keys with no matching `images` row is the fix; it
  needs an R2 binding the op log deliberately does not have.
- `ops.test.ts` introduces a purpose-built in-memory D1 fake that
  actually executes the statement shapes `recipe.delete` emits (dispatch
  by SQL prefix), rather than the record-only fake used elsewhere. It is
  narrow by design — it will need extending if that handler's SQL text
  changes shape.
- Pre-existing lint warnings left alone: the unused `Station` type in
  `create-recipe.ts`, the unused `seed` param in `score.ts`, and the
  `only-export-components` warnings on `router.tsx`/`CookMode.tsx`
  (`canGoBack` adds a fourth of the same kind to `router.tsx` — an
  existing architectural tradeoff in that file, not a new problem).

---

## Phase 7 — second field-report pass, quick wins (2026-08-17)

Six of seven issues from Sebastian's review of the Phase 6 patch. The
seventh (in-app ingredient cleanup) is deliberately held for its own pass —
see "Held for Phase 8" below. He chose that split when asked.

### What shipped

- **Recipes header controls (item 1)** — the grid/list toggle added in
  Phase 6 squeezed the search field to near-nothing. Sort and Filters are
  now 44px icon-only buttons (two-arrow sort glyph, funnel glyph), search
  takes the remaining width. The sort control is still a **real native
  `<select>`**, absolutely positioned at `opacity-0` over the icon, so iOS
  keeps its OS picker and keyboard/screen-reader behaviour for free. Losing
  the visible sort value cost something real, so it is bought back two
  ways: the `aria-label` carries the current value ("Sort: Recently added"),
  and an accent dot marks any non-default sort — otherwise "why is my
  library in a weird order" becomes unanswerable.
- **Pick session survives navigation (item 2)** — `Pick` is a lazy route
  component, so navigating away unmounted it and every `useState` reset;
  tapping a recipe to look at it and coming back wiped an in-progress
  shortlist. Now persisted to `sessionStorage` under one versioned key
  (`cooking-app:pick-session:v1`), cleared on `accept()` (those meals are
  in the plan; restoring the shortlist would invite double-adding) and on
  Start over / Surprise me. `busy`/`error`/`offline` are deliberately NOT
  persisted — a restored session must never come back stuck on "Thinking…".
  - **A real race was found and fixed while testing this:** clearing the
    key inside the Start-over handler raced the persist effect. React
    batches the handler's other `setState` calls into the same commit, the
    effect reruns on that commit, and it rewrites storage with the still-
    stale `result` — silently undoing the clear. Fixed with a
    skip-next-write ref, documented inline. Worth knowing before anyone
    "simplifies" that ref away.
- **Multi-add from Plan's "+ Dinner" (item 3)** — rows in
  `RecipePickerSheet` are now `role="checkbox"` and adding no longer closes
  the sheet, so several meals can be added in one visit. The dismiss button
  becomes "Done (N added)".
  - **Known limitation, deliberate:** checking is **one-way**. `submitOp`
    returns `Promise<boolean>` meaning "queued", not "server confirmed",
    and never returns the created `meal_plan_entries` id — so there is no
    id it could safely hand to `plan.remove_entry`. Un-checking was built
    as a no-op with the row reading "Added" rather than guessing an id and
    risking deleting an unrelated plan entry. Removing a mistaken add is
    still one tap from the Plan screen. Making this reversible means
    teaching the op layer to return created ids; that is a real change to
    the offline-queue contract, not a tweak.
- **Plan card density (item 4)** — the redundant day chip is gone from
  both the unassigned pool AND the seven per-day columns (a card under the
  "Tue" heading was printing "Tue" again). Driven by a `showDayChip` prop
  defaulting to `true`, so **Home is unchanged** — Home has no unassigned
  pool and groups by slot, so "Unassigned" there is genuinely informative.
  The drag handle went from 44x44 to 28px wide with full height kept, and
  its glyph from `neutral-300` (~1.6:1 — effectively invisible, which is
  why nobody noticed it was decorative-weight) to `neutral-500` (~3.7:1,
  clearing WCAG 1.4.11's 3:1 floor for a graphical control).
- **Collapsible stores + By Store / By Section (items 5 and 7)** — store
  sections collapse, with the needed count on the collapsed header so a
  collapsed store is not opaque, persisted in `sessionStorage`. A new
  `groupByAisle` in `grocery-groups.ts` powers a By Section view that
  ignores store boundaries entirely (his reason: buying a Food Lion item at
  Aldi because he is already there), with each row keeping a quiet "usually
  Food Lion" caption. Collapsing works in both views.
  - The collapse buttons carry explicit `aria-label`s ("Collapse Food
    Lion") because the "Shopping today" filter chips render the same store
    name as their own button text — without distinct accessible names,
    neither a screen reader nor a test can tell "filter to Food Lion" from
    "collapse Food Lion".
  - Same-name items from different stores **do** cluster together in
    Section view: store was never part of `clusterByName`'s identity, only
    a grouping key that Section view demotes to a caption.

### A reporting error corrected this pass — read this

**The test counts reported during Phase 6 were inflated roughly 4.5x.**
Four detached-HEAD git worktrees under `.claude/worktrees/`, left from
earlier agent sessions, were being collected by vitest: they are gitignored
(so they never reach a commit) but `vite.config.ts` carried no vitest
`exclude`, and the runner counted a stale second copy of many test files
from old commits. Those copies pass against their own old code, which is
exactly why an inflated total looked unremarkable rather than suspicious.

- Reported at the time: 3693 tests / 227 files. **Actual: 811 / 51.**
- Nothing about Phase 6's conclusions changes — every test genuinely
  passed, before and after. What was wrong was the *stated coverage*.
- The wrong figure is baked into commit `883db60`'s message and cannot be
  corrected there; the Phase 6 entry above now carries the correction.
- Fixed properly: `vite.config.ts` now sets an explicit vitest `exclude`
  covering `**/.claude/worktrees/**`, so the suite only ever describes the
  working tree.
- **The worktrees themselves were left in place, not deleted.** They are
  not this session's to remove — one carries its own branch
  (`claude/stoic-nobel-f5cec4`) and may hold unfinished work. If they are
  genuinely dead, `git worktree remove` is the cleanup, and it should be a
  deliberate decision rather than a side effect of a test-config fix.

### Verification

**811 tests across 51 files, all passing**, clean `npm run build`, no new
lint warnings. Every change carries new colocated coverage.

**Still no live browser verification, and this is now a standing
constraint rather than a one-off.** The local-dev auth bypass that previous
sessions used is blocked by the permission classifier (see the Phase 6
entry, and the superseded `design-critique-auth-bypass-workflow` memory).
Do not keep re-attempting it. Anything genuinely visual or device-specific
has to go to Sebastian for a real-device pass; say so plainly rather than
implying it was seen.

### Held for Phase 8 — in-app ingredient cleanup (his item 6)

Scoped and agreed but NOT built this pass. The investigation that shaped
it is the important part:

**"Chinese Chives or scallions" is not a bad ingredient record — it is not
an ingredient at all.** Queried against the live remote D1: there are
**261 `recipe_ingredients` rows with `ingredient_id IS NULL`, across 151
distinct `display_text` values** — raw importer text like `warm water`,
`Thinly sliced scallions`, `cornstarch mixed with 1 tablespoon water`,
`Reserved water`. They flow to the grocery list as name-only lines with no
store and no aisle, which is also the real answer to his "any remaining
useful items are unsorted": an unmatched line has nothing to sort *by*.
(For contrast, `Chives` id 21 and `Green Onion` id 343 are both real,
separate ingredient rows — that one is a genuine merge.)

So the agreed build has two distinct jobs, not one:

1. **Link unmatched text to an existing ingredient** (151 items) — the
   bulk of the pain. Reuse `import/match.ts`'s fuzzy matcher to *suggest* a
   target; nothing auto-applies (his choice).
2. **Merge one real ingredient record into another**, repointing every
   reference and preserving recipe amounts.

Decided with him: a dedicated cleanup screen off Settings queuing all 151,
**plus** merge/store/aisle editing inline in the existing ingredient popup;
suggested-match-with-confirm rather than auto-apply; and a never-buy flag
covering both real ingredients and unmatched text lines, which also hides
those ingredients from the Pantry screen.

**Three hazards to handle carefully when building it:**

- **Allergen safety is a D6 hard-rule concern.** If a source ingredient
  carries allergens the target lacks, a naive merge silently drops that
  fact and could defeat "no peanuts, ever". The merge must union
  `contains_allergens` and repoint `household_rules` onto the target.
- **`pantry_state.ingredient_id` is a PRIMARY KEY**, so merging two
  ingredients that both have pantry rows is a genuine conflict, not a
  simple UPDATE. Decide which row wins and drop the other.
- `ingredients.substitutes` is a JSON array of ingredient ids — merging
  has to rewrite those arrays and dedupe, and the merged-away name is worth
  adding to the target's `aliases` so future imports match it.

The never-buy flag needs **migration 0008 plus `npm run db:migrate:remote`
at deploy time** — the first schema change since 0007, and easy to forget
because no other recent work has needed one.

---

## Phase 8 — in-app ingredient cleanup (2026-08-17)

Phase 7's held-over item 6, built as its own pass. Four agents on disjoint
file sets, then an integration pass. **891 tests across 55 files, all
passing** (was 811/51), clean `npm run build`, clean workers typecheck, no
new lint warnings.

### What shipped

- **Migration 0008** — `ingredients.never_purchase`, `ingredients.updated_at`
  (epoch-backfilled), and a new `ingredient_text_rules` table. No triggers,
  no table rebuilds, so plain `db:migrate:remote` applies it.
- **A cleanup queue at `/cleanup`**, reached from Settings, which carries the
  outstanding count. One unpaginated request, batched to 20 client-side.
- **Linking unmatched text** to a real ingredient, with a suggestion from
  `import/match.ts` and nothing auto-applied.
- **Merging two real ingredient records**, repointing all eight referencing
  tables, then hard-deleting the source (D-27).
- **A never-buy flag** for both real ingredients and unmatched text, which
  drops them from grocery generation and hides them from Pantry.
- **Editing in the §6.9 ingredient popup** — default store, aisle, never-buy,
  and merge — behind an "Edit" toggle, so the read-only shopping-time view is
  unchanged.

### The four things worth knowing before touching this again

**1. `never_purchase` is NOT a dietary rule, and the boundary is tested both
ways.** "I don't buy this" and "this can never be recommended" are different
household facts; the second is D6, with real safety consequences. Collapsing
them would mean flagging an ingredient you merely stopped buying silently
made every recipe containing it unrecommendable. `ops.test.ts` asserts
`ingredient.set_never_purchase` leaves `household_rules` byte-for-byte
unchanged, and `merge.test.ts` asserts `matchesRule`/`isNeverRecommend` do
not fire from the flag. Nothing in this phase reads `pick/constraints.ts`.

**2. The merge is deliberately exempt from last-write-wins (D-28).** This was
a real bug found in review, not a style choice. Every other mutating write in
this codebase ends `AND updated_at <= ?clientTs` and the merge builder
originally did too — but its final `DELETE FROM ingredients` cannot be
guarded that way, so guarding only the companion writes made the merge
*partial*: a merge queued offline and delivered after an ordinary store edit
from the ingredient popup silently skipped the allergen union **while still
deleting the source**, which is exactly the D6 "no peanuts, ever" hole
HAZARD 1 exists to close. There is a named regression test
("a stale merge must never half-apply"). Do not restore the guard for
consistency's sake — read `merge.ts`'s "Why none of these writes carries the
usual LWW guard" section first.

**3. Linking keeps `display_text`, and that is load-bearing.** A
`recipe_ingredients` row may carry BOTH an `ingredient_id` and a
`display_text` — `create-recipe.ts`'s `resolveDisplayText` writes the name as
display text even on linked lines, so a typo'd name degrades instead of
tripping the table's CHECK and losing a whole imported recipe. Two
consequences: linking is reversible for free (just null the id back), and an
unlink keyed purely on normalized text would wrongly sever links that were
never part of this cleanup. That is why `ingredient_text_rules.linked_row_ids`
records the exact repointed row ids. There is a test for precisely this trap.

**4. Every text decision is keyed by `normalizeForMatch`**, the importer's
normalizer — NOT `grocery/aggregate.ts`'s `normalizeDisplayName`, which only
trims and lowercases and exists for a different job. Sharing the importer's
normalizer is what lets a link here also write an `aliases` entry that
teaches `import/match.ts` to match the same text on a future web import.
`match.ts`'s own docblock notes `aliases` has been `[]` for all 389 rows
since Phase 0, so the alias tier has never fired against the real library;
this phase is the first thing that populates it.

### Deliberately not built

- **No merge undo.** Sebastian was asked directly, with the snapshot-ledger
  alternative costed, and chose the smaller build (D-27).
- **No "link all 34 suggested" bulk button.** His decision was
  suggested-match-with-confirm; one confirm covering 34 writes would defeat
  that as much as auto-applying would.
- **No pagination on `/api/cleanup/unmatched`.** ~151 groups is the same scale
  as the 232-recipe library this codebase already fetches whole; paginating
  costs round trips against §8.4a and offset-pages silently skip items as
  earlier ones resolve.
- **No cross-screen invalidation.** A screen that opened the ingredient popup
  (Grocery, Recipe Detail) does not auto-refresh after an edit or merge, so a
  name can read stale until the next load. Real, minor, and a genuine
  architectural addition to fix — `submitOp` only ever promises "queued"
  anyway. Noting it rather than pretending it doesn't happen.

### Verification — read this before believing anything visual

**Tests only. Nothing here was seen in a browser.** The dev auth bypass is
blocked by the permission classifier and was not attempted (Phase 7 already
made that a standing constraint, not a one-off). The cleanup queue at real
phone width, the two-section split, "Show 20 more", and the popup's new edit
mode — including its bottom-sheet keyboard behaviour, which is why it now
uses `useVisualViewport` — have never been looked at. **A real-device pass is
the highest-value next action.**

### What the next session needs to know

- **The 151 groups have not actually been cleaned up.** This phase shipped
  the tool, not the outcome. The queue is a manual, one-decision-at-a-time
  surface by design, so working through it is Sebastian's, and the grocery
  list only improves as he does — followed by a **grocery rebuild**, since
  cleanup changes take effect on the next rebuild, not retroactively.
- The `aliases` field starts filling up from here. If future imports start
  matching things they shouldn't, a bad alias learned from a link is the
  first place to look.
- A merge can leave two grocery rows for one ingredient in the same list
  until the next rebuild collapses them. Not a constraint violation
  (`grocery_items` has no UNIQUE on `(list_id, ingredient_id)`, by design)
  and `Grocery.tsx`'s same-name clustering covers the interim.
- `plans.test.ts` asserts the ingredient-detail response shape exactly — that
  is the guard keeping `sourcing_type`/`manual_override` from leaking to a
  grocery-reachable surface. Adding a field to that endpoint means updating
  that assertion on purpose, which is the point.

## Blend redesign — the whole app relaid out (2026-08-18)

Implemented the **Blend** design direction. This is a full visual and
structural pass over all six primary screens, not a paint job — read "what
was deliberately removed" before assuming anything below is an oversight.

### The one product decision, made by the user

Blend's thesis is **"a pool of meals, not a calendar."** Its Plan screen has
no days on it at all. The app had a seven-day drag-and-drop week grid
(PRD §6.7 F7), day chips, and a "Tonight" callout on Home.

Offered three options — keep the grid and restyle it, put it behind a
toggle, or drop it entirely — Sebastian chose **drop it entirely**. So:

- The `DndContext` / `useDroppable` week grid is gone from `Plan.tsx`.
- Day chips are gone. The "Move to day…" menu is gone.
- Home's "Tonight" callout is gone (it depended on a meal being dated today).
- `AddToPlanSheet`'s optional day picker is gone; it now asks one question.
- **`plan.move_entry` still exists server-side and still works. Nothing in
  the client calls it.** Not removed — the op is harmless, and the column
  holds real historical data.
- `assigned_date` stays in the schema and in the `PlanEntry` payload. Undo
  still round-trips whatever value a pre-redesign entry carries.
- **`@dnd-kit/core` is now an unused dependency.** Deliberately left in
  `package.json` — removing a dependency is the user's call, not a side
  effect of a design change.

PRD §6.7 F7 is retired by this decision, and §6.1's "Tonight callout" with
it. §6.1's *other* claim — "a *list*, not a calendar… the whole pool is
visible at once so a meal can be cooked out of order without re-planning" —
is what the app now actually is.

### Design system (`src/index.css`)

The warm-neutral/cream ground and the single sage accent are gone. Blend's
ground is cool grey (`#f3f2f2`), surfaces are pure white at 22–30px radii,
and two accents do distinct jobs: **terracotta = act on this**, **sage =
this is settled**. Type is Caprasimo (display) over Figtree (body).

**Three colors deliberately depart from the canvas, and it matters.** The
canvas's literal hexes were measured rather than trusted, and three fail
WCAG AA for normal-size text:

| canvas value | measured | used for |
| --- | --- | --- |
| white on `#c67139` | 3.61:1 | button labels |
| white on `#7a8a5e` | 3.73:1 | button labels |
| `#7d7979` on ground | 3.85:1 | 11–12.5px metadata |

Each role therefore **splits in two**: the canvas hex is kept for non-text
fills (artwork tiles, progress bar, status dots, the big display numeral),
which only owe the 3:1 graphical floor and clear it; a one-step-deeper
sibling carries anything with body text on top — `accent-700 #a85a27`
(5.06:1), `sage-700 #67754b` (4.97:1), `neutral-600 #6f6b6b` (4.71:1 on
ground, 5.26:1 on white). At phone size these read as the same color. **Do
not "restore the canvas values"** — that reintroduces the failures.

**The neutral ramp inverted its meaning.** Old `neutral-400/500` were mid
greys; the new ones are near-white (`#d7d3d3`, `#c8c6c4`). Every unrestyled
screen was swept accordingly (`text-neutral-400 → -600`, `-500 → -700`,
`text-accent-600 → -800`, amber → terracotta). **If you add a screen, do
not reach for `text-neutral-400/500` for text — they are borders now.**

### Fonts and offline (§8.4 is P0, so this is not cosmetic)

Caprasimo + Figtree are **self-hosted** from `public/fonts/` — four woff2
files (latin + latin-ext per family), ~53KB total, taken unmodified from
Google's own CDN at the versioned filenames its CSS pointed at.

They shipped as a Google Fonts `<link>` for exactly one day, and the reason
that didn't survive is worth recording: a cross-origin font is the one
asset class the build's precache manifest structurally cannot see, so it
needed a bespoke fourth job in `src/sw.ts` (cache-first over the two Google
origins) — and even with that, the *first* launch on a new device still
fell back to system type, because the cache had nothing in it yet. §8.4
makes offline shopping P0; "correct from the second launch onward" is not
that. Self-hosted files land in `dist/`, get picked up by
`self.__WB_MANIFEST` (`vite.config.ts`'s `globPatterns` already listed
`woff2`), and are precached by the same machinery as every JS chunk. The
SW's font route is deleted; the precache went from 21 to 25 entries.

`index.html` preloads only the two **latin** subsets — both certain to be
needed on every screen, so they skip the CSS-parse round trip — with
`crossorigin`, which fonts require even same-origin (a mode mismatch
downloads the file twice; verified one request per file). `latin-ext` is
deliberately not preloaded: `unicode-range` means most loads never fetch
it. `font-display: swap` stays, for §8.4a.

Verified in the browser: both faces load and actually apply (Caprasimo
measures 228px against Georgia's 198px for the same string), one request
per file, and **zero requests to `googleapis`/`gstatic`**.

### Per-screen

**Home** leads with *this week's pool* (2-up artwork cards, cuisine
overprinted on the tile), then the pick bar, then grocery, then fridge &
freezer. Settings moved here (the gear in the header) from Pantry.

**Pool** (was Plan) groups by meal type. Rows carry a cooked toggle and a
remove. **The cooked toggle is not in the canvas and is not decoration** —
`plan.set_status` feeds `times_cooked`, which the recommender's staleness
signal scores against (`pick/score.ts`). Dropping the only control that
writes it would have quietly degraded guided pick weeks later, in a way
that would have been very hard to trace back to a redesign.

**Grocery** keeps every behaviour (statuses, skip reasons, store/aisle
projections, same-name clustering and its whole regression history, the
offline queue, shopper chips, store filter, the convergent rebuild and its
timeout copy). Two real changes: **`WhySheet.tsx` is deleted** — §6.5.1's
"why is this here" is now an inline expansion on the row, same information
plus the "About X" door into the §6.9 popup, reachable without leaving the
aisle you are standing in; and Bought/Skip became a 44px check circle at
the row's leading edge plus a × that still opens the three skip reasons.

**Pantry** keeps the ●◐○ tri-state and its per-category column header
intact (the Phase 6 fix). "Probably out" chips are now **tappable and add
straight to the grocery list** — they were display-only, which is a list of
problems with no way to act on it.

**Recipes** gets the tile treatment and a one-tap "Add to the pool" per
card. The slot is inferred from `meal_type` via the new `src/lib/slots.ts`
— extracted because `AddToPlanSheet`'s private version **only handled
Breakfast**, so a lunch dish added from the library would have landed under
"Dinners" with no way to move it.

**Pick** became a filterable board: six suggestions, reroll one or all, add
each to the pool as you decide. The old Keep/shortlist/accept model is gone.
The server contract is unchanged — reroll is still "another call with a new
seed and the rejected card in `exclude`", and the hard dietary filter still
runs before any scoring.

### One server change

`maxCookTime` was added to `PickInputs` / `EligibilityContext` and applied
in `pick/constraints.ts` alongside `avoid`, to back the board's TIME chips.
It is a **filter, not a weight** — which is why it lives there — but it is
**not a dietary rule**: it is dropped under surprise-me exactly like
`avoid`, while the hard rules are not. Two things tested both ways:

- **A null cook time is KEPT, never filtered out.** §9.3 left every recipe
  with one of `{25, 45, 90, 150, null}`; a null is missing data about a real
  recipe, not evidence that it is slow. Hiding those would shrink the
  library behind the user's back.
- **The ceiling never overrides a dietary rule.** A 10-minute peanut recipe
  is still refused, and `never_recommend` is still the reported reason.

Honest caveat, carried in the code: because cook times are §9.3's four
migrated buckets, "≤ 30 min" really means "the 25-minute bucket."

### Verification — this pass IS eye-verified

Phases 6, 7 and 8 each shipped test-verified but never eye-verified, because
the app is passcode-gated and the local-dev auth bypass is correctly blocked
by the permission classifier. **That gap is closed here**, via
`blend-preview.html` + `src/blend-preview.tsx`: a harness that mounts the
*real* `App` against a stubbed `window.fetch` with realistic data. It stubs
the network and nothing else — every component, route and style below it is
the real one, and no credentials are involved. It cannot reach the shipped
build (Vite's default input is `index.html` only — verified against `dist/`).

All six screens were rendered and walked at 375×812. What that found, and
what was then fixed:

- **Tap targets under 44px** on chips, "Add to the pool", "Clear N filters",
  the InstallBanner's controls, and the pick board's swap button. All now
  measure ≥44×44 on every screen. The swap button keeps the canvas's 36px
  *visible* circle inside a 44px *button box* — growing the visible chip
  would have eaten a third of a ~145px tile.
- **Raw ISO dates** ("keeps to 2026-09-02") on Home and Pantry, a
  pre-existing wart. Now `shortDateLabel()` in `lib/format.ts`, rendering
  "keeps to Sep 2", parsing calendar components rather than going through
  `new Date('YYYY-MM-DD')` (which prints the previous day in this
  household's timezone).
- **No horizontal overflow** on any screen; **no console errors**.
- End-to-end interactions confirmed working: grocery check-off moves the
  item into the cart drawer and advances the progress bar (23% → 31%), the
  inline "why it's here" panel shows the source recipe and its amount, and
  adding from Recipes / Pick / Pantry fires the right op and the right toast.

**Still not verified anywhere but real hardware**, and still Sebastian's pass
to run: safe-area header behaviour on a notched iPhone, the iOS
keyboard/visual-viewport sheets, and PWA install. Font latency is no longer
on that list — the fonts are same-origin and precached now.

### Tests

910 passing, 55 files. `Plan.test.tsx` and `Pick.test.tsx` were rewritten —
their old suites tested the day grid and the Keep-vs-pin bug respectively,
and neither concept exists any more. **The guarantee underneath the old Keep
bug is still pinned down**: a single-card reroll must pin every other card
and exclude only the rejected one. Note that class of bug is now
*structurally* impossible rather than merely fixed — Blend has no keep state
for a pin list to leak into.

### Next session

1. **A real-device pass.** Still the highest-value action, now for the list
   above rather than for the screens themselves.
2. ~~Self-host the two fonts.~~ Done 2026-08-19 — see the fonts section above.
3. The 151 unmatched ingredient groups from Phase 8 still need working
   through by hand, followed by a grocery rebuild. Unchanged by this pass.
4. `@dnd-kit/core` can be dropped from `package.json` whenever you want it
   gone.

## Blend draft 3 — corrected against the live canvas (2026-08-19)

**The previous entry was built from the wrong source.** It implemented
`Redesign C - Blend.dc.html` as it existed in
`docs/App interface redesign proposals.zip` — a local snapshot exported
2026-08-18 — rather than fetching the file from the Claude Design project
it came from. The project had moved on by several iterations. Sebastian
caught it.

**The lesson, stated plainly so it doesn't recur: the zip is a snapshot,
the project is the source.** Fetch `Redesign C - Blend.dc.html` through
`DesignSync get_file` at the start of any design work, even when a local
copy is sitting right there. The live file was 81.6KB against the zip's
64.5KB and differed inside the first 2KB.

### What draft 3 actually changed

**Typeface: Author replaces Caprasimo.** Not a cosmetic swap. Caprasimo is
a single-weight display face that only worked at heading sizes; Author
(Indian Type Foundry via Fontshare, free for commercial use) carries the
whole content layer — recipe titles in every list and card, grocery item
names, sheet titles, primary button labels — at 14–15px. Figtree keeps
everything that is genuinely interface. Only weights **600 and 700** ship,
because those are the only two the canvas uses (measured: 20 occurrences
of 600, 5 of 700, zero of 400/500). Self-hosted from `public/fonts/`
alongside Figtree; Caprasimo's files are deleted.

**Bottom navigation: four tabs around a raised centre + button.**
Home · Grocery · [+] · Recipes · Pantry.

- **The Pool/Plan tab is gone from the bar.** Five tabs plus a create
  control is more than a phone's bottom edge carries legibly, and the pool
  isn't somewhere you go — it's something you review after picking. It's
  reached from Home's "Manage" and from the pick flow. `plan`, `pick`,
  `settings` and `cleanup` all light Home.
- The + is a 58px terracotta FAB overlapping the bar's top edge, opening a
  **"New…" sheet** (`src/components/PlusMenu.tsx`) with four actions: add
  to the grocery list · mark something out of stock · new meal plan · add
  a recipe. Every create action in the app now lives behind it, from any
  screen. The sheet and the quick-add it opens live in `AppShell`, because
  they're reachable everywhere and can't belong to one screen.

**QuickAdd gained an `out` mode — the one genuinely new capability.**
Marking something out of stock used to mean opening Pantry, finding the
category, expanding it, and hunting among up to 76 ingredients, for the
most common pantry event there is. Now it's a search box that does BOTH
halves of what the user means: `pantry.set_status` → out_of_stock AND
`grocery.add_manual`. Two ops, one tap. The meta line on each row says so
("MARK OUT · ADD TO NEXT LIST") rather than leaving the double effect as a
surprise. Both ops are asserted in `QuickAdd.test.tsx` — a regression
dropping either half would look fine on screen and be wrong in the data.

**Home's pool section is now one white card with a bucket switch.**
Heading + "Manage", a three-way switch (Dinners / Other Meals / Batch
Prep), and a short LIST of rows capped at `HOME_POOL_LIMIT` (6). Two
earlier shapes were tried and dropped: per-slot collapsible sections
(week mostly invisible on open) and draft 2's 2-up artwork grid (six
dinners cost three rows of tiles and pushed grocery below the fold; the
artwork is decoration here, not identification). The big "Pick this week's
meals" button is gone — it's the third entry in the + menu.

**Recipes gained grouping and a live count.** Group chips (Cuisine / Meal
Type / Cook Time, tap the active one to ungroup) render collapsible
sections, first open by default. The old "232 dishes you two actually
cook" subtitle is replaced by a sage disc showing how many recipes
survived the current filters — it stated a constant while the number that
actually changes was nowhere on screen. Bucket ordering is per-mode: time
and meal type follow their natural sequence, cuisine sorts A–Z, and
"Other"/"Time unknown" always sort last as residue rather than categories.

**Pantry's "probably out" panel became a "Mark something out of stock"
search row.** The panel listed what the staleness heuristic had flagged and
offered no way to act on it; the search covers all 389 and does both halves
of the intent. Flagged ingredients still carry a "probably out" marker on
their own rows, so nothing is lost.

**Plan's two actions moved above the sections.** You arrive with one of two
intentions — add more, or make the list match — and both were buried under
a scroll of meals. The summary line went with them (each section states its
own count) and so did the per-slot "+ Dinner" chips, which the canvas
doesn't have; adding happens via Pick or the Recipes screen.

**Pick gained a list view.** Reroll-all moved out of the cramped header
onto its own row beside a grid/list toggle, pairing the two "change how
I'm looking at this" controls. The list view is for when you know the
dishes and want to scan six titles rather than study six tiles.

**Wording: "add to the pool" → "add to plan"** on the recipe cards and the
pick board, matching the canvas.

### Verification

Same `blend-preview.html` fetch-stub harness as the previous entry, walked
at 375×812 across all six screens. Confirmed: Author 600/700 both load and
apply (179/183px against Georgia's 228px on the same string), zero requests
to any font CDN, the + menu opens all four actions, the out-of-stock sheet
titles itself correctly, recipe grouping produces the right buckets in the
right order, Pick's list view renders six rows, **no tap target under 44px
on any screen**, no horizontal overflow, and no unhandled rejections.

One console-error trail turned out to be **the harness, not the app**:
`warmPlanRelatedCache` fetches `/api/recipes/{slug}` per planned entry and
writes the result into an IndexedDB store keyed on `slug`, so the stub's
catch-all `{}` produced a stream of `DataError`s. Fixed in the harness by
returning a real slug-bearing shape. Worth knowing if the harness is ever
extended: a stub that is *shaped* wrong fails loudly in a way that looks
like an app bug.

935 tests, 58 files. New: `Home.test.tsx` (bucketing rules including the
breakfast+lunch catch-all, and the cap), `TabBar.test.tsx` (four tabs, the

- not navigating, every non-tab route lighting a sensible tab, badge cap),
`QuickAdd.test.tsx` (both ops in out mode, neither in add mode).

## Blend fix pass — grocery source lines, Recipes chips, Pantry, zoom (2026-08-19)

Four things, all from the live canvas or a real-device report. The canvas
was fetched through `DesignSync get_file` at the start, per the previous
entry's lesson; `docs/App interface redesign proposals.zip` was not opened.

### 1. The grocery row's subhead is the MEAL, not the amount

Canvas draft 3's row builder:

```js
meta: (MEALS_BY_ITEM[i.id] || [i.from]).join(', ')
```

So a standalone row now reads `Broccolini, trimmed` over
`Sheet-Pan Gochujang Salmon with Broccolini`. Four things the canvas
either answered or didn't, and what was done about each:

**Where the quantity went.** The canvas doesn't say — it drops the amount
from the row and puts it nowhere. Its WHY IT'S HERE panel is one sentence
with no amounts at all; ours was already richer (each source recipe with
its own amount). The only thing genuinely homeless was the AGGREGATE, and
with it CLAUDE.md's non-negotiable that a line whose quantity failed to
parse is never dropped but says so honestly. `WhyPanel` therefore gained a
leading line: `2 lb`, or `2 lb in all` when more than one meal wants it, or
`Amount not specified`. **That line is not redundant with the row** and its
docblock says so — for a standalone row it is the amount's only home.

**Multiple sources.** The canvas joins every meal with `', '`, no
truncation. Its demo titles are hand-shortened ('Gochujang Salmon'); the
real library's are not ('Sheet-Pan Gochujang Salmon with Broccolini'), and
three of those is four wrapped lines in a ~250px row. Bounded at
`MEAL_NAMES_SHOWN = 2`, then `+N more`. Measured in the harness: the worst
real case is 56px / three lines. The full list is one tap away.

**Same-name clusters — the canvas has no clusters at all**, so this one is
ours. It is also the dangerous case: `clusterByName` renders three "Ginger"
rows under one shared heading, and the subhead is the ONLY thing telling
them apart. Two lines in a cluster can legitimately share the same source
meal (one recipe wanting ginger in two units), so a meal-only subhead would
make the cluster read as three duplicates — the exact bug
`grocery-groups.ts` exists to prevent. **A clustered row therefore keeps
`qty · meal`; a standalone row shows just the meal.** `hideName` already
marked exactly the clustered rows, so it carries this too. Don't "make it
consistent" — there is a named regression test.

**Staples and manual adds.** The canvas does cover these, via its `i.from`
fallback, and those exact strings are used: `A staple you may be out of`,
`Added by hand`. Its third, `Marked out of stock`, has no counterpart in
our data — `QuickAdd`'s out mode fires `grocery.add_manual`, so those
arrive indistinguishable from a hand-added line. Not worth a schema change.

Two things kept that the canvas has no equivalent for, both real state that
would otherwise vanish: `usually Food Lion` in By Section view, and the
skip-reason note. Both still append to the same line.

**A real bug found while eye-verifying this:** `WhyPanel` was rendered
*inside* the expand `<button>`, and it contains a recipe `<a>` and an
"About X" `<button>`. Nested interactive elements — invalid HTML, React
warned on every expansion, the inner controls are unreachable on some
mobile browsers, and tapping the recipe link would have collapsed the panel
out from under itself. The row's three controls now sit in their own
`<div>` and the panel is a sibling. It spans the full row width now, which
is the better shape anyway. This predates today's pass.

### 2. Recipes: the grouping chips are icons

"Cuisine / Meal Type / Cook Time" wrapped to two rows on a real phone. They
are now a flag, a crossed fork-and-knife, and a clock — `IconFlag`,
`IconCutlery`, `IconClock`, transcribed path-for-path from Hugeicons' free
set (`Flag02Icon`, `Restaurant02Icon`, `Clock01Icon` at v4.2.3) into
`BlendIcons.tsx` under that file's existing inline-SVG rule. **No
dependency was added.** They default to `strokeWidth={2}` rather than the
canvas's 2.75, because Hugeicons draws at 1.5 and the two weights don't sit
together otherwise.

Each chip is 44×44 with `aria-label="Group by Cuisine"` etc. — the label is
kept in the accessible name, only the visible text went. Verified: all
three on one row at 375px, no wrap, no overflow.

### 3. Pantry: category names overlapped their counts

`Spices/Seasoning`, `Sweeteners/Leaveners`, `Prepared/Frozen Food` rendered
on top of `22 have · 0 low · 18 out`. Root cause: those names contain no
space, so they have no break opportunity; the `min-w-0` flex parent shrank
below the word's intrinsic width and the unbreakable word overflowed its
box and painted over the counts. The canvas's six demo categories are all
short single words; the real vocabulary has 13, up to 20 characters.

The counts moved under the name (indented to align past the dot), with
`[overflow-wrap:anywhere]` as a second line of defence. Verified by
injecting all three real names into the harness DOM: zero intersection.

### 4. Content scrolling under the status bar, and zoom

**Status bar.** `body { padding-top: env(safe-area-inset-top) }` reserves
the safe area for content in its INITIAL position, but that padding scrolls
away with the document — so once a page is scrolled, rows pass through the
strip and collide with the clock and battery. RecipeLibrary had solved this
locally with a sticky-header `::before`; every other screen was exposed.
Now a single `body::before`: fixed to the true viewport top, exactly
`safe-area-inset-top` tall, page background, `z-index: 9` — above ordinary
unpositioned content, below RecipeLibrary's sticky header (`z-10`) so that
screen's own treatment still wins, and below every sheet (`z-20`–`z-50`).
`pointer-events: none`. Zero height wherever the inset is 0, which is every
desktop browser and the non-installed tab.

**Zoom is off, deliberately**, at the user's direction ("nothing in the app
is worth zooming into, and zooming cuts off buttons and warps the layout").
Three layers, because no one of them is enough: `maximum-scale=1,
user-scalable=no` on the viewport meta (`viewport-fit=cover` MUST stay —
it is what makes the safe-area insets non-zero at all); `touch-action:
manipulation` on `body`, which is what actually kills double-tap-to-zoom;
and `gesturestart`/`gesturechange`/`gestureend` `preventDefault` in
`main.tsx`, because iOS Safari ignores `user-scalable=no` in the browser
and honors it only in standalone mode. **This is a deliberate accessibility
trade-off, not an oversight** — it is written into all three call sites.

### Harness

`src/blend-preview.tsx` gained the data these fixes needed to be visible at
all: two same-name `Ginger` lines (the cluster case), two items with three
sources each (the `+N more` case), `rotation: []` on `/api/settings` and a
`/api/cleanup/unmatched` route. The last two were a real trap — Settings
maps straight over both, so the catch-all `{}` crashed the screen into the
ErrorBoundary and read exactly like an app bug. Same class of thing as the
`warmPlanRelatedCache` note in the previous entry: **a stub that is
*shaped* wrong fails loudly in a way that looks like the app's fault.**

### Verification

941 tests / 58 files green (was 935/58 — six new Grocery tests). `tsc -b`
clean, `oxlint` 0 errors and the same 14 known warnings, `npm run build`
clean at 25 precache entries.

Eye-verified in the harness at 375×812 across all seven routes: no
horizontal overflow anywhere, the four grocery subhead cases all render as
described, the panel opens with `2 lb in all` and three working recipe
links, zero nested interactive elements remain, the three Recipes chips
measure 44×44 on one row, and the three real long Pantry names no longer
intersect their counts.

**One pre-existing sub-44px target found and deliberately left alone:**
Pick's per-card "add to plan" buttons measure 145×35. Out of scope for this
pass and in a file nobody touched, but the previous entry's claim of "no tap
target under 44px on any screen" is not currently true — worth a line in a
future pass.

Still real-hardware-only: safe-area behaviour on a notched iPhone (the new
`body::before` in particular), the iOS keyboard sheets, PWA install, and
whether zoom is genuinely gone in both standalone and browser mode.

## Trim pass — shopper selector, Recipes header, Pantry frequency (2026-08-19)

Four removals and a reorder, all requested directly. Nothing here changes
behaviour beyond what it takes off the screen — read the one exception
under "resolvedBy" below before assuming that's true of all of it.

### Grocery: the WHO'S SHOPPING selector is gone

"It's useless and adds no value." Removed whole, not just hidden: the
`SHOPPERS` const, the `shopperId` state, the two chips, and the prop
threaded through `ItemRow` and `ItemCluster` to nine call sites.

**`resolvedBy` is the one behavioural consequence.** `grocery.set_status`
no longer sends it, so `grocery_items.resolved_by` is now always NULL for
new check-offs. That is not a regression — the field was already NULL
unless someone had tapped a name first, which is exactly the interaction
being removed. The op field and the column stay: `routes/ops.ts` still
destructures `resolvedBy` with a `= null` default, historical rows keep
whatever they carry, and a comment where the client used to send it says
so, so nobody re-adds it as a "missing" payload key.

### Recipes: header trimmed to one row of controls

- **The count disc leads the row** instead of trailing it. It answers "how
  much survived the filters", so it reads before the controls that change
  it. `justify-between` went with the move — disc and chips are one
  left-aligned cluster now, not two things pushed to opposite edges.
- **The `SORTED BY …` line is deleted.** `SORT_LABELS`, `sortBy` and every
  bit of sorting logic stay — the label is still the sort control's own
  accessible name. Only the standalone display line went.
- **`IconFlag` lost its flagpole.** The user wanted "one that looks more
  like a national flag, without the flagpole", and **Hugeicons' free set
  has no pole-less flag** — flag-01/02/03, flag-triangle-\*, racing-flag and
  programming-flag all carry a staff. So `Flag02Icon`'s pole path
  (`M4 7L4 21`) is deleted and the remaining cloth is wrapped in
  `<g transform="translate(0 3)">` to re-centre what's left: the cloth's
  raw box is x:[4,20] y:[3,15], already horizontally centred, and +3 on y
  puts its centre at exactly 12 in the 24-unit box. Verified twice — by
  sampling the bezier bbox, and against the real rendered rect inside a
  44px chip. **`IconFlag` is therefore no longer an unmodified
  transcription**, unlike `IconCutlery` and `IconClock`; its docblock says
  so, so nobody "restores the missing path".

### Pantry: usage frequency is off this screen

"Not needed on that screen." It appeared in two places, and both went: the
`Used weekly` line in the expanded detail, and the `WEEKLY` half of the
collapsed row's `TRADER JOE'S · WEEKLY` badge — the second one is the more
literal reading of "the text on each item". The meta line was already
gated on truthiness, so an ingredient with neither a default store nor a
probably-out flag renders no empty span and no stray separator.

`usageFrequency` is untouched in `src/lib/api.ts` — it is a real server
column that the staleness heuristic and §6.9's ingredient popup still
read. **`IngredientDetailModal.tsx` still shows `Used weekly`**, left
deliberately: that popup is a different surface and this request was
scoped to the pantry screen. Raised with the user rather than assumed.

### Recorded for the next session: what "Always put on the list" does

Asked directly, and worth writing down because the label is misleading.
`pantry_state.manual_override` is read in exactly one place —
`isPantryExcluded` in `grocery/generate.ts`:

```ts
return entry.status === 'in_stock' && !entry.manualOverride
```

It is a **subtraction guard, not an addition rule**. It can only stop a
line being removed; it never creates one.

- **No planned meal calls for it → nothing appears.** A line only exists
  via step 1 (a planned meal's ingredients), step 2 (a required component
  out of stock) or step 4 (the Auto-Trigger staples sweep, which fires on
  `low`/`out_of_stock` only). `manual_override` participates in none.
- **A planned meal does call for it → it appears every time**, including
  when the pantry says `in_stock`, which is the whole point: without the
  flag, step 3 subtracts it and the recipe silently contributes nothing.

So the honest label is "buy even if I have some", not "always put on the
list". There is currently **no** per-ingredient "put this on every list
regardless of meals" capability; the nearest thing is the staples sweep,
which is driven by pantry status. Flagged to the user; not changed here.

### Verification

941 tests / 58 files green, `tsc -b` clean, `oxlint` 0 errors and the same
14 known warnings, `npm run build` clean.

Harness pass at 375×812 over all seven routes: no horizontal overflow, no
ErrorBoundary on any screen, WHO'S SHOPPING absent while the SHOPPING
TODAY store filter is intact, the count disc at x=14 with the three chips
at 64/114/164 on one row, `SORTED BY` absent, and the flag rasterized to a
32×32 grid to confirm it reads as a closed wavy banner with no staff.

## Auto-hiding Recipes header, and staples out of the grocery counter (2026-08-19)

### The Recipes top bar hides on scroll

The sticky header (search + filters + chips + count disc) is 188px tall and
still ate too much of a phone screen. It now hides on scroll-down and comes
back only after **two separate upward flicks**.

`src/lib/useHideOnScroll.ts` (new, with a colocated test). Four constants,
all named so there is one number to tune per behaviour:

```
UP_GESTURES_TO_REVEAL = 2    HIDE_AFTER_PX  = 64
DELTA_FLOOR_PX        = 4    GESTURE_IDLE_MS = 180
```

**A "gesture" ends on a direction reversal OR on `GESTURE_IDLE_MS` of no
scroll events.** The idle half is the load-bearing one: it is what makes two
flicks in the same direction count as two, and one continuous drag count as
one no matter how far it travels. Revealing on *any* upward scroll is what
the request exists to prevent — a small upward correction mid-scroll was
enough to pop the bar back, so it flickered in and out during ordinary
browsing.

Three rules that are not decoration:

- **Within `HIDE_AFTER_PX` of the top it is always visible**, gesture count
  reset. Without that escape hatch there is no way to reach the search box
  except by scrolling away from it first — a worse bug than the one being
  fixed.
- **A downward scroll resets the upward count to 0.** Without it, upward
  flicks accumulate across a whole browsing session and the bar reappears
  at an unrelated moment.
- **It never hides while the header contains `document.activeElement`.**
  Otherwise typing in the search field scrolls the results underneath and
  the field being typed into scrolls itself off screen.

**Scroll source.** The app scrolls the window on phones, but at `lg:`
`App.tsx` scrolls inside `lg:overflow-y-auto` containers. Rather than
ancestor-walk, one listener sits on `window` with `capture: true` (scroll
events don't bubble, but capture still sees them) and reads the offset off
whichever element the event fired on.

**Hidden by `transform`, never height or display** — the element keeps its
layout box, so the list underneath doesn't reflow and jump under a thumb
mid-scroll (`offsetHeight` stays 188 while hidden, verified). The offset is
`translateY(calc(-100% - env(safe-area-inset-top)))`, not a plain `-100%`:
the header is `z-10` and the global `body::before` safe-area strip is
`z-index: 9`, so a plain `-100%` would leave the bar painting inside the
status-bar band. `pointer-events-none` while hidden. **No `aria-hidden`** —
the bar holds focusable controls, and `aria-hidden` over focusable content
is an accessibility violation; the focus rule above is what covers keyboard
and screen-reader users.

**One spec bug caught during implementation, recorded so it isn't
re-litigated.** The brief asked for both "down → up → down → up reveals it"
and "up → down → up stays hidden". Under reset-on-down those are the same
shape and can't have opposite outcomes — any sequence ending `down, up`
caps the count at 1. Reset-on-down is the rule worth keeping (see above),
so the first case was rewritten as "down → up → idle → up reveals", which
is reachable and still exercises reversal plus idle segmentation.

### Grocery: the header counter excludes staples

`{doneCount} of {totalTracked} in the cart` and its progress bar counted
the "staples you may be out of" section in **both** halves — a checked-off
staple even counted toward "done". Both now derive from `filteredItems`
alone.

Two consequences, both kept deliberately and commented in place:

- **The header and the cart drawer can legitimately disagree.** Check off a
  staple and the header reads "3 of 11" while the drawer reads "In the cart
  (4)". Both are right: the drawer labels a list so it counts what is in
  it, and a bought staple really is in the cart; the header counts the
  trip. Don't "fix" this by folding staples back into the header — there is
  a test asserting the divergence.
- **The bar can reach 100% before the done banner fires**, if staples
  remain. `allDone` answers a different question — is anything left
  *anywhere* — so it still waits on staples, and at that moment a clearly
  labelled staples section is on screen explaining why.

This brings the header into line with the tab badge rather than away from
it: `useGroceryNeededCount` already counted `list.items` only.

### Verification

954 tests / 59 files green (was 941/58 — 9 new hook tests, 4 new grocery
counter tests). `tsc -b` clean, `oxlint` 0 errors and the same 14 known
warnings, `npm run build` clean.

Driven in the harness against the real component at 375×812, all six
behaviours confirmed by reading the rendered transform (note: `setHidden`
re-renders asynchronously, so a probe must await a tick — a synchronous
read after dispatching `scroll` returns the *previous* render and looks
like an inverted result):

| sequence | result |
| --- | --- |
| scroll down to 500 | hidden |
| one continuous 200px upward drag, back-to-back (2ms, no idle gap) | **stays hidden** |
| pause 400ms, then a second up-flick | shown |
| up-flick, down-flick, single up-flick | stays hidden (reset works) |
| scroll to y=20 | shown regardless of count |
| scroll down with the search field focused | stays visible; hides after blur |

Grocery header reads `3 of 14` where it read `3 of 15`, bar at 21%.

Not verifiable anywhere but hardware: whether two flicks *feels* right with
real touch momentum, which produces a long tail of decaying scroll events
that this environment's synthetic dispatch does not. `UP_GESTURES_TO_REVEAL`
and `GESTURE_IDLE_MS` are the two numbers to turn if it doesn't.

## In-app recipe editing (2026-08-20)

Clone & vary could duplicate a recipe but never change one — no UI let you
touch a saved recipe's title, ingredients, steps, or "Requires" links.
`AddRecipe.tsx` already named the gap ("changing a saved recipe is
`recipe.update`, which has no UI yet"), and it turned out to be three
missing write paths plus one screen, not a rewrite.

**`recipe.update` already existed end-to-end and had no caller** — every
scalar recipe field (title, servings, cook time, cuisine, meal type,
notes), with its own LWW guard. This pass gave it one. The two genuinely
new write paths are `recipe.replace_ingredients` and `recipe.replace_steps`
(`workers/api/src/import/create-recipe.ts`), plus a third added in the same
pass at the user's request, `recipe.replace_components` (the "Requires"
sub-recipe links PRD §6.8 calls out as part of clone & vary — "swap
ingredients or components").

**All three are full delete-then-insert, not a COALESCE update.**
`recipe_ingredients`/`recipe_steps`/`recipe_components` are child lists,
not scalar columns — there's no per-field shape to COALESCE. Same
precedent as `rotation.reorder` in `ops.ts`: the last full save wins, no
per-row LWW guard. These tables have no `updated_at` of their own to guard
on, and per-line conflict resolution on a two-person household's edits
isn't worth the complexity `recipe.update`'s guard buys for scalar fields.
**Don't add one without a real conflict showing up first.**

**Steps are edited as plain text only — no duration/passive/station
controls anywhere on the new screen.** `recipe.replace_steps` re-runs the
exact same `parseSteps` heuristic (`workers/api/src/import/steps.ts`) the
importer already uses, fresh, every save. This is the direct fix for the
trap `AddRecipe.tsx`'s header names: editing step text without re-parsing
leaves the four §6.12b/D-21 timeline fields describing a sentence that no
longer exists. Exposing manual timeline controls instead would mean either
that drift or reimplementing the parser client-side — hide the machinery
either way.

**New-ingredient creation lives inside the ingredient editor, not the
cleanup queue.** `src/pages/EditRecipe.tsx`'s per-row link picker
(`IngredientLinkPicker`) offers "link to an existing ingredient" (via
`searchIngredients`, already used by `IngredientCleanup.tsx`) or "add as
new" with allergen checkboxes, reusing `recipe.create`'s exact
`newIngredients` + `ingredientIdClause`/`resolveDisplayText` shape — a line
built by the editor and a line built by the importer are indistinguishable
to `create-recipe.ts`. This is the gap Sebastian described hitting in the
unlinked-ingredients cleanup menu (some lines are genuinely new
ingredients, and that menu has no "accept as new" path) — not fixed there,
but the same capability now exists on the recipe-editing side. The cleanup
queue itself is untouched.

**A linked ingredient's name renders read-only, not as an editable text
input.** `recipe_ingredients.display_text` is vestigial once `ingredient_id`
is set — `mapRecipeIngredient` always prefers the joined ingredient's real
name — so an editable name field on a linked row would accept typing that
visibly does nothing once saved. Only unlinked (plain-text or
pending-new-ingredient) rows get a text input; a linked row gets a
"Change link…" / "Unlink (keep as typed text)" pair instead.

**The Requires editor needs two network calls to be fully interactive**
(`fetchRecipeDetail` for the recipe, `fetchRecipes` for the whole library
to search/pick from and to resolve each existing component's slug to the
id `recipe.replace_components` needs). `fetchRecipes` is NOT
read-through-cached (§8.4a excludes the full library from offline storage,
same as Pick) — offline, the recipe itself still loads from cache and
every other section stays editable, but the Requires section falls back to
a read-only list and the save path skips `recipe.replace_components`
entirely rather than risk sending unresolved ids.

**Save fires up to four independent ops, skipping any section that didn't
change** (a cheap JSON-shape compare against what was loaded, not a
hand-rolled deep-equal) — keeps offline-queue ops small and avoids
clobbering a concurrent edit to a section nobody touched this session. If
one op fails to queue, the ones before it have already gone through; the
screen reports a generic error and stays put rather than pretending it was
all-or-nothing.

**Entry point**: a new "Edit" button on `RecipeDetail.tsx`, next to
"Clone & vary", linking to `/recipes/:slug/edit`. Routing: `parsePath`
matches `/edit` before the existing bare-detail regex, or it would either
get swallowed into the detail slug or fall through to the library route.

### Verification

972 tests / 60 files green (was 954/59 recorded above: 9 new
`create-recipe.test.ts` cases for the three builders, 1 new file —
`EditRecipe.test.tsx` — with 8 cases). `tsc -b` clean on both the
client and `workers/api`. `npm run build` clean — `EditRecipe` lands as
its own lazy chunk (16.19 kB / 4.16 kB gzip), same code-splitting pattern
as every other secondary screen, picked up by the SW precache manifest
automatically.

Eye-verified in the `blend-preview.html` fetch-stub harness: Edit button
present on the recipe detail screen next to Clone & vary; the edit screen
loads with metadata prefilled; added a blank ingredient row, typed a name,
linked it to the stub's search result, watched the row switch to the
read-only "linked ingredient" state; added a step, typed text including a
duration and a station word; opened the Requires picker (correctly showed
"No matches" — the stub's fixture recipes have no `is_component` entries);
saved and landed back on the recipe detail with no console errors. Not
verifiable in the stub: whether a save round-trips correctly against a
real D1 database, since the harness echoes ops as applied without actually
persisting them — that needs a real-backend pass.

**Not done, and worth naming so it isn't mistaken for an oversight**: the
`IngredientCleanup.tsx` "accept as new ingredient" gap Sebastian described
at the start of this session is still open there specifically — this pass
only closed the equivalent gap inside the recipe editor. If the cleanup
queue itself needs the same capability, that's a separate, smaller
follow-up.

## Ingredient duplication fix + Recipe Detail redesign (2026-08-20)

Two-part session, both approved as one plan: fix the "three onions on one
dish" duplication Sebastian found on Kimchi and Spam Fried Rice, then
redesign Recipe Detail around the fix's real cause.

### Part 1 — the duplication bug

**Root cause, not a live-app bug**: `scripts/transform/recipe-ingredients.ts`'s
`buildRecipeIngredientRows`, which ran once at `npm run db:load` time for
the 59 recipes with a parsed cookbook body. It matches each body ingredient
against the recipe's Notion-linked ingredients via `matchDescriptorToIngredient`
(`workers/api/src/shared/units.ts`); on a miss, the body line still gets
inserted as unlinked text **and** the Notion-linked ingredient gets appended
separately with a null amount — same real ingredient, two rows. Confirmed
the live app's own import path (`workers/api/src/import/match.ts`) is a
different, unrelated matcher — new imports and `EditRecipe.tsx` edits
can't hit this bug.

**Not cosmetic**: every `recipe_ingredients` row, including the null-amount
leftovers, feeds `routes/grocery.ts`'s list generation directly. A recipe
with this bug can put a wrong item on the real shopping list.

**Two failure classes, both confirmed against real recipes**:

1. Genuine matcher misses (same ingredient, different phrasing — "silken
   tofu" vs. candidate "Soft/Silken Tofu") — auto-fixable with a better
   matcher.
2. Genuinely unrelated leftovers (Hiyayakko's Corn On The Cob, Tomato,
   Basil, EVOO, Cucumber — nothing to do with a chilled-tofu dish) — this
   is Notion's own linked-ingredients relation carrying wrong items, not a
   matching problem. No matcher can fix it; it needs Sebastian's judgment
   call per row, now doable straight from the recipe's own Edit screen.

**Matcher fix** (`workers/api/src/shared/units.ts`): two new fallback
tiers, tried only after the existing substring/compound-word checks find
nothing — never override a real match. (a) Word-subset: every one of a
candidate's words (skipping a small size/state qualifier set — soft,
fresh, whole, etc., deliberately NOT color/variety words) must appear in
the descriptor; fixes the qualifier-prefix class without loosening enough
to merge "medium yellow onion" into "Red Onion" (tested explicitly — no
shared real word). (b) A tiny hand-reviewed synonym table (scallion↔green
onion, cilantro↔coriander) for the one class no amount of word-matching
fixes. **Don't expand this into a general synonym engine** — it's
deliberately small and reviewed, per this file's own header.

**Applied via a new one-time script**, `scripts/fix-ingredient-duplicates.ts`
(kept — it's reusable if the pattern ever recurs), not a `db:load` re-run:
`db:load` would also touch image state and re-run Phase 8 cleanup decisions,
way more blast radius than a targeted fix needs. Mirrors `scripts/restore.ts`'s
execFileSync/wrangler-shelling pattern — `--dry-run` (default) writes a
plan + report only, `--apply` runs it, `--local` by default, `--remote`
opt-in. **Caught in review before it ran for real**: the first version
wrote the *leftover row's own id* into `ingredient_id` instead of the
ingredient's real id — SQLite's FK constraint rejected it outright rather
than silently linking to the wrong ingredient. Fixed, re-verified.

Applied locally first: 54 of 272 leftover rows auto-resolved (Kimchi and
Spam Fried Rice's stray "Green Onion" row now correctly merges into the
"scallions" garnish line).

**Then applied to production** (2026-08-20, same session, once `wrangler`
turned out to already be authenticated for deploy — see "Deploy" below).
Local and remote D1 had drifted (233 vs 232 recipes, 393 vs 389
ingredients — real usage since this environment's local mirror was last
refreshed) — the script is fully self-computing (re-reads whichever
target you point it at fresh, never assumes prior local state), so it
handled this correctly on its own: remote's dry run found only 2
auto-resolvable rows, not 54, because remote's actual data differs from
local's. Applied as computed. The remaining unresolved rows (per-recipe,
in the script's report — re-run `--dry-run --remote` for the current
list) still need Sebastian's judgment call, same as before, now doable
from the recipe's own Edit screen.

### Part 2 — Recipe Detail redesign

Two decisions confirmed with Sebastian before building:

- **Servings scaling is dropped entirely**, not folded into the bucket.
  `scaleAmount` (`src/lib/format.ts`) is now fully unused (its only caller
  was `RecipeDetail.tsx`) and was deleted along with its tests. "Serves N"
  is a static label next to cook time/cuisine now, not a +/- control — a
  recipe states amounts for its own base serving count, same as a
  cookbook page, once those amounts live in step prose instead of a
  scalable table.
- **All 59 recipes with steps got rewritten in one pass**, not staged
  through a sample first (his call, given the option).

**`src/pages/RecipeDetail.tsx`**: the old two-column amount|ingredient
table (`IngredientLine`, `groupIngredients`, the servings +/- buttons) is
gone. A new `GroceryItemsBucket` — flat, ungrouped, wrapped chips, a
linked chip still opens §6.9's ingredient modal exactly like the old
table's rows did — is now the ONE ingredient surface on every recipe, not
just the ~173 with no steps written. `NoRecipeYet` collapsed down to just
its explanatory copy, since the bucket now owns ingredient rendering
everywhere. **This is display-only** — `recipe_ingredients.amount`/`unit`
still exist, still feed `grocery/generate.ts` exactly as before, and
`EditRecipe.tsx`'s amount/unit/prep-note fields are untouched; only the
detail page's presentation of them changed.

**Cook Mode needed zero code changes.** It already renders `step.text`
verbatim (`src/components/CookMode.tsx`) — once step text carries amounts,
Cook Mode shows them for free. Verified in the browser harness: the same
rewritten sentence appears on both the recipe page and inside Cook Mode.

**The step-text rewrite** was done directly (not scripted content
generation) — read each recipe's real `recipe_ingredients` amounts plus
its existing step text, wove the amount (and prep note, where the old
table's prep-note column would have shown one) into the sentence at first
mention, never inventing a quantity the recipe didn't already state. Where
an ingredient never appeared in any step at all (a handful of cases —
Butternut Squash Soup's cashews, never mentioned in the body text despite
being a real ingredient with a real amount), it was left alone rather than
inventing where it "must" get added — same "never guess" principle
CLAUDE.md already holds for grocery lines. 188 of 267 steps across the 59
recipes were rewritten; the rest either had no amount-bearing ingredient
to add, already stated their amount inline, or the amount was ambiguous
per-serving garnish that reads worse with a number forced in (Zucchini
Quinoa Latkes' "top each latke with sour cream and chives" — the total
amounts apply to the whole batch, not one latke).

Applied through a temporary script (`scripts/tmp-rewrite-steps.ts` + its
hand-authored data file, both deleted after each run — recipe content
lives in D1, not source control) that re-ran `parseSteps` (`workers/api/src/
import/steps.ts`, the same heuristic `recipe.replace_steps` already uses)
over each recipe's full step list after merging in the rewritten text, so
`duration_minutes`/`is_passive`/`station` stay consistent with the edited
sentences rather than describing stale text. **Incidental finding, not
acted on**: `classifyStation`'s term lists have no "wok"/"stir-fry"
vocabulary, so most of the Wok-cookbook stir-fry steps parse to `station:
'prep'` rather than a stove-adjacent station — pre-existing (these steps'
`duration_minutes`/`station` were *null* before this pass, confirmed
against `recipe_id = 14`; nothing here regressed a real value), not
something this pass's content edits caused, and not fixed here since it
touches shared classifier vocabulary rather than recipe content.

**Then applied to production**, same session, with one addition the local
apply didn't need: a drift guard. Local and remote had diverged (see
Part 1) — before overwriting any step, the script re-fetched the target
database's CURRENT text and compared it against a snapshot taken before
any authoring started (`scripts/tmp-original-source.json`, also deleted
after); a step whose current text no longer matched the snapshot would be
skipped and reported rather than blindly overwritten, since a mismatch
would mean real content changed underneath the rewrite after it was
authored. Re-run against remote: **0 of 188 steps had drifted** — the
recipes this pass touched were untouched by whatever caused the row-count
drift elsewhere, so all 188 applied exactly as authored. Verified directly
against remote D1 after (Kimchi and Spam Fried Rice's steps confirmed
byte-for-byte correct).

### Verification

979 tests / 61 files green (2 new files: `RecipeDetail.test.tsx` — bucket
renders names without amounts, old table and servings scaler are gone, a
linked chip opens the modal, a no-steps recipe still shows the bucket
alongside "No recipe written yet"; plus 4 new `units.test.ts` cases for
the matcher fallback tiers). `tsc -b` clean on both client and
`workers/api`. `npm run lint` 0 new warnings (same 14 known). `npm run
build` clean. Eye-verified in the `blend-preview.html` fetch-stub harness
with a realistic patched fetch response (Coconut Chicken Curry): bucket
shows deduped amount-less names, steps read with amounts inline ("Add 1
can coconut milk and 8 oz trimmed green beans; simmer 10 minutes"), Cook
Mode shows the identical text. Data fix verified directly against the
local D1 mirror before and after (Kimchi and Spam Fried Rice's ingredient
list and step text both confirmed correct). **Not verified**: the redesign
against the real deployed app in a browser — this environment has no
`APP_PASSCODE`, so the passcode-gated `wrangler-api` preview couldn't be
logged into; a real-device/passcode pass is still the highest-value next
check.

### Ship (same session, on request)

Both features committed (two branches — `recipe-editing`, then
`ingredient-dedup-and-redesign` — each merged into `main` with `--no-ff`
and pushed) and deployed: `npm run deploy` succeeded and IS live at
<https://cooking-app-api.<account>.workers.dev>.

**Correction to the "no remote D1 credentials" note above**: `wrangler`
itself turned out to already be authenticated on this machine (separate
from `.env`'s blank `CLOUDFLARE_*`, which only `scripts/extract.ts`/
`transform.ts` read directly) — the earlier `403` was real but scoped to
that one failed attempt, not a hard wall. Once `npm run deploy` succeeded,
`wrangler d1 execute --remote` worked too, and **both data fixes above
were applied to production in this same session** — see each section for
what ran and what it found. Worth remembering for next time: don't assume
"no remote D1 access" from one failed call this early in a session:
retry after confirming deploy access, since they can differ.

**Real finding, not a session artifact**: local D1 and remote D1 have
drifted (233 vs 232 recipes, 393 vs 389 ingredients, 279 vs 267
`recipe_steps` at the start of this check) — this environment's local
mirror is stale relative to production, presumably from real app usage
since it was last refreshed. Neither data-fix script assumed local and
remote matched; both are self-computing against whichever `--local`/
`--remote` target they're pointed at. Worth a `db:load`-adjacent refresh
of the local mirror before the next session that needs to diff against
it — this session's audit numbers (56 recipes / 272 leftover rows) are
LOCAL-mirror numbers, already stale relative to remote's real 57/306 at
the time of the remote dry run.

## Desktop interface + ingredient-editor rework (2026-08-25)

Two user-reported problems, one session, branch `desktop-interface`. Both
came from the same place: this app had only ever been driven on a phone,
and Sebastian now needs to sit at a desktop and repair ~60 recipes damaged
by the Notion ingredient-duplication bug.

### 1. There was no navigation at all on desktop

`TabBar` has carried `lg:hidden` since the Blend redesign, and **nothing
was ever built to replace it**. At >=1024px the app rendered a
`max-w-3xl` phone column, floating, with no way to reach Home, Grocery,
Pantry, or Settings — you could only move between screens by editing the
URL. The half-finished `lg:` two-pane Recipes layout in `App.tsx` (§7.3)
was the only desktop-aware code in the client.

Fixed with a persistent left rail:

- **`src/components/navItems.ts` (new)** — `TABS` + `activeTab()` lifted
  out of TabBar. Both nav surfaces import from here, so the phone bar and
  the rail can never disagree about which tab is lit. This is the whole
  point of the file; don't inline either back into its consumer.
- **`src/components/DesktopNav.tsx` (new)** — `fixed inset-y-0 left-0
  w-60`, `hidden … lg:flex`. Wordmark, a full-width New button (same
  `onPlus` the mobile FAB fires), the four tabs, and **Settings pinned to
  the bottom** — which the phone bar has never had a row for.
- `App.tsx` wraps only the `ErrorBoundary`/`Suspense`/`AppRoutes` block in
  `lg:pl-60`. `InstallBanner`, `PendingChangesIndicator`, `PlusMenu`,
  `QuickAdd` and `Toast` are deliberately OUTSIDE that wrapper — they
  position against the full viewport, and pulling them inside shifts every
  overlay 240px right.
- The two-pane master column went `lg:w-[420px]` -> `lg:w-[360px]
  xl:w-[420px]`. With a 240px rail, 420 + 240 = 660px of chrome before the
  detail pane starts, which is unusable at exactly 1024px.

**`activeTab()` maps `settings` -> `home`** so the phone bar always has
something lit. The rail has its own Settings row, so it suppresses that
mapping for that one route — otherwise Home and Settings both light up.

`router.tsx`'s `Link` now forwards arbitrary anchor attributes via a rest
spread, so the Settings row carries `aria-current="page"` on the `<a>`
itself rather than on a wrapping `<li>`.

### 2. Ingredient editing, reworked for the repair job

`EditRecipe.tsx`'s ingredient section was a stack of ~140px cards with a
64px "Amt" box, an 80px "Unit" box, and a link picker that expanded inline
and shoved the rest of the form down the page.

- **Desktop is now a real 6-column grid** —
  `lg:grid-cols-[88px_104px_minmax(0,1.7fr)_minmax(0,1.4fr)_160px_auto]`,
  shared via `INGREDIENT_GRID_COLS` between the header row and every data
  row so they cannot drift. Mobile keeps a stacked card.
- **Each row renders two branches** (`lg:hidden` card, `hidden lg:grid`
  row) over one piece of state. jsdom does not evaluate `lg:`, so **both
  branches are "present" in every test** — three pre-existing tests moved
  to `getAllBy*`/`findAllBy*` for exactly this reason. That is expected,
  not a bug; don't "fix" it by deleting a branch.
- The link picker is one shared instance per row (rendered outside both
  branches), positioned inline on mobile and as an `lg:absolute` popover
  on desktop. Mounting it per-branch would double-fire `searchIngredients`
  on every keystroke.
- Picker also gained: 200ms debounce, both thresholds at 2 chars (they
  were inconsistently 3 and 2), a vertical result list, and
  ArrowUp/Down/Enter/Escape with `role="listbox"`.
- `parseAmountInput` was doing `Number(t)`, so **`1/2`, `1 1/2` and `½`
  all silently became `null` and the amount was dropped on save.** Notion's
  data is full of fractions. Now parses decimals, `a/b`, `a b/c`, all 15
  Unicode vulgar fractions, and mixed forms like `1½`. Unparseable still
  returns `null`, never throws.
- Ctrl/Cmd+S saves; `beforeunload` guards unsaved changes. Both reuse the
  same dirty-check `save()` uses — factored into `metadataChanged` /
  `ingredientsChanged` / `stepsChanged` / `componentsChanged` / `anyDirty`.
  **The op payloads and their order in `save()` are byte-identical to
  before**; only the boolean computation moved.

### 3. `src/lib/duplicateIngredients.ts` (new) — the actual repair tool

A pure detector, no React. Three kinds, and **the distinction between them
is the entire point**:

- **`redundant-blank`** — same `ingredientId` twice, one row blank
  (amount/unit/prepNote all empty). Actionable: "Remove empty row", plus a
  "Remove all N" bulk action. This is the `Vegetable Oil — 1 cup` + bare
  `Vegetable Oil` shape.
- **`repeated-use`** — same `ingredientId` twice, **both carrying real
  content**. `beef-with-broccoli` genuinely uses cornstarch twice
  (marinade + sauce). Informational only, and the type carries **no
  removable field at all** — this is enforced at the type level, not by an
  empty array. Never make this actionable.
- **`possible-link`** — a blank linked row coexisting with an unlinked
  free-text row. `"steamed white rice"` beside a bare `Short-Grain Rice
  (Sushi Rice)`. Offers "Link them" / "Not the same". Candidates are ranked
  by word-set similarity but **included even at score 0** — the importer's
  matcher already failed on these, so similarity orders the list, it does
  not gate it.

Verified in the browser against all three: "Link them" moves the amount
and prep note onto the surviving linked row and drops the blank one
(`3 cup, day-old, cold` survived onto `Short-Grain Rice`), and the
cornstarch/sugar findings render with zero buttons.

### 4. Page-level desktop pass

Every page got `lg:pt-8 lg:pb-10` (the `pb-28` reserve exists for a tab
bar that isn't there at `lg:`). Max widths were set per screen rather than
globally: Home/Plan/Pick/Grocery `lg:max-w-4xl`, Pantry `lg:max-w-5xl`
(plus a 2-column item grid), EditRecipe `lg:max-w-5xl`. **RecipeDetail
stays `max-w-2xl`** — it's a reading surface and that's a correct measure.
Settings/AddRecipe/IngredientCleanup stay `max-w-3xl`; a wider form is a
worse form.

**RecipeLibrary's grid is `lg:grid-cols-2`, and that is not a typo.**
RecipeLibrary renders *inside* the §7.3 master column (`lg:w-[360px]
xl:w-[420px]`), not full width, on every `lg:` visit to Recipes. A
`lg:grid-cols-4` would put cards at ~70–110px. 2-up lands at ~150–180px,
which matches `RecipeCard.tsx`'s own `imageSizes="(min-width: 1024px)
180px"` hint — the card was already designed for this. `sm:`/`md:` run
full-width below the split and are untouched.

**`useHideOnScroll` is disabled at >=1024px.** A header that hides on
scroll and needs *two upward flicks* to return is right for reclaiming
phone pixels and wrong for a mouse wheel. Gated with `matchMedia` +
a `change` listener. Both calls are optional-chained (`matchMedia?.`)
because jsdom has no `matchMedia` and the unguarded version broke two
pre-existing `App.test.tsx` tests; there's also a legacy
`addListener`/`removeListener` fallback for older WebKit, which matters
because Safari is this app's primary real browser.

### 5. `scripts/fix-bare-duplicate-ingredients.ts` (new) — APPLIED TO PRODUCTION

The earlier `fix-ingredient-duplicates.ts` only ever matched leftover rows
against *unlinked text* rows. It never compared a leftover against rows
**already linked to the same ingredient**, so production still had 136
duplicate `(recipe, ingredient_id)` groups across 57 recipes.

119 of those rows (56 recipes) are a bare row — `ingredient_id` set,
`amount`/`unit`/`display_text` NULL, `prep_note` NULL-or-blank,
`ingredient_group` NULL, not optional — sitting beside a non-bare row for
the same ingredient. Those are mechanical deletes.

Verified independently against remote D1, not just from the script's own
report: all 119 ids exist, **0** carry content in any column, **0** lack a
surviving non-bare row. Both real `Cornstarch` rows and both
`Granulated Sugar` rows in `beef-with-broccoli` are correctly absent from
the plan.

Safety: PK-only `DELETE`s (`WHERE id = <pk>`, never a predicate), dry-run
by default, and `--apply --remote` additionally requires
`--i-have-a-backup`. **`--local` finds 0 candidates** — the local mirror
doesn't carry this bug pattern, consistent with the known local/remote
drift. Don't read that as "already fixed".

**Applied to remote D1 this session**, after confirming the R2 backup for
2026-08-25 (08:00 UTC, 20 tables) existed AND that all 119 target ids were
individually recoverable from it — the `--i-have-a-backup` flag was checked,
not just asserted. Result, verified independently after the run:

| | before | after |
| --- | --- | --- |
| `recipe_ingredients` rows | 2290 | 2171 (−119 exactly) |
| duplicate `(recipe, ingredient)` groups | 136 | 28 |
| bare duplicates with a surviving real row | 119 | **0** |
| recipes | 233 | 233 (no cascade) |

**All 28 remaining groups are genuine repeat-use** — every row in every one
of them carries real content; zero all-bare/no-survivor groups remain. Those
28 are the cornstarch-in-marinade-and-sauce case, and the editor now labels
them "probably deliberate" with no delete button. Nothing further to do to
them.

### Two invisible-control bugs found by eye, not by tests

The neutral ramp in this app is INVERTED (index.css) — `neutral-400`/`-500`
are near-white *border* colours, and CLAUDE.md has said "never use them for
text" since the Blend redesign. Two places were doing exactly that, both
pre-existing, both invisible, and both on surfaces this pass made reachable:

- **`EditRecipe`'s row controls** — the up/down/remove glyphs were
  `text-neutral-500` (#c8c6c4) on a white card: **~1.7:1**, against a 3:1
  floor for UI glyphs. On the exact screen Sebastian reported as "very
  difficult to use." Now `neutral-600` (#6f6b6b, 5.26:1), confirmed in the
  browser as `rgb(111,107,107)`.
- **`App.tsx`'s "Select a recipe" empty state** — `text-neutral-400`
  (#d7d3d3) on the #f3f2f2 ground is roughly **1.2:1**. It only renders in
  the desktop two-pane layout, which nobody could reach until this pass
  built the nav, so it had never been seen. Also `neutral-600`.

Neither was caught by 1008 passing tests. Both were caught by opening the
page. That is the third time the fetch-stub harness has paid for itself.

### What's verified, and what isn't

Eye-verified in a real browser at 1440px and 375px via `blend-preview.html`
(the fetch-stub harness), which now carries **real recipe bodies** for the
three duplicate classes instead of the `ingredients: []` it used to return
— that stub meant the edit screen previously rendered an empty form and
proved nothing.

That harness caught a real regression the 1008-test suite did not: mobile
tap targets in the ingredient row were 36px (move/remove), 24px (link
actions) and 16px (the optional checkbox), against a 44px floor — and
"hard to use on mobile" was half the original complaint. Now 44px on
mobile, still 36px at `lg:` where a mouse doesn't need more.

**Not verified:** real iOS/Safari hardware — safe-area, the on-screen
keyboard, and PWA install still need Sebastian's own pass. The two-phone
airplane-mode regression (§8.4) was not re-run this session; nothing here
touches the write queue or cache, but that claim is reasoning, not a test
result.

### Ship

Merged into `main` with `--no-ff` (`bac6ca6`), pushed, and deployed —
`npm run deploy`, version `513cf8a0-ff27-4ae6-8038-339ca55f262b`, live at
<https://cooking-app-api.<account>.workers.dev>.

Deploy verified rather than assumed: production's `index.html` references
the same `index-CZ2eVQGy.js` the local build produced, the live main bundle
contains the desktop rail (`Sidebar`, `lg:pl-60`), the live
`EditRecipe-BVv7NdyA.js` chunk contains all three duplicate-finding strings
("Remove empty row", "probably deliberate", "same thing?"), and the site
boots at 1440px with zero console errors.

The D1 data fix had already gone live earlier in the session (D1 is shared,
so it was live the moment it was applied, independent of this deploy).

**Still unverified, and only Sebastian can do it:** real iOS/Safari
hardware — safe-area insets, the on-screen keyboard against the new sticky
save bar, and PWA install. The §8.4 two-phone airplane-mode regression was
not re-run; nothing in this pass touches the write queue or cache, but that
is reasoning, not a test result.

## Recipes desktop layout + meal type editing (2026-08-25, second pass)

Two follow-up fixes after the first desktop-interface pass shipped, both
reported directly by Sebastian on real use: the Recipes screen wasted most
of the window, and Chicken Tikka Masala's meal type couldn't be fixed from
the app at all. Read this before touching `App.tsx`'s library/detail
branch, `RecipeLibrary.tsx`'s grid, or `EditRecipe.tsx`'s metadata section.

### Recipes is now full-width, with a peek dialog instead of a side pane

The §7.3 two-pane master/detail split (`lg:w-[360px] xl:w-[420px]` library
beside a detail pane) is gone. It had been squeezing the library into a
narrow column at **every** visit to Recipes at `lg:`, whether or not a
recipe was even open — which is exactly why the previous pass had already
capped `RecipeLibrary`'s grid at `lg:grid-cols-2`: that cap was correct
*for the pane*, but the pane itself was the actual bug.

- The library now renders full width at every breakpoint — no special
  scroll container, no side-by-side flex. `RecipeLibrary`'s own
  `max-w-6xl` governs its width the same way it already did at `sm:`/`md:`.
- Opening a recipe on desktop layers a centered "peek" dialog on top of
  the (still-mounted, just hidden) library instead of taking over most of
  the window: a `fixed inset-0` backdrop, a `max-w-2xl` rounded card,
  `overflow-y-auto` on the backdrop so a long recipe scrolls the whole
  dialog rather than being trapped in a fixed-height card. Backdrop click
  closes to `/recipes`; clicking inside the card does not (verified live —
  a synthetic click dispatched on the card bubbles up but is stopped
  before reaching the backdrop's handler).
- Mobile is untouched: still a plain full-screen swap, same as before this
  pass.

**Why this needed a real JS breakpoint check (`src/lib/useIsDesktop.ts`,
new) instead of the CSS-only `hidden lg:block` trick the library itself
still uses.** Two reasons, both concrete:

1. `RecipeDetail` does its own network fetch. CSS-hiding one of two
   simultaneously-mounted copies (mobile + desktop) would still mount and
   fetch both — the library's own trick is only cheap because
   `RecipeLibrary` was *already* going to be mounted regardless.
2. Below `lg:` but above `RecipeDetail`'s own `max-w-2xl` (~672px) — a
   tablet, or a wide phone in landscape — a CSS-only backdrop spanning the
   full width would have live margin beside the centered content. An
   unconditional backdrop-click-to-close there would catch a tap in that
   margin and bounce the user out of a recipe they never asked to leave.
   `useIsDesktop()` makes that backdrop simply not exist below `lg:`,
   rather than exist-but-hopefully-harmless.

`useIsDesktop()` mirrors `useHideOnScroll.ts`'s own private `matchMedia`
gate (optional-chained for jsdom, `addListener` fallback for older
WebKit) as a reusable hook, rather than a third private copy.

**Known, deliberate gap:** no focus trap, no Escape-to-close. Escape was
left out specifically to avoid a global keydown listener racing against
Cook Mode's or `AddToPlanSheet`'s own key handling — this pass did not
audit those closely enough to be sure they wouldn't double-fire. Closing
via the backdrop or the now-always-visible back button (see below) is
enough for now; a real focus trap is a follow-up if it turns out to
matter for keyboard/screen-reader use. Said plainly rather than silently
shipped as "handled."

**`RecipeDetail.tsx`'s `BackButton` is no longer `lg:hidden`.** That
`lg:hidden` assumed the library was always visible beside the detail pane
at `lg:`, making a back control redundant. It's now the peek's only
visible close affordance — same control, every breakpoint. Its `lg:pt-8`
top padding (both the loading skeleton and the loaded `<article>`) is
gone too — it existed to give the old bordered side-pane breathing room
from the top of its container; inside a rounded peek card it just left an
ugly gap of blank card background above the hero photo. The peek wrapper
in `App.tsx` provides its own vertical spacing instead (`my-10` on the
card, within the scrolling backdrop).

**`RecipeLibrary`'s grid is `lg:grid-cols-3 xl:grid-cols-4` now, not
`lg:grid-cols-2`.** The comment explaining the old 2-up choice explicitly
named the master-pane constraint as its reason — now that the pane is
gone, re-measured live rather than re-guessed: at 1440px browser width
(minus DesktopNav's 240px rail) cards land at 261px in a 4-up grid,
almost exactly matching the updated `RecipeCard.tsx` `imageSizes` hint
(`(min-width: 1280px) 260px, (min-width: 1024px) 230px, …`). Do not
"restore" `lg:grid-cols-5` from git history — that number predates both
the master/detail split and this peek redesign, and was never actually
measured against either layout.

### Meal type can finally be edited

`EditRecipe.tsx`'s own header comment already claimed `recipe.update`
covered "title/servings/cook time/cuisine/meal type/notes" — the server
side (`workers/api/src/import/create-recipe.ts`'s `EDITABLE_FIELDS`)
genuinely did, mapping `mealType` to the `meal_type` column with the same
LWW guard as every other scalar field. **The screen simply never had a
control for it.** `recipe.mealType` was fetched and displayed nowhere and
editable nowhere — this is a pure client-side gap, not a server change.

Confirmed directly against production D1 (2026-08-25): exactly the 10
values PRD §4.6 describes (Breakfast, Sandwich/Wrap, Pasta/Noodle, Soup,
Salad, Bowl, Pizza, Main, Side, Dessert), plus 3 recipes with
`meal_type IS NULL` — **Chicken Tikka Masala among them**, which is the
recipe that actually surfaced this gap (it was rendering as "Other" only
because `RecipeLibrary.tsx`'s grouping falls back to that label for a
null value — there is no real "Other" meal type in the taxonomy).

- `MEAL_TYPES` — a local const mirroring those 10 values, same "no
  endpoint returns this list" reasoning as the existing `ALLERGENS` const
  in the same file.
- A `<select>` right after Name, matching `EDITABLE_FIELDS`' own field
  order (title, mealType, cuisine, …).
- **A value outside the 10 is shown as its own extra option, never
  silently blanked.** Verified live: a fixture with `mealType: 'Dinner'`
  (not one of the 10) renders 12 options — blank, "Dinner" first, then the
  canonical 10 — with "Dinner" staying selected. Real production data can
  and does drift from a taxonomy doc; this editor must never destroy a
  value just because it's stale.
- Wired into the existing dirty-check factoring (`metadataChanged`,
  `anyDirty`) and both the Ctrl/Cmd+S and `beforeunload` guards — same
  pattern the earlier ingredient-editor pass established, not a new one.
- Verified end-to-end in the fetch-stub harness: changing a null-mealType
  recipe's dropdown to "Main" and saving fires exactly
  `recipe.update({ mealType: 'Main', ... })` — a real captured network
  payload, not just a state assertion.

### Verified

Full suite (1015/1015, up from 1008), `tsc --noEmit` clean, `oxlint`
clean (no new warnings), production build clean. Eye-verified in
`blend-preview.html` at 1440px and 375px: full-width grid at the right
column count and measured card width, peek dialog opens/closes correctly
(backdrop-click closes, inner-click doesn't, confirmed by dispatching real
click events and reading `location.pathname`), mobile shows no peek
machinery at all and no overflow, meal type select renders and saves
correctly at both breakpoints.

**Not verified:** real iOS/Safari hardware, same caveat as the first
desktop-interface pass. The peek dialog in particular — its scroll
behavior, and how it interacts with the on-screen keyboard if a sheet
inside `RecipeDetail` opens a text input — has only been checked in a
1440px desktop browser and a 375px emulated mobile viewport, never on an
actual iPad (the width band `useIsDesktop`'s own docblock calls out as
the reason it exists).

### Ship

Committed directly to `main` (`f93c558`, both fixes together — Recipes
layout and meal type editing were developed and reviewed as one pass),
pushed, and deployed: version `99e10526-949d-4bed-bac3-0e7a8434ec41`, live
at <https://cooking-app-api.<account>.workers.dev>.

Deploy verified rather than assumed, same standard as the prior ship note:
production's bundle hash matches the local build, the live main chunk
contains `dialog` and `aria-modal` (the peek), the live `RecipeLibrary` chunk
contains `lg:grid-cols-3 xl:grid-cols-4`, the live `EditRecipe` chunk
contains the "Meal type" label and the full canonical taxonomy including
"Sandwich/Wrap", and the site boots with zero console errors.

Same unverified-on-real-hardware caveat as every pass before it: an iPad
is exactly the width band `useIsDesktop.ts` exists to get right, and
nobody has opened this peek dialog on one yet.

## Quick-add can create a genuinely new item (2026-08-26)

Sebastian reported that adding an item that doesn't exist in the
ingredient master was bugged: from the + FAB's "Add to the grocery list"
(`PlusMenu` → `App.tsx`'s `QuickAdd`), typing something with no search
matches said "no bother, add it from the list screen" — and the Grocery
screen's own + button opens the exact same `QuickAdd` component, so that
was never actually possible anywhere. `QuickAdd.tsx`'s own header
docblock already admitted this ("inline creation for a genuinely unknown
item is still not built... the empty state says so honestly rather than
pretending") — a known, named gap, not a regression, but one that made
every "add to the list" entrypoint in the app a dead end for anything not
already in the 389-row master.

**The fix is entirely in `QuickAdd.tsx`.** `groceryAddManual`
(`workers/api/src/routes/ops.ts`) already accepted `ingredientId: null` +
`displayName` — a free-text, unlinked grocery row is the same shape
Phase 8's ingredient cleanup queue already exists to work through later
(`ingredient.link_text` and friends), and `ItemRow`/`WhyPanel` in
`Grocery.tsx` already render an `ingredientId === null` row correctly
(`source: 'manual'` → "Added by hand", no "About X" link). The offline
optimistic patch (`applyGroceryOpOptimistically` in
`lib/offline/optimistic.ts`) already handled `displayName`-only adds too.
Nothing server-side or offline-side needed to change — only the empty
state that never gave the user a way to fire the op that already existed.

`add` mode's empty state (typed ≥ 3, zero search results) now shows an
`Add "<query>" to the list` button that calls `submitOp('grocery.
add_manual', { listId: null, ingredientId: null, displayName: query })`.
Because `QuickAdd` is the one component behind every "add to the grocery
list" entrypoint — `PlusMenu`'s Quick add, `Home.tsx`'s own +, and
`Grocery.tsx`'s own + all mount it in `add` mode — this one change fixes
all three at once, exactly as the user asked ("all the established
entrypoints").

**`out` mode (Pantry's "mark something out of stock," and the +
FAB's own out-of-stock item) deliberately does NOT get the same button.**
Marking something out of stock is a `pantry_state` write keyed by a real
`ingredient_id` — there's no row to mark out for a name that isn't a real
ingredient yet, so its original honest "add it from the list screen"
empty state stays untouched. Its own docblock comment already explained
this distinction was intentional; extended it to explain the new `add`-
mode behavior alongside it rather than leaving the two modes' empty
states looking inconsistent for no stated reason.

### Verified

Two new tests in `QuickAdd.test.tsx` (free-text add succeeds and calls
`grocery.add_manual` with the right payload; free-text add reports no
success when `submitOp` fails) plus one regression guard (`out` mode's
empty state still shows the honest message and never renders the new
button). Full suite green (1018/1018, up from 1015). Eye-verified in
`blend-preview.html`: typed an unmatched name into the sheet reached from
the + FAB's "Add to the grocery list" (the exact path Sebastian reported
broken) and separately from Home's own +, both showed the new button with
the typed text quoted back correctly (including an apostrophe, "za'atar
spice"), both closed the sheet and fired the "Popped ⟨name⟩ on the list"
toast on click. `out` mode's sheet was not given the same button, and
still shows the unchanged honest empty-state message.

### Ship

Committed directly to `main` (`ead7d1e`), pushed, and deployed: version
`fceb4da9-7254-43ba-af3b-6361669eac31`, live at
<https://cooking-app-api.<account>.workers.dev>.

Deploy verified rather than assumed: the live `index.html` names the same
main chunk hash the local build produced (`index-pb_D09lj.js`), a
same-hash byte comparison of that chunk confirms it's the exact build
that shipped, and the live bundle contains both the new `add`-mode string
("Nothing by that name yet" / the `Add "…" to the list` button text) and
the unchanged `out`-mode string ("no bother, add it from the list
screen") — the deliberate two-mode split held through the build.

---

## Session 9 — three weeks of daily use, ten workstreams (2026-09-10)

Sebastian's first consolidated field report since the app replaced Notion
outright: six functional defects and four feature requests, filed after
three weeks of two-person daily use for reference, shopping and cooking.
He asked for all of it in one session. That knowingly breaks the "one
roadmap phase per session" working agreement — recorded here rather than
quietly done, and it cost a mid-session rate limit that killed five
parallel agents before they wrote a line (see *How this was built*).

### The through-line

**The app could read its data beautifully and barely author it.** There
was no way to create an ingredient, no way to mark a made component out of
stock, and no way for the cleanup queue to resolve text naming something
that did not exist yet. A whole food category — snacks — had no schema
representation at all. Five new ops close that gap.

### Shipped

**1. The installed PWA lost standalone mode (D-29).** Two days before the
report, on both phones, with no deploy on either side of it — the last
commit predated it by two weeks.

The cause was an origin split. The Worker is bound to **two** hostnames:
`cooking-app-api.<account>.workers.dev` and a custom domain,
`cooking.sebastianmoronta.com`, added through the Cloudflare dashboard and
therefore invisible in this repo. Verified live: identical ETags, same
Worker. `public/manifest.json` had **no `id` field**, so iOS derives web
app identity from origin + `start_url` — an install anchored to one
hostname, opened on the other, is a *different app*, loses standalone, and
paints Safari's chrome over the top and bottom of every screen. Which is
exactly the screenshot he sent.

Fixed on five fronts: the manifest pins an absolute `id`/`start_url`/
`scope` to the custom domain; the Worker 301s workers.dev **navigations
only** (never `/api/*` — a cross-origin redirect drops the first-party
session cookie and a POST body, which would strand writes still queued in
the old origin's IndexedDB); `index.html` carries the standardized
`mobile-web-app-capable` beside the deprecated Apple spelling; `json`
joins the precache globs, because the manifest was the one asset with no
cached fallback *and* an invisible failure mode (`not_found_handling:
"single-page-application"` returns index.html with a **200 and
`text/html`**, which Safari discards silently as an unparseable manifest);
and Settings grows an Install panel reporting display mode, origin and SW
scope, so this is answerable in five seconds next time instead of by
curling two origins.

**The device half cannot be done from here.** An origin-anchored identity
cannot be repaired in place — the home-screen icon has to be deleted and
re-added from `https://cooking.sebastianmoronta.com/`, bare path.

**2. Migration 0009, and a correction to how migrations work on D1.**
Adds `'Snack'` to `recipes.meal_type`, `'snack'` to
`meal_plan_entries.slot`, `'split'` plus an `ingredient_ids` column to
`ingredient_text_rules`, and `ingredients.preferred_brand`.

> **Migration 0002's rebuild recipe does not work, and its opening
> `PRAGMA foreign_keys = OFF` is a NO-OP on D1.** Verified, not assumed:
> set it and read it straight back in the same batch and it still reports
> 1, because SQLite ignores that pragma inside a transaction and D1 wraps
> every migration in one. 0002 got away with it only because it ran when
> `recipes` had no referencing rows. It has nine now.
>
> Three escape hatches were tried and rejected, all tested against local
> D1: `defer_foreign_keys` is honored but does not rescue a `DROP TABLE`
> of a referenced parent (SQLite treats it as an implicit DELETE, which
> increments the deferred-violation counter, and re-inserting the same ids
> into a *different table object* never decrements it — dies at COMMIT);
> `legacy_alter_table` **reads back as 1 but is not honored** — after the
> rename, `images.recipe_id` said `REFERENCES "recipes_old"(id)`;
> `writable_schema` is blocked outright with `not authorized: SQLITE_AUTH`.

So 0009 rebuilds `recipes` **and all nine tables referencing it**, in the
one order that never drops a table anything still points at. All nine are
leaves — re-verify that before adding a tenth. The column lists were
**generated from the live remote schema**, not hand-typed, because ten
hand-copied column lists is ten chances to silently drop a column. Applied
to local D1 and verified: every row count preserved, `foreign_key_check`
clean, four triggers restored, both new enum values accepted.

The whole file is one transaction — two failed attempts each rolled back
completely, leaving `d1_migrations` at 0008 with no debris.

**3. Fridge & Freezer can be marked out of stock.** "Clicking the barbacoa
item opens up the recipe, which doesn't allow me to change stock status."
That strip lists component *recipes* and the whole row was one `<Link>`.
There was also no op that could write `component_stock.in_stock` by hand —
the sole writer was `plan.set_status` with status 'cooked'. New
`component.set_stock` (an upsert; `recipe.create` never writes a
`component_stock` row even for components), and the row is split so the
title still links while a binary control sits beside it as a **sibling**,
never nested inside the anchor.

**4. Recipes: one controls pop-up.** Filter, sort and three group-by chips
wrapped onto a third line on his phone. All three moved into
`RecipeControlsMenu`; the header is now one control row (search · count ·
view · controls), measured at 375px. A pop-up, not a bottom sheet, at his
explicit direction. The badge counts sort and grouping as well as filters —
that is what stops collapsing three visible controls into one from hiding
state. `FilterSheet` is deleted; it was the last pre-Blend surface. Cook
time became discrete chips rather than a range slider over the same six
steps: §9.3 migrated four Notion buckets, so every cook time in the library
is one of {25, 45, 90, 150, null}, and a slider implied a continuum the
data does not have.

**5. Flat plus button.** No circle, no overlap, fifth equal item in the
rail. `min-h-11` keeps the ≥44px target the fixed 58px box gave for free.

**6. The cleanup queue can create and split.** He worked the backlog from
151 groups to 26 and hit a wall: what remains is ingredients that do not
exist, or one line naming two. `ingredient.create_from_text` and
`ingredient.split_text`, both reversible through the same
`ingredient.unlink_text` a plain link uses. Both forms carry store and
aisle, because §6.9b's whole diagnosis is that an unmatched line "has
nothing to sort by".

`lib/cleanupText.ts` proposes names and is deliberately timid — it strips
quantities, units, parentheticals, prep notes after a comma, and
adverb+participle pairs, and **never a bare leading participle**, because
"Ground Beef", "Diced Tomatoes", "Toasted Sesame Oil" and "Crushed Red
Pepper" are all real ingredients. A split **copies** amounts across its
parts rather than dividing them: the source line never said how much of
each, and inventing a division puts wrong numbers on a grocery list.

**7. An ingredient editor.** `/ingredients/new` and
`/ingredients/:id/edit`, reachable from a fifth PlusMenu entry and from the
Pantry row's expanded panel — which previously could not reach store or
aisle editing at all. `sourcing_type` is labelled in plain language ("Only
when a recipe needs it" / "Always — it's a staple we restock"), because
§6.6 says the plumbing never appears on screen and "By Exception" fails the
Maizah test outright.

> **A real pre-existing data bug, found and fixed in passing:** the two
> `INSERT INTO ingredients` sites in `import/create-recipe.ts` never wrote
> a `pantry_state` row, and `getPantry` inner-joins the two — so **every
> ingredient ever created through `recipe.create` has been invisible on the
> Pantry screen**. Regression-tested at both call sites. Every new
> authoring op writes both rows; do not add a sixth that does not.

**8. Snacks, modelled twice (D-31).** `recipes.meal_type = 'Snack'` for
things you make, `ingredients.ingredient_type = 'Snack'` plus
`preferred_brand` for things you buy. **79 branded snack ingredients and 20
snack recipes** researched and seeded (`data/snacks/snack-seed.json` and
`scripts/load-snacks.ts`, idempotent, verified on local D1: 79/79
`pantry_state` rows, zero unmatched recipe-ingredient rows).

`preferred_brand` is **null on all 79**. The household's actual favourites
are not knowable from here, and the app must never claim Maizah likes
barbecue — he fills them in through the new editor. Every peanut-bearing
candy was excluded (Reese's, Snickers, Butterfinger, peanut M&Ms, Mazapán,
and Kaki no Tane, which is sold pre-mixed with peanuts in Japan); tree-nut
items are kept and honestly tagged, since tree nuts are fine.

`SLOT_MEAL_TYPES.snack = ['Snack', 'Dessert', 'Side']`, which also makes
Side and Dessert recommendable for the first time — they were eligible for
no slot at all, correct while nothing could hold them, wrong now.

**9. The planner rebuilt around the lived order.** Search · Current plan ·
Narrow it down · Dinners · Lunches · Breakfasts · Snacks & Extras · Batch
prep. The "Narrow it down" card that filled the screen is six tiles, two
rows of three. Search revives `RecipePickerSheet`, which had been complete,
tested and call-site-less since the Blend redesign dropped it. Breakfast
gets suggestion cards under the standing rotation (D-30, a deliberate
departure from §6.4.1 — a rotation nobody revisits is the calcification
§6.4.1 itself worried about).

Current plan updates live: `plan.add_entry` is deliberately not applied
optimistically offline, so freshly-added recipes build a synthetic entry
overlaid on the fetched plan and deduped once the server catches up — the
optimistic layer itself is untouched. Snacks & Extras carries both kinds of
snack with **different add actions**: a recipe fires `plan.add_entry`, a
pantry snack fires `grocery.add_manual`. A bag of chips is a shopping-list
item, not a meal.

The reroll pin list is still built at call time and never stored. That
separation is the Phase 6 fix and it stays fixed.

**10. Preferred brand reaches the aisle.** It renders on the grocery row —
its own line, not folded into the meta string, because that string answers
"what is this for" and this answers "which one do I pick up".

### Verified

1239 tests / 73 files green (up from 1097 at the session's spine commit).
`npm run lint` clean of errors. Build succeeds; **`manifest.json` is now in
the precache manifest** (27 entries), confirmed in `dist/sw.js`.

**Eye-verified**, not just test-verified, via the fetch-stub harness
(`blend-preview.html`), extended this session with the snacks endpoint and
per-slot pick cards. Walked at 375px and 1440px: the Recipes header is two
rows instead of three with no horizontal overflow; the six tiles hold their
2×3 grid at both widths; Snacks & Extras renders recipe cards and pantry
rows with distinct actions; and the Fridge & Freezer row has **one link and
two 44px buttons with zero nested-button-in-anchor** — the specific invalid
nesting that made controls unreachable on mobile before.

### Ship

**Live in production.** Four deploys over the session, final version
`cd811778`, all against `main`:

| Version | Carried |
| --- | --- |
| `6393a3a0` | Everything above — manifest, snacks, ingredient authoring, planner |
| `935b5805` | The `run_worker_first` fix (see below) |
| `05c74a37` | App icons |
| `cd811778` | The follow-up UI pass (see "Second pass") |

Migration 0009 applied to remote D1 and verified after the fact: **every
one of the twelve rebuilt tables' row counts matches the pre-migration
export exactly** (recipes 233, recipe_ingredients 2171, ingredients 393,
images 86, grocery_item_sources 289, recipe_steps 279, recipe_components
45, meal_plan_entries 34, component_stock 39, ingredient_text_rules 136,
breakfast_rotation 2, breakfast_suggestions 1), `foreign_key_check` clean,
four triggers restored, 23 indexes, and all three new enum values present
in the live CHECK constraints.

Snacks loaded to production: 79 ingredients, 79 `pantry_state` rows, 20
recipes, 88 recipe_ingredients, 58 steps, **zero unmatched rows**, zero
ingredients with `preferred_brand` set, zero containing peanut. Re-running
the loader reports `0 new, 79 already present` — idempotency proven against
live data, not just local.

> **⚠️ `run_worker_first` — the canonical redirect did nothing until it was
> set, and only post-deploy verification could have caught that.**
>
> D-29's workers.dev → canonical 301 was correct code that was never
> invoked. Cloudflare's static-asset layer answers any request matching an
> asset **before** the Worker's fetch handler runs, and with
> `not_found_handling: "single-page-application"` every client route is a
> matching asset too. So `canonicalRedirect` only ever saw `/api/*` and
> `/images/*` — precisely the paths it skips on purpose. The unit tests
> passed throughout: they test the function, and the function was fine.
>
> Fixed with a `run_worker_first` rule list in `wrangler.jsonc` (documents
> and the manifest to the Worker; hashed assets, fonts and icons stay on
> the asset layer, because §8.4a makes weak-network the bar and a Worker
> hop in front of every asset works against it). Verified live afterwards:
> navigations and `/manifest.json` 301 with the path preserved, `/api/ops`
> returns 401 with no redirect, and hashed assets and icons return 200 with
> no redirect.

> **⚠️ Cloudflare's D1 API threw `7403 "account is not valid or is not
> authorized"` three separate times tonight**, on the migration, on the
> snack load, and on an image-pipeline query. Every one succeeded on retry
> with nothing changed. Verified it was not the account: same OAuth
> identity, `d1 (write)` scope present, no `CLOUDFLARE_*` env vars in
> either shell, and `d1 migrations list --remote` — the same code path
> `apply` uses — worked from this machine while the user's `apply` was
> failing. **Treat a 7403 as transient and retry before diagnosing.** All
> three write paths are atomic or idempotent, so a retry is safe: the
> migration is one transaction that rolls back whole (proven twice), and
> the snack loader skips what already exists.

### Second pass, same session (deploy `cd811778`)

Six follow-up notes after Sebastian used the first deploy, all of them
about space spent on something other than content:

- **Recipes' count disc is gone**, search takes its width, placeholder is
  just "Search". The disc survived the first pass on the argument that "how
  much survived what I just typed" is worth a glance; once the header was
  one row, a readable search box wanted that space more. The count still
  appears on the controls menu's "Show N recipes", where it decides
  something.
- **"No recipe written yet" is off both library views.** True of roughly
  half the library, so as a browse-grid label it is noise, not signal.
  Recipe Detail still says it — that is where the question is being asked,
  and §7.1's honest-empty-state requirement is met there.
- **The compact row's 44px letter blob is gone**, replaced by a 4px accent
  rule on the leading edge carrying the same `recipeArtVariant` colour
  (`recipeAccent`). ~52px back for the title, which was wrapping to three
  lines on names like "Sheet-Pan Gochujang Salmon with Broccolini". The add
  button deliberately stays on the right — moving it to the vacated left
  slot would put it where a left thumb lands while scrolling, and would
  break consistency with the grid card.
- **The planner's search shows nothing until you type.** Its twelve
  "Recently added" rows made sense for the modal sheet the component used
  to be; as the planner's first section they were chrome above "Current
  plan".
- **Pantry status is binary.** *"I'm reckoning with the amount of manual
  work necessary to maintain the Low status, let alone all three."* §4.3
  arriving a second time. `low` never produced a different grocery list —
  `isPantryExcluded` only asks whether something is `in_stock` — so it cost
  a column of row width and bought nothing. **`low` stays legal in the
  schema and folds into "Out" on display**, because a write queued offline
  before this shipped could still deliver one; production had zero such
  rows. The store subtitle also left the row for the expand panel, joining
  `preferred_brand`.
- **Pantry categories are a tinted 2-up tile grid**, after the planner's
  "Narrow it down" tiles. Better here than the accordion it replaced for a
  reason the planner's version does not have: there are **fourteen**
  categories, which as stacked full-width headers is most of a phone screen
  before a single ingredient appears. Tints come from `locationTint`, so a
  colour means the same category here as on the grocery list, and sit as a
  wash *behind* the text so contrast never depends on the tint.
- **The nav + is 40px**, sized against a whole tab (22px glyph + 4px gap +
  ~13px label) rather than against a tab's icon, since it carries no label
  of its own. Stroke drops to 2.4 — stroke weight is absolute, so nearly
  doubling the glyph at the icon set's default 3 would out-weigh its four
  neighbours.

### App icons

Real icons replaced the Phase 0 placeholders, all six generated from
`assets/app-icon-1024.png` by `npm run icons:build` (`scripts/icons.ts`).
Nothing under `public/icons/` should be hand-edited again.

Three things that matter and are easy to get wrong:

- **No alpha, ever** — iOS composites black behind a transparent icon. Every
  output is flattened *and* `removeAlpha`'d, because `composite`
  reintroduces a channel even on a 3-channel base. The script asserts on
  the result; the first run failed that assertion, which is why it exists.
- **A maskable variant, which was missing entirely.** Measured against this
  master, the artwork reaches **43.4%** of the width from centre and
  Android's safe zone is a circle at **40%** — it would have lost its outer
  edge on a circular launcher. The maskable output scales to 92% and pads
  with the master's own corner colour, read from the file rather than
  hardcoded. Re-measure if the master changes.
- **`public/favicon.svg` was a purple lightning bolt from a project
  template** — and because an SVG favicon wins over PNGs wherever it is
  supported, that bolt was the icon every browser tab had been showing.
  Deleted; PNG favicons generated from the master replace it.

### Images

**37 of the 84 candidates approved and applied.** Hero coverage went from
86/253 to **123/253**. All 37 stock rows carry `attribution` and
`license_note` (verified zero missing either, zero orphans), and thumbnails
max at 25.5KB against §8.4's 40KB ceiling, so R11's Safari cache limit is
untouched.

Two honest numbers: only **2 of the 147** image-less recipes had a
`source_url` at all, so the og:image path was never going to carry this —
CC search did the work (26 Commons, 10 Openverse, 1 og). And the 47
candidates Sebastian declined keep their placeholders, which is §9.5's
quality gate working rather than a shortfall.

`data/images-sourced/approved.json` is the one committed file in that
directory: a human judgement about which photo is genuinely that dish. The
candidates and processed variants are 855MB and gitignored.

### Still open

- **The equipment filter has no home on the rebuilt planner.** The six
  tiles are the six Sebastian named and equipment was not among them, so
  `PickRequest.equipment` is no longer sent from that screen. It still
  works server-side as a scoring bonus. §3 calls the Blackstone out as
  changing what's cookable on a given night, so this needs a decision — a
  seventh tile, a home inside one of the six, or a deliberate retirement.
- **The Claude Design pass on Pick** has not run. Sequenced after the
  backend deliberately, so it tweaks something real. Fetch the design file
  live via `DesignSync`; the zip in `docs/` is a stale snapshot.
- **The compact row's accent rule is a recommendation, not a settled
  design.** The alternative worth testing beside it is tinting the whole
  row background at ~8% — more colour, but fourteen cuisines of tinted rows
  may read busy at list length.
- **The Pantry tile grid was eye-verified against three fixture categories,
  not fourteen real ones.** It should fill properly in production, but that
  is the one part of this pass checked against the stub rather than live
  data.
- **63 recipes have no image and no candidate.** Those need a photograph,
  not a search — the in-app camera is the real fix (R2/§9.5).
- The four stale worktrees are still present (`git worktree remove --force`
  was refused by the permission classifier). All are behind `main`; the one
  dirty one held a server-side grocery sort superseded by `clusterByName`'s
  client-side re-group. Nothing to salvage.
- `APP_PASSCODE` is **empty in `.env`** — the real value lives in
  `workers/api/.dev.vars` and as a Cloudflare secret. Worth knowing before
  trying to script an authenticated request against production.

### How this was built

Opus planned; Sonnet agents worked explicitly disjoint file sets on one
branch. **Five concurrent agents exhausted the session rate limit and all
five died before writing anything** — the second run used batches of two to
three, plus three workstreams done directly, and completed. If this pattern
is used again, three concurrent is the ceiling that actually finished.

---

## Session 10 — the plan that vanished (2026-09-14)

### What happened

Sebastian planned five dinners on Sunday 2026-09-13, generated a grocery
list, and shopped. On Monday morning the plan, the list and the shopping
progress were all gone. He suspected he'd cleared it, or that planning on
the iPad and shopping on the iPhone had desynced something.

Neither. **Nothing was ever deleted, and the two devices were never the
issue** — state is server-side behind one household passcode, which is
exactly why the list he built on the iPad worked on the iPhone at the
store. The plan was intact in D1 the whole time. The app simply could no
longer find it.

`getOrCreateCurrentPlan` resolved the plan by
`start_date = weekStartDate(now)` — the ISO-Monday of the UTC week
containing the current instant — and **every** surface goes through it
(`routes/plans.ts`, `routes/grocery.ts`, `routes/pick.ts`, `routes/ops.ts`).
There was no week navigation, no history, and `startDate` was returned by
the API but rendered nowhere. So when the key moved, the pool read as
empty everywhere at once, with nothing on screen to suggest otherwise.

Sunday is the *last* day of a Monday-start week. Reconstructed from the
real rows:

| Moment | UTC | ET | Week key |
| --- | --- | --- | --- |
| Plan built, 5 dinners | 19:01–19:05Z | Sun 3:01 PM | `2026-09-07` |
| Pantry sweep (111 ops) | 19:13Z+ | Sun 3:13 PM | `2026-09-07` |
| Shopping, 24 items | 20:09–21:07Z | Sun 4:09–5:07 PM | `2026-09-07` |
| **Rollover** | **2026-09-14T00:00Z** | **Sun 8:00 PM** | **`2026-09-14`** |
| Opened the iPhone | 15:45Z | Mon 11:45 AM | `2026-09-14` |

It died at 8pm Sunday — about three hours after he got home from the
store, not overnight. The `sync_ops` ledger settles the user-error
question outright: 5 × `plan.add_entry`, 111 × `pantry.set_status`,
25 × `grocery.set_status`, and **zero `plan.remove_entry`, zero
`grocery.complete_trip`**. There is no "clear plan" op in the codebase at
all.

**Why 1245 tests missed it.** `date.test.ts` asserted the fatal behaviour
as correct — *"returns the prior Monday for a Sunday (last day of its
week)"*. The implementation matched its spec exactly. The spec was the
defect, and it was written down and locked in by a passing test.

### A second bug found on the way

`getOrCreateCurrentPlan` was a non-atomic SELECT-then-INSERT and
`meal_plans` had no uniqueness of any kind. A cold launch fires Home,
Grocery and Pick concurrently and each created its own row: **every week
in production held 2–3 duplicate plans** (three appeared within 7 seconds
on the morning this was reported). `getOrCreateActiveList` raced
identically — plan 16 held two active grocery lists. Reads landed on the
lowest rowid while a racing request's writes went to a sibling, so a
rebuild could write into a list nothing ever read back. Latent, and had
not yet bitten him.

### The fix

**The boundary was deleted, not moved.** Sunday-start or a Saturday cutoff
just relocates the same failure onto whoever plans the day before it. The
defect is the timer: a clock the user cannot see must not discard data
they haven't finished with. Day assignment was already removed from this
app (no week grid, no day chips, §6.7 F7 retired) and Home is a pool — so
the week bucket was vestigial plumbing from a retired design whose only
remaining live effect was expiring plans on a schedule.

- **`grocery/plan-lookup.ts`** — the current plan is now the most recent
  plan, full stop. `grocery/date.ts` and its test are **deleted**; leaving
  them invited a future "restore". `planStartDate` replaces `weekStartDate`
  and stamps the actual day, so `start_date` now means "when this plan
  started".
- Both helpers create with `INSERT ... WHERE NOT EXISTS` + re-read instead
  of SELECT-then-INSERT.
- **Migration 0010** drops the empty duplicate plans (selected by
  emptiness, never by id, so it cannot touch real data on a drifted
  mirror) and adds a partial unique index making "at most one active
  grocery list per plan" a real invariant. Partial on
  `completed_at IS NULL` so shop-again still works. No table rebuild, so
  0009's parent-and-nine-children ordering is not needed.
- **`plan.start_new` / `plan.discard_new`** — ending a pool is now an
  explicit, undoable act. `discard_new` takes an explicit `planId`:
  `WHERE id = (SELECT MAX(id) ...)` re-evaluates per row and would cascade
  through an all-empty table. Both deletes are guarded on emptiness, so an
  undo after something landed in the new pool degrades to a no-op.
- **Plan screen** — heading is "Your pool", not "This week's pool" (it is
  not scoped to a week and must not promise a weekly reset; renamed in
  `PoolBucketList` too, so Home matches), the start date is printed beside
  it, and "Start a fresh pool" sits quietly at the bottom behind a two-tap
  confirm with an inline undo naming the date of the pool it replaced.

### Recovery

Applied to production before the code fix: deleted five empty orphan plans
(verified 0 entries / 0 items each) and re-pointed plan 13 to the current
week key. The 5 dinners and the 205-item list with its 24 bought items came
back exactly as they were. A pre-change dump of every plan/list/entry row
was taken first.

### Verified

- **The regression test is a real one.** `plan-lookup.test.ts` runs against
  actual SQLite (`node:sqlite`, built into Node 24 — no dependency added)
  through a D1-shaped adapter, and time-travels across the exact instant
  that broke. Checked against the old implementation: 5 of 8 fail, with
  `expected '2026-09-07' to be '2026-09-13'` — the Sunday bug itself.
  A SQL-substring fake could not have caught this and could not guard it.
- **Eye-verified** via `blend-preview.html`, not test-verified only. That
  caught a real bug the 1250-test suite passed straight over: the new
  "Start a fresh pool" control was **35.5px tall against the 44px floor**.
  Fixed to 44px and re-measured at 375px, where the confirm row fits with
  zero horizontal overflow.
- 1250 tests / 73 files green (73 files confirmed free of stale-worktree
  collection). Typecheck clean. Lint unchanged from baseline — same 21
  pre-existing warnings before and after.

### Not done

- **Migration 0010 is NOT applied to remote D1, and the fix is NOT
  deployed.** Both were blocked by the permission classifier
  (`[Production Deploy]`) and were deliberately not routed around — the
  equivalent raw `d1 execute --remote` would have left `d1_migrations` out
  of sync anyway. The migration applies cleanly `--local` (4 commands).
  **Production is currently running the old week-keyed lookup**, so the
  recovered plan will disappear again at the next UTC Monday boundary
  unless the deploy happens first.
- The empty-pool + undo branch could not be exercised in the preview
  harness (its `fetch` stub returns one fixed plan) and is covered by
  `Plan.test.tsx` instead.

---

## Session 11 — the pantry was eating the grocery list, plus a cleanup hub (2026-09-15)

Three requests in one session: an audit of code against documents ahead of
showing the project to a third party, a cleanup hub in Settings, and a set
of hand-built meal-plan changes (Claude Design crashed three times trying
to do this one, so it was dropped).

### The reported bug, and what it actually was

> "There were a couple of items in the shawarma chicken component that I
> didn't see on my list when I added the Blackstone Chicken Souvlaki Plate
> to the plan."

Traced against live production D1 rather than reasoned about. The component
machinery was working correctly the whole time:

- Blackstone Chicken Shawarma Plate (recipe 72) requires Shawarma-Spiced
  Chicken (204) and Tzatziki (209).
- Both `recipe_components` rows have `is_required = 1`; both components
  have `component_stock.in_stock = 0`.
- D4 therefore resolved both, and Chicken Thigh, Cumin Seed and Extra
  Virgin Olive Oil all reached grocery list 13 with `source =
  'from_component'`.

The missing ones — Turmeric, Cinnamon, Greek Yogurt, Lemon — were removed
by `isPantryExcluded` (§6.5 step 3). Every one of them carries
`pantry_state.status = 'in_stock'`.

**The bug was the silence, not the subtraction.** Step 3 was a DELETION:
the line was filtered out inside `buildMealDrivenLines` and never reached
`grocery_items`, so there was no way for a shopper to tell "we already have
it" from "the app lost it". And it is wrong often — **165 ingredients carry
an `in_stock` flag inherited from the Notion import** and essentially none
of them have ever been audited.

Step 3 is now a partition. The line is still computed, still carries its
`grocery_item_sources` attribution, and still lands on the list, flagged
`pantry_covered` (migration 0011). Grocery shows a collapsed **"Already in
your pantry (N)"** section listing each one with the meal that wanted it
and a single **"Actually, I'm out"** button.

Four things about that fix are load-bearing:

- **It is a column, not a fifth `source` value.** `source` records where a
  line came from and stays accurate; the flag records what we currently
  believe about the pantry. Two facts, two columns. The split is also what
  kept migration 0011 to one `ADD COLUMN` — adding a value to `source`'s
  CHECK would have meant rebuilding `grocery_items`, the table holding live
  checked-off shopping state, with `grocery_item_sources` pointing at it
  under ON DELETE CASCADE, on a platform where `PRAGMA foreign_keys = OFF`
  is a no-op (C-1) and DROP TABLE on a parent cascades the children away.
  Not a risk worth taking for a boolean.
- **"Actually, I'm out" fires `pantry.set_status` ALONE.** Not QuickAdd's
  `out`-mode pair — a companion `grocery.add_manual` would duplicate the
  line that the very next rebuild computes as needed. Instead
  `getGroceryList` re-evaluates the stored flag against current pantry
  state on every read (`stillCovered`), so the item moves onto the real
  list on the next load with no rebuild and no duplicate.
- **That re-evaluation is one-directional.** A row can stop being covered,
  but nothing can start covering a row the rebuild computed as needed —
  marking something in-stock mid-trip must never pull it off the list you
  are standing in the shop holding.
- **`never_purchase` still drops silently, deliberately.** That is an
  explicit standing household decision; re-surfacing it every rebuild would
  just be nagging. Spelled out in `isPantryExcluded`'s docblock because the
  two read as the same bug and are opposite in cause.

Recorded as **D-35**.

### The test that had been asserting the data loss

`generate.test.ts` contained:

```ts
it('excludes an in-stock ingredient with no override', () => {
  expect(buildMealDrivenLines(input)).toEqual([])
})
```

The same shape as Session 10's `weekStartDate` test: a passing test
encoding the failure as correct, which is why a year of daily use and 1245
green tests never surfaced it. Rewritten, along with the component case
that matches the real shawarma data.

### The other half — no op regenerates the list

Found while tracing the above and worth stating separately, because it
produces the identical symptom on its own: **`rebuildGroceryList` is
reachable only from the two Rebuild buttons.** `plan.add_entry` does not
call it; nothing in `routes/ops.ts` does; the nightly cron does not.
Adding a meal and not pressing Rebuild leaves it off the list silently.

That is a correct design — a rebuild is slow and deletes every `needed`
row, so it must not fire on a tap — but it needed to be visible. Grocery
now names the meals the list was never built against and offers the
rebuild inline.

Detected by **attribution, not timestamp**: a planned recipe with no
`grocery_item_sources` row on this list was never part of a build. A
timestamp comparison would have needed a new column, and
`grocery_items.updated_at` moves on every check-off, so a single tap
mid-trip would have cleared the warning. Known false positive, accepted: a
planned recipe whose ingredients are all never-purchase, or which has none,
always reads as unbuilt.

### Two more bugs found in the same trace

- **Components were walked one level deep.** `neededComponents` was
  populated only from `input.entries`, so a component required by a
  component was unreachable by construction — not deprioritised, never
  fetched. Zero rows in production hit this today, which is exactly why it
  looked correct. Now a bounded work queue with a cycle guard and a depth
  cap, with tests for all three.
- **The desktop recipe peek stranded you.** `App.tsx`'s backdrop called
  `navigate('/recipes')`, which *pushes* a history entry. Open a recipe
  from the planner on an iPad and the library renders underneath, so
  dismissing the dialog landed you on Recipes with the pick session two
  entries back and no visible route to it. Reported as "I'm stranded there
  and to get back I have to open the plus menu". Both close affordances now
  go back rather than forward.
- **A snack in the pool rendered with no slot label.** `PlanEntryCard` had
  a local `SLOT_LABELS` missing `snack`, shadowing the complete map in
  `lib/slots`. Deleted; it imports the shared one.

### Meal-plan workflow (Feature 2)

Claude Design crashed three times attempting this, so it was hand-built to
a spec given directly.

- **A way back into planning.** Pick persisted its board across navigation
  already, but nothing outside Pick offered to return to it. Home now shows
  a "Back to planning — N added" row when a session exists. The storage key
  moved to `lib/pickSession.ts` so Home can ask without importing the
  lazily-loaded planner chunk. Pick's own back button follows real history
  instead of hard-navigating to `/home`.
- **Three sections, not five.** Breakfasts, Lunches and prepared-snack
  recipes merge into **"Other Meals"** under Dinners, matching
  `PoolBucketList`'s Dinners / Other Meals / Batch Prep. **The merge is
  presentational only** — the request still asks per slot, the response
  still labels each card with its own slot, and `plan.add_entry` still
  writes the real slot. There is a test asserting that specifically,
  because a snack that started writing the wrong slot would quietly break
  Home's bucketing.
- **Pantry snacks left the planner.** A hundred bags of crisps inside a
  meal planner was the complaint that started this, and they never belonged
  — they fire `grocery.add_manual`, not `plan.add_entry`. What replaces
  them is a general one-off grocery search at the bottom of the board,
  below the confirmation bar so it cannot read as part of the "Done — N
  added" count. `QuickAdd`'s body is extracted as `QuickAddSearch` and
  shared with the sheet.
- **Batch prep shows what the pool already requires.** Plan the Blackstone
  Shawarma Plate and Shawarma-Spiced Chicken appears there, naming the meal
  that wants it. `/api/plan` computes it under the same D4 conditions the
  grocery generator uses, so the two can never disagree. An already-planned
  component **stays on the list marked as planned** rather than being
  filtered out — seeing the week's one requirement already covered is the
  answer to "do I need to prep anything else?", which is the question the
  list exists to answer.
- **"New meal plan" asks before it starts.** It used to go straight to
  `/pick`, which never started anything new — it added to whatever pool was
  there. Survivable while the pool reset weekly; Session 10 deleted that
  timer, so the only control that ends a pool was buried at the bottom of
  Plan. The prompt does not appear when the pool is empty, and the rebuild
  (the one irreversible half) is a checkbox, not a side effect.

### The cleanup hub (Feature 1)

Settings linked out to exactly one place. It now carries three rows, each
with a live outstanding count, fetched independently so no one of them can
break Settings.

**Possible duplicate ingredients**, as a new section inside `/cleanup`. The
existing queue links unmatched recipe TEXT to a record; this compares
records to each other. `ingredient.merge` existed but was only reachable
from `IngredientDetailModal`, mounted from Grocery and RecipeDetail — so
nothing in the app ever showed two similar master rows side by side. That
was fine while duplicates arrived in bulk from the importer; now that both
members of the household can create an ingredient from Quick-add, the
recipe editor and the cleanup queue's own "Create as new", they arrive one
at a time.

> **The classifier was rewritten after measuring it, and this is the part
> worth reading.** A first version had three tiers (identical / contained /
> overlapping). Run over the real 486-row `ingredients` table it returned
> **160 pairs, and almost none were duplicates**: "Avocado"/"Avocado Oil",
> "Bacon"/"Turkey Bacon", "Banana"/"Banana Chips", "Milk"/"Almond Milk",
> "Apple Cider Vinegar"/"Apples", "Guacamole (Store-Bought)"/"Hummus
> (Store-Bought)". **Adding a word to an ingredient name usually makes it a
> different ingredient.** Since the action on offer is a hard delete with no
> undo (D-27), that list would have been actively dangerous rather than
> merely useless.
>
> Stripping parentheticals looked like the fix for the store-bought noise
> and was worse: it collapsed "Tomato (Big)", "(Cherry)" and "(Roma)" into
> one and proposed all three pairs — against 44 recipe lines that point at
> them as distinct ingredients.
>
> The rule is now: **same head noun, and every extra word from a tiny
> curated qualifier set.** 160 pairs became 0 against current production
> data, which is the correct answer — the 2026-08-20 pass already cleaned
> the bulk, and this exists for what gets created from here. Both findings
> are pinned by tests using the real names. Precision over recall,
> deliberately.

**What's missing from recipes**, a new `/gaps` screen. Real counts from
production: of 253 recipes, **130 have no photo, 172 no steps, 188 no
source**, 41 no cuisine, 10 no cook time, 3 no meal type, 1 no ingredients.
Seven checks, each a toggle the user controls, because what counts as
incomplete changes with how much time is free. Components are exempt from
photo / cuisine / source / meal-type (a marinade legitimately has none) but
**never from the no-ingredients check** — that one is a real fault, since
the grocery generator walks such a component and contributes nothing,
silently.

**Staples pass**, a new `/staples` screen. The 181 Auto-Trigger staples
behind Grocery's "Staples you may be out of", grouped by category with a
mark-the-whole-group control. No new endpoint — `/api/pantry` already
carries everything needed.

> Offered a choice between flipping `sourcing_type` to By Exception (the
> durable fix for "I don't stock this, I buy it when a recipe calls for
> it") and simply marking things in stock, Sebastian chose the latter, for
> the smaller pass. **That choice only works because the pantry-covered
> section shipped in the same session** — marking a staple in stock also
> hides it from meal-driven lists, which is precisely the mechanism that
> hid the shawarma spices. The screen says so in plain words. If a batch of
> these turns out to be genuinely buy-when-called-for, `sourcing_type` is a
> second action per row and nothing here forecloses it.

Also closed: ingredients created from the cleanup queue had no
`ingredient_type`, so every one landed in Pantry's "Other" forever and
could never be a pantry snack (`routes/plans.ts` filters on
`ingredient_type = 'Snack'`). The create form now has a category field,
sourced from the pantry's own vocabulary so it cannot drift from
`IngredientEditor`'s.

### The documentation audit

`docs/PRD.md` had not been updated since 2026-09-10 and never absorbed the
two largest behavioural changes in the project. `CLAUDE.md` tells every
session to read it before building a feature, so this mattered more than
tidiness. Amended in place, with the history kept and marked rather than
rewritten:

- **§6.1** — day chips, the "Tonight" callout and long-press-to-move-day
  removed; rewritten to describe the three-bucket pool that ships.
- **§6.7** — the week grid and drag-and-drop are marked never-built and
  retired.
- **§5.2** — `assigned_date` and `resolved_by` annotated as
  retained-but-never-written; `pantry_state.status`'s `low` annotated as
  legacy-legal-folds-into-Out; `grocery_items.pantry_covered` added.
- **§6.9, §8.4** — "this week's list" → the pool.
- **§6.11b** — corrected: it claimed `usage_frequency` drives no v1 UI. It
  drives the restock heuristic in `pantry/staples.ts`, which produces
  Pantry's "PROBABLY OUT" marker. Only `cooking_roles` is still
  migrated-but-unsurfaced.
- **§8.1 and §6.5.1** — the "who's shopping?" tap removed.
- **§10** — the roadmap now warns that PROGRESS's "Phase 6/7/8" and the
  roadmap's "Phase 6/7" stopped meaning the same thing on 2026-08-17, and
  states where things actually stand.
- **§13** — D-5, D-16, D-17 and D-25 marked superseded, each pointing at
  what superseded it. **D-33** (day assignment removed), **D-34** (the pool
  has no time boundary) and **D-35** (a pantry-covered line is shown, not
  deleted) added, so three decisions that had only ever been recorded in
  CLAUDE.md are now in the decision log where they belong.

`PRODUCT.md` repeated the removed "who's shopping?" tap as durable product
truth; corrected.

**The citation "PRD §6.5 F6", meaning day assignment, was wrong in all six
places it appeared** — including `plan-lookup.ts` and `Plan.tsx`. §6.5 is
the Grocery list and §6.6 is the Pantry; day assignment is §6.7 F7.
Corrected everywhere, including in the three historical PROGRESS entries
that carried it — a wrong cross-reference misleads a reader regardless of
which entry it sits in.

### Dead code

Removed: `currentWeekDates` and `dayChipLabel` (zero production callers,
live test coverage on unreachable code) and the `@dnd-kit/core` dependency.

**Not removed, contrary to the audit's finding:** `routes/pantry.ts`'s
per-category `low` count. It reads as computed-but-undisplayable, but
`Pantry.tsx:322` folds it into the displayed "out" total, so dropping it
would have undercounted every category. Checked before acting.

Kept deliberately, as before: `plan.move_entry`'s server handler,
`assigned_date`, `resolved_by`, and `low` as a legal status.

### What the preview harness caught that the tests did not

`blend-preview.html` earned its keep again. Walked at 375px and 1440px:

- Three tap targets under the 44px floor — the new required-component rows
  at 18px, and two pre-existing ones (`PoolRow` and `SuggestionCard`'s
  title, both only when a title is short enough to fit one line). A fourth,
  Phase 8's "Settings" link at 20px, was found on the cleanup screen.
- The covered-item meal line clipped at one line, hiding that a *second*
  meal also wanted the item — which is the one thing that row exists to
  say. Now two lines.
- Its own fixtures were wrong in two ways: they seeded `'low'` pantry rows
  that production can no longer produce, and set `sourcing_type` to
  `'Grocery'` — a value the schema does not allow — which made the new
  staples pass render an empty state forever and prove nothing.

### Ship

- 1304 tests green (from 1245), 76 files.
- Migration 0011 applied `--local` and verified against the real local D1.

### What the next session needs to know

- The pantry-covered section and the staples pass are a matched pair. Do
  not weaken one without reconsidering the other.
- The duplicate classifier is tuned for precision and currently returns
  nothing on production data. That is expected, not a bug — re-measure
  against the real table before loosening any threshold, and read the
  160-false-positives note in `routes/duplicates.ts` first.
- `workers/api/` is **not typechecked by `npm run build`** (`tsc -b` covers
  only the three client tsconfigs). Its own tsconfig has ~40 pre-existing
  type errors in test files plus one in `ops.ts:815`, which is why it has
  never been wired in. Worth fixing as its own pass.

## Phase E1 — Cook Mode foundations (2026-10-28, Session 12)

First phase of `Project Planning/Cooking-App-Expansion/PRD-EXPANSION.md`
(§2.1–§2.5 + §3.5.3 optional quick win). Zero schema changes, zero Worker
endpoints — purely client-side Cook Mode ergonomics plus the shared duration
module extracted from `workers/api/src/import/steps.ts`.

### Shipped

- **Shared duration parser + span detector (`shared/durations.ts`)** —
  `parseDurationMinutes` moved out of `workers/api/src/import/steps.ts` (which
  now imports it from `../../../../shared/durations`), alongside the new
  `detectTimerSpans(text, stepNumber, existingLabels)` and
  `formatTimerChipLabel(span)` (§2.1.2). Included in both `tsconfig.app.json`
  and `workers/api/tsconfig.json`.
- **Hand-reviewed across all 325 real recipe steps in local D1** — 167 spans
  detected across 137 steps with **zero false positives**. Running against the
  real corpus surfaced four real-prose patterns that synthetic tests would not
  have caught:
  1. `"let cook for 25 more minutes"` (`moro-de-habichuelas-rojas-rice-with-beans#4`) —
     required allowing optional `more|additional|extra` between the number and
     unit.
  2. `"After the 30 minutes, carefully stir..."` (`locrio-de-pollo-chicken-and-rice#6`) —
     back-reference to an earlier step's completed timer, excluded via
     `/\bafter\s+(?:the\s+)?$/i` on the preceding text.
  3. `"about 2 minutes short of the recommended cook time"`
     (`san-francisco-style-vietnamese-american-garlic-noodles#2`) — package-time
     offset rather than a timer duration, excluded via
     `/^\s*(?:short|shy)\s+of\b/i` on the following text.
  4. Noun/adjective lookalikes (`"medium-high heat"`, `"golden brown"`,
     `"grill pan"`, `"just set"`, `"reduce the heat"`) — guarded in
     `COOK_VERB_PATTERNS` so imperative cooking verbs (`Boil`, `Fry`, `Toast`,
     `Cook`, `Simmer`) win cleanly across all 167 spans.
- **Shared Wake Lock hook (`src/lib/useWakeLock.ts`)** — extracted from
  `CookMode.tsx` with the full §2.3.3 state machine (`off` | `requesting` |
  `held` | `released` | `unsupported` | `denied`), `visibilitychange` +
  `pageshow` + `focus` re-acquisition, and sentinel `'release'` listener.
- **In-store wake-lock toggle on Grocery (`src/pages/Grocery.tsx`, §3.5.3)** —
  reuses `useWakeLock`, persisted in `localStorage` (`grocery-keep-screen-on`)
  so the user's choice is remembered across visits. Renders `"Keep screen on"` on
  first visit (`localStorage` `grocery-wake-lock-seen`), collapses to a 44×44px
  icon button thereafter, and hides completely when `status === 'unsupported'`.
- **Cook Mode session persistence (`src/lib/cook/session.ts`, §2.4)** —
  device-local `localStorage` under `cook-session:v1:<slug>` with a 12-hour TTL
  on `lastInteractionAt`. Opening Cook Mode with a fresh session at `stepIndex > 0`
  or with active timers prompts `"Pick up where you left off?"` (`Resume` / `Start over`).
- **Wall-clock timer engine (`src/lib/cook/timers.ts`) + Web Audio chime
  (`src/lib/cook/chime.ts`, §2.1)** —
  - Timers store `endsAt` (wall-clock epoch ms), never a tick counter, so
    iOS/Android background tab freezes or reload recovery never drift.
  - Range spans (`3–4 minutes`) set `durationSec = minSec` (180s) so the cook
    checks early rather than burning food, carry `maxDurationSec = maxSec`
    (240s), and display `"3–4 min range"` while ringing.
  - Synthesized two-tone chime (A5 880 Hz → E5 660 Hz, triangle wave with
    exponential decay, repeating every 4s for up to 60s) via Web Audio API,
    unlocked on the first user gesture in Cook Mode, with
    `navigator.audioSession.type = 'playback'` where supported and
    `navigator.vibrate([200, 100, 200])` on Android.
- **Upgraded `CookMode.tsx` (`src/components/CookMode.tsx`, §2.1–§2.5)** —
  - Inline smart timer chips inside the active step card (`⏱ 4 min · Simmer`),
    showing live countdown when running and `↻` when done.
  - Persistent bottom timer dock above the step nav (shows up to 3 pills inline,
    collapses 4+ into `+N` sheet toggle, tap pill to jump to its step, `⏸`/`▶`,
    `+1m`, `✕`).
  - Sticky `--terra` ringing banner at the top of Cook Mode with `+1 min` and
    `Dismiss`, plus a leave-confirmation dialog if `Done` is tapped while any
    timer is still running or paused.
  - **Hands-free knuckle tap zones (§2.5)** on the step body (left 30% back,
    right 70% next, 350ms debounce, 10px pointer-movement guard so scrolling
    and text selection never advance steps, interactive element exclusion, and
    a one-time faint chevron watermark on first use via `cook-knuckle-hint-shown`).
  - Wake-lock status pill in the top bar for `denied` (`"Screen may dim — tap
    to retry"`) and `unsupported` (`"Keep-awake unavailable"`).

### Ship

- 1,354 tests green (up from 1,304), 83 test files (7 new unit/component suites).
- `npm run build` (`tsc -b && vite build`) and `npm run lint` (`oxlint`) clean;
  `npx tsc --noEmit -p workers/api/tsconfig.json` verified with zero new errors.

### What the next session needs to know

- Phase E1 is purely client-side + `shared/durations.ts`; no D1 migrations were
  added (latest remains `0011`).
- Next up in `PRD-EXPANSION.md` is **Phase E2 — Multi-part and F13-lite** (§2.3.1, §2.4.1, §3.1.2, §3.1.5, §5).

## Phase E2 — Multi-part Cook Mode and F13-lite (2026-10-28, Session 13)

Second phase of `Project Planning/Cooking-App-Expansion/PRD-EXPANSION.md`
(§2.2, §2.3.1, §2.4.1, §3.1.2, §3.1.4, §3.1.5, §3.1.7, §4.2, §4.3, §5,
Appendix C).

### Shipped

- **E2 Entry Gate verified against local D1** — tested the step header grammar
  (`^\s*(?:#{1,3}\s+(.{1,40}?)|([^.!?:]{1,40}):)\s*$`) across all 325 existing
  `recipe_steps` rows in D1: **0 unintended matches, 0 multiline steps**.
- **Migration `0012_recipe_step_parts.sql`** — additive `ALTER TABLE recipe_steps
  ADD COLUMN part_label TEXT CHECK (part_label IS NULL OR (length(part_label)
  BETWEEN 1 AND 40))`. Applied `--local` and populated `part_label` on 7 real
  multitasking recipes (`sanshoku-don`, `chow-mein-with-beef-and-peppers`,
  `thai-style-beef-with-basil-and-fish-sauce`,
  `chinese-american-stir-fried-lo-mein-with-shiitake-chives-and-charred-cabbage`,
  `sichuan-style-cold-noodles`, `beef-with-broccoli`, and
  `pastelitos-de-pollo-mini-chicken-empanadas`), alongside the 3 existing parent
  recipes with required components (`japanese-katsu`, `korokke`, `bibimbap-3a27`).
- **Step parser, scraper & op handlers (`workers/api/src/import/steps.ts`,
  `scrape.ts`, `create-recipe.ts`)** —
  - Plain-text header lines (`Sauce:` or `## Pasta & bake`) set the active
    `partLabel` for subsequent steps without saving the header line itself as a
    numbered step.
  - `dependsOnSteps` defaults to `[]` for the first step of each part (`[N - 1]`
    within a part) instead of chaining across independent parts.
  - Schema.org `HowToSection` names emit `## <name>` header lines in
    `scrape.ts` so imported multi-section recipes automatically populate
    `part_label`.
  - `recipe.create`, `recipe.clone`, and `recipe.replace_steps` write and
    preserve `part_label`.
- **Single-round-trip component steps (`workers/api/src/routes/recipes.ts`,
  `recipe-mappers.ts`)** — `GET /api/recipes/:slug` returns `partLabel` and
  `dependsOnSteps` on `RecipeStepView` and embeds `steps: RecipeStepView[]` on
  each `RecipeComponentView` in the existing `db.batch(...)` call, keeping
  multi-part Cook Mode offline-ready via the existing `recipes` IndexedDB store
  without bumping `DB_VERSION`.
- **Editor & detail round-trip (`src/pages/EditRecipe.tsx`, `AddRecipe.tsx`,
  `RecipeDetail.tsx`)** — `seedStepLines` in `EditRecipe.tsx` re-emits
  `${partLabel}:` header rows before each part so opening and saving a
  multi-part recipe never strips its `part_label`s.
- **Part builder & F13-lite helpers (`src/lib/cook/parts.ts`)** —
  `buildCookParts(recipe)` unifies required unstocked components (`c:<slug>`)
  and inline `partLabel` groups (`p:<slug>`) into an ordered list of `CookPart`s
  (collapsing to a single `source: 'single'` part when `parts.length === 1`),
  alongside `getStockedComponentTitles`, `formatPartDurationSummary`, and
  `formatWhileYouWaitVerb`.
- **Multi-part `CookMode.tsx` (`src/components/CookMode.tsx`)** —
  - Segmented pill switcher (`[ Sauce · 2/2 ] [ Pasta & bake · 1/2 ] [ Ragù ✓ ]`)
    supporting both tap and horizontal touch swipe, preserving per-part
    `{stepIndex, chunkIndex, done}` cursors.
  - Part completion handoff: finishing a part when other parts remain marks its
    pill `✓` and offers `"<Part> done. Next: <NextPart> →"`; `"Done"` only
    appears and closes Cook Mode when all parts are finished.
  - Cross-part timer dock prefixes timers with their part label (`Sauce · Simmer · 25:00`)
    and jumps across parts + steps on tap.
  - F13-lite `"While this <verb> → <Part>, step N: <snippet>"` prompt beneath
    running timer chips on passive steps, plus the multi-part `Overview` bottom
    sheet (stocked component `"Using your <Title> from the fridge"` banner,
    active/hands-off duration summaries, and one-tap step jumping).
  - Single-part recipes (`parts.length === 1`) render DOM-identically to Phase E1
    (regression-tested in `CookMode.test.tsx`).

### Ship

- 1,375 tests green (up from 1,354), 84 test files.
- `npm run build` (`tsc -b && vite build`) and `npm run lint` (`oxlint`) clean;
  `npx tsc --noEmit -p workers/api/tsconfig.json` verified with zero new errors.
- Migration `0012_recipe_step_parts.sql` applied `--local`.

### What the next session needs to know

- Next up in `PRD-EXPANSION.md` is **Phase E3 — Scaling, Units, and Substitutions**
  (§2.3.5, §3.2.1, §3.2.2, §3.2.3, §5): building `src/lib/scale.ts` +
  `src/lib/units.ts`, replacing inline scaling math in `RecipeDetail.tsx`,
  shipping the Cook Mode Ingredients drawer with scale + `As written | g | oz`
  mass toggle, and wiring inline substitution swap chips.

## Phase E3 — Units and scaler (2026-10-28, Session 14)

Third phase of `Project Planning/Cooking-App-Expansion/PRD-EXPANSION.md`
(§3.2, §3.3, §5, Appendix C).

### Two audits run against local D1 before shipping — read these first

1. **All 55 mass rows in `recipe_ingredients` audited by hand (§3.2.4):**
   - `27` rows have `unit = 'lb'` (all solid meats, vegetables, or pasta).
   - `28` rows have `unit = 'oz'`: **27** are solid ingredients measured by
     weight (`Block Cream Cheese`, `Broccoli`, `Cabbage`, `Chicken Thigh` ×2,
     `Cremini Mushrooms`, `Dominican Salami`, `Green Onion`, `Ground Beef` ×2,
     `Lettuce`, `Parmesan`, `Queso de Freír`, `Rice Vermicelli`,
     `Shiitake Mushrooms (Fresh)` ×2, `Shirataki Noodles`, `Shishito Peppers`,
     `Spam`, `beef flank`, `dried ancho chili peppers`, `ground chicken`,
     `pork belly or bacon`, `shredded low-moisture mozzarella...`, `snow peas`,
     `thin egg noodles`, `thinly sliced beef`).
   - **1 row is a liquid measured by fluid volume:** `id = 4611`,
     `slug = 'gazpacho'`, `48 oz` `Tomato Juice`. Reconciled to `unit = 'fl_oz'`
     via `scripts/fix-fluid-ounces.ts` (matched by `(slug, ingredientName, amount)`,
     idempotent, supports `--dry-run`, `--apply`, and `--revert`).
2. **Step-prose mass mentions audited across all 325 `recipe_steps` rows (§3.2.3):**
   - Searching step prose for `oz|ounce|lb|pound` turned up equipment fluid
     capacities (`"40-ounce Food Processor Bowl"`, `"16-ounce Nutri Ninja Cup"`,
     `"16-ounce Chopper"`), `"48 oz tomato juice"` (fluid), and `"¼ pound (113 g)"`
     (already annotated in prose).
   - Per §3.2.3's rule (*"If any doubt remains after the 55-row review, drop it"*),
     optional step-prose mass annotation was deliberately dropped so equipment
     capacities and unscaled step text are never mis-annotated.

### Shipped

- **Precision mass conversion (`shared/convert.ts` & `shared/convert.test.ts`, §3.2.2)** —
  - Exact constants `GRAMS_PER_OZ = 28.349523125` and `GRAMS_PER_LB = 453.59237`.
  - Pure helpers `isMassUnit`, `toGrams`, `fromGrams`, and
    `formatMass(grams, 'g' | 'oz')` following all five §3.2.2 rounding rules
    (grams: `<10 g` to `0.5 g`, `10–100 g` to `1 g`, `100–999 g` to `5 g`,
    `>=1000 g` as `X.XX kg` trimmed to 2 decimals; US weight: `<16 oz` to `0.25 oz`
    with Unicode fractions `¼ ½ ¾`, `>=16 oz` as `N lb` or `N lb M oz` to nearest
    whole oz with `16 oz` rollover).
  - Strictly enforces D-39: zero volume units (`tsp`, `tbsp`, `cup`, `fl_oz`,
    `ml`, `l`, `pinch`, `dash`) or count units are accepted by `convert.ts`.
- **Dynamic servings scaler & culinary fraction formatter (`shared/scale.ts` &
  `shared/scale.test.ts`, §3.3.2)** —
  - `formatScaledIngredient(line, scale, massDisplay)` scales `amount * scale`
    at full floating-point precision before display rounding:
    - US volume (`tsp` / `tbsp` / `cup`): promotes `< 1/8 tsp` to `"a pinch"`,
      `>= 3 tsp` (`< 12 tsp`) to `N tbsp + R tsp`, `>= 4 tbsp` (`>= 12 tsp`) to
      cups (or clean `1/4` / `1/3` / `1/2` / `2/3` / `3/4 cup`, plus `5 tbsp + 1 tsp`
      compounds when not a clean cup fraction), and decomposes sub-cup remainders
      on scaled cups (`1 cup + 2 tbsp`).
    - Metric volume (`ml` / `l`): rounds `<100 ml` to `1 ml`, `100–999 ml` to
      `5 ml`, `>=1000 ml` to `X.XX l`.
    - Mass (`g`, `kg`, `oz`, `lb`): converts to grams and formats via `formatMass`
      in the active display system (`as_written`, `g`, `oz`).
    - Count / whole items (`unit: null`, `'each'`, `'clove'`, `'can'`, `'stalk'`,
      `'leaf'`, `'slice'`, `'piece'`, `'head'`, `'bunch'`, `'sprig'`, `'package'`,
      `'bag'`, `'packet'`): rounds to nearest `0.5` (`>= 0.5`) and prefixes
      `"about "` whenever relative rounding error exceeds `10%` (e.g. `1 egg` at
      `0.5×` → `"about ½"`). Pluralizes count units when `scaled > 1` (`cloves`,
      `leaves`, `bunches`, `cans`) and omits the literal word `'each'`.
    - `pinch`, `dash`, `splash` and `prepNote` containing `"to taste"` stay
      unscaled (`isUnscaled: true`); `amount === null` renders `"amount not specified"`
      (`isMissingAmount: true`).
- **Shared `MeasurementsDrawer` (`src/components/MeasurementsDrawer.tsx` &
  `src/components/MeasurementsDrawer.test.tsx`, §2.3.5, §3.2.3, §3.3.3)** —
  - Quick-scale chips (`½×`, `1×`, `2×`, `3×`) + synchronized `– N servings +`
    stepper (`scale = targetServings / baseServings`, clamped `1..99`, hidden
    when `baseServings` is null).
  - Compact `oz | g` segmented control in the header (persisted in
    `localStorage['mass-display']`, hidden when a recipe has zero mass lines;
    tapping the active pill returns to `as_written`).
  - Tapping any individual mass row cycles its unit inline (`as_written → g → oz`).
  - Undismissable prose-mismatch note (`"ⓘ Steps still show amounts for N servings.
    Use these for M."`) whenever `scale !== 1`.
- **Wired into `CookMode.tsx` & `RecipeDetail.tsx` (D-37)** —
  - `CookMode.tsx` adds the bottom `"Amounts"` drawer trigger (`"Amounts · 2×"`
    when scaled) alongside the step nav, persists `scale` and `massDisplay` in
    `CookSession` (`cook-session:v1:<slug>`), and keeps single-part recipes
    DOM-identical to E1/E2 when `ingredients` is omitted.
  - `RecipeDetail.tsx` keeps the on-page ingredient list amount-free (`D-37`,
    preserving `RecipeDetail.test.tsx`'s `"lists every ingredient by name, without
    any amount"` invariant) and adds an `"Amounts"` button next to
    `GroceryItemsBucket` that opens `MeasurementsDrawer`.
- **Fluid-ounce parser support (`workers/api/src/shared/units.ts` &
  `workers/api/src/shared/units.test.ts`, §3.2.4)** —
  - `parseIngredientLine` now recognizes multi-word `fl oz` / `fl. oz.` /
    `fluid ounce` / `fluid ounces` before single-token unit matching and maps
    them to `'fl_oz'`, while plain `oz` / `ounce` / `ounces` continues to map to
    `'oz'`.

### Ship

- 1,400 tests green (up from 1,375), 87 test files (3 new suites + expanded
  `units.test.ts`, `RecipeDetail.test.tsx`, `CookMode.test.tsx`).
- `npm run build` (`tsc -b && vite build`) and `npm run lint` (`oxlint`) clean;
  `npx tsc --noEmit -p workers/api/tsconfig.json` verified with zero new errors.
- `node scripts/fix-fluid-ounces.ts --apply` applied and verified idempotent against both `--local` (`id=4611`) and `--remote` (`id=2337`) D1 (`gazpacho` `48 oz Tomato Juice` → `fl_oz`).
- Migration `0012_recipe_step_parts.sql` + 41 `part_label` rows applied to `--remote` D1, and Phases E1–E3 deployed live (`npm run deploy`, version `7a26d487-d17e-450a-9ffb-7e611cf1a303`).

### What the next session needs to know

- Next up in `PRD-EXPANSION.md` is **Phase E4 — Nutrition data** (§3.4, §5).

## Phase E4 — Nutrition data (2026-10-28, Session 15)

### Shipped

- **Additive schema migration `0013_ingredient_nutrition.sql`** —
  - Adds `kcal_per_100g`, `protein_g_per_100g`, `carbs_g_per_100g`, `fat_g_per_100g`, `fiber_g_per_100g`, `nutrition_source`, `nutrition_fdc_id`, and `nutrition_updated_at` to `ingredients`.
  - Creates `ingredient_unit_weights` table (`id`, `ingredient_id`, `unit`, `grams_per_unit`, `source`, `note`, `updated_at`, with unique constraint on `(ingredient_id, unit)` and index).
  - Applied cleanly and idempotently to both local D1 (`npm run db:migrate`) and remote D1 (`npm run db:migrate:remote`).
- **Merge Statement Builder (`workers/api/src/ingredients/merge.ts` & `merge.test.ts`, §2.4.3, §5)** —
  - `merge.ts` now selects nutrition columns from both source and target, coalesces nutrition (target values win, source fills target nulls, provenance preserved), and repoints unit weights via `INSERT OR IGNORE INTO ingredient_unit_weights ... SELECT ...` before deleting the source row to prevent foreign key cascade drops.
  - Tested with 21 unit tests in `merge.test.ts` asserting exact macro coalescing and unit weight preservation.
- **Worker Ops (`workers/api/src/routes/ops.ts` & `ops.test.ts`)** —
  - Added 4 new ops: `ingredient.set_nutrition` (LWW check), `ingredient.clear_nutrition` (LWW check), `ingredient.set_unit_weight` (upsert on conflict), and `ingredient.clear_unit_weight`.
  - Tested with 49 unit tests in `ops.test.ts`.
- **Read Endpoint (`workers/api/src/routes/plans.ts` & `plans.test.ts`)** —
  - `getIngredientDetail` queries nutrition columns and `ingredient_unit_weights`, returning `nutrition: IngredientNutrition | null` and `unitWeights: IngredientUnitWeight[]`.
  - Tested with 9 unit tests in `plans.test.ts`.
- **Client Types & Ingredient Editor UI (`src/lib/api.ts`, `src/pages/IngredientEditor.tsx`, `src/pages/IngredientEditor.test.tsx`, §3.4.5)** —
  - Added `IngredientNutrition` and `IngredientUnitWeight` interfaces to `src/lib/api.ts` and updated `IngredientDetail`.
  - `IngredientEditor.tsx` adds a collapsed "Nutrition (per 100 g)" `<details>` section with 5 numeric inputs (`Calories`, `Protein`, `Carbs`, `Fat`, `Fiber`), source badge (`USDA #<id>`, `Manual`, `Label`), `Clear` button, and "Unit weights" sub-list with add/remove rows (`1 <unit> = <grams> g`).
  - Wire `ingredient.set_nutrition`, `ingredient.clear_nutrition`, `ingredient.set_unit_weight`, and `ingredient.clear_unit_weight` on save.
  - Tested in `IngredientEditor.test.tsx` (16 tests passing).
- **Curation Pipeline (`scripts/source-nutrition.ts`, `scripts/source-nutrition.test.ts`, `scripts/seed-nutrition-data.ts`, `package.json`, §3.4.1, §5)** —
  - Added `"nutrition:source": "node --env-file=.env scripts/source-nutrition.ts"` to `package.json`.
  - Subcommands `fetch`, `review`, and `apply` with `--dry-run`, `--local`, and `--remote` flags.
  - Pure tested helpers for search query cleaning, amber "cooked/boiled/prepared" detection (D-36), nutrient extraction, portion mapping, review HTML generation (`data/nutrition/review.html`), and idempotent SQL generation.
  - Seeded approved dataset in `data/nutrition/approved.json` and `data/nutrition/candidates.json` covering all 131 distinct ingredients across the 34 fully-quantified recipes in remote D1, including all 176 unit weight entries.
  - Applied to local D1 (`303 SQL statements`) and remote D1 (`309 SQL statements`).
- **Phase E4 Single Test / Exit Criteria (§5 line 715)** —
  - Every linked ingredient used by the 34 fully-quantified recipes in remote D1 (131 ingredients) and 24 recipes in local D1 (77 ingredients) has approved nutrition and all required non-mass unit weights (`0 missing nutrition`, `0 missing unit weights`).
  - Merging two ingredients keeps nutrition and weights (tested).
  - Automated ground-truth test in `scripts/source-nutrition.test.ts`.

### Ship

- 1,423 tests green (up from 1,400), 88 test files (including new `source-nutrition.test.ts` and expanded `IngredientEditor.test.tsx`, `merge.test.ts`, `ops.test.ts`, `plans.test.ts`).
- `npm run build` (`tsc -b && vite build`) and `npm run lint` (`oxlint`) clean (0 errors); `npx tsc --noEmit -p workers/api/tsconfig.json` verified with zero errors in production worker code.
- Migration `0013_ingredient_nutrition.sql` applied to local and remote D1.
- Approved nutrition data applied to local and remote D1.
- Deployed to Cloudflare production (`808c0deb-2e9b-4efa-8437-033410ddf18b`).

### What the next session needs to know

- Next up is **Phase E5 — Nutrition surfaces** (§6.13, §10.1). Note that per Sebastian's E0 direction, pool rollups and dinner averages are skipped; focus is strictly on Recipe Detail per-serving macros + Gaps sheet and Cook Mode drawer scaled totals.

## Phase E0 — Promotion to Canonical PRD (2026-10-28, Session 15b)

### Shipped

- **Promotion out of Project Planning (§5.1):**
  - Promoted the expansion specification from `Project Planning/Cooking-App-Expansion/PRD-EXPANSION.md` into `cooking-app/docs/PRD.md`, making `docs/PRD.md` the sole single source of truth for the codebase.
  - Staging documents (`PRD-EXPANSION.md` and `OUTLINE.md`) updated to point to `docs/PRD.md` and archived as historical records.
- **Decisions Log (§13):**
  - Logged approved decisions **D-36 through D-42**:
    - **D-36:** Informational recipe macros only; pool rollups and dinner averages skipped; personal macro target tracking, logging, and goals explicitly recorded for post-expansion.
    - **D-37:** Scaler restricted to Measurements drawer, never modifying step prose; accessible from Cook Mode and Recipe Detail ("Amounts" button, keeping chips amount-free).
    - **D-38:** Grocery row streamlined to single-line Mise format with quantity pill, meal attribution condensed to subtle indicator dots (tap body opens `WhyPanel`), preserving same-name cluster exception (`hideName`, `qty · meal`).
    - **D-39:** `ingredient_unit_weights` used strictly for nutrition math; never converts mass ↔ volume for display, scaler, or grocery list.
    - **D-40:** Multi-part recipes authored as plain-text headers in step editor (`Sauce:`), resetting dependencies at part boundaries; no timeline controls in step editor.
    - **D-41:** Standalone PWA Screen Wake Lock confirmed on iOS ≥ 18.4 with silent fallback on older/unsupported devices.
    - **D-42:** Cook sessions device-local in `localStorage['cook-session:v1:<slug>']` (12h TTL), leaving IndexedDB shopping database untouched.
- **PRD Sections Amended:**
  - §2.2 (Non-goals updated to reflect informational macros and post-expansion tracking intent).
  - §5.2 (Data model: `recipe_steps.part_label`, `ingredients` nutrition columns, `ingredient_unit_weights` table).
  - §6.3 (Revamped Cook Mode and Measurements drawer with servings scaler).
  - §6.5 (Mise single-line grocery row format, dots, WhyPanel, in-store wake-lock toggle).
  - §6.12b (F13-lite features documented).
  - §6.13 (Nutritional intelligence added: Recipe Detail line + Gaps sheet, drawer total).
  - §10.1 (Expansion roadmap E0–E7 and post-expansion intent).
- **Verification:**
  - 88 test files passing (1,423 tests green).
  - `npm run build` and `npm run lint` clean.
  - Hand typecheck of Worker code verified with zero new errors.

### What the next session needs to know

- Ready for **Phase E5 — Nutrition surfaces** (§6.13, §10.1):
  - Pure computation module `shared/nutrition.ts`.
  - Recipe payload extension in `workers/api/src/routes/recipes.ts`.
  - Recipe Detail macro line + Gaps sheet (`NutritionGapsSheet.tsx`).
  - Cook Mode drawer scaled total.

## Phase E5 — Nutrition surfaces (2026-10-28, Session 16)

### Shipped

- **Pure calculation engine (`shared/nutrition.ts` & `shared/nutrition.test.ts`, PRD §6.13, §3.4, D-36, D-39):**
  - `computeRecipeNutrition(recipe, ingredientRows, unitWeights)` calculates macro totals and per-serving amounts (`perServing = Math.round(total / servings)`).
  - Resolves grams for mass units (`g`, `kg`, `oz`, `lb`) using `shared/convert.ts`. Non-mass units resolved via `ingredient_unit_weights` with canonical plural/alias normalization (`cups` → `cup`, `cloves` → `clove`, `each`, `item`, etc.) and proportional volume conversion fallback (e.g. `tbsp` using known `cup` weight).
  - Categorizes gaps into the 5 PRD reasons: `unlinked` (missing ingredientId), `no_amount` (null or non-positive amount), `no_nutrition` (missing kcal_per_100g), `no_weight_for_unit` (known culinary unit without DB weight), and `unparsed_unit` (unrecognized unit string).
  - Excludes optional ingredients entirely from eligible count, gaps, and macros.
  - Component exclusion: components are not folded into parent recipe nutrition; titles are listed in `excludedComponents`.
  - Determines coverage status: `complete` (100% of non-optional lines counted), `partial` (≥50% counted), and `insufficient` (<50% counted).
  - 12 unit tests in `shared/nutrition.test.ts` covering normalization, complete/partial/insufficient coverage, all 5 gap reasons, optional ingredients exclusion, excluded components, proportional volume scaling, and verified hand calculation against real-world Guacamole recipe (764 kcal total / 191 kcal per serving, exact match).

- **Worker recipe read extension (`workers/api/src/routes/recipes.ts` & `recipe-mappers.ts`, PRD §2.4.1):**
  - `GET /api/recipes/:slug` extends the recipe ingredients query to SELECT the 5 per-100g macro columns (`kcal_per_100g`, `protein_g_per_100g`, `carbs_g_per_100g`, `fat_g_per_100g`, `fiber_g_per_100g`).
  - Executes a parallel indexed query joining `ingredient_unit_weights` on `recipe_ingredients(recipe_id)`.
  - `mapRecipeDetail` computes `nutrition: RecipeNutrition | null` using `computeRecipeNutrition` and embeds it in `RecipeDetail`.
  - Added unit tests in `workers/api/src/routes/recipe-mappers.test.ts` asserting nutrition computation, unit weight reflection, component exclusion, and null handling when 0 ingredients exist.

- **Client types and Recipe Detail presentation (`src/lib/api.ts`, `src/pages/RecipeDetail.tsx`, `RecipeDetail.test.tsx`):**
  - Added `RecipeNutrition`, `NutritionCoverage`, `NutritionGap`, `NutritionGapReason`, `MacroNutrients` types to `src/lib/api.ts` and updated `RecipeDetail`.
  - Quiet line displayed under title block in tabular figures (`≈ 540 kcal · 38 g protein · 45 g carbs · 22 g fat per serving` with `≈` for partial, or without `≈` with a green `100% data` pill for complete).
  - When coverage is `insufficient`, renders `Not enough data yet` with 0 numbers displayed per §3.4.2.
  - Tapping the line opens `NutritionGapsSheet`.

- **Nutrition Gaps bottom sheet (`src/components/NutritionGapsSheet.tsx` & `NutritionGapsSheet.test.tsx`, PRD §6.13, §3.4.2–§3.4.4):**
  - Bottom sheet with status badge (`100% complete`, `Partial data`, or `Not enough data yet`), ingredient count, and explanation.
  - Lists missing data items with direct action links ("Never a dead end"):
    - `no_amount` → *Add amount* (`/recipes/:slug/edit`)
    - `no_nutrition` → *Add nutrition* (`/ingredients/:id/edit` or `/cleanup`)
    - `no_weight_for_unit` → *Add unit weight* (`/ingredients/:id/edit` or `/cleanup`)
    - `unlinked` → *Link ingredient* (`/cleanup`)
    - `unparsed_unit` → *Edit recipe* (`/recipes/:slug/edit`)
  - Excluded components section: displays *"Doesn't include [Component Title]. See its own card for separate nutrition."* with a direct link to the component recipe when available.
  - Tested in `NutritionGapsSheet.test.tsx` (4 tests passing).

- **Cook Mode Measurements drawer footer (`src/components/MeasurementsDrawer.tsx`, `CookMode.tsx`, `MeasurementsDrawer.test.tsx`):**
  - Bottom drawer footer displays the scaled whole-dish total (`Whole dish at 2×: ≈ 4,320 kcal` or `Whole dish: ≈ 2,160 kcal` at 1×) when nutrition is present and not insufficient.
  - Hides total when coverage is insufficient or null.
  - Tested with 6 unit tests in `MeasurementsDrawer.test.tsx`.

- **Strictly respected D-36 and D-39:**
  - Pool rollups and dinner averages on Plan and Home skipped per Sebastian's direction.
  - Nutrition strictly hidden from Grocery, Pantry, Pick, and planning cards.
  - `ingredient_unit_weights` used strictly for nutrition math (never converts mass ↔ volume for displayed quantities, scaler, or grocery list).

### Ship

- 1,446 tests green (up from 1,423), 90 test files (including new `shared/nutrition.test.ts` and `src/components/NutritionGapsSheet.test.tsx`, and expanded `recipe-mappers.test.ts`, `RecipeDetail.test.tsx`, and `MeasurementsDrawer.test.tsx`).
- `npm run build` (`tsc -b && vite build`) and `npm run lint` (`oxlint`) clean (0 errors); Worker typecheck verified.
- Deployed to Cloudflare production (`96ac580a-f336-44fb-88ab-b2834f6d4a90`).

### What the next session needs to know

- Next up is **Phase E6 — Grocery Streamlining (Mise Benchmark)** (PRD §6.5, §10.1, D-38):
  - Render-first in `blend-preview.html` against real list data.
  - Single-line row format (ingredient name on left, qty pill on right, meal attribution condensed to trailing dots that open `WhyPanel`).
  - Aisle cards with unchecked counts and smooth check-off animations.
  - Header wake-lock toggle refinement.


## Phase E6 — Grocery Streamlining (Mise Benchmark) (2026-10-28, Session 17)

### Shipped

- **Single-line row format (D-38, PRD §6.5.3, §10.1, §13):**
  - Left: Checkbox (44 px target) + Figtree 600 Ingredient name (`neutral-900`), min height 52 px.
  - Right: Right-aligned tabular quantity pill on `accent-50` fill (`accent-800` text) + subtle trailing attribution indicator dots (one dot per contributing planned meal, max 3, then `3+`).
  - Row body tap toggles the inline `WhyPanel` with full recipe attribution details and skip actions (`have_it`, `substituting`, `not_needed`).
  - Quantity pill formatting: aggregate quantity formatted with culinary fractions; mixed dimensions render first line + `+1` (never cross dimensions, D-39); unparsed lines render name only without a pill (never dropped).
  - Preserved same-name cluster exception (`hideName`, `qty · meal`) per 2026-08-19 rule to prevent cluster confusion.
  - Skip actions fully accessible inside `WhyPanel` and via cart drawer.

- **Aisle / Category density & check-off animation (PRD §6.5.3):**
  - Compact category headers with section name on left, remaining-unchecked count badge on right, tap to collapse.
  - Store-level grouping, By Store / By Section toggle, and specialty-store badges (GMart, Compare Foods) preserved.
  - Check-off animation: checked row strikes through (120 ms), fades (180 ms), then collapses height (200 ms) into the "In the cart (N)" drawer. Respects `prefers-reduced-motion` for instant transition.
  - Fast repeated taps queue cleanly without blocking input or locking state.

- **In-store wake-lock refinement (PRD §6.5.3, §3.5.3):**
  - Header wake-lock toggle (`useWakeLock(keepScreenOn)`) with sun icon, `aria-pressed`, and device persistence in `localStorage['grocery-keep-screen-on']`. Hides cleanly when `navigator.wakeLock` is unsupported.

- **Preserved invariants & regressions (§3.5.4):**
  - Pantry-covered collapsed section and "Actually, I'm out" (D-35) preserved.
  - `never_purchase` items drop silently.
  - Header counter excludes staples in both numerator and denominator.
  - No op regenerates the grocery list automatically.
  - Offline shopping P0 invariants untouched.

- **Verification & harness:**
  - `blend-preview.html` fixture updated with mixed-dimension Garlic line (`3 cloves` + `1 tbsp`).
  - `Grocery.test.tsx` expanded to 43 unit tests covering single-line row formatting, attribution dots, mixed-dimension pill, unparsed line handling, cluster exception, check-off animation, and reduced motion.
  - All 1,450 tests across 90 test files passing.

### Ship

- 1,450 tests green (up from 1,446), 90 test files.
- `npm run build` (`tsc -b && vite build`) and `npm run lint` (`oxlint`) clean (0 errors); Worker typecheck verified.
- Deployed to Cloudflare production (`1ef9f4b4-b2a5-44ae-9afd-06daf34d9ed4`).

### What the next session needs to know

- Ready for **Phase E7 — Frictionless Ingestion** (PRD §6.8, §10.1):
  - Web import microdata and `HowToSection` → `part_label` mapping.
  - Cookbook OCR spike (`POST /api/import/ocr` via Workers AI vision model).
  - Social video transcript extraction spike.


## Phase E7 — Frictionless Ingestion (2026-10-28, Session 18)

### Shipped

- **Schema.org / JSON-LD `HowToSection` → `part_label` Mapping (`workers/api/src/import/scrape.ts` & `steps.ts`):**
  - Updated `flattenInstructionNodes` with `isHowToSection` and `getNestedInstructionElements` to handle `itemListElement`, `steps`, `recipeInstructions`, and `instructions` groupings.
  - Automatically emits markdown section headers (`## <Section Name>`) preserved through `parseSteps`.
  - Maps section names directly to `part_label` on steps and resets `depends_on_steps` to `[]` at part boundaries.
  - Tested in `scrape.test.ts` across multiple JSON-LD structures (104 tests passing) and `steps.test.ts` (48 tests passing).

- **HTML5 Microdata Fallback Extraction (`workers/api/src/import/scrape.ts` & `routes/import.ts`):**
  - Added `extractMicrodataRecipe(html)` fallback parser when JSON-LD is missing or lacks recipe ingredients/steps.
  - Parses Microdata itemscopes with `itemtype` / `itemprop`: `name`, `recipeIngredient` / `ingredients`, `recipeInstructions` (including sectioned containers), `recipeYield`, `cookTime`, `prepTime`, `totalTime`, `image`, and `description`.
  - Tested with full unit tests in `scrape.test.ts`.

- **Cookbook Page OCR Ingestion (`POST /api/import/ocr`, `wrangler.jsonc`, `types.ts`, `photo.ts`):**
  - Added Cloudflare Workers AI binding (`AI`) in `wrangler.jsonc` (G6 free-tier constraint).
  - Implemented `POST /api/import/ocr` using `@cf/meta/llama-3.2-11b-vision-instruct` to extract recipe title, servings, times, ingredients, and steps from base64 image data.
  - Added `prepareOcrImage(file)` in `src/lib/photo.ts` to downscale camera photos client-side to ≤1600px dimension and encode as balanced JPEG/WebP data URLs before upload, conserving worker execution time and kitchen bandwidth.
  - Added camera photo input (`<input type="file" accept="image/*" capture="environment">`) with scanning spinner and error feedback on the "Scan Cookbook" tab in `AddRecipe.tsx`.

- **Social Video & Raw Text Extraction (`POST /api/import/extract-text`, `routes/import.ts`, `AddRecipe.tsx`):**
  - Implemented `POST /api/import/extract-text` using `@cf/meta/llama-3.1-8b-instruct-fp8` with automatic heuristic fallback (`heuristicExtractSocialRecipe`) for pasting raw social captions or transcripts (TikTok / Instagram Reels / YouTube Shorts).
  - Added "Social / Caption" tab in `AddRecipe.tsx` with caption textarea and optional source URL.

- **Prompt Safety & Ingestion Invariants Strictly Preserved (PRD-EXPANSION §3.6):**
  - Prompts contain zero household data.
  - Models have no tools or system access.
  - Model output is strictly an uncommitted draft rendered on the existing confirmation screen — nothing is written to D1 or IndexedDB without explicit human approval.

- **Interactive Section & Step Refinement in Preview (`src/pages/AddRecipe.tsx` & `AddRecipe.test.tsx`):**
  - Confirmation screen displays multi-part section badges and step prefixes.
  - Users can edit section labels via `updateStepPart` or split multi-sentence steps into two via `splitStep` (matching sentence boundaries closest to center) before saving.
  - Unmatched ingredients continue to use the standard decision review loop ("never a dead end").

### Ship

- 1,470 tests green (up from 1,450), 90 test files (including new test suites in `AddRecipe.test.tsx`, `scrape.test.ts`, `steps.test.ts`, and `import.test.ts`).
- `npm run build` (`tsc -b && vite build`) and `npm run lint` (`oxlint`) clean (0 errors); Worker typecheck verified (`workers/api/tsconfig.json` excluding tests).
- Deployed to Cloudflare production (Version ID `1fc9bd06-3e53-4a76-bf47-325296adc045`).

### What the next session needs to know

- **Expansion Roadmap Complete:** Phases E0 through E7 are all shipped and live in production!
- Future roadmap items (PRD §10.1 Post-Expansion):
  - Personal macro target tracking, daily intake logging, and personal nutritional goals.
  - Continued kitchen use and feedback loops.

## Post-Expansion Code Review & Hardening (2026-10-28, Session 19 — deployed `47431b0a`)

### Shipped

- **Permanent Fix for Floating Bottom Navigation Bar (`src/components/TabBar.tsx`, `src/App.tsx`, `src/lib/useHideOnScroll.ts`):**
  - Removed `transform-gpu will-change-transform` and `style={{ transform: 'translate3d(0, 0, 0)' }}` from `<nav>` in `TabBar.tsx`, which promoted the `position: fixed; bottom: 0` bar to a detached GPU compositor layer on iOS WebKit and caused it to float above the bottom edge during downward scrolling.
  - Added an `after:` bottom skirt (`after:top-full after:h-24 after:bg-neutral-0`) to `TabBar.tsx` so rubber-band overscroll at the bottom of a page never exposes content underneath the nav bar.
  - Upgraded the iOS viewport/keyboard listener in `App.tsx` to blur focused text/search inputs on outside `touchmove`, schedule delayed `window.scrollTo(0, window.scrollY)` realignments (`120ms`, `320ms`) after the iOS keyboard dismiss animation completes, and realign on `visualViewport` `resize` when `offsetTop !== 0`.
  - Updated `useHideOnScroll.ts` so scroll events captured from inner scroll containers (popovers, horizontal carousels) that do not contain `headerRef` are ignored.
- **Bug Fixes & Race Condition Elimination:**
  - Changed `GET /api/recipes/:slug` in `workers/api/src/routes/recipes.ts` from `'Cache-Control': 'private, max-age=60'` to `'Cache-Control': 'private, no-cache'` so saving in `EditRecipe`, updating nutrition/unit weights, or changing hero photos immediately reflects on `RecipeDetail`.
  - Fixed rapid check-off race condition in `Grocery.tsx` (`handleCheckOff`) where overlapping 500ms `load()` timers fired background `GET /api/grocery-list` requests while `POST /api/ops` mutations were still in flight.
  - Removed duplicate `onClick={() => navigate('/settings')}` on `<Link to="/settings">` in `DesktopNav.tsx` that pushed double history entries.
  - Included component ingredients (`componentIngredients`) in `GET /api/recipes/:slug` (`recipes.ts`, `recipe-mappers.ts`) and wired `CookMode.tsx` to display the active component's ingredients in `MeasurementsDrawer` when cooking a merged component part.
  - Replaced blocking `window.prompt` in `AddRecipe.tsx` step section editing and step splitting with inline section label editing and automatic midpoint clause/word fallback splitting, and enlarged step action touch targets.
  - Added all 22 missing op labels to `OP_LABELS` in `PendingChangesIndicator.tsx`.
  - Enforced a 4 MB payload limit on `POST /api/import/ocr` in `workers/api/src/routes/import.ts`.
- **Design System & Code Hygiene:**
  - Replaced off-palette `emerald-*` and `amber-*` classes in `NutritionGapsSheet.tsx` and `RecipeDetail.tsx` with Blend's `sage-*` and `accent-*` tokens, and increased touch targets in `NutritionGapsSheet.tsx` and `IngredientDetailModal.tsx` to `>= 44px`.
  - Consolidated duplicate `STORE_OPTIONS`, `parseAmountInput`, and `parseJsonArray` helpers, removed dead `isToday` helper from `src/lib/format.ts`, and pruned 4 stale `.claude/worktrees/` git worktrees.


## Post-Expansion Enhancements (2026-10-28, Session 20 — Phases 1–5 Complete, deployed `41be9077`)

### Shipped

- **Phase 1: DB & Category Restructure (`workers/api/migrations/0014_categories_and_dismissals.sql`):**
  - Consolidated 22 legacy ingredient categories into 11 canonical grocery aisles (`Produce`, `Meat & Seafood`, `Dairy & Refrigerated`, `Pantry & Dry Goods`, `Baking & Spices`, `Oils, Vinegars & Condiments`, `Canned Goods & Broths`, `Bakery & Bread`, `Frozen`, `Beverages`, `Household & Other`).
  - Added `ingredient_duplicate_dismissals` table and `ingredient.dismiss_duplicate` / `ingredient.undismiss_duplicate` ops in `workers/api/src/routes/ops.ts` to persistently track dismissed ingredient duplicate pairs.
  - Filtered dismissed duplicate pairs from `GET /api/ingredients/duplicates` in `workers/api/src/routes/duplicates.ts`.
- **Phase 2: Icon System & Visuals (`src/components/BlendIcons.tsx`, `RecipeCard.tsx`, `RecipeDetail.tsx`, `RecipePlaceholderArt.tsx`, `src/lib/grocery-groups.ts`):**
  - Transcribed 11 Lucide category icons (`getCategoryIcon`) and 20 national/regional Circle-Flags (`getCuisineFlag`) into zero-dependency inline SVG helpers with accessible fallback labels.
  - Updated recipe card badges, recipe detail hero headers, and placeholder art badges to display regional cuisine flags.
  - Defined 11-category tint mapping (`TINTS`) in `src/lib/grocery-groups.ts` for consistent location chip styling.
- **Phase 3: Pantry & Grocery UX (`src/pages/Pantry.tsx`, `Grocery.tsx`, `RecipeGaps.tsx`, `StaplesPass.tsx`, `Settings.tsx`):**
  - Introduced a sticky horizontal category pill bar with smooth-scrolling category jumps and active location tint highlighting in `Pantry.tsx`.
  - Compacted the Grocery list item visual circle to 24px (`h-6 w-6`, `IconCheck size={14}`) while strictly maintaining `>= 44px` touch targets.
  - Redesigned `WhyPanel` into a clean two-column layout: left column displays contributing recipe titles with slot badges, right column displays tabular amounts.
  - Added in-app spinning data refresh buttons across `/cleanup`, `/gaps`, `/staples`, and `Settings.tsx` hub cards.
- **Phase 4: Recipe Ingestion & Cleanup (`src/pages/AddRecipe.tsx`, `IngredientCleanup.tsx`, `workers/api/src/import/`):**
  - Added an inline searchable combobox to `AddRecipe.tsx` ingredient rows, enabling linking raw strings directly to canonical master ingredients during recipe drafting.
  - Implemented open-graph and hero image extraction (`extractOgImage` in `workers/api/src/import/scrape.ts`), remote photo ingestion (`addRecipePhoto` in `workers/api/src/routes/photos.ts`), and an "Include cover photo" toggle in `AddRecipe.tsx`.
  - Cleaned UI copy to "hide the machinery" (removed AI subtitles and model references).
  - Added "Keep both (Not a duplicate)" dismissal actions with undo affordances to `DuplicatePairCard` and `VagueIngredientCard` in `IngredientCleanup.tsx`.
  - Strengthened multi-part recipe parsing in `steps.ts` and `scrape.ts` to match culinary prefixes (`"For the..."`) and markdown/HTML section headings.
- **Phase 5: Cook Mode & Meal Planning (`src/components/CookMode.tsx`, `src/pages/Pick.tsx`):**
  - Added Step 0 "Mise en place" intro screen to Cook Mode (`src/components/CookMode.tsx`): complete scaled ingredients list, interactive servings stepper (`½× / 1× / 2× / 3×`), `oz / g` mass toggle, and per-row weight unit conversion.
  - Guarded left knuckle tap and disabled Back on Step 0; enabled Back on Step 1 to return to Step 0; hidden Amounts drawer on Step 0 and revealed from Step 1 onward.
  - Unified meal planning recommendation box in `Pick.tsx`: eliminated separate Dinners / Other Meals split in favor of a single filtered Suggestions section with scoped reroll, slot badges, and quiet Batch Prep attribution.

---

### Session 21 — Unified Grocery Rows & Canonical Ingredient Identity (Phase 1 + Phase 2, deployed `a0c43d25`)

**Goal:** Permanently eliminate grocery list multi-row unit/precision splits (`Bell Pepper` 2-checkbox clusters, `Extra Virgin Olive Oil` and `Oregano` twin pantry cards) and case/plural/unlinked ingredient drift (`D-43`, `D-44`), while keeping D1 parent tables additive (`C-1`) and IndexedDB `DB_VERSION = 1` intact (`D-26`).

- **Shared canonicalization (`shared/ingredients.ts`):**
  - Replaced fragile singularizer in `workers/api/src/shared/units.ts` with shared `singularizeWord`, `singularize`, `normalizeIngredientText`, `canonicalIngredientKey`, `canonicalizeUnit`, `isBareCountUnit`, `formatDisplayUnit`, `titleCaseIngredientName`, and `matchesIngredientSearch` (reused identically by client and Worker).
- **Phase 1 — 1 Ingredient = 1 Grocery Row:**
  - Added migration `0015_unified_grocery_rows.sql`: additive `grocery_items.quantities_json` (`json_valid`) + safe leaf rebuild of `grocery_item_sources` allowing multi-unit contributions per recipe.
  - Refactored `workers/api/src/grocery/aggregate.ts`, `generate.ts`, and `routes/grocery.ts` to emit 1 `AggregatedLine` per ingredient identity with ordered `quantities`, unify `null`/`each`/`piece`/`whole` bare counts, keep distinct count units and `mass` vs. `volume` separate (`D-39`), fix `toSources` mixed-unit same-recipe addition via base-unit conversion, deduplicate `pantryCovered` 1 row per `ingredient_id`, and absorb redundant `manual` rows into matching `from_meal` rows on rebuild.
  - Updated `grocery.add_manual` and `grocery.set_amount` in `workers/api/src/routes/ops.ts` + `src/lib/offline/optimistic.ts` so adding an item already on the needed list is a no-op and adding a `pantry_covered` item promotes it in place.
  - Updated `src/pages/Grocery.tsx`, `src/lib/grocery-groups.ts`, `src/lib/api.ts`, and `src/blend-preview.tsx`: single 52px row per ingredient with compact pill (`1+`, `5 cloves + 1 tbsp`, `+N` overflow), deduplicated pantry-covered cards, distinct-recipe `AttributionDots`, full `WhyPanel` breakdown, and case-insensitive `clusterByName` fallback.
- **Phase 2 — Canonical DB Identity & Leak-Proof Entrypoints:**
  - Created `scripts/audit-ingredient-canonical-keys.ts` (`npm run db:audit-ingredients`) supporting `--local`/`--remote`, `--dry-run`/`--apply` (with `--i-have-a-backup` remote guard). Applied to local D1 (`0015` & `0016` migrated; 21 unlinked recipe rows linked, 207 canonical keys backfilled; verified 0 collisions across 468 local ingredients).
  - Added migration `0016_ingredient_canonical_identity.sql`: additive `ingredients.canonical_key` + unique indexes `idx_ingredients_canonical_key` and `idx_ingredients_name_nocase`.
  - Enforced canonical lookup-or-create, Title-Casing, unit canonicalization, and companion `pantry_state` creation across `authoring.ts`, `create-recipe.ts`, and `ops.ts` (`ingredient.update`).
  - Fixed search (`>=2` chars across `name` + `aliases` in `plans.ts`, `api.ts`, `QuickAdd.tsx`, `Grocery.tsx`) and wired `ingredient_text_rules` (`link` & `split`) into `import.ts` and `generate.ts`, fixing `cleanup.ts` so `decidedKeys` only suppresses `never_purchase`.
  - Hardened authoring UX in `AddRecipe.tsx`, `EditRecipe.tsx`, and `IngredientEditor.tsx` with canonical duplicate warnings, 1-tap links, searchable suggestions, and canonical unit datalists.
- **Verification & Rollout:** `npm run test` (`95` test files, `1547` tests passed), `npm run typecheck:scripts`, `npx tsc --noEmit -p workers/api/tsconfig.json`, and `npm run build` passed, plus Chrome visual verification on `blend-preview.html` (`/grocery` at `390x844`). Exported remote backup `backup-pre-0015-0016.sql` (`3,077,730` bytes), merged remote duplicate `#489` (`jalapeños`) → `#222` (`Jalapeño`), applied migrations `0015` & `0016` to remote D1, backfilled `221` `canonical_key` rows (final remote dry-run: `491` master ingredients, `0` collisions, `0` remaining backfills), and deployed `cooking-app-api` version `a0c43d25-fd0c-4535-be92-42cbf9a7013c`.


---

### Session 22 — Curated Culinary Synonym Lexicon & Bounded Fuzzy Duplicate Detector (Phase 3, deployed `5309646a`)

**Goal:** Complete Phase 3 of the grocery duplication & ingredient identity overhaul (`D-45`) without bloating the household's `ingredients` table or adding any D1/IndexedDB migrations (`C-1`, `D-26`).

- **Curated static culinary synonym lexicon (`shared/culinary-synonyms.ts` & `shared/culinary-synonyms.test.ts`):**
  - Authored a zero-dependency lexicon across 13 culinary categories (~160+ curated groups, >400 canonicalized terms) covering US/UK/regional names, abbreviations, and culinary equivalents (`Green Onion`/`Scallion`/`Spring Onion`, `Cilantro`/`Fresh Coriander`, `Chickpeas`/`Garbanzo Beans`, `Bell Pepper`/`Sweet Pepper`/`Capsicum`, `Powdered Sugar`/`Confectioners' Sugar`/`Icing Sugar`, `Heavy Cream`/`Heavy Whipping Cream`/`Double Cream`, `Arugula`/`Rocket`, `Zucchini`/`Courgette`, `Eggplant`/`Aubergine`, `Baking Soda`/`Bicarbonate of Soda`, `Cornstarch`/`Cornflour`, `Soy Sauce`/`Shoyu`, `Bok Choy`/`Pak Choi`, `Roma Tomato`/`Plum Tomato`, `Jalapeño`/`Jalapeno Pepper`, `Annatto Powder (Bija)`/`Powdered Annatto`, `Black Vinegar`/`Chinkiang`, etc.).
  - Enforced strict negative precision invariants (`Black Pepper` ≠ `Bell Pepper`, `Red Onion` ≠ `Green Onion`, `White Vinegar` ≠ `Rice Vinegar`, `Chicken Breast` ≠ `Chicken Thigh`, `Heavy Cream` ≠ `Sour Cream`, `Cilantro` ≠ `Culantro`, `Basil` ≠ `Thai Basil`, `Soy Sauce` ≠ `Dark Soy Sauce`, `Sesame Oil` ≠ `Toasted Sesame Oil`) and safe parenthetical resolution (reordered `<inner> <base>` and dual-matching bilingual parentheticals only).
  - Exported `getSynonymGroupId`, `getSynonymGroup`, `areCulinarySynonyms`, `expandSynonymTerms` (with `>= 3` char prefix expansion), and `matchesIngredientSearchWithSynonyms`.
- **Bounded fuzzy duplicate detector (`shared/ingredient-fuzzy.ts` & `shared/ingredient-fuzzy.test.ts`):**
  - Implemented `damerauLevenshtein`, `isBoundedTypoMatch` (concatenation match `>= 6` chars or single differing token with `minLen >= 5` → dist `<= 1`, `minLen >= 9` → dist `<= 2`, blocked on `DIFFERENTIATOR_WORDS`, `DISTINCT_WORD_PAIRS`, and differing parentheticals), `classifyIngredientPair` (`identical` > `contained` > `synonym` > `typo`), and `findSimilarMasterMatch`.
- **Worker & API integration:**
  - `workers/api/src/import/match.ts` & `routes/cleanup.ts`: added `'synonym'` confidence tier (ranked below `exact`/`alias`, above `contained`, preserving ambiguous ties and `ingredient_text_rules` overrides).
  - `workers/api/src/routes/plans.ts` & `src/lib/api.ts`: wired `matchesIngredientSearchWithSynonyms` into both online search and offline master fallback.
  - `workers/api/src/routes/duplicates.ts`: delegated `classifyPair` to `classifyIngredientPair`, excluded already-surfaced duplicate pairs from `vague`, added `synonym` & `typo` totals, and ensured `ingredient_duplicate_dismissals` filters all tiers.
  - `src/lib/duplicateIngredients.ts`: boosted `possible-link` ranking for culinary synonyms and bounded typos.
- **UI authoring warnings, cleanup labels & Pantry merge:**
  - `src/pages/IngredientCleanup.tsx`: added `"Culinary synonym"` and `"Possible typo"` labels and included `'synonym'` confidence in `"Ready to link"`.
  - `src/pages/AddRecipe.tsx`, `src/pages/EditRecipe.tsx`, `src/pages/IngredientEditor.tsx`: surfaced non-blocking `"Similar to existing \"X\" — use that instead?"` inline suggestions with 1-tap link/open for culinary synonyms and bounded typos while preserving hard duplicate blocking on exact canonical collisions.
  - `src/pages/IngredientEditor.tsx`: exposed `"Merge into another ingredient"` in edit mode (reached from Pantry) using the two-step confirm flow and `ingredient.merge` op.
- **Real-catalog dry-run calibration (`scripts/audit-duplicate-candidates.ts`, `npm run db:audit-duplicates`):**
  - Read-only `--local` (`468` ingredients, `0` dismissals): `0` active pairs surfaced; `16` raw near-edit-distance false positives blocked.
  - Read-only `--remote` (`491` ingredients, `14` stored dismissals): `3` high-signal synonym pairs surfaced (`#59 Annatto Powder (Bija)` ↔ `#483 Powdered Annatto`, `#284 Black Vinegar` ↔ `#479 Chinkiang`, `#297 Distilled White Vinegar` ↔ `#475 White Vinegar`), `0` false positives, and `16` raw near-edit-distance false positives blocked.
- **Verification & Rollout:**
  - `npm run test`: `97` test files, `1653` tests passed.
  - `npx tsc --noEmit -p workers/api/tsconfig.json`, `npm run typecheck:scripts`, and `npm run build` passed cleanly (`0` errors); `npx oxlint` across all `25` Phase 3 files reported `0` errors (`6` pre-existing `react-hooks/rules-of-hooks` errors remain in untouched `src/pages/Pick.tsx`).
  - Zero D1 migrations and zero `--remote` writes; deployed `cooking-app-api` version `5309646a-6190-48d8-8cd0-13dd3f4fcfd7` (`https://cooking.sebastianmoronta.com/health` `200`, `/` `200`, unauthenticated `/api/cleanup/duplicates` `401`).
