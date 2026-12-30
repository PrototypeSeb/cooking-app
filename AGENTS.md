# Cooking App

Mobile-first PWA replacing a Notion meal-planning system for a two-person
household. Full spec: `docs/PRD.md` — read the relevant section before
building a feature. Do not re-derive decisions already logged there (§13).
The Cooking App Expansion has been fully promoted into `docs/PRD.md` as the
single source of truth.

## Current state (2026-12-30, Session 24 — App-Wide `@base-ui/react` Drawer/Dialog Rollout, Grocery `AnimatedNumber` Counters & Photo-Sourcing Hardening, deployed `1b33bcd1`)

Read the newest `docs/PROGRESS.md` entry ("Session 24 — App-Wide Base UI Drawer/Dialog Rollout & Real-Photo Sourcing Hardening").
Session 24 shipped with **zero D1 migrations** and **zero IndexedDB schema changes**, and deployed Worker version `1b33bcd1-97eb-4442-925a-7a5ac1b55470` (`101/101` test files, `1,705/1,705` tests passing):
- **7 bottom sheets upgraded to `@base-ui/react/drawer`:** `src/components/PlusMenu.tsx`, `src/components/AddToPlanSheet.tsx`, `src/components/MeasurementsDrawer.tsx` (also wired `<AnimatedNumber />` on plain integer servings), `src/components/NutritionGapsSheet.tsx` (kept `<h2>` so `aria-label="Nutrition data and gaps"` is preserved), `src/components/QuickAdd.tsx` (preserving `useVisualViewport`), `src/components/IngredientDetailModal.tsx` (preserving `useVisualViewport` + `window` Escape listener), and `SubstitutePicker` in `src/pages/Grocery.tsx` (preserving `useVisualViewport`).
- **Desktop Recipe Peek upgraded to `@base-ui/react/dialog` (`src/App.tsx`):** Added focus trapping, scroll locking, and Escape-to-close while preserving `lg:left-60` and history-back close behavior. Added `data-cook-mode="true"` and `if (e.defaultPrevented) return` in `src/components/CookMode.tsx` so Escape closes Cook Mode (or its inner drawer/overview) first without dismissing the peek dialog underneath.
- **Grocery live counters:** Wired `<AnimatedNumber />` on store, aisle, and nested aisle unchecked count badges in `src/pages/Grocery.tsx`.
- **Real-photo sourcing hardened (`scripts/source-images.ts` & `scripts/source-images.test.ts`):** Added `.env` auto-loading, `withTimeout` export (2 new tests), `Connection: 'close'`, response body cancellation on non-2xx/disqualified/429 paths, bounded text/json/buffer reads, 25s per-recipe watchdog, and checkpointing to `data/images-sourced/candidates.json` every 15 recipes. Human approval gate (`review.html` → `approved.json`) preserved strictly (`D-6` / `D-32`).
- **Legacy ingredients cleaned up (remote D1):** Fixed `#390–393` in place (`Ground Coriander`, `Yellow Onion`, `Fresh Red Chiles`, `Tomato Puree` — canonical keys, `ingredient_type`, `default_store`, `grocery_location`) and backfilled companion `pantry_state` rows (`out_of_stock`); **`0` ingredients missing `pantry_state` across all `529` master ingredients**.

### Earlier state — Session 23 (2026-12-30, Meal Type Filter, CategoryGrid & Staples Drawer, UI Libraries, and 369 Meal Prep Manual Recipes, deployed `17cf83f6`, committed `ab070e8`)

Read the newest `docs/PROGRESS.md` entry ("Session 23 — Meal Type Filter, Pantry CategoryGrid, Grocery Staples Drawer & Meal Prep Manual Bulk Import").
Session 23 shipped with **zero D1 migrations** and **zero IndexedDB schema changes**, deployed Worker version `17cf83f6-23da-4863-88b3-40e7a97bab73`, and loaded 369 Meal Prep Manual recipes (368 hero images in R2) into live production D1:
- **Approved UI libraries added (`package.json`):** `@base-ui/react` (`1.10.0`, Drawers), `sonner` (stacked Undo toasts), `@number-flow/react` (wrapped in `src/components/AnimatedNumber.tsx` with bare text fallback in SSR/jsdom/reduced-motion).
- **Comprehensive Meal Type filter (Pick + Recipes):** Dish-style filter (`mealTypes: string[]` across all 11 canonical `recipes.meal_type` values) wired into `workers/api/src/pick/{types,constraints,shortlist}.ts` and `routes/pick.ts` (pre-scoring filter, `batch_prep` exempt, dropped under `surprise: true`, dietary hard rules first), `PickFilterTiles.tsx` (Dish Style + Meal Slot sections), `Pick.tsx` (smart slot auto-scoping so picking `Soup` targets Dinner/Lunch only; `pickSession.ts` bumped to `v5`), and multi-select `mealTypes` parity in `RecipeFilters` / `RecipeControlsMenu.tsx` / `RecipeLibrary.tsx`.
- **Shared `CategoryGrid` + Pantry (Option A) + Grocery Staples Companion + `StaplesPass`:** Created `src/components/CategoryGrid.tsx` (3-col mobile / 4-col sm / 6-col lg, kitchen-zone order, icon + `locationTint` coding, WCAG AA light-ground labels). Upgraded `Pantry.tsx` (grid + inline panel below + `All/Out/Have` chips + Undo bulk sweeps), `routes/grocery.ts` (`ingredientType`), `StaplesDrawer.tsx` (`@base-ui/react/drawer` swipeable bottom sheet, A–Z sorted, checkbox + `"Have it"` with Undo toast), `Grocery.tsx` (`CategoryGrid` + `StaplesDrawer` + `Full audit →`), and `StaplesPass.tsx`.
- **Real-photo upgrades (`D-6` / `D-32`, strictly real photos only):** Added inline `"Paste URL"` form in `PhotoStrip.tsx` (reusing SSRF-hardened `uploadRecipePhoto`). Upgraded `scripts/source-images.ts` with optional `PEXELS_API_KEY` / `UNSPLASH_ACCESS_KEY` adapters and `buildDishCoreQuery()`.
- **Meal Prep Manual bulk import (`scripts/import-mealprepmanual.ts` + `npm run import:mpm`):** Robots.txt-compliant HTML archive crawler (never `/wp-json/`), WPRM `\u2063` Unicode stripping, `matchDescriptor` reuse (**84% auto-match** across 5,081 lines), `>= 5` uses threshold for new master rows (38 new master ingredients created, all with companion `pantry_state` rows), D6 peanut auto-exclusion (32 excluded) & pork allergen tagging (8 pork-tagged new rows; `Turkey Kielbasa Sausage` excluded from pork tag), `Buffet Prep` → 6 `is_component = 1` rows (`keeps_days = 5`), 354 `Freezer Friendly` recipes preserved with `Batch Prep` attributes and yield/freezer/reheating notes.
- **Live remote D1 totals:** **622 recipes** (577 meals + 45 components), **491 / 622 with hero photos (79% coverage)**, 0 components missing `component_stock`, 529 ingredients (4 pre-existing legacy rows `#390–393` without `pantry_state`; 0 missing from new import).

### Earlier state — Session 22 (2026-12-14, Culinary Synonym Lexicon & Fuzzy Duplicate Detector, deployed `5309646a`)

Read the newest `docs/PROGRESS.md` entry ("Session 22 — Curated Culinary Synonym Lexicon & Bounded Fuzzy Duplicate Detector").
Session 22 shipped Phase 3 (`D-45`) with zero D1 migrations and zero IndexedDB schema changes, and deployed Worker version `5309646a-6190-48d8-8cd0-13dd3f4fcfd7`:
- **Curated culinary synonym lexicon (`shared/culinary-synonyms.ts`):** Zero-dependency static lexicon (~160+ groups, >400 canonicalized terms) with strict negative precision invariants (`Black Pepper` ≠ `Bell Pepper`, `Red Onion` ≠ `Green Onion`, `White Vinegar` ≠ `Rice Vinegar`, `Chicken Breast` ≠ `Chicken Thigh`, `Heavy Cream` ≠ `Sour Cream`, `Cilantro` ≠ `Culantro`), safe parenthetical resolution, `expandSynonymTerms`, and `matchesIngredientSearchWithSynonyms`.
- **Bounded fuzzy duplicate detector (`shared/ingredient-fuzzy.ts`):** Optimal String Alignment Damerau-Levenshtein (`isBoundedTypoMatch`, `classifyIngredientPair`, `findSimilarMasterMatch`) guarded by `DIFFERENTIATOR_WORDS`, `DISTINCT_WORD_PAIRS`, and parenthetical checks.
- **Matching, search, authoring & merge UX:** Wired synonyms into `import/match.ts` (`'synonym'` tier), `plans.ts` & `api.ts` search, `routes/duplicates.ts` (`synonym` + `typo` + `ingredient_duplicate_dismissals`), `IngredientCleanup.tsx` (`"Culinary synonym"` / `"Possible typo"` labels), non-blocking authoring warnings in `AddRecipe.tsx` / `EditRecipe.tsx` / `IngredientEditor.tsx`, and `"Merge into another ingredient"` in `IngredientEditor.tsx` edit mode.
- **Real-catalog dry-run (`scripts/audit-duplicate-candidates.ts`):** `--local` (`468` rows) surfaced `0` pairs; `--remote` (`491` rows, `14` dismissals) surfaced `3` genuine synonym pairs (`Annatto Powder (Bija)` ↔ `Powdered Annatto`, `Black Vinegar` ↔ `Chinkiang`, `Distilled White Vinegar` ↔ `White Vinegar`) with `0` false positives and `16` near-edit-distance distractions blocked.

