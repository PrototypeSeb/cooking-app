# Phase 4 — Cooking Finish · Execution Proposal (2026-07-06)

> **STATUS: EXECUTED 2026-07-06.** Sebastian's calls: (a) Mexican handhelds → Sandwich/Wrap + add `Main` format; (b) whole-library backfill, no top-25; (c) Blackstone tags done by Sebastian himself. Full execution record in the Blueprint "Phase 4 — Execution & Shakedown Log." This doc is the pre-execution plan, kept for reference.
>
> Built from live data pulled 2026-07-06 (89 Meals, 11 Meal Components, 260 Add to List, 1 Meal Plan row).

## Snapshot verified against live data
- **Decision C (ghost Pantry Ingredients relation) — ALREADY DONE.** The relation is gone from both Meals and Meal Components (Phase 0 drop persisted). Nothing to do.
- **Grocery engine is on `Add to List`**, not the Meal Plan rollups. `Needed This Week` (formula) + `List` (rollup) key off each ingredient's `Meal` relation → the meal's `Add to Meal Plan` membership. So the Meal Plan's four ingredient rollups are display-only on the single plan row — consolidating them can't break the grocery list.

---

## 1. Rollup consolidation (Decision D) — low risk

Meal Plan currently carries **four** overlapping ingredient rollups:

| Rollup | Path | Verdict |
|---|---|---|
| **Grocery List** | this week's Meals → their Ingredients (values) | **KEEP** — the meal leg |
| **Component Ingredients** | this week's Components → their Ingredients (values) | **KEEP** — the component leg |
| Component Grocery Items | same as above but count-only | **DROP** — redundant count |
| Meal Comp. Ing. | Meals → `Comp. Ingredients` formula (2nd path to component ingredients) | **DROP** — experimental duplicate |

Net: 4 → 2 (one values-rollup per leg). I'll snapshot the Grocery-list view row count before and after to confirm zero change.

---

## 2. Meal Type taxonomy split (Decision B) — needs your calls

Today `Meal Type` conflates format + weight + cuisine across 16 options; 3 are dead (Bowl 0, Snack 0, Heavy Meal 0). Target = **format only**; cuisine moves to `Cuisine`; weight drops (or becomes a Tag).

**Clean bulk moves (no judgment needed — these stay put):** Breakfast (15), Sandwich/Wrap (15), Pasta/Noodle (11), Soup (6), Salad (4), Pizza (3), Side (6), Dessert (1). Unchanged.

**Options removed from Meal Type:** Mexican → Cuisine · Snack (dead) · Heavy Meal (dead) · Light Meal (weight) · Main Protein · Meat & Veg · Salad/Bowl.

### The judgment calls

**(a) Where do the 9 "Mexican" dishes go?** All are handhelds (tacos, burritos, quesadillas, taquitos, tostadas) + `Cuisine = Mexican`. Two options:
- **Fold into Sandwich/Wrap** (a burrito/taco is a wrap) — keeps the format list tight.
- **Add a dedicated `Taco/Handheld` format** — cleaner browse, one extra option.

**(b) The 11 plated protein dinners (Meat & Veg + Main Protein) have no format bucket in the agreed list.** I recommend **adding one `Main` format** (protein + sides plated dinner). Without it they'd be forced awkwardly into Bowl/Side.

