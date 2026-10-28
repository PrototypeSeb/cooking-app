# Cooking App: Post-Expansion Polish & Enhancements Plan

> **Target Codebase:** `c:\Users\smoro\projects\cooking-app\`  
> **Governance & Standing Orders:** `c:\Users\smoro\projects\cooking-app\AGENTS.md` and `docs/PRD.md`.  
> **Status:** Approved for execution.

---

## Executive Summary & Design Decisions

This plan addresses the 12 post-expansion field test findings, incorporating direct user design selections:
1. **Pantry Category Streamlining:** Reorganizing and merging the 15 legacy Notion categories down to 11 concise, uncluttered single-word categories with an automated D1 migration.
2. **Iconography:** **Lucide Icons** for pantry category pills and **Circle-Flags** for national/regional cuisines (transcribed path-for-path into `BlendIcons.tsx` with zero npm package overhead).
3. **Pantry Navigation:** Replacing the tall 14-tile grid with a sticky, swipeable horizontal category pill bar for instant category switching without vertical scroll churn.
4. **Ingestion & De-duplication:** Inline searchable combobox on recipe import to link existing ingredients (e.g. "Salt" → "Coarse Kosher Salt"); URL hero image scraping + R2 upload; permanent duplicate pair dismissal in D1; and robust culinary multi-part section parsing.
5. **Kitchen Ergonomics & Cook Mode:** Adding a "Mise en place" Step 0 prep screen in Cook Mode with full dish ingredients and servings scaler before cooking starts; compacting grocery checkboxes to 24px; and redesigning `WhyPanel` so recipes sit on the left and amounts on the right.
6. **Meal Planning:** Unifying "Dinners" and "Other Meals" into a single, cohesive recommendation box on `/pick`, keeping Batch Prep as a quiet subordinate section.

---

## Category Consolidation Map (11 Streamlined Categories)

The 15 legacy Notion categories are consolidated into 11 clean, single-word categories:

| New Category | Source Categories Merged / Renamed | Lucide Icon | Location Tint |
| :--- | :--- | :--- | :--- |
| **Bakery** | `Bread/Baked Good` | `Croissant` | `#b2622d` |
| **Beverage** | `Beverage` | `CupSoda` / `Coffee` | `#0d9488` |
| **Dairy** | `Dairy/Cheese` | `Milk` | `#0284c7` |
| **Flavors** | `Condiment/Sauce` + `Fat/Oil` | `Sparkles` / `Flame` | `#8c491a` |
| **Fruit** | `Fruit` | `Apple` | `#65a30d` |
| **Protein** | `Protein` + `Legume` + `Egg` | `Beef` / `Ham` | `#c67139` |
| **Snack** | `Snack` | `Cookie` | `#d97706` |
| **Spices** | `Spices/Seasoning` + `Sweeteners/Leaveners` | `Flame` | `#dc2626` |
| **Starch** | `Starch/Grain` | `CookingPot` / `Wheat` | `#b2622d` |
| **Store** | `Prepared/Frozen Food` | `Package` | `#8fa073` |
| **Vegetable** | `Vegetable` | `Carrot` | `#7a8a5e` |

---

## Phased Implementation Breakdown