### Earlier state — Session 21 (2026-12-14, Unified Grocery Rows & Canonical Ingredient Identity, deployed `a0c43d25`)

Read the Session 21 `docs/PROGRESS.md` entry ("Session 21 — Unified Grocery Rows & Canonical Ingredient Identity").
Session 21 shipped Phase 1 + Phase 2 (`D-43`, `D-44`), migrated local & remote D1 (`0015` & `0016`), merged production duplicate `#489` (`jalapeños`) → `#222` (`Jalapeño`), backfilled `canonical_key` across all `491` remote ingredients (`0` collisions), and deployed Worker version `a0c43d25-fd0c-4535-be92-42cbf9a7013c`:
- **Shared canonicalizer (`shared/ingredients.ts`):** Single source of truth for `singularize`, `canonicalIngredientKey`, `canonicalizeUnit`, `titleCaseIngredientName`, and `matchesIngredientSearch` across Worker and client (`tsconfig.json` / `workers/api/tsconfig.json` `allowImportingTsExtensions` + `tsconfig.scripts.json`).
- **Phase 1 — 1 Ingredient = 1 Grocery Row (`0015_unified_grocery_rows.sql`):** Additive `grocery_items.quantities_json` + safe leaf rebuild of `grocery_item_sources`. `aggregate.ts` / `generate.ts` / `routes/grocery.ts` / `ops.ts` collapse split units & unspecified amounts onto one row, unify `null`/`each`/`piece`/`whole`, fix `toSources` mixed-unit same-recipe conversion, deduplicate `pantryCovered` rows, and deduplicate/promote `grocery.add_manual`. `Grocery.tsx` renders compact single-row pills (`1+`, `5 cloves + 1 tbsp`, `+N`) with full per-recipe `WhyPanel` breakdowns.
- **Phase 2 — Canonical DB Identity & Leak-Proof Entrypoints (`0016_ingredient_canonical_identity.sql`):** Additive `ingredients.canonical_key` + unique indexes (`idx_ingredients_canonical_key`, `idx_ingredients_name_nocase`); `scripts/audit-ingredient-canonical-keys.ts` (`db:audit-ingredients`) pre-flight/hygiene tool; canonical lookup-or-create + companion `pantry_state` enforcement across `authoring.ts`, `create-recipe.ts`, `ops.ts`; alias-aware search at `>=2` chars; `ingredient_text_rules` (`link`/`split`) wired into `import.ts`, `generate.ts`, and fixed in `cleanup.ts`; duplicate/unit hardening in `AddRecipe.tsx`, `EditRecipe.tsx`, and `IngredientEditor.tsx`.

### Earlier state — Session 20 (2026-10-28 — Post-Expansion Enhancements Phases 1–5, deployed `41be9077`)

Read `docs/PROGRESS.md` ("Post-Expansion Enhancements").
Session 20 shipped:
- **Phase 1 (DB & Categories):** Migration `0014_categories_and_dismissals.sql` applied to local and remote D1 (11 canonical aisles; `ingredient_duplicate_dismissals` table created; op `ingredient.dismiss_duplicate` & `ingredient.undismiss_duplicate` implemented in `workers/api/src/routes/ops.ts`; dismissed pairs filtered in `workers/api/src/routes/duplicates.ts`).
- **Phase 2 (Icon System & Visuals):** 11 Lucide category icons (`getCategoryIcon`) and 20 national/regional Circle-Flags (`getCuisineFlag`) in `src/components/BlendIcons.tsx`; visual badges updated in `RecipeCard`, `RecipeDetail`, and `RecipePlaceholderArt`; 11-category `TINTS` mapping in `src/lib/grocery-groups.ts`.
- **Phase 3 (Pantry & Grocery UX):** Sticky horizontal category pill bar with location tint highlighting in `Pantry.tsx`; grocery row checkbox visual circle compacted to 24px (`h-6 w-6`, `IconCheck size={14}`) while preserving `>=44px` touch target floor; two-column `WhyPanel` redesign (recipe title left, tabular amount right); and in-app data refresh buttons on `/cleanup`, `/gaps`, `/staples`, and `Settings.tsx` hub cards.
- **Phase 4 (Recipe Ingestion & Cleanup):** Inline searchable ingredient combobox in `src/pages/AddRecipe.tsx` (`IngredientRow`), linking raw strings to master ingredients; scraped open-graph/hero image extraction & R2 upload pipeline (`extractOgImage` in `workers/api/src/import/scrape.ts`, `addRecipePhoto` remote fetch in `workers/api/src/routes/photos.ts`, and cover photo preview/toggle in `src/pages/AddRecipe.tsx`); "hide the machinery" copy hygiene; "Keep both (Not a duplicate)" dismissal action in `src/pages/IngredientCleanup.tsx` (`DuplicatePairCard` and `VagueIngredientCard`) with undo affordances; robust multi-part ingestion in `steps.ts` and `scrape.ts`.
- **Phase 5 (Cook Mode & Meal Planning):** Step 0 "Mise en place" intro screen in `src/components/CookMode.tsx` with full scaled ingredient list (`½× / 1× / 2× / 3×` stepper, `oz / g` toggle, row conversion), guarded knuckle tap zones, and session persistence; unified meal planning recommendation box in `src/pages/Pick.tsx` without Dinners / Other Meals split, scoped reroll, slot badges, and quiet Batch Prep attribution.

## Earlier state (2026-10-28, Session 19 — Post-Expansion Review & Hardening, deployed `47431b0a`)

Read the newest `docs/PROGRESS.md` entry ("Post-Expansion Code Review & Hardening").
Session 19 shipped:
- **Permanent Fix for Floating Bottom Navigation Bar (`src/components/TabBar.tsx`, `src/App.tsx`, `src/lib/useHideOnScroll.ts`):** Removed GPU transform layer (`transform-gpu will-change-transform`) and `style={{ transform: 'translate3d(0, 0, 0)' }}` from `<nav>` in `TabBar.tsx` that promoted the bottom bar to a detached GPU compositor layer on iOS WebKit and caused it to float above the bottom edge during scroll. Added an `after:` bottom skirt (`after:top-full after:h-24 after:bg-neutral-0`) to cover rubber-band overscroll, and added delayed scroll realignments on keyboard blur/viewport resize in `App.tsx`.
- **Bug Fixes & Race Condition Elimination:** Changed `GET /api/recipes/:slug` to `Cache-Control: private, no-cache` so recipe and nutrition updates reflect immediately; fixed rapid check-off re-fetch race condition in `Grocery.tsx`; removed duplicate `onClick` in `DesktopNav.tsx` causing double history navigation; included component ingredients for merged component parts in `CookMode.tsx`; replaced blocking `window.prompt` in `AddRecipe.tsx` step section editing and step splitting with inline controls; added missing op labels in `PendingChangesIndicator.tsx`; added 4 MB limit on OCR import in `workers/api/src/routes/import.ts`.
- **Design System & Code Hygiene:** Replaced off-palette colors in `NutritionGapsSheet.tsx` and `RecipeDetail.tsx` with Blend design tokens; enlarged touch targets to `>= 44px`; consolidated duplicate helpers across pages.

## Earlier state (2026-10-28, Session 18 — Phase E7 Frictionless Ingestion, deployed `1fc9bd06`)

Read the newest `docs/PROGRESS.md` entry ("Phase E7 — Frictionless Ingestion").
Phase E7 of `docs/PRD.md §10.1` shipped:
- **`HowToSection` → `part_label` Mapping (`workers/api/src/import/scrape.ts` & `steps.ts`):** Schema.org / JSON-LD section groupings (`itemListElement`, `steps`, `recipeInstructions`) parsed to markdown headers (`## <Section Name>`), mapped directly to `part_label` on steps, and resetting `depends_on_steps` to `[]` at part boundaries.
- **HTML5 Microdata Fallback (`workers/api/src/import/scrape.ts`):** `extractMicrodataRecipe(html)` extracts recipe metadata, ingredients, and instructions when JSON-LD is absent or incomplete.
- **Cookbook OCR Ingestion (`POST /api/import/ocr`, `wrangler.jsonc`, `src/lib/photo.ts`, `AddRecipe.tsx`):** Workers AI vision model (`@cf/meta/llama-3.2-11b-vision-instruct`) extracts structured recipe draft under free tier. Camera file input (`<input type="file" accept="image/*" capture="environment">`) with client-side downscaling (≤1600px).
- **Social Video & Raw Text Extraction (`POST /api/import/extract-text`):** Social caption/transcript parsing via `@cf/meta/llama-3.1-8b-instruct-fp8` (with heuristic fallback).
- **Prompt Safety Invariants (PRD-EXPANSION §3.6):** Zero household data in prompts, models have no tools, drafts render on uncommitted confirmation screen requiring human approval.
- **Step & Section Refinement UI (`src/pages/AddRecipe.tsx`):** Multi-part section badges, inline section label editing, and step splitting at sentence boundaries.