**Proposed per-meal remap for the ambiguous categories** (assumes "Main" is added and tacos → Sandwich/Wrap; I'll adjust to your answers):

| Meal | Old Type | → New Type | Cuisine set |
|---|---|---|---|
| Ground Beef Burrito / Chipotle Chicken Tacos / Chicken Quesadillas / Birria Tacos / Steak Burrito / Ground Beef Tacos / Beef Quesadillas / Taquitos / Tostadas | Mexican | Sandwich/Wrap | Mexican |
| Beef & Rice Bowl / Chicken & Rice Bowl / Chicken, Sweet Potato, Zucchini Bowl | Meat & Veg | **Bowl** | — |
| Chicken Asparagus & Baked Potatoes / Salmon and Friends / Baked Chicken & Mashed Potatoes | Meat & Veg | **Main** | Other |
| Chicken Stir-Fry / Beef & Broccoli | Meat & Veg | **Main** | Chinese |
| Chicken, Rice and Beans | Meat & Veg | **Main** | Dominican |
| Gochujang Beef | Main Protein | **Main** | — |
| Sweet & Sour Chicken | Main Protein | **Main** | Chinese |
| Chicken Tenders & Fries / Oven Baked Wings / Sushi Rolls | Light Meal | **Main** | (Sushi → Japanese) |
| Hot dogs | Light Meal | Sandwich/Wrap | — |
| Grilled Cheese & Tomato Soup | Light Meal | Sandwich/Wrap | — |
| Tuna Salad | Light Meal | Salad | — |
| Gyoza | Light Meal | **Side** | Japanese |
| Cowboy Caviar | Salad/Bowl | Salad | — |

**Meal Components (share the taxonomy, 11 rows):** Side stays for Rice/Quinoa/Lentil, Pico de Gallo, Pickled Onions, Creamed Spinach, Morita-tillo Salsa, Foccacia (6). → **Main**: Gochujang Beef, Raul's Slow-Cooked Beef, Barbacoa, Beef Carnitas (Cuisine Mexican), Chicken Enchilada Mix (Cuisine Mexican) (5).

**Final Meal Type option set (proposed):** Breakfast · Sandwich/Wrap · Pasta/Noodle · Soup · Salad · Bowl · Pizza · **Main** · Side · Dessert. *(+ Taco/Handheld only if you pick (a)-dedicated.)*

**Execution:** add "Main" (+ Taco if chosen) → rewrite the ~28 Meals + 5 Components + Cuisine backfills → then drop the 7 dead/moved options. Sequenced so no row is ever left pointing at a deleted option.

---

## 3. Data pass on top meals (Decision A) — needs your input

There's **no usage data** to rank by (Last Planned is empty — the ritual hasn't run). So "top 25" can't be derived; it needs your eye. Proposed split:

**What I can do objectively across the library (not just 25):**
- **Cuisine backfill** where unambiguous — all 9 Mexican-format dishes → Mexican; stir-fry/beef&broccoli/sweet&sour → Chinese; sushi/gyoza/miso → Japanese; etc. (Palette is limited to Other/Japanese/Dominican/Chinese/American/Mexican — Italian/Mediterranean dishes get "Other" or stay blank, your call.)
- **Requires Component? = true** where a batch-prep component clearly feeds a meal (e.g. Birria Tacos ← Barbacoa/Beef Carnitas; Chicken Enchilada Soup ← Chicken Enchilada Mix; Focaccia Pizza ← Foccacia). I'll propose the matches for your yes/no.
- **Last Planned baseline** — set a nominal baseline date on the chosen set so Quick-Pick's staleness sort has something to work with.

**What needs your knowledge (I'll propose candidates, you confirm):**
- **Blackstone tag** — which meals you cook on the flat-top (candidates: Smashburger, Hot dogs, Egg Fried Rice, Yaki Udon, Pancakes, Steak & Cheese Subs, Birria Tacos…). The tag is currently on 0 meals.
- **The ~25 "meals that matter"** to prioritize — either you hand me a list, or I flag ~25 obvious everyday staples for you to trim.

**Not in scope (your call, per the review):** the full pantry re-audit (Stock Status — 186/256 stale) — you run that live this week.

---

## 4. Weekly-review seam + first ritual run
- Confirm the §4.8 seam: Weekly Review's meal-planning step links into the Meal Planning page (Phase-2 already wired the "Restock — ride the grocery trip" view there).
- Simulated ritual run per the shakedown gate: freezer check → pick dinners → batch prep → pantry review → confirm the grocery list still generates cleanly grouped by store.

---

## 5. Order of operations
1. Rollup consolidation (§1) + before/after grocery-view check.
2. Taxonomy split (§2) — after your answers on (a) and (b).
3. Data pass (§3) — objective backfills + your Blackstone/top-25 confirmations.
4. Seam check + simulated ritual (§4).
5. Shakedown, write Phase 4 log into the Blueprint, update memory.