```mermaid
flowchart TD
  subgraph Phase1["Phase 1: Database & Category Restructure"]
    P1A["Migration 0014: Consolidate Categories"]
    P1B["Migration 0014: ingredient_duplicate_dismissals"]
    P1C["Backend Op: ingredient.dismiss_duplicate"]
  end

  subgraph Phase2["Phase 2: Icon System & Blend Visuals"]
    P2A["Embed Lucide Category SVGs into BlendIcons.tsx"]
    P2B["Embed 20 Circle-Flag SVGs into BlendIcons.tsx"]
    P2C["Update RecipeCard, RecipeDetail, and PlaceholderArt"]
  end

  subgraph Phase3["Phase 3: Pantry & Grocery UX"]
    P3A["Sticky Horizontal Category Pill Bar (Pantry.tsx)"]
    P3B["Grocery Row Checkbox Size: 24px (44px target preserved)"]
    P3C["WhyPanel Two-Column Redesign (Left: Recipe, Right: Qty)"]
    P3D["In-App Refresh Buttons (/cleanup, /gaps, /staples, Settings)"]
  end

  subgraph Phase4["Phase 4: Recipe Ingestion & Cleanup"]
    P4A["Inline Ingredient Search Combobox (AddRecipe.tsx)"]
    P4B["URL Hero Image Extraction & R2 Upload Pipeline"]
    P4C["Remove Workers AI Subtitle & Clean Busy Copy"]
    P4D["Dismiss Duplicate Button & Filter (IngredientCleanup.tsx)"]
    P4E["Culinary Part-Header Regex & Scrape Parsing"]
  end

  subgraph Phase5["Phase 5: Cook Mode & Meal Planning"]
    P5A["Cook Mode Step 0: Mise En Place Prep Screen"]
    P5B["Unified Meal Planning Recommendation Box (Pick.tsx)"]
  end

  Phase1 --> Phase2 --> Phase3 --> Phase4 --> Phase5
```

---

### Phase 1: Database Migrations & Category Restructuring

#### 1.1 Migration `0014_categories_and_dismissals.sql`
- **Category Consolidation SQL:**
  ```sql
  -- Streamline pantry categories
  UPDATE ingredients SET ingredient_type = 'Bakery' WHERE ingredient_type = 'Bread/Baked Good';
  UPDATE ingredients SET ingredient_type = 'Flavors' WHERE ingredient_type IN ('Condiment/Sauce', 'Fat/Oil');
  UPDATE ingredients SET ingredient_type = 'Store' WHERE ingredient_type = 'Prepared/Frozen Food';
  UPDATE ingredients SET ingredient_type = 'Dairy' WHERE ingredient_type = 'Dairy/Cheese';
  UPDATE ingredients SET ingredient_type = 'Starch' WHERE ingredient_type = 'Starch/Grain';
  UPDATE ingredients SET ingredient_type = 'Spices' WHERE ingredient_type IN ('Spices/Seasoning', 'Sweeteners/Leaveners', 'Sweeteners/Leveners');
  UPDATE ingredients SET ingredient_type = 'Protein' WHERE ingredient_type IN ('Egg', 'Legume', 'Legumes');
  ```
- **Duplicate Dismissals Table:**
  ```sql
  CREATE TABLE IF NOT EXISTS ingredient_duplicate_dismissals (
    ingredient_a_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
    ingredient_b_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
    dismissed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (ingredient_a_id, ingredient_b_id),
    CHECK (ingredient_a_id < ingredient_b_id)
  );
  ```

#### 1.2 Ops & Backend Routes
- Handled in `workers/api/src/routes/ops.ts`:
  - Op `ingredient.dismiss_duplicate`: Accepts `{ sourceId, targetId }`, sorts them to enforce `a < b`, and inserts into `ingredient_duplicate_dismissals`.
- In `workers/api/src/routes/duplicates.ts`:
  - Left-join against `ingredient_duplicate_dismissals` and filter out dismissed pairs from `duplicates.pairs`.

---

### Phase 2: Icon System & Blend Visuals

#### 2.1 Lucide Category SVGs in `src/components/BlendIcons.tsx`
- Transcribe 11 clean 24×24 line icons (`strokeWidth={2}`) matching the Blend style:
  - `IconCategoryBakery`, `IconCategoryBeverage`, `IconCategoryDairy`, `IconCategoryFlavors`, `IconCategoryFruit`, `IconCategoryProtein`, `IconCategorySnack`, `IconCategorySpices`, `IconCategoryStarch`, `IconCategoryStore`, `IconCategoryVegetable`.
- Create a lookup helper `getCategoryIcon(name: string): ReactNode`.