## Earlier state (2026-10-28, Session 17 — Phase E6 Grocery Streamlining, deployed `1ef9f4b4`)

Read the newest `docs/PROGRESS.md` entry ("Phase E6 — Grocery Streamlining (Mise Benchmark)").
Phase E6 of `docs/PRD.md §10.1` shipped:
- **Single-line row format (D-38, PRD §6.5.3):** Checkbox (44 px target) + Figtree 600 Ingredient name (`neutral-900`), min height 52 px; right-aligned tabular quantity pill on `accent-50` fill (`accent-800` text) + trailing attribution indicator dots (1-3 dots, `3+` for >3 contributing planned meals). Row body tap opens `WhyPanel`.
- **Pill content:** Aggregate quantity; mixed dimensions show first line + `+1` (never cross dimensions, D-39); unparsed lines render name only without a pill (never dropped).
- **Cluster exception preserved:** Inside same-name clusters, rows keep `qty · meal` with `hideName` so clustering never reads as accidental duplication.
- **Aisle / Category density:** Compact category headers with remaining-unchecked count badge and collapse toggle. By Store / By Section toggle and specialty store badges (GMart, Compare Foods) preserved.
- **Check-off animation:** Checked row strikes through (120 ms), fades (180 ms), and collapses (200 ms) into the "In the cart (N)" drawer. Respects `prefers-reduced-motion`. Repeated fast taps queue cleanly without blocking input.
- **In-store wake-lock toggle:** Sun icon button in Grocery header (`useWakeLock(keepScreenOn)`) with `aria-pressed` and `localStorage` persistence.
- **Preserved invariants (§3.5.4):** Pantry-covered section and "Actually, I'm out" (D-35), silent drop for `never_purchase`, header counter excluding staples, no op regenerating list, offline P0 invariants.

## Earlier state (2026-10-28, Session 16 — Phase E5 Nutrition surfaces, deployed `96ac580a`)

Read the newest `docs/PROGRESS.md` entry ("Phase E5 — Nutrition surfaces").
Phase E5 of `docs/PRD.md §10.1` shipped:
- **Calculation engine (`shared/nutrition.ts` & `shared/nutrition.test.ts`):** `computeRecipeNutrition(recipe, ingredients, unitWeights)` computes macro totals and per-serving amounts (`Math.round(total / servings)`), resolves grams for mass units via `convert.ts` and non-mass units via `ingredient_unit_weights` with proportional volume conversion fallback, classifies gaps (`unlinked`, `no_amount`, `no_nutrition`, `no_weight_for_unit`, `unparsed_unit`), excludes optional ingredients, separates component titles into `excludedComponents` without folding into the parent, and assigns coverage status (`complete`, `partial`, `insufficient`).
- **Worker recipe read extension (`workers/api/src/routes/recipes.ts` & `recipe-mappers.ts`):** `GET /api/recipes/:slug` extends the ingredients query to include the 5 macro columns and executes a parallel indexed join on `ingredient_unit_weights`, returning computed `nutrition: RecipeNutrition | null` on `RecipeDetail`.
- **Recipe Detail quiet macro line (`src/pages/RecipeDetail.tsx` & `RecipeDetail.test.tsx`):** Quiet line under title block in tabular figures (`≈ 540 kcal · 38 g protein · 45 g carbs · 22 g fat per serving` or without `≈` with a `100% data` badge; shows `Not enough data yet` with 0 numbers rendered when coverage < 50%). Tapping the coverage line opens the Gaps sheet.
- **Nutrition Gaps sheet (`src/components/NutritionGapsSheet.tsx` & `NutritionGapsSheet.test.tsx`):** Bottom sheet displaying coverage badge, explanation, missing data items with actionable links (*Add amount* → EditRecipe, *Add nutrition* / *Add unit weight* → IngredientEditor, *Link ingredient* → Cleanup), and excluded component notes.
- **Cook Mode drawer whole-dish total (`src/components/MeasurementsDrawer.tsx` & `CookMode.tsx`):** Drawer footer displays the scaled whole-dish total (`Whole dish at 2×: ≈ 4,320 kcal`) whenever nutrition is present and not insufficient.
- **Strictly respected D-36 and D-39:** Pool rollups and dinner averages on Plan and Home skipped; nutrition strictly hidden from Grocery, Pantry, Pick, and planning cards; `ingredient_unit_weights` used strictly for nutrition math.

## Earlier state (2026-10-28, Session 15 — Phase E4 Nutrition data, deployed `808c0deb`)

Read the newest `docs/PROGRESS.md` entry ("Phase E4 — Nutrition data").
Phase E4 of `docs/PRD.md §10.1` shipped:
- **Migration `0013_ingredient_nutrition.sql` & DB state:** Additive schema adding 7 nutrition columns to `ingredients` and creating `ingredient_unit_weights` table. Applied to local and remote D1.
- **Merge statement builder (`workers/api/src/ingredients/merge.ts` & `merge.test.ts`):** Target nutrition wins, source fills target NULLs with provenance preserved; `ingredient_unit_weights` are repointed with `INSERT OR IGNORE ... SELECT` prior to deleting source row (preventing FK cascade drops).
- **Worker ops & read endpoints (`workers/api/src/routes/ops.ts`, `plans.ts`):** Added `ingredient.set_nutrition`, `ingredient.clear_nutrition`, `ingredient.set_unit_weight`, and `ingredient.clear_unit_weight`. `getIngredientDetail` returns populated `nutrition` and `unitWeights`.
- **`IngredientEditor.tsx` Nutrition UI (§3.4.5):** Added collapsed "Nutrition (per 100 g)" `<details>` section with 5 numeric inputs (`kcal`, `protein`, `carbs`, `fat`, `fiber`), source badge, `Clear` button, and "Unit weights" sub-list with add/remove rows (`1 <unit> = <grams> g`).
- **Curation pipeline & exit criteria ground truth (`scripts/source-nutrition.ts` & `data/nutrition/approved.json`):** `npm run nutrition:source -- <fetch|review|apply>` with `--dry-run`, `--local`, and `--remote`. Populated approved USDA FDC nutrition and required unit weights for all 131 distinct ingredients across all 34 fully-quantified recipes in remote D1 (and 77 in local D1) with 0 missing nutrition and 0 missing unit weights. Single test in `scripts/source-nutrition.test.ts` passing.

## Earlier state (2026-10-28, Session 14 — Phase E3 Units and scaler, deployed `7a26d487`)

Read the newest `docs/PROGRESS.md` entry ("Phase E3 — Units and scaler").
Phase E3 of `Project Planning/Cooking-App-Expansion/PRD-EXPANSION.md` shipped:
- **`shared/convert.ts` & `shared/scale.ts`:** Precision mass conversion (`GRAMS_PER_OZ = 28.349523125`, `GRAMS_PER_LB = 453.59237`, `toGrams`, `fromGrams`, `formatMass`) and dynamic servings scaling + culinary fraction formatting (`formatScaledIngredient`, `formatCulinaryFraction`, `formatScaleFactor`) covering US/metric volume promotion (`5 tbsp + 1 tsp`, `1 cup + 2 tbsp`), mass conversion, count nearest-½ rounding with `>10%` `"about "` prefix, unscaled `pinch`/`dash`/`splash`/`"to taste"`, and `"amount not specified"` for `null`.
- **`src/components/MeasurementsDrawer.tsx`, `CookMode.tsx`, & `RecipeDetail.tsx`:** Shared bottom drawer with `½× / 1× / 2× / 3×` chips, synchronized `– N servings +` stepper, `oz | g` weight toggle (`localStorage["mass-display"]`, hidden when no mass rows exist), per-row tap-to-convert for mass items, and undismissable prose-mismatch note (`"ⓘ Steps still show amounts for N servings. Use these for M."`) when `scale !== 1`. Wired into `CookMode` (`"Amounts"` / `"Amounts · 2×"` drawer handle + `CookSession` persistence) and `RecipeDetail` (`"Amounts"` button alongside `GroceryItemsBucket`, keeping the on-page ingredient list amount-free per D-37).
- **`workers/api/src/shared/units.ts` & `scripts/fix-fluid-ounces.ts`:** `parseIngredientLine` now parses `fl oz` / `fl. oz.` / `fluid ounce(s)` as `"fl_oz"`; audited all 55 mass rows in D1 (28 `oz` + 27 `lb`) and reconciled the sole liquid `oz` row (`gazpacho` `48 oz Tomato Juice`) to `fl_oz` via `scripts/fix-fluid-ounces.ts`.

## Earlier state (2026-10-28, Session 13 — Phase E2 Multi-part and F13-lite)

