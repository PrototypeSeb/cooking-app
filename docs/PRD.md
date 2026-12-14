# Cooking App — Product Requirements Document

**Version:** 1.0
**Date:** 2026-08-06
**Owner:** Sebastian Moronta
**Status:** Draft for build. Data audit verified against live Notion on 2026-08-06.
**Build vehicle:** Claude Code

---

## 1. Summary

Replace the Notion Cooking system with a standalone, mobile-first web app that Sebastian and Maizah use to plan meals, generate store-routed grocery lists, and cook. The app absorbs 193 meals, 39 batch-prep components, and 389 ingredients from Notion, then retires Notion for cooking entirely.

The north star for visual design and interaction quality is **Cook Well** (cookwell.com). The north star for *scope* is deliberately narrower: this app does the five things the household actually does, extremely well, rather than everything a commercial recipe app does.

### Why build instead of buy

Cook Well costs ~$10/month and does most of this. The case for building is **not** the $120/year. It is that four of the six features that define this household's cooking — five-store grocery routing, batch-prep components as tracked pantry inventory, dietary hard-constraints, and a guided pick flow tuned to leftovers and effort level — do not exist in any commercial app and never will. Those are the reason to own the codebase.

**The honest cost:** Sebastian becomes the on-call maintainer of the system his wife depends on for dinner. There is no support ticket when it breaks on a Saturday. This PRD therefore weights boring reliability above feature richness, and mandates a fallback period (§9.4) before Notion is retired.

---

## 2. Goals & non-goals

### 2.1 Goals

| # | Goal | Success looks like |
|---|---|---|
| G1 | Kill planning friction | Saturday planning ritual completes in under 15 minutes on a phone or iPad, start to finished grocery list |
| G2 | Trustworthy grocery lists | The list is correct without a preceding manual pantry audit; Sebastian stops double-checking it |
| G3 | Two-person access | Maizah uses the app unprompted, on her own phone, without asking how it works |
| G4 | Escape Notion | Cooking-related Notion usage drops to zero within 30 days of launch |
| G5 | Own the roadmap | Any new feature is a Claude Code session, not a feature request to a vendor |
| G6 | Effectively free | ≤ $15/year all-in, indefinitely |

### 2.2 Non-goals for v1

Explicitly out of scope. Each may return later; none blocks launch.

- ~~**Nutrition and macro tracking.** Deferred repeatedly in Notion, still deferred.~~ **AMENDED 2026-10-28 (D-36):** Lifted for informational recipe macros (per-serving on Recipe Detail with a Gaps sheet, scaled whole-dish total in Cook Mode drawer). Pool rollups and dinner averages skipped. Personal macro targets, intake logging, and personal goals remain deferred non-goals for this expansion, with recorded intention to revisit post-expansion.
- **Cost tracking / price per meal.**
- **Native App Store apps.** Installable PWA only (§8.3).
- **Full bidirectional offline sync with conflict resolution.** Offline *shopping* is a P0 hard requirement (§8.4) — but two people editing the same list simultaneously while both offline is out of scope.
- **Voice capture pipeline.** The Notion-era "speak → structured entry" ambition. Post-launch.
- **Sharing, social, or publishing recipes.**
- **Multi-household / accounts system.** Two hardcoded users.

---

## 3. Users & context

**Sebastian** — owner-operator and sole developer. Intuitive, concept-driven cook who improvises and does not measure. Enjoys cooking; hates planning and list-building. Drives the Saturday ritual.

**Maizah** — active participant in *deciding* what gets cooked, but found Notion unintuitive and never used it hands-on. **v1 success is materially defined by whether she uses this app herself.** Every screen must survive the test of someone who has not read a manual.

**Household facts that constrain the product:**

- 3–5 dinners cooked per week; lunches informal; occasional Sunday batch prep
- Shopping spans **five stores with deliberate lanes**: Food Lion (catch-all/quality), GMart (Asian, ~40 min away), Aldi (cost), Compare Foods (Latin), Sam's Club (bulk)
- A Blackstone flat-top is in active rotation and changes what's cookable on a given night
- **Hard dietary rules:** no peanuts, ever. Pork only in solo lunch portions. Shrimp minimal.
- Planning is desktop/iPad-anchored (sit-down Saturday session). Shopping and cooking are phone moments.

---

## 4. Migration reality — the audit that reframes this project

Verified against live Notion, 2026-08-06. **These numbers, not the July 3 review, are the migration baseline.**

| Database | July 3 | **Live today** |
|---|---|---|
| 🍱 Meals | 89 | **193** |
| 🥩 Meal Components | 11 | **39** |
| 🛒 Add to List (ingredients) | 260 | **389** |
| 🕰️ Meal Plan | 1 row | 1 row, 7 meals, 0 components |

### 4.1 Finding 1 — 140 of 193 "recipes" contain no recipe

Only the **53 cookbook-sourced entries have written recipes** — ingredients with quantities, numbered directions, notes:

| Origin | Count | Has body | Has source citation |
|---|---|---|---|
| The Wok | 33 | ✅ | 32 |
| Dominican Kitchen | 11 | ✅ | 11 |
| Nutri Ninja | 9 | ✅ | 9 |
| **Original** | **89** | ❌ blank | 3 |
| **Generated** | **51** | ❌ blank | 0 |

The 140 blanks are a name, a meal type, a photo, and a list of ingredient *names*. Requirement "port over all the recipes" is, for 73% of the library, porting nothing.

**Note:** `Recipe Link` is not a URL for cookbook entries — it holds page citations like `"The Dominican Kitchen, p. 118"`. The migration must treat it as a **citation field**, not a link.

### 4.2 Finding 2 — there are no quantities anywhere

The `Ingredients` relation links to "Chicken Thigh," never "2 lbs chicken thigh." Consequence: **the grocery list has never been able to say how much to buy.** This is the single largest data-model upgrade in the app and the primary justification for AI-generating the 140 missing recipes (§9.2) — quantities are the deliverable, instructions are the bonus.

### 4.3 Finding 3 — the pantry state is stale, and predictably so

| Metric | Value | Reading |
|---|---|---|
| Ingredients marked Out of Stock | **308 / 389 (79%)** | Audit not maintained |
| Stale `On Hand` ticks | **58** | Transient at-store flags never cleared |
| Components marked In Stock | **1 / 39** | Freezer snapshot reads empty |