#### 2.2 Circle-Flags for Cuisines in `src/components/BlendIcons.tsx`
- Transcribe 20 clean 512×512 circular-masked vector flags:
  - American, Italian, Mexican, Chinese, Japanese, Dominican, Cuban, French, Spanish, Greek, Indian, Thai, Vietnamese, Indonesian, Cajun/Creole (Fleur-de-lis), Tex-Mex (Lone Star), Caribbean, Middle Eastern, Other.
- Create a lookup helper `getCuisineFlag(cuisine: string | null): ReactNode`.

#### 2.3 Visual Updates
- Replace color dots with `getCuisineFlag` in `RecipeCard.tsx` (card header/badge), `RecipePlaceholderArt.tsx`, and `RecipeDetail.tsx`.
- Update `grocery-groups.ts` `TINTS` to reflect the 11 streamlined categories.

---

### Phase 3: Pantry & Grocery UX Refinements

#### 3.1 Sticky Horizontal Category Pill Bar (`src/pages/Pantry.tsx`)
- Replace the 7-row 2-up category tile grid with a sticky top pill bar:
  - Container: `sticky top-[calc(env(safe-area-inset-top)+56px)] z-20 flex gap-2 overflow-x-auto no-scrollbar py-2.5 bg-neutral-0/95 backdrop-blur-sm border-b border-neutral-200 px-4`.
  - Pill component: Includes Lucide category icon, category name, and count badge.
  - Active pill highlighted with category location tint.
  - Category content renders immediately below the pill bar without any vertical scroll jump.

#### 3.2 Grocery Checkbox Sizing (`src/pages/Grocery.tsx`)
- Maintain touch target at `min-h-[44px] min-w-[44px]` (accessibility floor).
- Change the visible check circle from a 44px border to an inner `h-6 w-6` (24px) rounded circle with `IconCheck size={14}`.

#### 3.3 "Why It's Here" Panel Redesign (`src/pages/Grocery.tsx`)
- In `WhyPanel`:
  - **Top Row:** `"WHY IT'S HERE"` label + right-aligned aggregate quantity badge.
  - **Sources List:**
    - Left column: Clickable recipe title link.
    - Right column: Contributing quantity formatted in tabular figures (e.g. `1 tsp`, `½ cup`), or `"amount not specified"`.
  - Clean layout for manual items and staples without orphan banners.

#### 3.4 In-App Refresh Buttons
- Add a header refresh button (`IconRefresh`) on:
  - `/cleanup` (`IngredientCleanup.tsx`)
  - `/gaps` (`RecipeGaps.tsx`)
  - `/staples` (`StaplesPass.tsx`)
  - Hub cards on `Settings.tsx`
- Animates while fetching and triggers an instant data reload.

---

### Phase 4: Recipe Ingestion & Cleanup

#### 4.1 Inline Searchable Ingredient Combobox (`src/pages/AddRecipe.tsx`)
- In `IngredientRow`, add a "Link existing ingredient" combobox affordance.
- Typing filters master ingredients in real-time.
- Tapping an existing ingredient links it: `{ kind: 'linked', ingredientId: s.id, name: s.name }`.
- Prevents accidental duplicates (e.g. recipe "Salt" mapped to "Coarse Kosher Salt").

#### 4.2 Recipe Image Extraction & R2 Upload
- `workers/api/src/import/scrape.ts` extracts `imageUrl`.
- `workers/api/src/routes/import.ts` returns `imageUrl` in `ImportPreview.draft`.
- `AddRecipe.tsx` renders a preview of the scraped hero photo with an "Include cover photo" toggle.
- On save, uploads through `POST /api/recipes/:slug/photos` and sets hero flag.

#### 4.3 Remove "Workers AI" Subtitle
- In `src/pages/AddRecipe.tsx`, remove `<p className="mt-1 text-xs text-neutral-600">Workers AI vision extracts the title, ingredients, and instructions.</p>`.
- Update busy state copy from `"Scanning cookbook page with Workers AI…"` to `"Scanning cookbook page…"`.

#### 4.4 Ingredient Cleanup "Keep Both" Option (`src/pages/IngredientCleanup.tsx`)
- Add `"Keep both (Not a duplicate)"` action button to `DuplicatePairCard` and `VagueGroupCard`.
- Submits `ingredient.dismiss_duplicate` op, collapsing the card with an undo option.