Read the newest `docs/PROGRESS.md` entry ("Phase E2 — Multi-part Cook Mode and F13-lite").
Phase E2 of `Project Planning/Cooking-App-Expansion/PRD-EXPANSION.md` shipped:
- **Migration `0012_recipe_step_parts.sql`** adds `part_label TEXT CHECK (part_label IS NULL OR (length(part_label) BETWEEN 1 AND 40))` to `recipe_steps`. Applied to local D1 and populated on 7 multitasking recipes (plus the 3 existing parent recipes with required components).
- **`workers/api/src/import/steps.ts` & `scrape.ts` & `create-recipe.ts`:** Plain-text step header lines (`Sauce:` or `## Pasta & bake`) and schema.org `HowToSection` names populate `part_label` without storing headers as numbered steps, resetting `depends_on_steps` to `[]` at each part boundary.
- **`workers/api/src/routes/recipes.ts` & `recipe-mappers.ts`:** `GET /api/recipes/:slug` returns `partLabel` and `dependsOnSteps` on `RecipeStepView`, and embeds `steps: RecipeStepView[]` on each `RecipeComponentView` in a single batch query.
- **`src/lib/cook/parts.ts` & `src/components/CookMode.tsx`:** `buildCookParts` unifies required unstocked components and inline `partLabel` sections into an ordered list of parts; `CookMode.tsx` adds the segmented pill switcher (tap + horizontal swipe), per-part cursor persistence, part completion handoff (`"<Part> done. Next: <NextPart> →"`), cross-part timer dock jumping, F13-lite `"While this <verb> → <Part>, step N"` prompt, and the multi-part `Overview` bottom sheet while keeping single-part recipes (`parts.length === 1`) DOM-identical to E1.

## Earlier state (2026-10-28, Session 12 — Phase E1 Cook Mode foundations)

Read the newest `docs/PROGRESS.md` entry ("Phase E1 — Cook Mode foundations").
Phase E1 of `Project Planning/Cooking-App-Expansion/PRD-EXPANSION.md` shipped:
- **`shared/durations.ts`** holds `parseDurationMinutes` (imported by both the
  client and `workers/api/src/import/steps.ts`), `detectTimerSpans`, and
  `formatTimerChipLabel`. Verified against all 325 real recipe steps in D1
  (167 spans across 137 steps, 0 false positives).
- **`src/lib/useWakeLock.ts`** is the shared wake-lock hook (`off` |
  `requesting` | `held` | `released` | `unsupported` | `denied`) used by both
  `CookMode.tsx` and the new in-store wake-lock toggle in `Grocery.tsx` (§3.5.3).
- **`src/lib/cook/`** (`session.ts`, `timers.ts`, `chime.ts`) powers
  device-local Cook Mode session persistence (`cook-session:v1:<slug>`, 12h TTL),
  wall-clock timers (`endsAtMs`, lower-bound alarm on ranges), and synthesized
  Web Audio two-tone chimes.
- **`src/components/CookMode.tsx`** now has inline timer chips, a bottom timer
  dock, ringing banner, leave confirmation when timers are active, 12h resume
  prompt, and knuckle tap zones (left 30% back / right 70% next, 350ms debounce,
  10px scroll/drag guard).

## Earlier state (2026-09-15, Session 11)