A 389-row manually-reconciled inventory is a chore no household sustains. The logic is being ported (Sebastian's call), but **maintenance is automated** so the state repairs itself as a side effect of shopping (§6.6).

### 4.4 Finding 4 — images

| | Count |
|---|---|
| Meals with a cover | **78 / 193** |
| Meals with **no** image | **115** |
| Components with a cover | 8 / 39 |

All existing covers are AI-generated (filenames reference an image-gen prototype). They are stored as **expiring Notion S3 signed URLs** — the migration must *download* bytes, not store links, and must do so promptly (§9.1).

### 4.5 Finding 5 — cook time is a bucket, not a number

| Bucket | Count |
|---|---|
| Under 30 Min | 110 |
| 30–60 Min | 69 |
| 60–120 Min | 4 |
| 120+ Min | 2 |
| *(unset)* | 8 |

Cannot answer "I have 25 minutes." Migrating to **integer minutes** unlocks real effort filtering, which the guided pick flow depends on.

### 4.6 Taxonomy state

- **Meal Type** — 10 options, all 10 in use. Clean. Port as-is. 1 meal unset.
- **Cuisine** — 35 defined, **20 in use**. **15 dead options to drop.** Top: American 45, Mexican 22, Japanese 21, Italian 20, Chinese 19, Dominican 12, Korean 8. 3 meals unset.
- **Tags** — 10 options, mixing attributes (Healthy, Fast, Gluten Free) with equipment (Blackstone) and lifecycle (Recently Added). **Split into three fields** in the app (§5.2).
- **Ingredient Type** — 14 options; 6 ingredients unset.
- **Grocery Location** — 11 aisle values, multi-select.
- **Store** — 6 values across 389 ingredients; 1 unset.

### 4.7 Store distribution

| Store | Ingredients | Marked OOS | Stale `On Hand` |
|---|---|---|---|
| Food Lion | 213 | 180 | 29 |
| GMart | 90 | 48 | 14 |
| Aldi | 52 | 49 | 12 |
| Compare Foods | 22 | 22 | 0 |
| Sam's Club | 10 | 9 | 3 |
| Online | 1 | 0 | 0 |
| *(unset)* | 1 | — | — |

### 4.8 Other linkage state

- 192 / 193 meals have ingredients linked; **1 has none**
- 39 meals link to a component; 34 have `Requires Component?` checked — **5-meal discrepancy to reconcile**
- 29 / 39 components link back to the meals that use them; **10 orphaned**
- 54 / 389 ingredients link to no meal (legitimate staples, mostly)

---

## 5. Data model

### 5.1 Headline architectural decisions

**D1 — Unify Meals and Meal Components into one `recipes` table.**
They share nearly every property today, which doubles maintenance on every taxonomy change. A component *is* a recipe that happens to be stockable. One table, with `is_component` and stock fields. This also lets a component have real steps and photos, which directly serves the stated ambition to expand components into pickling, canning, and baking.

**D2 — Quantities are first-class.** `recipe_ingredients` carries amount, unit, and prep note. Everything downstream depends on this.

**D3 — Cook time in integer minutes.** Buckets are derived for display only.

**D4 — Resolve the component chain in the app.** Notion could not traverse meal → component → ingredient in one hop, which forced the manual "add components to the plan yourself" workaround. **The app does this automatically.** Planning a meal that requires a component pulls that component's ingredients into the grocery list — unless the component is already in stock, in which case it doesn't. This is the single biggest capability win over Notion.

**D5 — Pantry state maintained by shopping, not by discipline.** See §6.6.

**D6 — Dietary rules are enforced constraints, not tags.** A meal containing peanuts can never be recommended. Pork meals are recommended only for solo-lunch slots.

### 5.2 Schema

```
users                  id, name, avatar
                       -- exactly two rows: Sebastian, Maizah

recipes                id, slug, title
                       meal_type            -- Breakfast|Sandwich/Wrap|Pasta/Noodle|Soup|
                                            -- Salad|Bowl|Pizza|Main|Side|Dessert
                       cuisine              -- 20 live values (15 dead options dropped)
                       cook_time_minutes    -- INT (migrated from buckets, §9.3)
                       prep_time_minutes    -- INT, nullable
                       servings             -- INT, default 2
                       attributes[]         -- Healthy|Treat|Protein|Fast|Heavy|
                                            -- Weekend|Uses Leftovers|Gluten Free
                       equipment[]          -- Blackstone|Oven|Slow Cooker|Wok|Air Fryer...
                       origin               -- Original|Generated|The Wok|
                                            -- Dominican Kitchen|Nutri Ninja|Web|Manual
                       source_citation      -- "The Dominican Kitchen, p. 118"
                       source_url           -- for web imports
                       parent_recipe_id     -- set when cloned (§6.8)
                       is_component         -- bool
                       keeps_days           -- INT, components only
                       yield_amount         -- NUMERIC, components only
                       yield_unit           -- jars|cups|portions|loaves|lbs|quarts...
                       yield_portions       -- INT — "makes 6 dinners' worth"
                       recipe_verified      -- bool; false = AI draft, unconfirmed
                       notes
                       created_at, updated_at, last_planned_at, times_cooked

recipe_ingredients     recipe_id, ingredient_id
                       amount               -- NUMERIC, nullable
                       unit                 -- normalized enum + freeform fallback
                       prep_note            -- "finely diced", "divided"
                       ingredient_group     -- "For the sauce" | null
                       is_optional, display_order

recipe_steps           recipe_id, step_number, text
                       -- The four fields below exist for the Phase-7 timeline
                       -- (§6.13). They MUST be populated during the §9.2
                       -- generation pass or all 140 recipes get regenerated later.
                       duration_minutes     -- INT, nullable
                       is_passive           -- bool — simmering vs. chopping
                       depends_on_steps[]   -- step numbers that must finish first
                       station              -- stove|oven|prep|grill|blackstone
                                            -- drives equipment-contention warnings
                       part_label           -- TEXT, nullable (length 1..40), migration 0012
                                            -- (Phase E2, D-40). Written by parseSteps
                                            -- from step text headers ('Sauce:') or
                                            -- HowToSection on import. NULL = single-part.

recipe_components      recipe_id, component_recipe_id, is_required

ingredients            id, name
                       aliases[]            -- "scallion"→"Green Onion"; drives import matching
                       ingredient_type      -- 14 values
                       grocery_location[]   -- 11 aisle values
                       default_store        -- 6 values
                       is_specialty         -- derived: GMart | Compare Foods
                       cooking_roles[]      -- 7 values (§6.11)
                       usage_frequency      -- Daily|Weekly|Biweekly|Monthly|Rare
                       sourcing_type        -- By Exception | Auto-Trigger (hidden default)
                       default_unit
                       contains_allergens[] -- drives D6 enforcement
                       substitutes[]        -- ingredient_ids that can stand in
                                            -- (Red Onion ⇄ White Onion ⇄ Shallot)
                                            -- populated during §9.2 generation
                       kcal_per_100g, protein_g_per_100g, carbs_g_per_100g,
                       fat_g_per_100g, fiber_g_per_100g
                                            -- REAL, nullable (NULL = unknown).
                                            -- Migration 0013 (Phase E4, D-36).
                       nutrition_source     -- usda_fdc|manual|label
                       nutrition_fdc_id     -- INT, provenance for re-review
                       nutrition_updated_at -- TEXT

ingredient_unit_weights id, ingredient_id (FK -> ingredients ON DELETE CASCADE),
                       unit                 -- cup, clove, piece...
                       grams_per_unit       -- REAL > 0
                       source               -- usda_fdc|manual
                       note, updated_at     -- Migration 0013 (Phase E4, D-39).
                                            -- STRICTLY for nutrition math; never converts
                                            -- mass↔volume for display, scaling, or grocery.

pantry_state           ingredient_id (1:1)
                       status               -- in_stock|out_of_stock|low
                                            -- LEGACY, 2026-09-10: the app is
                                            -- BINARY (Have / Out). `low` is
                                            -- still legal and folds into "Out"
                                            -- on display, because an offline
                                            -- write queued before the change
                                            -- could still deliver one.
                       last_purchased_at, last_audited_at
                       manual_override      -- force onto list regardless of state

component_stock        recipe_id (1:1, components only)
                       in_stock, made_at, expires_at  -- derived from keeps_days

images                 id, recipe_id, r2_key, is_hero
                       source               -- ai|stock|user_photo|cookbook|placeholder
                       attribution, license_note
                       captured_by, captured_at

meal_plans             id, period_type (week|month), start_date

meal_plan_entries      plan_id, recipe_id
                       assigned_date        -- RETAINED BUT NEVER WRITTEN, 2026-08-18:
                                            -- day assignment was removed from the
                                            -- app (see §6.1, §6.7, D-33). Always
                                            -- NULL. `plan.move_entry` still exists
                                            -- server-side with no caller.
                       slot                 -- breakfast|lunch|dinner|snack|batch_prep
                                            -- (`snack` added Session 9, D-31)
                       position             -- ordering within the pool
                       status               -- planned|cooked|skipped
                       auto_added           -- true when pulled in as a required component

grocery_lists          id, plan_id, created_at, completed_at

grocery_items          list_id, ingredient_id
                       amount_total, unit   -- aggregated across meals (§6.5)
                       source               -- from_meal|from_component|manual|staple
                       store, aisle
                       status               -- needed|bought|skipped  (§6.5.2)
                       resolved_at, resolved_by
                                            -- resolved_by RETAINED BUT NEVER WRITTEN,
                                            -- 2026-08-19: the "who's shopping?"
                                            -- selector was removed (see §8.1, D-17).
                                            -- Always NULL.
                       pantry_covered       -- 0|1, migration 0011. True when a planned
                                            -- meal asked for this line but the pantry
                                            -- says we have it. Shown in its own
                                            -- collapsed section, never deleted (D-35).
                       skip_reason          -- have_it|substituting|not_needed

grocery_item_sources   grocery_item_id, recipe_id
                       -- one row per PLANNED recipe that put this item on the list.
                       -- Deliberately NOT the full library relation — that is
                       -- precisely the Notion failure being fixed (§6.5.1)
                       amount, unit         -- this recipe's specific contribution
                       assigned_date        -- was "the day chip, carried through";
                                            -- always NULL now (see above)

household_rules        id, rule_type, ingredient_id, scope, note
                       -- never_recommend: peanuts
                       -- solo_lunch_only: pork
                       -- minimize: shrimp
```

### 5.3 Unit normalization

Aggregating "2 cloves garlic" from one meal and "3 cloves garlic" from another into "5 cloves" is the least glamorous and most failure-prone part of this app. Spec:

- Canonical units: `g, kg, oz, lb, ml, l, tsp, tbsp, cup, fl_oz, clove, piece, bunch, can, pinch`
- Aggregate **only within the same dimension** (mass, volume, count). Never convert mass↔volume.
- Mismatched units on the same ingredient → display both lines rather than guessing: *"Garlic — 5 cloves + 1 tbsp minced"*
- Unparseable amounts degrade gracefully to a name-only line. **A grocery item must never be dropped because its quantity couldn't be parsed.**

---

## 6. Features

Priority: **P0** ships at launch · **P1** ships within 6 weeks · **P2** backlog.

### 6.1 F1 — Home (P0)

The single screen that answers "what's going on with food right now." Mobile-first.

> **Amended 2026-09-14 (Session 11).** Day assignment was removed from the
> app entirely in the Blend redesign (2026-08-18, at the household's direct
> direction), and the pool's weekly expiry was removed in Session 10
> (2026-09-14) after it destroyed a real week of planning. This section is
> rewritten below to describe what actually ships. See **D-33** and **D-34**
> in §13, and `workers/api/src/grocery/plan-lookup.ts` for why the week
> boundary was deleted rather than moved.

- **Your pool** — a *list*, not a calendar, and not scoped to a week. Every planned meal shows as a card. The whole pool is visible at once so a meal can be cooked in any order. Bucketed into **Dinners · Other Meals · Batch Prep** (three buckets, not the five planning slots — breakfast, lunch and snack all fall into "Other Meals"), with Dinners shown by default. The pool ends only when someone taps "Start a fresh pool"; nothing expires on a clock.
- Tapping a card → recipe. Each card carries a cooked toggle and a remove control.
- **Grocery list** entry point with unchecked-item count.
- **Freezer & fridge** strip — components currently in stock, so batch prep gets used.
- **Back to planning** — appears when a planner session is in progress, so a half-built board is never stranded.
- Quick actions live behind the + button in the tab bar (see §7.2).

*Retired from this section:* the day chip on every card, the "Tonight" callout, and long-press → move day. `meal_plan_entries.assigned_date` still exists and is always NULL; see §5.2.

### 6.2 F2 — Recipe library & browse (P0)

- Visual gallery, hero image forward, 2-up on phone
- Filter: meal type, cuisine, cook time (**slider in minutes**), attributes, equipment, has-photo, verified
- Sort: recently added, least recently cooked, most cooked, A–Z
- Fast text search across title, ingredients, and cuisine
- `recipe_verified = false` renders a subtle "AI draft" marker (§9.2)

### 6.3 F3 — Recipe detail & Cook Mode (P0)

> **Amended 2026-10-28 (Expansion Phases E1–E3).** The detail page and Cook Mode
> were substantially overhauled. The ingredient list remains amount-free
> (`GroceryItemsBucket` chips, per 2026-08-20 redesign) to preserve scan-ability.
> Amounts and serving scaling live exclusively in the **Measurements drawer** (D-37),
> accessible from both Recipe Detail ("Amounts" button) and Cook Mode.

**Recipe Detail:**
- Hero image; tap → gallery of all photos for that dish
- **Add photo** from phone camera or roll; any photo can be promoted to hero (explicit requirement)
- Ingredients: amount-free chips (`GroceryItemsBucket`). An **"Amounts"** button opens the Measurements drawer (§6.3.2) without altering the clean on-page display.
- Steps, numbered; **Cook Mode** button launches the single-step reading surface (§6.3.1)
- Required components shown as linked cards with live stock state
- Source citation or link; origin badge
- Actions: add to plan · clone & vary · edit · mark cooked

#### 6.3.1 Revamped Cook Mode (P0, Phases E1 & E2)
- **Single-step reading surface:** `chooseFontSize` fitting, sentence chunking with dot indicators, markdown stripping, scroll-locked background, safe-area padding.
- **Screen Wake Lock:** powered by `useWakeLock(true)` (requires iOS ≥ 18.4 in standalone PWA, D-41; silent fallback otherwise). "Screen stays on" badge in header.
- **Multi-part navigation (Phase E2):** Segmented pill switcher under header for multi-part recipes (`buildCookParts` combines unstocked required components and plain-text headers parsed by `parseSteps`, D-40). Tap or 1-finger horizontal swipe to switch parts. Independent per-part step cursors. Part completion handoff (`"<Part> done. Next: <NextPart> →"`). Single-part recipes render pixel-identical to original Cook Mode.
- **Knuckle tap zones:** Left 30% = back, right 70% = next; 350 ms debounce; 10 px scroll/drag guard; explicit Back/Next buttons stay in footer.
- **Smart in-step timers:** In-step duration spans (`detectTimerSpans`) generate inline timer chips (e.g. `▶ Simmer 25 min`). Wall-clock time (`endsAtMs`, never drift-prone ticks). Lower-bound alarm on ranges ("Check now · up to 2 more min"). Web Audio synthesized two-tone chimes (880/660 Hz). Persistent bottom timer dock across all parts with tap-to-jump. Ringing full-width banner with `Dismiss` and `+1 min`. Leaving with running timers prompts confirmation.
- **F13-lite timeline integration:** "While this <verb> → <Part>, step N" hint during active passive timers; multi-part "Overview" bottom sheet.
- **Device-local session resume:** Stored in `localStorage['cook-session:v1:<slug>']` (12h TTL, D-42). Sync mount prevents step 1 flash.

#### 6.3.2 Measurements drawer & dynamic scaler (P1, Phase E3, D-37)
- Bottom drawer opened via "Amounts" / "Amounts · 2×" handle in Cook Mode and "Amounts" button on Recipe Detail.
- **Scaler stepper & chips:** `½× · 1× · 2× · 3×` quick chips + `– N servings +` stepper. Factor = target ÷ base. Culinary fractions formatting (promotes tsp → tbsp → cup, count nearest-½ with "about" prefix if >10% move). Unscaled "to taste" for pinches/dashes and honest "amount not specified" for nulls.
- **Step prose invariant:** Step prose is **never** rewritten or scaled. When `scale !== 1×`, an undismissable banner warns: *"ⓘ Steps still show amounts for N servings. Use these for M."*
- **Precision mass unit conversion:** Bidirectional `oz ↔ g` / `lb ↔ kg` toggle (`localStorage['mass-display']`, hidden when recipe has no mass lines). Per-row tap-to-convert. Full precision math with culinary rounding at display only. Dimension guard prevents mass ↔ volume conversions.

### 6.4 F4 — Guided pick (P0) — *the headline missing feature*

The flow Notion structurally could not offer. A short wizard, then a shortlist.

**Inputs (all skippable):**
1. How many of each? **Dinners** (default 4) · **Lunches** (default 2) · **Batch prep** (default 1). Each meal type is picked against its own slot, so a breakfast never gets recommended for Thursday dinner.
   **Breakfasts are not asked about** — they auto-fill from a standing rotation (§6.4.1).
2. Cuisines you're in the mood for (multi-select, chips)
3. Effort mix — how many low-effort vs. project meals
4. Ingredients to use up (leftovers) — fast multi-select
5. On special this week — fast multi-select
6. Cooking on the Blackstone? / other equipment
7. Anything to avoid this week

**Output:** a shortlist of N candidate cards.
- **Reroll** any single card without losing the others
- **Lock** a card you're keeping
- **Surprise me** — pure randomizer, no inputs
- Ranking weights: match to selected cuisines/effort · overlap with use-up ingredients · **staleness** (`last_planned_at` — favors meals you haven't cooked lately) · component-in-stock bonus
- **Hard rules always enforced:** never surface a peanut recipe; pork only into lunch slots; shrimp de-weighted

Accept → meals land in the week's pool, unassigned. Day assignment happens in F6.

#### 6.4.1 Breakfast: standing rotation, with one deliberate nudge

Breakfast today runs on a standing rotation and does not need a weekly decision. The planner respects that: breakfasts **auto-fill from the rotation**, no questions asked, and the rotation is editable in settings rather than re-litigated every Saturday.

**But the rotation is not left to calcify.** Sebastian's own read is that the rotation is narrow *because the household never stops to think about breakfast* — so a system that stops asking would lock in the exact problem it's meant to solve.

The fix, at effectively zero friction: alongside the auto-filled rotation, the planner surfaces **one** suggested breakfast the household has never cooked, filtered to low-effort (`cook_time_minutes` ≤ 20 or tagged `Fast`). A single card. Accept it and it joins the week; dismiss it and it's gone until next Saturday.

Design constraints, deliberately tight:

- **One suggestion, never a list.** A list is a decision, and the entire premise is that breakfast shouldn't require one.
- **Dismissing is one tap and carries no penalty.** Never nags, never re-surfaces the same option twice in a row.
- **A suggestion accepted and cooked twice auto-joins the standing rotation.** The rotation grows by use, not by administration.
- **Off switch in settings.** If it becomes noise, it dies.

> **Unverified:** the library holds 25 breakfast recipes, but the low-effort share is unmeasured — the Notion query limit was reached before it could be broken down by cook time. **Check this before building:** if fewer than ~8 breakfasts qualify as low-effort and unused, the suggestion pool is too shallow to sustain a weekly cadence, and this feature should either drop to monthly or wait until the breakfast library is deliberately expanded (a good use of the web-import flow in §6.8).

### 6.5 F5 — Grocery list (P0)

Generated automatically from the plan. Rebuilds on any plan change.

**Generation logic:**
1. Union the ingredients of every planned meal
2. **Plus** the ingredients of every *required component* that is **not** currently in stock — resolved automatically (D4)
3. Minus items whose `pantry_state = in_stock`, unless `manual_override`
4. Plus `Auto-Trigger` staples flagged low or out
5. Plus anything manually added
6. Aggregate quantities per §5.3
7. Group by **store**, then by **aisle** within store

**Interaction:**
- **Shop mode** — pick which stores you're hitting today; list filters to those lanes only
- Specialty stores (**GMart**, **Compare Foods**) carry a distinct badge so a 40-minute GMart run is obviously deliberate
- **Complete trip** → the maintenance sweep in §6.6

#### 6.5.1 Why this item is on the list — *why Notion couldn't do this*

Tapping any grocery line opens a sheet showing **only the planned recipes that put it there**, with each recipe's specific contribution. (~~with the day chip~~ — day assignment was removed; see D-33.)

> **Red Onion** — 1½ total
> · Blackstone Steak Fajitas — ½ onion · *Tue*
> · Roasted Sweet Potato & Black Bean Salad — 1 onion · *Thu*
>
> **Can substitute:** White Onion *(in stock)* · Shallot

This is the exact fix for the stated problem. Notion's `Meal` relation on an ingredient shows **every meal in the 193-recipe library** that uses it, so a red onion looks equally necessary whether it's for one Tuesday dish or twenty hypothetical ones. `grocery_item_sources` is **scoped to the current plan only**, which makes the skip decision obvious at a glance.

Substitutes come from the `ingredients.substitutes[]` field, and the sheet marks which ones are already in the pantry — so *"I have white onions, skip this"* is a one-tap judgment instead of a guess.

#### 6.5.2 Bought vs. skipped — not the same thing

Notion's single `On Hand` checkbox conflated two different acts. Split them:

| Action | Meaning | Pantry effect |
|---|---|---|
| **Bought** | Put it in the cart | → `in_stock`, `last_purchased_at` = now |
| **Skip — have it** | Already in the pantry, audit was wrong | → `in_stock`, silently corrects the stale audit |
| **Skip — substituting** | Using something else; records which | → no change; logs the swap to strengthen `substitutes[]` over time |
| **Skip — not needed** | Dropping the item | → no change |

Both bought and skipped items collapse out of the list. Every skip is one-tap-undoable.

#### 6.5.3 Mise grocery row layout & in-store wake lock (P2, Phase E6, D-38, D-43)

- **Single-line row format (D-38, D-43):**
  - Left: Checkbox + Figtree 600 Ingredient name (`neutral-900`), min height 52 px (tap target ≥ 44 px).
  - Right: Right-aligned tabular quantity pill on `accent-50` fill (`accent-800` text) + subtle trailing attribution indicator dots (one dot per distinct contributing planned meal, max 3, then `3+`).
  - Checkbox tap toggles checked state.
  - Body tap opens `WhyPanel` with full per-recipe breakdown.
- **One ingredient = one row (`D-43`):**
  - Aggregated lines emit at most one row per master `ingredient_id` (or canonicalized display key).
  - Unitless bare counts (`unit = NULL`), `each`, `piece`, and `whole` merge into one bare-count bucket (`unit: null`), while distinct count units (`clove`, `can`, `bunch`, etc.) and distinct dimensions (`mass` vs. `volume`) stay separate and never convert cross-dimension (`D-39`).
  - Ordered buckets (`quantities_json`) render inline in the single pill: single bucket (`1½ lb`), mixed incompatible buckets (`5 cloves + 1 tbsp`; `>2` quantified buckets show first 2 + `+N`), quantified + unspecified amounts get a compact `+` suffix (`1+`, `2 tbsp+`), and unspecified-only lines render name-only without a pill (never dropped).
  - `clusterByName` stays as a case-insensitive fallback only for distinct unlinked manual lines sharing text. `Already in your pantry` rows deduplicate strictly 1 card per `ingredient_id`.
- **Aisle / Category density:** Compact category headers with unchecked count badge. Tap collapses category. Store-level grouping and specialty badges (GMart, Compare Foods) preserved.
- **In-store wake-lock toggle:** Sun icon button in Grocery header (`useWakeLock(enabled && routeIsGrocery)`). Preserves screen wakefulness while actively shopping in the aisle.

### 6.6 F6 — Pantry that maintains itself (P0)

Sebastian chose to port the full stock logic. It is ported — with the automation Notion could not do, so it stops going stale.

| Event | Automatic effect |
|---|---|
| Item checked off in the aisle | → `in_stock`, `last_purchased_at` = now |
| **Trip marked complete** | → **every `On Hand` flag clears.** The 58 stale ticks become structurally impossible |
| Meal marked cooked | → its non-staple ingredients decrement toward `out_of_stock` |
| Component made | → `in_stock`, `expires_at` = now + `keeps_days` |
| Component expires | → auto `out_of_stock`, surfaced in the freezer strip |
| Weekly staple not purchased in 3× its frequency window | → auto-flagged **"probably out"** |

`sourcing_type` and `manual_override` become per-ingredient settings buried in an ingredient's detail view. **They are never visible during planning or shopping.** This directly answers the complaint that the plumbing shouldn't be on screen 24/7.

Manual pantry audit still exists — as a one-tap, category-by-category sweep, not a 389-row table.

> **Reversible decision.** If the automation misbehaves, it can be switched off and the model reverts to fully manual, matching Notion exactly.

### 6.7 F7 — Meal planning (P0)

> **Amended 2026-09-14 (Session 11).** The week grid and drag-and-drop
> described here were **never built and are retired** — day assignment was
> removed from the app at the household's direct direction (Blend redesign,
> 2026-08-18) and the week boundary itself was deleted in Session 10. What
> ships is a pool. See **D-33**/**D-34** in §13.

- **The pool** — planned meals in one flat list, no days, no calendar. Ordered by slot, not by date.
- Slots: **breakfast · lunch · dinner · snack · batch prep.** All are planned; none are *assigned* to a day. (Snack arrived in Session 9 with D-31.)
- Slot eligibility is driven by `meal_type` — Breakfast-type recipes default to the breakfast slot — but any recipe can be added to any slot. Breakfast for dinner is a feature, not an error.
- **The pork rule is enforceable here.** With a real lunch slot, "pork = solo lunch portions only" is a constraint the planner applies: pork recipes surface for lunch, never for shared dinners. Enforced in `pick/constraints.ts` as a filter that runs before scoring.
- Adding a meal that requires an out-of-stock component **prompts** to add the component to batch prep (does not silently add it). Session 11 added a standing list of everything the pool requires to the planner's Batch prep section, so a declined prompt is recoverable.
- Starting a new pool is an explicit action (`plan.start_new`), offered when "New meal plan" is tapped with meals still in the pool, and undoable via `plan.discard_new`.

*Retired from this section:* week view, month view, drag-and-drop onto days, and "roll over unfinished meals to next week" — that last one has no meaning once the pool does not end.

### 6.8 F8 — Recipe import & cloning (P0)

**From the web:** paste a URL → a mature open-source scraper extracts schema.org/JSON-LD Recipe data → ingredients parsed into amount/unit/name → fuzzy-matched against the 389-row ingredient master using the `aliases` field → **a confirmation screen shows unmatched ingredients for a one-tap decision** (link to existing, or create new). Nothing is written until confirmed.

**Fallbacks:** paste raw text; manual entry.

**From cookbooks (P1):** photograph a page → OCR → same parse-and-confirm pipeline. Relevant given 53 recipes already come from physical books.

**Clone & vary (P0):** duplicate any recipe, swap ingredients or components, save as new. `parent_recipe_id` preserves the lineage so variations are discoverable from the original.

### 6.9 F9 — Quick ingredient lookup & add (P0)

Explicit requirement. Persistent search affordance: type three characters → matching ingredients → tap → onto the list, routed to the right store and aisle automatically. Must work in under three seconds from a cold app open. Unknown item → create inline with store and aisle.

### 6.9b F9b — Ingredient cleanup (P0, shipped Phase 8)

Added after Sebastian's second field report (item 6). The problem was mis-diagnosed at first as "duplicate ingredient records": queried against live remote D1, the grocery list's junk lines are **261 `recipe_ingredients` rows with `ingredient_id IS NULL`, across 151 distinct `display_text` values** — raw importer text like `warm water`, `Reserved water`, `Thinly sliced scallions`. Those reach the list as name-only lines with no store and no aisle, which is also the real answer to "the remaining useful items are unsorted": an unmatched line has nothing to sort *by*.

So this is two jobs, not one:

1. **Link unmatched text to an existing ingredient** — the bulk of it. `import/match.ts`'s matcher *suggests* a target; **nothing auto-applies**. Linking sets `ingredient_id` and deliberately leaves `display_text` in place, which is what makes it reversible for free and makes the recipe display the real ingredient name (`recipe-mappers.ts` already prefers the joined name).
2. **Merge one real ingredient record into another** — the minority case (`Chives` id 21 and `Green Onion` id 343 are both genuine rows). Repoints every referencing table, preserves recipe amounts, then hard-deletes the source.

Plus a **never-buy flag** covering both real ingredients and unmatched text lines, which also hides those ingredients from the Pantry screen.

Surfaces: a dedicated cleanup queue off Settings (`/cleanup`), and merge / store / aisle / never-buy editing inline in §6.9's ingredient popup. The queue is **one unpaginated request** batched to 20 client-side, split into "Ready to link" and "Needs a decision" on the matcher's own confidence — see `routes/cleanup.ts` and `pages/IngredientCleanup.tsx` for the full reasoning.

**Never-buy is not a dietary rule and must never reach `pick/constraints.ts`.** "I don't buy this" and "this can never be recommended" are different household facts; the second is D6, with real safety consequences. Enforced by test, both ways.

### 6.10 F10 — Components as a real pantry (P1)

Elevating components from "mini-meals" to a stocked larder — Sebastian's stated intent.

- New component categories: **pickled · canned · baked · sauce · marinade · stock · spice blend**
- `keeps_days` drives expiry and the freezer strip
- **Yields are tracked** (Sebastian's call): `yield_amount` + `yield_unit` + `yield_portions` — "Barbacoa — makes 4 quarts / 6 dinners' worth." Yields do real work rather than being decoration:
  - **Scaling** — planning three meals off one component tells you whether one batch covers it or you need two
  - **Depletion** — cooking a meal that uses a component decrements its remaining portions; hitting zero flips it out of stock automatically, without a manual audit
  - **Grocery accuracy** — a half-used batch means the app doesn't re-buy that component's ingredients
- "What can I make from what's in stock?" — reverse lookup from stocked components to available meals
- Batch prep gets its own planning slot and a Sunday-oriented view

> **Migration note:** yields do not exist in Notion for any of the 39 components. They must be entered by hand, or AI-estimated during §9.2 and confirmed at first use.

### 6.11 F11 — Trip history & routing patterns (P2)

Recording which of the five stores a trip actually visited, to learn routing patterns over time. **Explicitly deferred as a late-stage feature** — not required for core functionality. The data model supports it (`grocery_lists.completed_at` plus per-item store), so it can be added later without migration.

### 6.11b F11b — Ingredient intelligence (P2)

`cooking_roles` (Salt-Fat-Acid Essential, Dried Flavorings, Baking, Frying, Sauce Creation, Wet Flavoring, Meal Component) and `cooking_roles` carries over in the data model but drives **no v1 UI**. It exists to power later features — "you're out of an essential," pantry gap analysis. Migrated, not surfaced.

> **Corrected 2026-09-14 (Session 11).** `usage_frequency` is no longer in that category and this section claimed otherwise for weeks. It is edited in `IngredientEditor`, displayed in §6.9's ingredient popup, and — the substantive one — it drives the restock heuristic in `workers/api/src/pantry/staples.ts`, which is what produces Pantry's "PROBABLY OUT" marker. Only `cooking_roles` remains migrated-but-unsurfaced.

### 6.12b F13 — Recipe timeline / "roadmap" (P2, late-stage)

> **Amended 2026-10-28 (Phase E2, F13-lite).** While full Gantt scheduling and
> station contention remain deferred until rich parallel data exists, Cook Mode
> shipped a pragmatic F13-lite:
> 1. "While this <verb> → <Part>, step N" hint when a passive timer runs and
>    other parts have unfinished steps.
> 2. Unified timer dock tracking all active timers across all sub-recipes/parts
>    with tap-to-jump.
> 3. Overview bottom sheet summarizing estimated durations per part.

Reference: **[Forkestrate](https://www.forkestrate.com/)** — "Recipe Roadmaps," step-by-step visual guides described as *GPS for your kitchen*. Replaces a flat bulleted step list with an interactive timeline showing when to start each step and how long it runs.

**Why it's worth building** — it targets the exact moment a bulleted list fails: knowing that you should start the rice *now*, while the chicken sears, instead of discovering at the end that you have twenty minutes of dead time. For a cook who improvises rather than following recipes line by line, a timeline is more useful than the recipe text itself.

**Scope when built:**

- Horizontal timeline of steps, width proportional to duration
- **Passive steps rendered distinctly** — simmering and resting are visibly "free" time
- Parallel tracks where steps are independent: *"while the rice cooks, make the sauce"*
- **Station contention warnings** — two steps needing the Blackstone at once is surfaced, not discovered
- Tap a step to enter Cook Mode at that point; timers start from the timeline
- Total elapsed vs. the recipe's stated `cook_time_minutes`, so estimates self-correct over time

#### ⚠️ This late-stage feature has an early-stage dependency

A timeline cannot be derived from a bulleted list. It requires per-step **duration**, **active vs. passive**, **dependencies**, and **station** — none of which exist in Notion, and none of which a step list implies.

**Those four fields must be generated during the §9.2 pass, not in Phase 7.** The generator is already reading and writing all 140 recipes with full context; adding four fields per step is nearly free at that moment. Retrofitting them later means regenerating the entire library a second time.

**This is the single most expensive ordering mistake available in this project.** It's in the schema (§5.2) now for exactly that reason. The UI can wait; the data cannot.

### 6.12 F12 — Cooking log (P1)

Marking a meal cooked records date, who cooked, optional photo, optional note. Feeds `times_cooked` and `last_planned_at`, which the guided pick flow's staleness ranking depends on. This is the first real usage data the system has ever had — Notion's `Last Planned` was never populated.

### 6.13 F14 — Nutritional intelligence (P1, Phases E4 & E5, D-36)

> **Amended 2026-10-28 (D-36).** Informational recipe macros only. Personal macro
> target tracking, intake logging, and personal goals are non-goals for this
> expansion, with Sebastian's explicit intention recorded to revisit them post-expansion.
> Pool rollups and dinner averages on Plan/Home are skipped per Sebastian's direction.

- **Data baseline (Phase E4):** 7 nullable nutrition columns on `ingredients` (`kcal_per_100g`, `protein_g_per_100g`, `carbs_g_per_100g`, `fat_g_per_100g`, `fiber_g_per_100g`, `nutrition_source`, `nutrition_fdc_id`, `nutrition_updated_at`) and `ingredient_unit_weights` table. Populated via USDA FoodData Central CLI curation pipeline (`scripts/source-nutrition.ts`) with strict human approval gate (`data/nutrition/approved.json`).
- **Unit weights strictly for nutrition (D-39):** `ingredient_unit_weights` converts volume/count units to grams *solely* for nutrition math. Never converts mass↔volume for displayed quantities, scaler, or grocery list.
- **Recipe Detail surface (Phase E5):** One quiet line under title block in tabular figures: `≈ 540 kcal · 38 g protein · 45 g carbs · 22 g fat per serving`, plus coverage status (`complete`, `partial` with `from N of M ingredients ›`, or `insufficient` with *"Not enough data yet"*).
- **Never a dead end:** Tapping the coverage line opens the **Gaps sheet** with direct links to fix each missing element (*Add an amount* → EditRecipe, *Add nutrition* → IngredientEditor, *Link ingredient* → Cleanup).
- **Cook Mode surface (Phase E5):** Scaled whole-dish total in the Measurements drawer footer (`Whole dish at 2×: ≈ 4,320 kcal`).
- **Ingredient editor (Phase E4):** Collapsed "Nutrition (per 100 g)" `<details>` section with 5 macro inputs, source badge, Clear button, and Unit weights list with add/remove rows.
- **Hidden machinery:** Nutrition is **never** shown on Grocery, Pantry, Pick, or planning cards.

---

## 7. Design & UX

### 7.1 Principles

1. **Maizah is the acceptance test.** Any screen she can't use unaided is a bug.
2. **Thumb-first.** Primary actions in the bottom third. Nothing critical in a top corner.
3. **Hide the machinery.** Sourcing types, override flags, and relation plumbing live in settings, never in the flow. This is the core complaint being fixed.
4. **One screen, one job.** No Notion-style pages stacking five linked views.
5. **Never a dead end.** Every empty state offers the action that fills it.
6. **Images carry the browse.** Choosing dinner is a visual act.

### 7.2 Navigation

Bottom tab bar, five items:

`Home` · `Recipes` · `Plan` · `Grocery` · `Pantry`

Two taps maximum from any tab to any core action. This directly targets the "navigation requires tons of scrolling and links scattered everywhere" complaint.

### 7.3 Responsive

| Surface | Treatment |
|---|---|
| Phone (primary) | Single column, bottom tabs, large touch targets |
| iPad | Two-pane — list left, detail right; drag-and-drop planning shines here |
| Desktop | Two/three-pane; the Saturday ritual runs here |

### 7.4 Visual direction

Cook Well as reference: generous whitespace, photography-forward cards, restrained type scale, one accent color, no chrome. No ads, no feed, no gamification.

---

## 8. Technical architecture

### 8.1 Stack

| Layer | Choice | Rationale |
|---|---|---|
| Frontend | React + TypeScript, Vite, installable PWA | Claude Code is strongest here; PWA covers both phones and the iPad with one codebase |
| Styling | Tailwind | Fast iteration, consistent scale |
| Hosting | **Cloudflare Pages** | Free, generous, **does not sleep** |
| Database | **Cloudflare D1** (SQLite) | Free tier; relational model fits; SQLite is trivially backed up |
| Images | **Cloudflare R2** | Free egress; 10 GB free storage — far beyond ~250 images |
| API | Cloudflare Workers | Same platform, free tier |
| Auth | **One shared household passcode** | Sebastian's call. No accounts, no per-user login. Device stays signed in indefinitely. **The "who's shopping?" tap was removed 2026-08-19** — `grocery_items.resolved_by` still exists and is never written (see §5.2, D-17) |
| Recipe import | Mature open-source scraper library | Do not hand-roll site scraping — it is a maintenance treadmill |

**Why not Supabase:** its free tier **pauses a project after 7 days of inactivity**. For an app used hard on Saturday and lightly midweek, that is precisely the failure mode — you open it to plan and it's asleep. Cloudflare's free tier has no such pause.

### 8.2 Cost

| Item | Cost |
|---|---|
| Cloudflare Pages / Workers / D1 / R2 | $0 |
| Domain (optional) | ~$12/yr |
| **Total** | **$0–12/yr** |

Meets G6. Headroom is enormous: 193 recipes and ~250 images are a rounding error against free-tier limits.

### 8.3 Distribution

Installable PWA — "Add to Home Screen" on iOS and Android gives a home-screen icon and full-screen chrome-free launch. No App Store account ($99/yr), no review process, no build pipeline. Updates ship instantly.

**Known iOS PWA limits** (accepted): no push notifications in older iOS versions, no background sync, storage subject to eviction after long disuse. None affect the core loop.

### 8.4 Offline — **P0 hard requirement**

**The requirement:** the grocery list must work, fully, with no network — in a GMart aisle 40 minutes from home, on a dead-zone cell signal, days after the last sync. Reading the list, seeing why an item is on it, checking items off, and skipping items must all work offline. Nothing may be lost when signal returns.

**Verified answer: yes — conditional on one thing.**

Apple caps script-writable storage (service worker caches, IndexedDB) at **7 days of inactivity** for ordinary Safari websites. That cap would be fatal here: a Saturday-cadence app would find its cache wiped almost every week.

**Home-screen-installed PWAs are exempt.** If the app is added to the home screen and its manifest declares `"display": "standalone"`, the 7-day timer does not apply. ([Apple developer forums](https://developer.apple.com/forums/thread/710157), [MagicBell iOS PWA guide](https://www.magicbell.com/blog/pwa-ios-limitations-safari-support-complete-guide))

**Therefore installation is not optional — it is a functional requirement.** Both phones and the iPad must run the home-screen-installed app, not a Safari tab. First-run onboarding must walk through Add to Home Screen and refuse to be dismissed until done, and the app must detect it's running in a browser tab and warn.

**What gets cached:**

| Cached | Not cached |
|---|---|
| Current grocery list, in full | The full 193-recipe library |
| `grocery_item_sources` — the "why is this here" data | Recipe search across everything |
| The recipes in your pool, complete with steps | Recipe import (needs network by definition) |
| **Thumbnail** hero images for planned recipes only | Full-resolution images |
| Ingredient master (names, stores, aisles, substitutes) | Historical plans |
| Pantry state for anything on the list | |

**The 50 MB constraint.** Safari caps PWA cache storage at ~50 MB. Full-resolution hero images would blow through that. Offline caching therefore uses **thumbnails only** (target ≤40 KB each); full images load on demand when online. This is a hard budget the build must respect, not a nice-to-have.

**Write handling:** every offline action (bought, skipped, quantity edit) is written to an **idempotent local queue** with a client-generated ID and a timestamp, then flushed on reconnect. Idempotency means a retried flush can't double-apply. The UI shows a quiet "3 changes pending" indicator, never a blocking spinner.

**Conflict policy:** last-write-wins per *item*, not per list — if Sebastian checks off milk and Maizah checks off bread, both survive. Simultaneous edits to the *same* item resolve to the later timestamp. This is deliberately simple and correct for two people in one store; it is not general-purpose CRDT sync, and that remains a non-goal.

**Known iOS caveats, accepted:** IndexedDB on iOS has a history of instability across OS updates. Mitigation — local storage is treated strictly as a **cache plus a write queue, never the source of truth**. If local data is lost, the app refetches; the only exposure is unflushed offline check-offs, which is a small and bounded loss.

**Acceptance test, non-negotiable:** put both phones in airplane mode, complete a full mock shopping trip across two stores including skips and substitutions, restore signal, and confirm the server state matches exactly. This test blocks launch.

**This test has passed** on real hardware, on the third attempt (docs/PROGRESS.md's Phase 2B addenda document what the first two attempts found and fixed). Per D-26, it is retained as a **required regression** — the write queue, cache, and offline-fallback machinery that made it pass must not regress — but it is no longer the active bar new offline-adjacent work is measured against. See §8.4a.

### 8.4a Weak network — the active bar for new work

Zero connectivity is real but rare for this household (decent signal at the grocery store); a slow, congested, or lossy connection at the store is the common case, and it is not what §8.4's airplane-mode test exercises. D-26 sets the priority for new offline-adjacent work accordingly: **fast and light on a bad connection, not further hardening the zero-connectivity case.**

**Benchmark, from a cold home-screen launch on a slow/lossy connection:** the grocery list is readable in under 1 second; checking an item off never shows a spinner; switching Home ↔ Grocery ↔ Plan never shows a loading state for more than a beat; nothing fails outright that a patient wait would have succeeded at.

This does not relax §8.4's data-loss guarantees or shrink what's cached — it changes what new engineering effort defaults to prioritizing when the two compete.

### 8.5 Backup

Nightly automated export of the full database to JSON, retained in R2. **A restore must be tested before Notion is retired.** This is the price of having no vendor to call.

---

## 9. Migration plan

### 9.1 Stage 1 — Extract (do this first, and promptly)

Notion file URLs are **signed and expire within roughly an hour.** Extraction must download image bytes in the same run that reads the metadata.

1. Export all four databases with full property values
2. Export the page bodies of the 53 cookbook recipes — these are the only real recipe text in the system
3. **Download all 86 existing images** (78 meal covers + 8 component covers) to local disk immediately
4. Snapshot to versioned JSON in the repo — this is the rollback point

### 9.2 Stage 2 — Enrich the 140 blank recipes

Sebastian's decision: **AI-generate, evaluate live at first cook.** He does not cook from written recipes — he improvises — so the generated body's primary job is **quantities for the grocery list**, and its secondary job is reference for unfamiliar dishes.

- Generate for all 140, seeded from each meal's existing ingredient links, cuisine, meal type, and cook-time bucket
- Every generated recipe carries `recipe_verified = false` and is visibly marked as an AI draft
- Cooking a dish for the first time prompts: *"Did this match? Fix quantities."* → sets `recipe_verified = true`
- **Hard rule:** generation must respect the dietary constraints. No peanuts may appear in any generated recipe.

**Three other fields get seeded in the same pass**, since the generator already has full recipe context:

| Field | Scope | Confirmation |
|---|---|---|
| `substitutes[]` on ingredients | All 389 | Powers §6.5.1's swap hints; strengthened over time by logged skips |
| `yield_*` on components | All 39 | Confirm-at-first-use prompt |
| `cook_time_minutes` refinement | All 193 | Replaces the bucket midpoint with a real estimate |

### 9.3 Stage 3 — Transform

| From | To | Method |
|---|---|---|
| Cook Time bucket | `cook_time_minutes` | Midpoint seed (Under 30→25, 30–60→45, 60–120→90, 120+→150), then AI refines per recipe; 8 unset get estimated |
| Meals + Components | Unified `recipes` | Components get `is_component = true` |
| Tags (10, mixed) | `attributes` + `equipment` + drop `Recently Added` | Blackstone → equipment; Recently Added → derived from `created_at` |
| Cuisine (35 defined) | 20 live values | Drop 15 unused; 3 unset meals need assignment |
| `Recipe Link` | `source_citation` **or** `source_url` | Branch on whether the value parses as a URL |
| Ingredient relations | `recipe_ingredients` with amounts | Amounts from §9.2 generation and the 53 cookbook bodies |

**Reconciliations required:**
- 5-meal discrepancy between `Requires Component?` (34) and actual component links (39)
- 10 components not linked back to any meal
- 1 meal with zero ingredients
- 1 meal with no Meal Type; 3 meals with no Cuisine; 8 meals with no Cook Time
- 1 ingredient with no store; 1 with no Sourcing Type; 6 with no Ingredient Type

### 9.4 Stage 4 — Parallel run, then retire

**Notion is not deleted at launch.** It runs read-only alongside the app for **one full month** — roughly four complete Saturday rituals and four shopping trips. Retirement criteria:

- [ ] Four consecutive weeks planned entirely in the app
- [ ] Four grocery trips completed from the app's list with no Notion fallback
- [ ] Maizah has used the app unassisted at least twice
- [ ] A database restore from backup has been successfully tested
- [ ] No P0 bug open for more than 48 hours

Only then is the Notion Cooking hub archived.

### 9.5 Images

Sebastian's decision: **real photos only, eventually.** AI covers are a stopgap to be replaced.

1. Source freely-licensed real photography (CC0 / permissive stock) per dish, storing `attribution` and `license_note`
2. **Quality gate:** use a stock image only if it is genuinely *that dish*. A generic bowl of pasta standing in for Cacio e Pepe is worse than an honest placeholder — it makes the browse gallery lie.
3. Anything unmatched gets a clean typographic placeholder card
4. The 78 existing AI covers are **retained but marked `source = ai`**, queued for replacement rather than deleted on day one
5. Photos taken in-app always outrank stock and AI; any gallery photo can be promoted to hero

> **Realistic expectation:** free stock libraries will cover common dishes well and specific ones poorly. Expect a meaningful share of the 193 to sit on placeholders until photographed. That is the honest cost of the "real photos only" decision, and it is the right call — it makes the library self-improving.

---

## 10. Roadmap

> **Read this before citing a phase number.** These are the ROADMAP phases,
> planned up front. `docs/PROGRESS.md` also uses "Phase N" headings, and
> from Phase 6 onward **the two no longer mean the same thing**: PROGRESS's
> "Phase 6", "Phase 7" and "Phase 8" are field-report fix passes driven by
> real daily use (2026-08-17), not this table's "Parallel run" and
> "Late-stage", neither of which has happened. There is no roadmap Phase 8
> at all. Work since then is numbered by SESSION ("Session 9", "Session
> 10", "Session 11") precisely to stop the collision spreading. Phases 0–5
> below mean the same thing in both documents.

| Phase | Contents | Exit criteria |
|---|---|---|
| **0 — Foundation** | Repo, Cloudflare stack, schema, auth, extraction script, backup + tested restore | Data extracted and versioned; restore proven |
| **1 — Read-only library** | Recipe library, browse, detail, images | Both phones can browse all 193 recipes |
| **2 — Plan & shop** | Meal planning across all slots, ~~drag-drop days~~ (never built; see D-33), grocery generation, store routing, shop mode, item attribution + substitutions, quick add, **offline caching and write queue** | One full Saturday ritual runs end-to-end, **and the airplane-mode shopping test passes** |
| **3 — Pick & pantry** | Guided pick flow, randomizer, pantry automation, component stock | Sebastian stops opening Notion to choose meals |
| **4 — Create** | Web import, clone & vary, manual entry, cook mode, photo capture | A recipe can be added from a URL in under a minute |
| **5 — Harden** | Empty states, error handling, performance, install onboarding, thumbnail pipeline | Passes the Maizah test unaided |
| **6 — Parallel run** | One month alongside Notion (§9.4) | Retirement criteria met; Notion archived |
| **7 — Late-stage** | Recipe timeline / roadmap (F13, §6.12b), trip-history routing patterns (F11) | Timeline renders from data already captured in §9.2 |
| **Post-launch** | Components-as-larder (F10), cookbook OCR, cooking log analytics, voice capture, nutrition | — |

**Where things actually stand (2026-09-15).** Phases 0–5 shipped and are
deployed. Phase 6 (parallel run) never formally ran — the app replaced
Notion in practice after three weeks of daily use rather than by working
through §9.4's checklist, and the Notion hub has not been archived. Phase 7
(F13 timeline, F11 trip history) has not started. Everything since
2026-08-17 has been field-report-driven fix and feature passes, logged in
`docs/PROGRESS.md` by session.

### 10.1 Expansion Roadmap (2026-10, Promoted from Staging)

Promoted from `Project Planning/Cooking-App-Expansion/PRD-EXPANSION.md` to this document as the single source of truth.

| Stage | Scope | Status | Deployed Commit |
|---|---|---|---|
| **E0 — Decisions & Ground Truth** | Re-run measurement queries against remote D1; resolve X-1 to X-7 and log D-36 to D-42 in §13; check header grammar collisions (0 false positives across 325 steps); verify iOS ≥ 18.4 for PWA wake lock. | **Complete** (2026-10-28) | Codebase |
| **E1 — Cook Mode Foundations** | `useWakeLock` hook; knuckle tap zones (30/70); `shared/durations.ts` + `detectTimerSpans`; smart timers, bottom dock, synthesized Web Audio chime, device-local session resume (`cook-session:v1:<slug>`, 12h TTL). In-store wake-lock toggle in `Grocery.tsx`. | **Complete** (2026-10-28) | Deployed `4651347` |
| **E2 — Multi-part Cook Mode & F13-lite** | Migration `0012_recipe_step_parts.sql`; `parseSteps` plain-text headers (`Sauce:`) resetting dependencies; `buildCookParts` (unifying unstocked components and parts); segmented pill switcher + swipe; cross-part dock; F13-lite "While this <verb>" hint; multi-part overview sheet. Single-part mode pixel-identical to E1. | **Complete** (2026-10-28) | Deployed `4651347` |
| **E3 — Units and Servings Scaler** | `shared/convert.ts` (precision mass math) & `shared/scale.ts` (culinary fractions); `MeasurementsDrawer.tsx` with `½×/1×/2×/3×` chips, servings stepper, `oz ↔ g` toggle, and tap-to-convert; wired into `CookMode` and `RecipeDetail` ("Amounts" button, keeping chips amount-free per D-37); `fl_oz` parsing audit and reconciliation. | **Complete** (2026-10-28) | Deployed `7a26d487` |
| **E4 — Nutrition Data Baseline** | Migration `0013_ingredient_nutrition.sql` (7 columns on `ingredients`, `ingredient_unit_weights` table); merge statement builder preserving nutrition and repointing unit weights; worker ops (`set/clear_nutrition`, `set/clear_unit_weight`); `IngredientEditor.tsx` nutrition `<details>` + unit weights list; `scripts/source-nutrition.ts` CLI; approved USDA FDC nutrition populated for all 131 ingredients across 34 fully-quantified recipes in remote D1 with 0 gaps. | **Complete** (2026-10-28) | Deployed `808c0deb` |
| **E5 — Nutrition Surfaces** | `shared/nutrition.ts` calculation engine; `GET /api/recipes/:slug` nutrition payload; Recipe Detail quiet tabular figures + coverage status (`complete`, `partial`, `insufficient`); `NutritionGapsSheet.tsx` (actionable links: EditRecipe, IngredientEditor, Cleanup); Cook Mode drawer scaled total. Pool rollups skipped per Sebastian's direction. | **Complete** (2026-10-28) | Deployed `96ac580a` |
| **E6 — Grocery Streamlining (Mise Benchmark)** | Render-first in `blend-preview.html` against real list data; single-line row format (ingredient name on left, qty pill on right, meal attribution condensed to trailing dots that open `WhyPanel`, D-38); aisle cards with unchecked counts and smooth check-off animations; header wake-lock toggle refinement. | **Complete** (2026-10-28) | Deployed `1ef9f4b4` |
| **E7 — Frictionless Ingestion** | Web import microdata and `HowToSection` → `part_label` mapping; cookbook OCR (`POST /api/import/ocr` via Workers AI vision model); social video & caption extraction (`POST /api/import/extract-text`); step section editing and splitting. | **Complete** (2026-10-28) | Deployed `78a3923` |
| **Post-Expansion** | Personal macro target tracking, daily intake logging, and personal nutritional goals. | **Planned (Sebastian's recorded intent)** | — |

---

## 11. Risks

| # | Risk | Severity | Mitigation |
|---|---|---|---|
| R1 | AI-generated quantities are wrong, and wrong quantities produce wrong grocery lists | **High** | `recipe_verified` flag visible in UI; confirm-at-first-cook loop; never silently trust a draft |
| R2 | Free stock photography can't match specific dishes; library looks half-finished | Medium | Quality gate over coverage; honest placeholders; in-app camera is the real fix |
| R3 | Unit aggregation produces nonsense ("3.5 cups garlic") | Medium | Never convert across dimensions; show both lines on mismatch; never drop an item |
| R4 | Web scraping breaks as sites change | Medium | Use a maintained library, not custom parsers; always fall back to paste-text |
| R5 | Pantry automation drifts and quietly corrupts the grocery list | Medium | Every automatic change is logged and reversible; kill switch to fully manual |
| R6 | Sole maintainer — it breaks on a Saturday with no support | **High** | Tested restore before retirement; month-long Notion parallel run; boring, stable stack |
| R7 | Scope creep turns a household tool into an indefinite project | **High** | Non-goals in §2.2 are binding; the launch bar is "replaces Notion," not "beats Cook Well" |
| R8 | Notion image URLs expire before extraction completes | Low | Download bytes in the same run as metadata (§9.1) |
| R9 | Project displaces the career pipeline that is the stated #1 priority | **High** | Time-box each phase; see §12 |
| R10 | App used in a Safari tab instead of installed → iOS wipes the offline cache after 7 days → list is empty at the store | **High** | Install is a functional requirement; onboarding enforces it; app detects browser-tab mode and warns persistently |
| R11 | Cached images exceed Safari's ~50 MB cap and eviction begins | Medium | Thumbnails only for offline (≤40 KB); full images on demand; monitor cache size at runtime |
| R12 | Substitution data is thin at launch, so the "can substitute" hint is usually empty | Low | Seed during §9.2 generation; every logged skip-as-substitution strengthens it over time |
| R13 | Component yields are guessed rather than measured, so auto-depletion drifts | Medium | Confirm-at-first-use prompt, same pattern as `recipe_verified` |

---

## 12. The risk that isn't technical

Career Engine has been the stated #1 priority since 2026-07-20. This app is a multi-week full-stack build. Both things can be true: it is a legitimately useful tool *and* a very comfortable place to hide from harder work.

Three ways to keep it honest:

1. **Time-box.** Each phase in §10 gets a fixed budget. Blowing a budget triggers a scope cut, not an extension.
2. **Make it count twice.** A shipped, working full-stack app with a real user who isn't you is a portfolio artifact. Build it so it can be shown — clean repo, README, a short case study on the data migration. That converts the time from a detour into an asset.
3. **Launch bar is "replaces Notion."** Not "beats Cook Well." The moment Notion is retired, the project moves to maintenance and the calendar goes back to the pipeline.

---

## 13. Decisions log

| # | Decision | Made by | Note |
|---|---|---|---|
| D-1 | AI-generate the 140 missing recipes; evaluate live at first cook | Sebastian | Quantities are the deliverable |
| D-2 | Carry over: 5-store routing, components-as-pantry, dietary hard rules, provenance + equipment tags | Sebastian | All four confirmed |
| D-3 | Port the full pantry logic — Stock Status, Sourcing Type, On Hand, Manual Override | Sebastian | Ported **with automation** (§6.6); reversible |
| D-4 | Cloudflare free tier | Sebastian | Explicitly to avoid Supabase's 7-day pause |
| D-5 | ~~Day assignment + pool view with day chips~~ **SUPERSEDED by D-33** (2026-08-18) | Sebastian | Synthesis of both models; the pool stays visible. Day assignment was removed from the app entirely in the Blend redesign |
| D-6 | Real photos only; free stock where genuinely matching; placeholders otherwise; phone camera can set hero | Sebastian | AI covers retained but queued for replacement |
| D-7 | Green-field build, borrowing a proven scraper library | Claude, unopposed | Own the model, rent the treadmill |
| D-8 | Unify Meals and Components into one `recipes` table | Claude | Kills duplicate-taxonomy maintenance |
| D-9 | Cook time as integer minutes | Claude | Unlocks real effort filtering |
| D-10 | App resolves meal → component → ingredient automatically | Claude | The capability Notion structurally lacked |
| D-11 | One-month parallel run before retiring Notion | Claude | No vendor to call if it breaks |

| D-12 | Grocery lines attribute to **planned recipes only**, with substitution hints | Sebastian | The core Notion failure being fixed (§6.5.1) |
| D-13 | Bought and skipped are distinct actions with distinct pantry effects | Claude | Notion's single `On Hand` box conflated them |
| D-14 | Offline shopping is a **P0 hard requirement**; home-screen install is mandatory | Sebastian | Verified against Apple's 7-day storage cap (§8.4) |
| D-15 | Components carry yields (`amount`, `unit`, `portions`) | Sebastian | Drives scaling, auto-depletion, grocery accuracy |
| D-16 | Breakfasts and lunches are planned alongside dinners (~~and assigned~~ — see D-33) | Sebastian | Four slots, five since D-31 added snack; makes the pork rule enforceable |
| D-17 | One shared household passcode, no per-user accounts | Sebastian | ~~Lightweight attribution via a "who's shopping?" tap~~ — **the tap was removed 2026-08-19** at Sebastian's direction; `resolved_by` survives unwritten. The passcode half of this decision stands |
| D-18 | Store-visit / routing-pattern tracking deferred to P2 | Sebastian | Late-stage, not core |

| D-19 | Breakfasts auto-fill from a standing rotation — **not** asked about weekly — plus one low-effort "never cooked this" suggestion per week | Sebastian + Claude | Sebastian confirmed the rotation; the nudge is Claude's addition to stop it calcifying (§6.4.1) |
| D-20 | Interactive recipe timeline (Forkestrate-style "roadmap") added as a late-stage P2 feature | Sebastian | UI is late; **its data is captured in §9.2 up front** (§6.12b) |
| D-21 | Step-level `duration_minutes`, `is_passive`, `depends_on_steps[]`, `station` are generated in the §9.2 pass | Claude | Prevents regenerating all 140 recipes when the timeline is built |

| D-22 | One Worker serves the built SPA (via an `ASSETS` binding) *and* the API from a single origin, not §8.1's literal separate Pages project | Claude, confirmed by Sebastian | Same-origin is what lets the passcode be a first-party cookie and `<img>` carry auth; Phase 0's Pages project is left in place, unused |
| D-23 | Session auth is an HMAC-over-a-fixed-claim cookie keyed by `APP_PASSCODE`, no session table | Claude | Rotating the passcode invalidates every existing session for free |
| D-24 | §9.2 AI enrichment deferred past Phase 1; the read-only library ships against the §9.3 transform alone, with an honest "no recipe written yet" state for the ~173 still-blank recipes | Sebastian, after Claude flagged the tradeoff | An empty state is a permanent UI requirement either way (§7.1 principle 5); generating 140 recipes' worth of content would have consumed the whole phase for nothing browsable |
| D-25 | Visual direction: Restrained/Operate, brief-pinned to Cook Well (§7.4) rather than run through a full concept exploration — deep sage accent, ~~system font stack~~, light mode only | Sebastian | Confirmed in one round since the brief already named a reference; see `DESIGN.md`. **The font decision was superseded by the Blend redesign (2026-08-18)**, which self-hosts Author (content) and Figtree (interface) from `public/fonts/` — four woff2, ~76KB, precached so a cold offline launch is correct |
| D-26 | §8.4's airplane-mode test stays a required regression (queue/cache machinery is proven and stays as-is), but weak-network performance — not further zero-connectivity hardening — is the priority for new offline-adjacent work (§8.4a) | Sebastian | Notion, what this replaces, always required a connection; the household has usable signal at the store; the offline layer already exists and is cheap to keep as a safety net |
| D-27 | An ingredient merge (§6.9b) is a **hard delete behind a two-step confirm, with no undo** — knowingly overriding the "every destructive action is undoable" convention | Sebastian, asked directly during Phase 8 planning with the undo-ledger alternative costed | Same informed override already on record for `recipe.delete` (Phase 6). The alternative was a snapshot ledger + an unmerge op; he chose the smaller build. Do not "fix" it back to a soft delete without asking again |
| D-28 | The merge's own writes are **exempt from §8.4's last-write-wins guard**, unlike every other mutating statement in the codebase | Claude, found in review of Phase 8 | Its final `DELETE FROM ingredients` cannot be LWW-guarded, so guarding only the companion writes makes the merge *partial*: a merge queued offline and delivered after an ordinary store edit would skip the allergen union while still deleting the source — reopening the exact D6 hole that union exists to close. Arrival order is authoritative; the two-step confirm is the protection. See `ingredients/merge.ts` |

| D-29 | `cooking.sebastianmoronta.com` is the one canonical origin; the `workers.dev` hostname 301s navigations to it, and the manifest pins an absolute `id`/`start_url`/`scope` | Sebastian, asked directly during Session 9 planning | Both hostnames were serving the same Worker, and a manifest with no `id` makes iOS derive app identity from origin + `start_url` — which is what silently un-installed the PWA. The redirect deliberately spares `/api/*` so a write queue stranded in the old origin's IndexedDB can still flush. The home-screen icon must be deleted and re-added; an origin-anchored identity cannot be repaired in place |
| D-30 | Breakfast gets suggestion cards in the planner, under the standing rotation — a deliberate departure from §6.4.1's "breakfasts are not asked about" | Sebastian (asked for a Breakfast section), reasoning by Claude | §6.4.1's own stated worry was that a rotation nobody revisits calcifies, and one nudge a week was a thin answer. The rotation still auto-fills and still renders first; its recipes join the exclude list so a suggestion never repeats what the rotation already shows |
| D-31 | Snacks are modelled **twice**: `recipes.meal_type = 'Snack'` for things you make, and `ingredients.ingredient_type = 'Snack'` + `preferred_brand` for things you buy | Sebastian, offered the choice and picked both | The two have genuinely different behaviour — a snack recipe is planned into a slot, a bag of chips goes straight onto the grocery list. Collapsing them would have put "Takis Fuego" in Home's dinner pool. `preferred_brand` ships null on all 79 seeded rows: the household's real favourites are not knowable from outside it, and the app must never invent one |
| D-32 | Recipe photography comes from CC-licensed sources (Wikimedia Commons, Openverse) plus each recipe's own `source_url` og:image, behind a **human** quality gate | Sebastian, offered three options including AI fill | Upholds D-6's "real photos only". Realistic coverage is 84 of 147 (57%), and only 2 of the 147 had a `source_url` at all. Nothing auto-approves — §9.5's gate ("a generic bowl of pasta standing in for Cacio e Pepe is worse than an honest placeholder") is a judgement the app cannot make |

| # | Correction | Found by | Note |
|---|---|---|---|
| C-1 | **`PRAGMA foreign_keys = OFF` is a no-op on D1**, so migration 0002's rebuild pattern does not work on a populated table | Claude, Session 9, verified empirically | Set it and read it back in the same batch and it still reports 1 — SQLite ignores it inside a transaction, and D1 wraps every migration in one. `legacy_alter_table` reads back as 1 but is likewise not honored; `writable_schema` is blocked with `SQLITE_AUTH`. Altering a CHECK constraint on a referenced table means rebuilding every referencing table too, in an order that never drops a table anything still points at. See migration 0009's header |
| C-2 | **Static assets are served without invoking the Worker**, so any logic in `fetch` that must run for a document needs `assets.run_worker_first` | Claude, Session 9, caught only by post-deploy verification | Cloudflare's asset layer answers a request matching an asset before the Worker runs, and `not_found_handling: "single-page-application"` makes every client route a match. D-29's canonical redirect was therefore dead code in production while its unit tests passed — they test the function, and the function was correct. Fixed with a rule list rather than `true`, so hashed assets stay off the Worker path (§8.4a). **Anything that must run for every page load belongs behind that rule list, and can only be confirmed against a deployed origin.** |
| D-33 | **Day assignment is removed from the app.** No week grid, no day chips, no "Tonight" callout, no drag-and-drop. The pool is the whole model | Sebastian, directly, during the Blend redesign (2026-08-18) | Supersedes D-5 and the "and assigned" half of D-16, and retires §6.7 F7 as written. `assigned_date`, `plan.move_entry` and `grocery_item_sources.assigned_date` all survive server-side, unwritten, rather than being migrated away — cheaper to leave than to remove, and they carry undo fidelity for entries created before the change |
| D-34 | **The pool has no time boundary.** It ends when someone taps "Start a fresh pool", never on a clock | Claude proposed, Sebastian accepted, Session 10 (2026-09-14) | Forced by real data loss: the plan was keyed to the ISO week containing the moment it was made, and a plan built on a Sunday became unreachable at the next UTC midnight, taking a 205-item grocery list and its 24 check-offs with it. Moving the boundary would only relocate the failure onto whoever plans the day before it. `grocery/date.ts` and its test were **deleted**, not amended — the test had asserted the fatal behaviour as correct, which is why 1245 passing tests never saw it |
| D-35 | **A pantry-covered grocery line is shown, not deleted.** §6.5 step 3 partitions rather than filters | Claude proposed, Sebastian chose it from three options, Session 11 (2026-09-14) | Forced by a real missed shop: four ingredients of a planned component never reached the list because `pantry_state` said they were in stock, and nothing distinguished "we have it" from "the app lost it". 165 rows carry an `in_stock` flag inherited unaudited from the Notion import. Covered lines now land on the list flagged `pantry_covered` (migration 0011) in a collapsed section with a one-tap "Actually, I'm out". Deliberately asymmetric with `never_purchase`, which still drops silently — that is an explicit standing decision, not an inference off a stale flag |
| C-3 | **A Cloudflare D1 `7403` is transient — retry before diagnosing** | Claude + Sebastian, Session 9, hit three times in one evening | "The given account is not valid or is not authorized to access this service" appeared on the remote migration, the snack load and an image-pipeline query, and every one succeeded on retry with nothing changed. Ruled out as an account problem: same OAuth identity, `d1 (write)` scope present, no `CLOUDFLARE_*` env vars in either shell, and `d1 migrations list --remote` (the same code path `apply` uses) working from one machine while `apply` failed on another. Retrying is safe because every write path here is atomic or idempotent — the migration is one transaction that rolls back whole, and the snack loader skips what exists |
| D-36 | **Nutrition is informational recipe data only.** Macro rollups and personal tracking are non-goals for this expansion; pool rollups and dinner averages on Plan/Home are skipped per Sebastian's direction. Sebastian's explicit intention is recorded to revisit personal macro target tracking, intake logging, and personal goals post-expansion | Sebastian, decided during E0 promotion (2026-10-28) | Lifts §2.2 non-goal. Macros live on Recipe Detail (per-serving + Gaps sheet) and Cook Mode (scaled whole-dish in drawer). Never shown on Grocery, Pantry, Pick, or planning cards |
| D-37 | **Servings scaler lives strictly in Measurements drawer, never rewriting step prose.** Accessible in Cook Mode and on Recipe Detail ("Amounts" button), keeping the on-page ingredient chips amount-free | Sebastian, decided during E0 promotion (2026-10-28) | Reverses 2026-08-20 retirement safely. Cook Mode handle shows active scale; prose-mismatch banner alerts cook when scale ≠ 1×. Recipe Detail ingredient list stays amount-free per Blend redesign |
| D-38 | **Grocery rows adopt single-line Mise format with right-aligned quantity pill.** Meal attribution condenses to trailing dots (tap body opens `WhyPanel`); same-name cluster exception (`hideName`, `qty · meal`) is preserved | Sebastian, approved during E0 promotion (2026-10-28) | Supersedes 2026-08-19 meal-on-row rule to maximize scan density while keeping meal attribution accessible and preventing cluster confusion |
| D-39 | **`ingredient_unit_weights` are used strictly for nutrition math.** Never convert mass ↔ volume for displayed quantities, scaler, or grocery aggregation | Claude proposed, confirmed at E0 (2026-10-28) | Preserves the non-negotiable dimension-crossing invariant (§5.3) while unlocking per-piece / per-cup USDA macro calculations |
| D-40 | **Multi-part recipes are authored via plain-text header lines in step editor.** Parsed by `parseSteps` (`Sauce:`, `## Pasta & bake`); first step of each part resets dependencies to `[]`. No timeline UI controls in step editor | Claude proposed, confirmed at E0 (2026-10-28) | Zero false positives across all 325 existing steps in D1. Preserves "steps are edited as plain text only" invariant |
| D-41 | **Screen Wake Lock API requires iOS ≥ 18.4 in standalone PWA mode.** Both household iPhones confirmed running iOS ≥ 18.4 | Sebastian, verified at E0 (2026-10-28) | WebKit fixed long-standing standalone PWA wake lock bug in iOS 18.4. `useWakeLock` hook provides silent fallback if unsupported or denied |
| D-42 | **Cook sessions are device-local in `localStorage['cook-session:v1:<slug>']` (12h TTL).** The IndexedDB shopping database schema is untouched (`DB_VERSION = 1`) | Claude proposed, confirmed at E0 (2026-10-28) | Prevents cache migration risks for the P0 shopping loop while ensuring clock-accurate timer recovery and resume on the cooking device |
| D-43 | **One ingredient = one grocery row (`quantities_json`, compact `+` suffix, bare-count unification).** `grocery_items` gains additive `quantities_json` and leaf `grocery_item_sources` drops single-unit per-recipe uniqueness (`0015`); `null`/`each`/`piece`/`whole` merge into bare count while mass ↔ volume stay separate (`D-39`), mixed/unspecified amounts condense into the single Mise pill (`1+`, `5 cloves + 1 tbsp`) with full per-recipe breakdown in `WhyPanel` | Sebastian, approved 2026-12-14 | Eliminates multi-row splits for mixed-precision and mixed-unit ingredients (needed + pantry-covered) without converting dimensions or rebuilding parent D1 tables (`C-1`) |
| D-44 | **Canonical `ingredients` DB identity & `ingredient_text_rules` enforcement.** Shared `shared/ingredients.ts` powers both Worker and client singularization/canonicalization; additive `canonical_key` + `LOWER(TRIM(name))` unique indexes (`0016`) enforce 1 canonical master row per ingredient across all write paths, search (`>=2` chars across name + aliases), and `link`/`split` text rules wired into import/rebuild/cleanup | Sebastian, approved 2026-12-14 | Prevents case-variant, plural-variant, and unlinked duplicate drift at DB and authoring entrypoints before any remote backfill (`C-1` additive) |
| D-45 | **Curated static culinary synonym lexicon & bounded fuzzy duplicate detector.** Zero-dependency `shared/culinary-synonyms.ts` + `shared/ingredient-fuzzy.ts` power import matching, search (`>=2` chars), authoring warnings, and `/cleanup` duplicate detection (`synonym` + bounded Damerau-Levenshtein `typo`), with zero external D1 ingredient bloat, strict negative precision guards, and full `ingredient_duplicate_dismissals` filtering | Sebastian, approved 2026-12-14 | Keeps the household's `ingredients` catalog lean and personal while catching US/UK/regional synonyms and spelling variants with high precision |

**Still open:**

- Default servings is 2 for meals. Do breakfasts and lunches need a different default, given lunches are often solo?
- How many of the 25 breakfast recipes are actually low-effort? Unmeasured — gates whether the §6.4.1 nudge runs weekly or monthly.
- **No ingredient named after peanuts exists anywhere in the 389-row ingredients master** (found during Phase 1's transform). D6's "no peanuts, ever" rule has nothing to structurally attach to yet — needs a real ingredient added in Notion, then a `household_rules` row, before Phase 3's guided-pick recommender can enforce it.
- `contains_allergens[]` vs `household_rules` — still unresolved from Phase 0 (§6.6's schema note); not blocking, since neither is enforced yet.
- **The equipment filter has no home on the rebuilt planner.** Session 9's six tiles are the six Sebastian named, and equipment was not among them, so `PickRequest.equipment` is no longer sent from that screen. It still works server-side as a scoring bonus. §3 calls the Blackstone out as changing what's cookable on a given night, so this is worth a decision rather than a default — a seventh tile, a home inside one of the six, or a deliberate retirement.
- **Recipe photography is at 123 of 253** after Session 9 applied 37 approved CC-licensed images. The 47 candidates Sebastian declined keep placeholders (the §9.5 gate working as intended); the **63 recipes with no candidate at all need a photograph, not a search** — the in-app camera is the real fix, per R2.
- **Pantry status went binary in Session 9** (Have / Out). `pantry_state.status` still accepts `'low'` and the UI folds it into "Out"; production had zero such rows at the time. If a genuine need for a third state returns, it needs a reason `grocery/generate.ts` would actually act on — today `isPantryExcluded` only asks whether something is `in_stock`.

---

## 14. Appendix — source references

**Notion databases (migration sources)**

| Database | Database ID | Data source |
|---|---|---|
| 🍱 Meals | `d048522f-bc25-43a6-b316-7bb757d9d924` | `collection://a857e5aa-bff7-4007-be3e-91f7ae5eb85f` |
| 🥩 Meal Components | `4e776d53-4265-82b1-96a4-0120f0e13060` | `collection://8fb76d53-4265-83fb-b884-070dc7a90732` |
| 🛒 Add to List | `3f2f52be-ecb3-4678-a95b-d355b2243609` | `collection://d7423ed0-c052-412c-9643-ecbb6f994d5e` |
| 🕰️ Meal Plan | `7eb4d481-ee06-4d5f-981a-37c7bf12c14a` | `collection://378416b4-d3c3-4e07-852f-70d618ae27ee` |

- 🍴 Cooking hub page: `5ef6daa6-0f77-492e-b1c2-07ddeb9e0a93`
- 📄 Meal Planning ritual surface: `36b76d53-4265-80f6-ba53-f07238113f20`

**Prior documents**

- `Cooking/Cooking-Context-DRAFT.md` — system review, 2026-07-03
- `Cooking/Phase4-Cooking-Finish-Proposal.md` — taxonomy split, executed 2026-07-06
- `Cooking/Cooking-Expansion-Phase2-3-Review.md` — 51 meals + 20 components + 38 ingredients, executed 2026-07-17
- `Cooking/Cooking-Taste-Profile-and-Completeness-Audit.md`
- `System Reviews/Notion-Top-Down-Optimization-Blueprint.md`

**Reference products**

- [Cook Well](https://www.cookwell.com/download) — visual and interaction north star (~$10/mo)
- [Forkestrate](https://www.forkestrate.com/) — "Recipe Roadmaps" reference for the F13 timeline (§6.12b). Free tier caps at 5 recipes; Plus is $4/mo
- [Mealie / Tandoor / KitchenOwl comparison](https://cooklang.org/blog/42-tandoor-vs-mealie-vs-kitchenowl/) — evaluated open-source alternatives
- [Schema.org Recipe](https://schema.org/Recipe) — the structured-data standard web import targets
- [Supabase free-tier pause behavior](https://www.jetadmin.io/blog/supabase-pricing-2026-guide-to-plans-limits-and-real-world-costs/) — the reason for D-4
- [Cloudflare free-tier limits](https://www.buildmvpfast.com/blog/cloudflare-workers-hono-d1-r2-free-fullstack-2026) — R2 10 GB storage + free egress; D1 5 GB, 5M row-reads/day; Workers 100K req/day. Verified 2026-08-06.

---

## 15. Verification note

Every count in §4 was queried directly against the live Notion data sources on 2026-08-06 and cross-checked for internal consistency (Meal Type buckets sum to 193; Origin buckets sum to 193; Cuisine buckets sum to 190 non-null + 3 null = 193; Store buckets sum to 389).

**Unverified / estimated, flagged deliberately:**

- Component `keeps_days` and `yield_*` values do not exist in Notion — AI-seeded in §9.2, confirmed at first use
- `substitutes[]` does not exist in Notion — AI-seeded, then learned from logged skips
- `prep_time_minutes` and `servings` do not exist in Notion; servings defaults to 2 pending review
- Apple's home-screen-PWA exemption from the 7-day storage cap is documented behavior, not a contractual guarantee. **The airplane-mode acceptance test in §8.4 is what actually proves it** — run it on the real devices before trusting it
- **Breakfast low-effort count is unmeasured.** 25 breakfast recipes exist, but the Notion query limit was reached before they could be broken down by cook time. Gates the §6.4.1 suggestion cadence — re-run this query before building that feature
- Cook Well pricing (~$10/mo) is from third-party reporting, not a checkout page
- Formula values (`Needed This Week`, `Planned This Week`, `Comp. Ingredients`) return as opaque references through the API and were inferred from their inputs, not read directly. Their exact logic should be re-read in the Notion UI before the grocery generator in §6.5 is implemented.