#### 4.5 Robust Multi-Part Recipe Ingestion
- In `workers/api/src/import/steps.ts`, expand `PART_HEADER_RE` to match:
  - Culinary prefixes: `^(?:For the\s+)?([A-Za-z0-9 &/-]{2,35})(?:\s*:|\s*[-–—]\s*)$`
  - Bold markdown headers: `^\*\*(.{2,35})\*\*:?$`
- In `workers/api/src/routes/import.ts`, enforce section splitting in OCR and social prompts.
- In `scrape.ts`, inspect `<h3>` / `<h4>` / `<strong>` header elements when JSON-LD `HowToSection` is missing.

---

### Phase 5: Cook Mode & Meal Planning

#### 5.1 Cook Mode Step 0: "Mise En Place" Intro Screen (`src/components/CookMode.tsx`)
- When opening Cook Mode, start on Step 0:
  - Title: `"Mise en place"` / `"Gather Ingredients"`.
  - Displays full dish ingredients list, scaled to active servings (supporting `½× / 1× / 2× / 3×` stepper and `oz / g` mass toggle).
  - Multi-part recipes group ingredients by part (e.g. "Sauce", "Assembly").
  - Primary button: `"Start Cooking →"` (or right knuckle tap) advances to Step 1.
  - From Step 1 onwards, the bottom `"Amounts"` drawer button remains available to peek at amounts at any time.

#### 5.2 Unified Meal Planning Suggestion Box (`src/pages/Pick.tsx`)
- Remove the split between "Dinners" and "Other Meals".
- Display one unified recommendation grid/list filtered by whichever slot chips are active in "Narrow it down".
- Single unified reroll / refresh control for the recommendation box.
- Cards maintain their slot badges ("Dinner", "Lunch", "Snack").
- Keep "Batch prep" as a separate, quiet section below the recommendations.

---

## Verification & Acceptance Suite

| Test ID | Area | Verification Step | Pass Criteria |
| :--- | :--- | :--- | :--- |
| **V-01** | Database | Run migration `0014` on local and remote D1 | 11 clean categories in `ingredients`; `ingredient_duplicate_dismissals` table created |
| **V-02** | Icons | Verify Pantry category pills and Recipe cards | Lucide icons render on pills; Circle-Flags render on recipe cards; zero bundle errors |
| **V-03** | Pantry | Navigate to Pantry and tap across categories | Sticky pill bar scrolls smoothly; category items render instantly with 0 vertical jumping |
| **V-04** | Grocery | Inspect Grocery list rows and open WhyPanel | Checkbox visual circle is 24px (touch target ≥44px); WhyPanel shows recipes on left, amounts on right |
| **V-05** | Refresh | Tap refresh button on `/cleanup`, `/gaps`, `/staples` | Icon spins during fetch; fresh data loads without page refresh |
| **V-06** | Import Link | Import recipe with "Salt" | Inline combobox allows searching "Coarse Kosher Salt" and linking cleanly |
| **V-07** | Import Image | Import recipe URL with photo | Thumbnail appears in preview; saves to R2 as hero image |
| **V-08** | Cleanup Keep | Click "Keep both" on a duplicate pair in `/cleanup` | Card collapses, persists dismissal to D1; pair does not reappear on refresh |
| **V-09** | Cook Mode | Open Cook Mode on a recipe | Screen 0 shows full ingredients mise en place; "Start Cooking" advances to Step 1 |
| **V-10** | Planner | Open `/pick` | Single unified recommendation box shows filtered suggestions; Batch Prep sits quietly below |
| **V-11** | Auto Parts | Import recipe with "Sauce:" and "Assembly:" headers | Automatically parses into distinct parts without manual splitting |
| **V-12** | Test Suite | Run `npm run test` and `npx tsc --noEmit -p workers/api/tsconfig.json` | All client test suites pass; 0 Worker typecheck errors |