Read the newest docs/PROGRESS.md entry ("Session 11 — the pantry was eating
the grocery list, plus a cleanup hub"). Three things shipped together: the
real cause of "items missing from my list", a hand-built meal-plan rework,
and a fill-in-what's-missing hub in Settings. **Session 10's fix went out
with it** — see the Ship note at the bottom of this section.

- **§6.5 STEP 3 PARTITIONS, IT DOES NOT DELETE (D-35).** An ingredient the
  pantry says is `in_stock` used to be filtered out inside
  `buildMealDrivenLines` and never reached `grocery_items` at all. That is
  why four ingredients of a planned shawarma component went missing with no
  trace. **165 ingredients carry an `in_stock` flag inherited unaudited
  from the Notion import**, so the subtraction is wrong often and was
  invisible always. Covered lines now land on the list flagged
  `pantry_covered` (migration 0011) in Grocery's collapsed "Already in your
  pantry" section. `never_purchase` still drops silently, deliberately —
  that is a standing decision, not an inference; `isPantryExcluded`'s
  docblock spells out why the two must not be unified.
- **"Actually, I'm out" fires `pantry.set_status` ALONE** — not QuickAdd's
  `out`-mode pair. A companion `grocery.add_manual` would duplicate the
  line the next rebuild computes as needed. `getGroceryList` re-derives the
  flag against current pantry state on every read (`stillCovered`) instead,
  and that re-derivation is **one-directional**: a row can stop being
  covered, but nothing can start covering a row the rebuild computed as
  needed, or marking something in stock mid-trip would pull it off the list
  you are holding.
- **NO OP REGENERATES THE GROCERY LIST**, and that is by design.
  `rebuildGroceryList` is reachable only from the two Rebuild buttons — a
  rebuild is slow and deletes every `needed` row. Grocery now names the
  planned meals the list was never built against (detected by
  `grocery_item_sources` attribution, never by timestamp —
  `grocery_items.updated_at` moves on every check-off).
- **The component walk is a bounded queue with a cycle guard.** It used to
  read links only where `recipe_id` was a planned meal, so a
  component-of-a-component was unreachable by construction. Zero rows hit
  this in production, which is why it looked right for a year.
- **The planner has three sections: Dinners · Other Meals · Batch prep.**
  The merge is PRESENTATIONAL ONLY — the request still asks per slot, the
  response still labels each card with its own slot, and `plan.add_entry`
  still writes the real slot. A test asserts that; a snack writing the
  wrong slot would quietly break Home's bucketing.
- **Pantry snacks are gone from the planner.** They fire
  `grocery.add_manual`, not `plan.add_entry`, and never belonged in a meal
  planner. The one-off grocery search at the bottom of the board
  (`QuickAddSearch`, shared with the QuickAdd sheet) is where they went.
- **Batch prep lists what the pool already requires**, from `/api/plan`,
  under the same D4 conditions the grocery generator uses so the two can
  never disagree. An already-planned component **stays on the list marked
  planned** — that state is the answer to "do I need to prep anything
  else?", so filtering it out would remove the point.
- **"New meal plan" opens `NewPlanPrompt` before `/pick`.** It used to add
  to whatever pool was there, which was fine only while the pool reset
  weekly. Skipped entirely when the pool is empty; the rebuild is a
  checkbox because it is the one half that cannot be undone.
- **The duplicate-ingredient classifier is tuned for PRECISION and
  currently returns zero pairs on production data. That is correct, not
  broken.** An earlier three-tier version returned 160 pairs against the
  real 486-row table and almost none were duplicates ("Avocado"/"Avocado
  Oil", "Bacon"/"Turkey Bacon", "Milk"/"Almond Milk"). Adding a word to an
  ingredient name usually makes it a different ingredient, and the action
  on offer is a hard delete with no undo (D-27). Stripping parentheticals
  looked like the fix and was worse — it collapsed Tomato (Big)/(Cherry)/
  (Roma) into one. **Re-measure against the real table before loosening any
  threshold**, and read the note in `routes/duplicates.ts` first.
- **The staples pass and the pantry-covered section are a matched pair.**
  Marking a staple in stock also hides it from meal-driven lists — the
  exact mechanism that hid the shawarma spices. The pass is only safe
  because covered lines are now visible. Do not weaken one without
  reconsidering the other. (Offered the `sourcing_type → By Exception`
  alternative, Sebastian chose the smaller one-tap pass; that remains
  available as a second action per row.)
- **`/gaps` decides which checks count in the UI, not on the server.** All
  seven are computed for every recipe. Components are exempt from photo /
  cuisine / source / meal-type but **never** from no-ingredients — that one
  is a real fault, since the generator walks such a component and
  contributes nothing silently.
- **`workers/api/` is NOT typechecked by `npm run build`.** `tsc -b` covers
  only the three client tsconfigs. Its own tsconfig has ~40 pre-existing
  type errors in test files plus one in `ops.ts:815`. Run `npx tsc --noEmit
  -p workers/api/tsconfig.json` by hand when touching Worker code.
- **`docs/PRD.md` was amended this session** and is accurate again — §6.1,
  §6.7, §5.2, §6.9, §6.11b, §8.1, §8.4, §10, and §13 (D-5/D-16/D-17/D-25
  marked superseded; **D-33**, **D-34**, **D-35** added). The mis-citation
  "PRD §6.5 F6" for day assignment was wrong in all six places it appeared,
  source files included; it is §6.7 F7.

## Earlier state (2026-09-14, Session 10 — deployed with Session 11)

Read the newest docs/PROGRESS.md entry ("Session 10 — the plan that
vanished"). A Sunday meal plan, its 205-item grocery list and 24
checked-off items all went blank at 8pm that evening. Nothing was deleted
and the iPad/iPhone split was irrelevant — the plan was keyed to the ISO
week containing the moment it was made, and Sunday is the *last* day of a
Monday-start week, so the key moved at the next UTC midnight and no UI
could reach the old one.

- **THE PLAN IS NO LONGER SCOPED TO A WEEK, AND THE BOUNDARY WAS DELETED
  RATHER THAN MOVED.** `getOrCreateCurrentPlan` returns the most recent
  plan. Do not "fix" the Sunday case by shifting the week start — any
  boundary relocates the same data loss onto whoever plans the day before
  it. `grocery/date.ts`'s `weekStartDate` is **deleted on purpose**, along
  with its test, which had asserted the fatal Sunday behaviour as correct
  and is why 1245 passing tests never saw this. A pool ends when someone
  taps "Start a fresh pool" (`plan.start_new`, undoable via
  `plan.discard_new`), never on a clock.
- **`plan.discard_new` takes an explicit `planId` and that is load-
  bearing.** `DELETE ... WHERE id = (SELECT MAX(id) FROM meal_plans)`
  re-evaluates the subquery per row and would walk an all-empty table.
- **Find-or-create is atomic now** (`INSERT ... WHERE NOT EXISTS` +
  re-read). The old SELECT-then-INSERT raced on every cold launch — Home,
  Grocery and Pick fire together — and left 2–3 duplicate `meal_plans`
  rows for every week in production. Migration 0010 cleans those up and
  makes "at most one active grocery list per plan" a partial unique index.
  Under "most recent plan wins" an empty duplicate created after the real
  plan would outrank it, so this is now a correctness requirement, not
  tidiness.
- **"This week's pool" is now "Your pool"** in `PoolBucketList` (Home) and
  `Plan.tsx`. The old copy promised a weekly reset that no longer happens.
- **NOT DEPLOYED, AND MIGRATION 0010 IS NOT ON REMOTE D1** — both blocked
  by the permission classifier as a production deploy. The 2026-09-14
  recovery (five empty orphan plans deleted, plan 13 re-pointed to the
  current week key) IS applied to production, so the plan is visible
  again — **but production still runs the old week-keyed lookup, so it
  will vanish again at the next UTC Monday boundary until the deploy
  happens.** `npm run deploy` + `wrangler d1 migrations apply
  cooking-app-db --remote`.

## Earlier state (2026-09-10, Session 9 — deployed, version `cd811778`)

Read the newest docs/PROGRESS.md entry ("Session 9 — three weeks of daily
use, ten workstreams"), including its "Ship" and "Second pass" sections.
Ten workstreams off one field report, plus a six-note follow-up pass after
he used the result. **All of it is live**: migration 0009 applied to remote
D1, 79 snack ingredients + 20 snack recipes loaded, 37 CC-licensed photos
applied, real app icons, four deploys ending at `cd811778`.

### Two platform facts that cost real time — do not rediscover them

- **`PRAGMA foreign_keys = OFF` IS A NO-OP ON D1.** Migration 0002 opens
  with it, so its rebuild pattern does not work on a populated table; it
  only ever succeeded because 0002 ran before `recipes` had referencing
  rows. `legacy_alter_table` reads back as 1 but is not honored either
  (after a rename, `images.recipe_id` said `REFERENCES "recipes_old"(id)`),
  and `writable_schema` is blocked with `SQLITE_AUTH`. **Copy migration
  0009, not 0002**: it rebuilds the parent AND all nine referencing tables
  in the one order that never drops a table anything still points at, with
  column lists *generated from the live schema* rather than hand-typed.
- **Static assets bypass the Worker entirely.** Cloudflare's asset layer
  answers anything matching an asset before `fetch` runs, and
  `not_found_handling: "single-page-application"` makes every client route
  a match. D-29's canonical redirect was dead code in production for two
  deploys while its unit tests passed. **Anything that must run on a page
  load belongs in `assets.run_worker_first`** in wrangler.jsonc — a rule
  list, deliberately, so hashed assets/fonts/icons stay off the Worker path
  (§8.4a). It can only be confirmed against a deployed origin.
- **A Cloudflare D1 `7403` ("account is not valid or is not authorized") is
  transient. Retry before diagnosing.** It hit three times in one evening
  and every retry succeeded unchanged. Every write path here is atomic or
  idempotent, so retrying is safe.

### Load-bearing decisions, easy to undo by accident

- **Snacks are modelled twice, on purpose (D-31).** `recipes.meal_type =
  'Snack'` is a thing you make; `ingredients.ingredient_type = 'Snack'` +
  `preferred_brand` is a thing you buy. In "Snacks & Extras" they sit side
  by side with **different add actions** — a recipe fires `plan.add_entry`,
  a pantry snack fires `grocery.add_manual`. Never unify them: planning a
  bag of Takis into a slot puts it in Home's dinner pool. Reload with
  `npm run load:snacks -- --remote` (idempotent). **`preferred_brand` is
  null on all 79 seeded rows and must stay that way until Sebastian fills
  them in** — the app must never invent that Maizah likes barbecue.
- **`SLOT_MEAL_TYPES.snack = ['Snack', 'Dessert', 'Side']`** — also the
  first slot Side and Dessert can ever be proposed for. They were eligible
  for none, which was right when nothing could hold them.
- **Every ingredient-creating op MUST also write a `pantry_state` row.**
  `getPantry` inner-joins the two, so an ingredient without one is
  invisible on Pantry forever. The two `INSERT INTO ingredients` sites in
  `import/create-recipe.ts` did not, which meant **every** ingredient born
  from `recipe.create` was invisible — fixed and regression-tested. Don't
  add a sixth op that forgets.
- **`component.set_stock` is deliberately NOT last-write-wins guarded**,
  matching `rotation.reorder` and the pre-existing writer. `component_stock`
  has no `updated_at`, and `made_at` is data rather than a write-ordering
  column and goes NULL on the out transition. Reasoned out in its docblock.
- **A cleanup split COPIES amounts across its parts, never divides them.**
  The source line never said how much of each. `lib/cleanupText.ts` is
  deliberately timid and **never strips a bare leading participle** —
  "Ground Beef", "Diced Tomatoes", "Toasted Sesame Oil" and "Crushed Red
  Pepper" are all real ingredients.
- **Pantry status is BINARY (Have / Out).** `low` is still legal in the
  schema and folds into "Out" on display, because an offline write queued
  before the change could still deliver one. Don't "restore" the third
  state without a reason `grocery/generate.ts` would act on — it only ever
  asks whether something is `in_stock`, so `low` and `out_of_stock` always
  produced identical lists.
- **Pantry categories are a tile grid, not an accordion**, and the Recipes
  header is one row with **no count disc** — the count lives on the controls
  menu's "Show N recipes". `RecipeControlsMenu` is a **pop-up, not a bottom
  sheet**, by direct instruction, and its badge counts sort and grouping as
  well as filters. That badge is what stops collapsing three visible
  controls into one from hiding state.
- **The compact library row has no letter blob** — a 4px `recipeAccent`
  rule on the leading edge carries the colour instead, and the + stays on
  the right (the vacated left slot is where a scrolling thumb lands).
- **Pick's reroll pin list is built at call time and never stored.**
  Re-collapsing it into state is the exact Phase 6 regression. Its "Current
  plan" section overlays locally-added synthetic entries on the fetched
  plan because `plan.add_entry` is deliberately not applied optimistically
  offline — leave the optimistic layer alone.
- **The planner's search shows nothing until you type.** The "Recently
  added" fallback was removed on purpose.
- **D-29: `cooking.sebastianmoronta.com` is the canonical origin.** The
  Worker 301s workers.dev **navigations only** — never `/api/*`, because a
  cross-origin redirect drops the session cookie and a POST body and would
  strand writes queued in the old origin's IndexedDB.
- **App icons are generated, never hand-edited.** `npm run icons:build`
  derives all six from `assets/app-icon-1024.png`. No alpha ever (iOS
  composites black behind it); the maskable variant scales to 92% because
  the artwork reaches 43.4% of the width from centre against Android's 40%
  safe zone — **re-measure if the master changes**.

### Open, and worth deciding before the next build

- **The equipment filter has no home on the rebuilt planner.** The six
  tiles are the six Sebastian named; `PickRequest.equipment` still works
  server-side and is simply never sent. §3 calls the Blackstone out as
  changing what's cookable, so this needs a decision.
- **The Claude Design pass on Pick has not run.** Sequenced after the
  backend on purpose. Fetch the design file live via `DesignSync`; the zip
  in `docs/` is a stale snapshot that already cost one wrong build.
- **The Pantry tile grid was eye-verified against three fixture categories,
  not fourteen real ones.**
- `APP_PASSCODE` is **empty in `.env`** — the real value is in
  `workers/api/.dev.vars` and as a Cloudflare secret.

## Earlier state (2026-08-26, Quick-add free-text creation)

Read the newest docs/PROGRESS.md entry ("Quick-add can create a
genuinely new item"). One small, targeted fix:

- **Every "add to the grocery list" entrypoint in the app — the + FAB's
  own "Add to the grocery list", `Home.tsx`'s +, and `Grocery.tsx`'s own
  + — shares one component, `QuickAdd.tsx`, in its `add` mode.** Its empty
  state (typed ≥ 3 chars, zero ingredient-master matches) used to just say
  "add it from the list screen" — which was never actually possible
  anywhere, since the list screen's + opens this same component. It now
  offers an `Add "<query>" to the list` button that fires the SAME
  `grocery.add_manual` op the search results already use, just with
  `ingredientId: null` and the typed text as `displayName` — a free-text,
  unlinked row, the same shape Phase 8's ingredient cleanup queue already
  exists to work through later. Nothing needed to change server-side or
  in the offline optimistic patch; both already handled this shape.
- **`out` mode (Pantry's "mark something out of stock") deliberately did
  NOT get the same button.** Marking something out of stock writes
  `pantry_state` keyed by a real `ingredient_id` — there's no row to mark
  out for a name that isn't a real ingredient yet. Don't add one there
  without a real design for what "out of stock" would even mean for an
  ingredient that doesn't exist.

## Earlier state (2026-08-25, Recipes peek layout + meal type editing)

Read the two newest docs/PROGRESS.md entries ("Recipes desktop layout +
meal type editing" and, immediately before it, "Desktop interface +
ingredient-editor rework") — this section covers both; the app was
phone-only by accident, not by design, and these two same-day passes made
it usable at a desk. The first four bullets are the newer, Recipes-
specific follow-up; the rest still hold from the pass underneath it.

- **Recipes' §7.3 two-pane master/detail split is GONE.** The library is
  full-width at every breakpoint now (`RecipeLibrary`'s own `max-w-6xl`
  governs it, same as `sm:`/`md:` always did); opening a recipe on desktop
  layers a centered peek dialog on top of the (still-mounted, just hidden)
  library instead of squeezing it into a permanent `lg:w-[360px]
  xl:w-[420px]` side pane. **`RecipeLibrary`'s grid is `lg:grid-cols-3
  xl:grid-cols-4`, not `lg:grid-cols-2`** — the 2-up choice was correct
  *for the pane*, and the pane is what was wrong. Re-measured live: 261px
  cards in a 4-up grid at 1440px.
- **The peek uses a real JS breakpoint check (`lib/useIsDesktop.ts`), not
  a CSS `hidden lg:block` toggle** — unlike the library's own hiding
  trick. `RecipeDetail` does its own fetch; CSS-hiding one of two
  simultaneously-mounted copies would fetch twice. Below `lg:` but above
  ~672px (tablet, landscape phone), an unconditional backdrop would also
  have live clickable margin beside the centered content that could bounce
  the user out of a recipe by mistake. `useIsDesktop()` makes the desktop
  peek simply not exist below `lg:`, full stop.
- **No focus trap, no Escape-to-close on the peek — deliberate, not an
  oversight.** A global Escape listener risked racing Cook Mode's or
  AddToPlanSheet's own key handling, unaudited this pass. Backdrop-click
  and the now-always-visible `BackButton` (no longer `lg:hidden`) are the
  only close affordances. Real gap if it matters for keyboard/SR use.
  *(Resolved in Session 24: upgraded to `@base-ui/react/dialog` with focus
  trap and `CookMode`-aware Escape handling.)*
- **Meal type can finally be edited.** `recipe.update`'s server side
  already accepted `mealType` — `EditRecipe.tsx` just never had a control
  for it, which is why Chicken Tikka Masala (`meal_type IS NULL`) rendered
  as "Other" with no way to fix it. `MEAL_TYPES` is the 10-value taxonomy
  confirmed live against production; a value outside it (taxonomy drift)
  shows as its own extra option rather than getting silently blanked.
- **`useHideOnScroll` is off at >=1024px** — two-flick reveal is right for
  a thumb, wrong for a wheel. Its `matchMedia` calls are optional-chained
  because jsdom has none, plus a legacy `addListener` fallback for Safari.
- **The ingredient editor renders two branches per row** (`lg:hidden` card
  + `hidden lg:grid` row) over one state object. jsdom ignores `lg:`, so
  **both are present in every test** — that's why several assertions use
  `getAllBy*`. Expected, not a bug.
- **`lib/duplicateIngredients.ts` distinguishes three cases, and the
  distinction is the whole point.** `redundant-blank` (bare row beside a
  real one) is actionable. **`repeated-use` — the same ingredient twice
  with real amounts on both, like `beef-with-broccoli`'s cornstarch
  (marinade + sauce) — is CORRECT data and is informational only; its type
  carries no removable field at all.** Never make it actionable.
  `possible-link` proposes linking an unlinked text row to a bare linked
  one, and includes candidates even at similarity score 0 (the importer's
  matcher already failed on these — score orders, it doesn't gate).
- **`parseAmountInput` used to drop every fraction.** `Number('1/2')` is
  NaN, so `1/2`, `1 1/2` and `½` silently saved as `null`. Now parsed.
- **`scripts/fix-bare-duplicate-ingredients.ts` HAS BEEN APPLIED to remote
  D1** (2026-08-25). 119 bare duplicate rows deleted across 56 recipes;
  2290 -> 2171 rows, 136 -> 28 duplicate groups, 0 bare duplicates left.
  **The 28 that remain are all genuine repeat-use** (cornstarch in both a
  marinade and a sauce) — real data, not a backlog. Do not "finish the
  job" by deleting them. Re-running the script is a safe no-op.
  `--local` still finds 0 candidates: that is the known local/remote
  drift, not evidence the fix did nothing.
- **`blend-preview.html` now serves real recipe bodies**, not
  `ingredients: []`. It caught mobile tap targets at 36/24/16px against a
  44px floor that the 1008-test suite passed straight over. Keep using it.

## Earlier state (2026-08-20, dedup fix + Recipe Detail redesign — deployed)

Read the newest docs/PROGRESS.md entry ("Ingredient duplication fix +
Recipe Detail redesign", including its "Ship" section). Two things, both
load-bearing, both **committed, merged to main, and live in production**:

- **The "multiple onions on one dish" bug was a one-time transform-time
  matching gap** (`scripts/transform/recipe-ingredients.ts`), not a
  live-app bug — confirmed the app's own import path
  (`workers/api/src/import/match.ts`) is unrelated. `workers/api/src/
  shared/units.ts`'s `matchDescriptorToIngredient` got two new fallback
  tiers (word-subset, a tiny reviewed synonym table) plus a reusable
  one-time script, `scripts/fix-ingredient-duplicates.ts` — self-computing
  against whichever target (`--local`/`--remote`) it's pointed at, never
  assumes the two match (they'd drifted — see PROGRESS.md). Applied to
  both. Remaining unresolved rows are genuinely unrelated ingredients in
  Notion's own data (not a matching problem — see the script's report)
  and need a per-recipe human call, doable from the recipe's own Edit
  screen. Re-run `--dry-run --remote` for the current count.
- **Recipe Detail no longer has a two-column ingredient table or a
  servings scaler.** Every recipe now shows one universal `GroceryItemsBucket`
  (flat, amount-less chips) at the top; amounts live in step text instead,
  woven in by hand for the 59 recipes that have steps — 188 of 267 steps
  rewritten, faithful only to amounts the recipe already stated, never
  invented, applied to production with a drift-guard (see PROGRESS.md).
  `recipe_ingredients.amount`/`unit` are untouched and still drive
  `grocery/generate.ts` — this was a display-only change. Cook Mode
  needed no code change; it already renders `step.text` verbatim. Don't
  re-add a servings +/- control here without asking — it was retired on
  purpose once amounts moved into fixed prose.
- **Local D1 and remote D1 can drift** — this environment's local mirror
  was found stale relative to production (233 vs 232 recipes at the
  start of this check). Don't assume they match; don't assume "no remote
  D1 access" from one early failed call either — `wrangler`'s own auth
  and `.env`'s `CLOUDFLARE_*` vars are separate, and the former worked
  fine here once deploy was attempted.

## Earlier state (2026-08-20, in-app recipe editing)

Clone & vary could copy a recipe but never change one — no UI touched a saved
recipe's title, ingredients, steps, or "Requires" links. Load-bearing
points, easy to get wrong if re-derived from scratch:

- **`recipe.update` already existed and just had no caller** — it covers
  every scalar field (title/servings/cook time/cuisine/meal type/notes)
  with its own LWW guard. `EditRecipe.tsx` is its first caller.
- **`recipe.replace_ingredients` / `recipe.replace_steps` /
  `recipe.replace_components`** (`workers/api/src/import/create-recipe.ts`)
  are the three genuinely new write paths — full delete-then-insert,
  **deliberately no per-row LWW guard**, same precedent as `rotation.
  reorder`. Don't add per-row conflict resolution without a real conflict
  showing up first; these tables have no `updated_at` of their own to
  guard on.
- **Steps are edited as plain text only.** `recipe.replace_steps` re-runs
  `import/steps.ts`'s `parseSteps` fresh on every save, server-side — the
  editor has no duration/passive/station controls at all, on purpose (see
  `AddRecipe.tsx`'s header comment for the drift bug this avoids). Don't
  add manual timeline fields to this screen.
- **A linked ingredient's name is read-only in the editor**, not an input
  — `display_text` is vestigial once `ingredient_id` is set (the joined
  ingredient's real name always wins on read), so an editable field there
  would accept typing that visibly does nothing. Only unlinked rows get a
  text input; linked rows get "Change link…" / "Unlink" instead.
- **The Requires ("swap components") picker needs `fetchRecipes()`**,
  which is NOT read-through-cached (§8.4a) — offline, the recipe loads
  from cache and every other section stays editable, but Requires falls
  back to read-only and its op is skipped on save rather than sending
  unresolved ids.
- **New-ingredient creation from inside the recipe editor is NOT the same
  gap as the ingredient-cleanup queue's missing "accept as new" path** —
  this pass only closed the former. `IngredientCleanup.tsx` still can't
  accept a genuinely-new ingredient; that's a separate follow-up if wanted.

## Earlier state (2026-08-19, scroll + counter pass)

Two changes, both with rules that look arbitrary until you know why:

- **The Recipes top bar auto-hides on scroll** (`src/lib/useHideOnScroll.ts`).
  It reveals only after **two separate upward flicks** — gestures end on a
  direction reversal or `GESTURE_IDLE_MS` of stillness, so one long drag is
  one gesture. Three rules are load-bearing: always visible within
  `HIDE_AFTER_PX` of the top (otherwise the search box is unreachable), a
  downward scroll resets the count (otherwise flicks accumulate all session
  and the bar reappears at random), and it never hides while focus is
  inside it (otherwise typing scrolls the field off screen). Hidden by
  `transform` — never height/display — with the safe-area inset added to
  the offset, because a plain `-100%` leaves it painting in the status-bar
  band above `body::before`. No `aria-hidden`: the bar holds focusable
  controls.
- **The grocery header counter excludes staples**, in both the numerator
  and the denominator. It therefore disagrees with the cart drawer's own
  count when a staple has been checked off ("3 of 11" vs "In the cart (4)")
  — that is correct in both places and there's a test asserting it. The
  progress bar can also hit 100% before the done banner fires, because
  `allDone` still waits on staples on purpose.

## Earlier state (2026-08-19, trim pass)

**A second small pass removed four things and reordered one**, all by
direct request. Read the newest docs/PROGRESS.md entry first. What's easy
to undo by accident:

- **The grocery WHO'S SHOPPING selector is gone**, and with it the client
  half of `resolvedBy`. The op field and `grocery_items.resolved_by` still
  exist server-side and still default to NULL — deliberately no longer
  populated. Don't re-add it as a "missing" payload key.
- **`IconFlag` is a modified transcription**, unlike `IconCutlery` and
  `IconClock`. Hugeicons' free set has no pole-less flag, so `Flag02Icon`'s
  staff path is deleted and the remaining cloth is re-centred with
  `translate(0 3)`. Don't "restore the missing path" or drop the transform.
- **Recipes' count disc leads the chip row**, and the `SORTED BY …` line is
  deleted. `SORT_LABELS` stays — it's still the sort control's accessible
  name.
- **Usage frequency is off the Pantry screen** in both places it appeared
  (the expanded detail line and the collapsed row's meta badge).
  `usageFrequency` stays in `api.ts` and still renders in §6.9's
  `IngredientDetailModal`, which is a different surface and was left alone.

**"Always put on the list" (`pantry_state.manual_override`) is a
subtraction guard, not an addition rule.** It is read only by
`isPantryExcluded` in `grocery/generate.ts`: it stops an `in_stock`
ingredient being removed from the list when a planned meal calls for it.
It never puts anything on a list by itself. There is no per-ingredient
"always buy regardless of meals" capability in the app.

## Earlier state (2026-08-19, fix pass)

**A four-part fix pass shipped on top of Blend draft 3.** Read the newest
docs/PROGRESS.md entry before touching Grocery, RecipeLibrary, Pantry, or
anything safe-area/viewport. The load-bearing parts:

- **The grocery row's subhead is the source MEAL, not the amount** — the
  canvas's own `(MEALS_BY_ITEM[i.id] || [i.from]).join(', ')`, bounded at
  two titles then `+N more`. The aggregate quantity moved into `WhyPanel`,
  including the "Amount not specified" honesty case that AGENTS.md's
  non-negotiable requires; it is not redundant with the row. **Except
  inside a same-name cluster**, where the row keeps `qty · meal`: two
  clustered lines can share a source meal, so meal-only would make
  clustering read as duplication again — the exact bug `grocery-groups.ts`
  exists to prevent. `hideName` carries that distinction. Don't unify it.
- **`WhyPanel` is no longer inside the expand button.** It contains an
  anchor and a button, and nesting those inside a button was invalid HTML
  that made them unreachable on some mobile browsers. Keep it a sibling.
- **Recipes' grouping chips are icon-only** — `IconFlag` / `IconCutlery` /
  `IconClock` in `BlendIcons.tsx`, transcribed from Hugeicons' free set
  (no dependency added), at `strokeWidth={2}` rather than the canvas's
  2.75 because Hugeicons draws at 1.5. The labels survive in `aria-label`.
- **Zoom is disabled app-wide on purpose**, by direct user decision, in
  three places that all matter: the viewport meta, `touch-action:
  manipulation` on body, and a `gesturestart` `preventDefault` in
  `main.tsx`. Don't "restore accessibility" here without asking first.
- **`body::before` paints the safe-area strip** for every screen without a
  sticky header of its own. `viewport-fit=cover` must stay in `index.html`
  or the insets go to zero and both that and the zoom fix silently stop
  working.

## Earlier state (2026-08-19, Blend draft 3)

**The Blend redesign shipped, then was corrected to draft 3** — the whole
app relaid out from the Blend draft 3 design direction. Read the two newest
entries in docs/PROGRESS.md before touching any screen.

Draft 3 specifics that are easy to undo by accident:

- **The bottom bar is four tabs around a raised + FAB** — Home · Grocery ·
  [+] · Recipes · Pantry. There is deliberately **no Pool/Plan tab**; that
  screen is reached from Home's "Manage" and lights the Home tab. The +
  opens `PlusMenu`, which owns every create action in the app.
- **`QuickAdd` has two modes.** `out` fires BOTH `pantry.set_status` and
  `grocery.add_manual` — dropping either half is a silent data bug, and
  both are asserted in `QuickAdd.test.tsx`.
- **Author (600/700 only) is the content face**, not just a heading face;
  Figtree is interface. Caprasimo is gone.

And from the first pass, still load-bearing:

- **Day assignment is gone from the app**, by direct user decision. No week
  grid, no day chips, no "Tonight". PRD §6.7 F7 is retired. `plan.move_entry`
  and `assigned_date` still exist server-side; nothing in the client uses
  them. `@dnd-kit/core` is now an unused dependency, left in deliberately.
- **Three colors deliberately differ from the canvas**, because the canvas
  values fail WCAG AA on text (3.61:1, 3.73:1, 3.85:1). Each role splits:
  canvas hex for non-text fills, a deeper sibling under body text. **Do not
  "restore the canvas values."**
- **The neutral ramp inverted.** `neutral-400/500` are near-white borders
  now, not mid-grey text colors. Never use them for text.
- **Fonts are self-hosted** from `public/fonts/` (four woff2, ~76KB), so
  they are ordinary precached build assets — correct on a cold offline
  launch, no third party in the critical path. If fonts ever go missing
  offline, look at `vite.config.ts`'s `globPatterns` (it must keep listing
  `woff2`), not at `src/sw.ts` — the bespoke SW font route is deleted.
- **`pick/constraints.ts` gained `maxCookTime`** — a filter, but explicitly
  **not** a dietary rule: it drops under surprise-me like `avoid`, and a
  null cook time is kept rather than filtered. Tested both ways.

**This pass is eye-verified, unlike Phases 6–8.** `blend-preview.html` +
`src/blend-preview.tsx` mount the real app against a stubbed `fetch`, which
is how all six screens were walked without the passcode. That harness found
real bugs (sub-44px tap targets, raw ISO dates) that the test suite did
not. Device-specific things — safe-area, iOS keyboard, PWA install — still
need Sebastian's hardware pass.

## Earlier state (2026-08-17, Phase 8)

**Phase 8 (in-app ingredient cleanup) shipped and deployed** — PRD §6.9b.
A cleanup queue at `/cleanup` off Settings for linking the 151 distinct
unmatched `display_text` values to real ingredients, ingredient merging,
a never-buy flag covering both real ingredients and unmatched text, and
store/aisle/merge editing inside the §6.9 ingredient popup. Read the
Phase 8 entry in docs/PROGRESS.md before touching any of it — four things
there are load-bearing and easy to undo by accident:

- **`never_purchase` is NOT a dietary rule** and must never reach
  `pick/constraints.ts`. Tested both ways.
- **The merge is deliberately exempt from last-write-wins (D-28)** — a real
  bug found in review, not a style choice. Its final `DELETE` can't be
  guarded, so guarding its companion writes made the merge *partial* and
  silently dropped the allergen union. Don't "restore consistency."
- **Linking keeps `display_text`**, and `ingredient_text_rules.linked_row_ids`
  exists because a row can carry both an `ingredient_id` and a `display_text`.
- **Text decisions are keyed by `normalizeForMatch`**, the importer's
  normalizer, not `aggregate.ts`'s weaker `normalizeDisplayName`.

**Phase 8 shipped the tool, not the outcome** — the 151 groups still need
working through by hand, followed by a grocery rebuild. And like Phases 6
and 7 it is **test-verified, not eye-verified**: no browser ever rendered
the cleanup queue or the popup's new edit mode. A real-device pass remains
the highest-value next action.

**Phase 7 (second field-report pass)** shipped six of seven follow-up
issues: Recipes header icon controls, Pick session persistence across
navigation, multi-add from Plan's "+ Dinner", denser plan cards,
collapsible grocery stores, and a By Store / By Section grocery view.

**Test counts before 2026-08-17 were inflated ~4.5x** by stale worktrees
under `.claude/worktrees/` that vitest was collecting. Fixed with a vitest
`exclude` in vite.config.ts. The real suite is ~891 tests / 55 files — if
you see a number in the thousands, something is wrong again.

## Earlier state (2026-08-17, Phase 6)

**Phase 6 (field-report fix pass) shipped and deployed** — eleven issues
Sebastian reported from real daily use, fixed in one pass. Read the newest
entry in docs/PROGRESS.md before touching any of: `pick/shortlist.ts`
(new 3-per-cuisine dinner cap + a greedy ingredient-crossover bonus, both
first-guess numbers), `src/pages/Pick.tsx` (its `kept` state and the
server-side reroll pin are now deliberately SEPARATE — re-collapsing them
is the exact bug that pass fixed), `routes/ops.ts` (`recipe.delete` is a
**hard** delete, knowingly overriding the "every destructive action is
undoable" convention below at the user's explicit direction), or
`Grocery.tsx` (resolved items now collapse into a "My Cart" drawer).

Also new: `src/lib/useVisualViewport.ts`, which every bottom sheet with a
text input must use — iOS Safari's keyboard shrinks only the visual
viewport, so a `fixed` bottom-anchored sheet otherwise sits underneath it.

**That pass was test-verified but NOT eye-verified** (811 tests green;
the local-dev auth bypass was blocked by the permission classifier and
correctly reverted rather than routed around). The safe-area header fix
and the iOS keyboard fix cannot be verified anywhere but real hardware —
a real-device pass is the highest-value next action.

## Earlier state (2026-08-14)

**Phases 0–4 are code-complete and deployed live**
(https://cooking.sebastianmoronta.com, passcode-gated — the workers.dev
address this originally shipped on now 301s there; see D-29).
**Phase 2's real exit criterion is met** — §8.4's non-negotiable two-phone
airplane-mode acceptance test passed on real hardware on the third attempt.
The first two attempts each found a real gap; see docs/PROGRESS.md's Phase
2B addenda. Per **D-26** (PRD §13), that test is now a required regression —
the queue/cache machinery must not regress — rather than the active bar for
new offline-adjacent work; see PRD §8.4a for the weak-network benchmark that
replaces it as the priority.

**Phase 4 (Create) shipped and deployed** — web import, clone & vary, manual
entry, Cook Mode, and photo capture (version `ba7473eb`, commit `a1f562c`) —
followed by three real-device/live-data follow-up passes, most recently a
**design-critique pass across all 8 remaining Phase 4 screens** (Recipe
Library, Plan/Pick, Home, Grocery, Pantry, Recipe Detail/Cook Mode,
Settings, AddRecipe — commit `dc31048`) plus **three real data bugs that
pass traced but deliberately left unfixed, since fixed and deployed**
(commit `6e7ba08`, merged `89ad4e2`): a Grocery same-name clustering bug
(items only merged when adjacent in an unordered server response), a
grocery aggregation bug rendering absurd units/precision
("neutral oil — 1005½ ml") and letting raw parsing fragments ("boneless")
reach the shopper's screen, and a Recipe Detail duplicate-ingredient bug
(two real ingredient-name-matching gaps: a "bread crumbs"/"Breadcrumbs"
compound-word miss, and the peanut-allergy oil substitution normalizing to
a name that never matched anything). Full trace, root causes, and the one
honestly-undocumented residual case (semantic mismatches with no lexical
overlap, e.g. "steamed white rice" vs "Short-Grain Rice (Sushi Rice)") are
in docs/PROGRESS.md's newest entry — read it before touching
`grocery/aggregate.ts`, `shared/units.ts`, or `grocery-groups.ts` again.

Earlier in the same follow-up arc: Cook Mode's step-length fit (the real
232+ recipe library, not short examples), the photo resizer's real-photo
rejection bug, the offline/weak-network reframe (D-26/§8.4a), and the
read-only ingredient-detail popup (§6.9).

Two Phase 3 findings still worth knowing before touching pantry/grocery code:
- **A pre-existing Phase 2A bug made every grocery rebuild 500** whenever
  two planned meals required the same out-of-stock component (duplicate
  `grocery_item_sources` rows against its UNIQUE constraint). Fixed in two
  layers with six regression tests — read that section of PROGRESS.md
  before touching `grocery/generate.ts` or `grocery/aggregate.ts`.
- **D6's peanut rule was enforced by nothing** until migration 0004 seeded
  it, and the pork rule was missing six genuinely-pork ingredients until
  0005. Both are now verified end-to-end against the real library.

Read docs/PROGRESS.md for exactly what each phase shipped/stubbed before
starting anything new — don't re-derive any of this from the code.

## Stack
- React + TypeScript + Vite, installable PWA
- Tailwind
- Cloudflare Workers: one Worker serves the built SPA (via the `ASSETS`
  binding) *and* the API from a single origin — not a separate Pages
  project (Phase 0's Pages project exists but is unused; see
  workers/api/wrangler.jsonc's comment for why same-origin was chosen).
  D1 (SQLite) · R2 (images).
- One shared household passcode, session via an HMAC cookie
  (workers/api/src/auth.ts) — no per-user accounts.

## Commands
- `npm run dev` · `npm run build` · `npm run test`
- `npm run deploy` — builds the SPA and deploys the single Worker (`wrangler
  deploy`), which serves both the app and the API
- `npm run db:migrate` · `npm run db:load` — the real §9.3 transform (not a seed);
  always wipes and reloads recipes/ingredients/images from the latest
  `npm run extract` snapshot — re-run `images:upload` after every `db:load`
- `npm run images:build` · `npm run images:upload` — thumbnail pipeline + R2 upload
- `npm run extract` — one-shot Notion extraction (needs `NOTION_TOKEN` in `.env`)
- `npm run load:snacks -- [--local|--remote] [--dry-run]` — loads
  `data/snacks/snack-seed.json`. **Idempotent**: re-running reports what was
  already present and writes nothing new. Writes a `pantry_state` row per
  ingredient, which is not optional (see the current-state note above).
- `npm run images:source -- <fetch|review|apply> [--remote] [--dry-run]` —
  §9.5's stock photography pipeline. `fetch` gathers CC-licensed candidates,
  `review` builds a contact sheet, `apply` uploads the ones recorded in
  `data/images-sourced/approved.json`. **Nothing auto-approves** — the
  quality gate is a human call and the middle step exists to enforce that.
- `npm run icons:build` — regenerates all six app icons from
  `assets/app-icon-1024.png`. Everything in `public/icons/` is derived;
  never hand-edit it.

## Non-negotiables
- **Offline shopping is P0.** The grocery list must work fully with no
  network. Home-screen PWA install is a functional requirement, not a
  nicety. Offline images are thumbnails only (≤40KB) — Safari caps
  cache at ~50MB. The §8.4 airplane-mode test has passed on real hardware
  and stays a **required regression** — don't weaken the write queue or
  cache — but per D-26 it's no longer the active bar for new work.
- **Weak network is the active bar for new offline-adjacent work** (PRD
  §8.4a). The real store condition is slow-and-connected, not disconnected —
  new work is measured against a bad-wifi benchmark (grocery list readable
  in <1s from cold launch, no spinners on check-off), not airplane mode.
- **Maizah is the acceptance test.** If a screen needs explaining, it's a bug.
- **Hide the machinery.** Sourcing types, override flags, and relation
  plumbing never appear during planning or shopping.
- **Dietary rules are enforced constraints, not tags.** No peanuts, ever.
  Pork only in lunch slots. These cannot be violated by any recommender.
  Enforced in `workers/api/src/pick/constraints.ts` as a **filter that runs
  before any scoring** — never as a weight, which a strong enough candidate
  could outvote. Anything new that must never be recommended goes there,
  not in `score.ts`. The converse also holds: `ingredients.never_purchase`
  (§6.9b) is a **shopping-list preference, not a dietary rule** — it must
  never be read by `constraints.ts` or turned into a `household_rules` row.
  "We don't buy this" and "this can never be recommended" are different
  facts, and only the second one is a safety constraint.
- **A grocery item is never dropped** because its quantity failed to parse.
  Degrade to a name-only line.
- **Step-level timeline fields ship in the Phase 0 schema** — `duration_minutes`,
  `is_passive`, `depends_on_steps[]`, `station`. The UI that uses them is
  Phase 7, but they must be populated during the recipe-generation pass
  (PRD §9.2). Adding them later means regenerating all 140 recipes. See §6.12b.

## Conventions
- Server is the source of truth. Local storage is cache + idempotent
  write queue, never authoritative.
- Never convert mass↔volume when aggregating quantities. Show both lines.
- Every destructive action is undoable.
- Colocate tests with source.
- Secrets live in `.env`, which is gitignored. Never commit a token.

## Notion extraction notes
- Requires a Notion **internal integration** token, and each of the four
  Cooking databases must be explicitly shared with that integration —
  integrations see nothing by default. Database IDs are in PRD §14.
- Notion returns **signed S3 image URLs that go stale in about an hour**.
  They are reissued on every read, so nothing is lost permanently — but the
  script must download bytes in the *same run* that reads metadata. A
  collect-URLs-now-fetch-later design will hit dead links.

## Working agreement
- One roadmap phase per session (`docs/PRD.md` §10). Don't run ahead.
- At the end of each phase, append to `docs/PROGRESS.md`: what shipped,
  what's stubbed, what the next session needs to know. Next session reads
  that file, not the whole codebase.
- Ask before adding a dependency.
- Anything in PRD §2.2 (non-goals) is out of scope. Say so rather than
  building it.
- Push back on the spec if something looks wrong. Arguing now beats
  refactoring later.
