# Prompt for Claude Fable — Cooking System Taste Analysis + Full Expansion (v2)

Paste everything below into a new chat with Fable (with your Notion connector enabled).

---

I want you to do a multi-phase project on my Notion cooking system, using the Notion connector directly — don't ask me to paste data, go fetch it yourself.

## Background you should know before starting

This system went through a full review + rebuild earlier in 2026. The taxonomy is already clean, the schema is already sound — this project is about *filling it out*, not restructuring it. Specifically:

- **Meal Type was already split into a clean, format-only taxonomy** (10 options: Breakfast, Sandwich/Wrap, Pasta/Noodle, Soup, Salad, Bowl, Pizza, Main, Side, Dessert). Don't propose changes to this list.
- **Cuisine was already expanded from 6 to 34 options** to support real variety (includes Thai, Indian, Vietnamese, Korean, Greek, French, Middle Eastern, Caribbean, and more). Don't invent new cuisine values — use only what's live on the property.
- **A taste-profile audit already exists** (run 2026-07-06) and found: cuisine center of gravity is American/Mexican/Italian (~70% of the library); protein backbone is chicken + eggs + beef; flavor signature is fresh-acidic (cilantro/lime), cheese-forward, and umami-funk-curious (gochujang, miso already in rotation); format skews hard to fast (80/89 meals under 60 min) and handheld (Sandwich/Wrap is the #1 type). Identified whitespace: **seafood** (biggest protein gap), **Thai / Indian / Vietnamese / Greek-Mediterranean / Korean beyond gochujang beef**, **vegetable range** (cruciferous, mushrooms, eggplant, heartier greens), and **1–2 "project" meals** (weekend braises/roasts) to balance the all-fast rotation. **Treat this as a starting hypothesis, not gospel** — re-verify the cuisine/protein/format distribution against live data yourself in Phase 1, since it may have shifted since the audit, then produce your own analysis.
- **A known, unfixed bug exists**: Meal Component ingredients (e.g. pico de gallo) don't flow into the grocery list. This is exactly what Phase 4 (renumbered Phase 5 below) tackles — see that section for the specifics I already know.
- **An ingredient-correction pass across Meals was left about half-finished.** Resume and complete it in Phase 0, before generating anything new — see below.

**My system:**
- `🍱 Meals` database (`d048522f-bc25-43a6-b316-7bb757d9d924`) — one row per meal. Key properties: `Meal Type` (Breakfast, Sandwich/Wrap, Pasta/Noodle, Soup, Salad, Bowl, Pizza, Main, Side, Dessert), `Cuisine` (34 options — American, Italian, Mexican, Indian, Japanese, Thai, etc.), `Tags` (Healthy, Treat, Protein, Fast, Heavy, Weekend, Uses Leftovers, Gluten Free, Blackstone, Recently Added), `Cook Time` (Under 30 / 30-60 / 60-120 / 120+ Min), `Ingredients` (relation to the ingredients db), `🥩 Meal Components` (relation to the meal components db), `Requires Component?` (checkbox), `Recipe Link`, `Last Planned` (date).
- `🛒 Add to List` database (`3f2f52be-ecb3-4678-a95b-d355b2243609`) — the ingredients db. Key properties: `Ingredient Type` (Protein, Vegetable, Fruit, Starch/Grain, Legume, Dairy/Cheese, Egg, Bread/Baked Good, Condiment/Sauce, Beverage, Prepared/Frozen Food, Spices/Seasoning, Fat/Oil, Sweeteners/Leaveners), `Grocery Location` (Canned, Middle Aisles, Frozen, Dairy, Asian Grocery Middle Aisles, Meat, Produce, Latin, Deli, Bread, Optional), `Cooking Role(s)` (Salt Fat Acid - Essential, Dried Flavorings, Baking, Frying, Sauce Creation, Wet Flavoring, Meal Component), `How often I use these` (Daily/Weekly/Biweekly/Monthly/Couple times a year), `Store`, `Stock Status`, `Meal` (relation back to Meals).
- `🥩 Meal Components` database (`4e776d53-4265-82b1-96a4-0120f0e13060`) — bulk-prepped, freezer-portioned items (e.g. a 2lb batch of barbacoa, a big batch of homemade gyoza) that get pulled into multiple meals. Key properties: `Meal Type`, `Cook Time`, `Tags`, `Ingredients` (relation to `Add to List`), `In Stock` (checkbox), `Recipe Link`, `🍱 Meals` (relation back to Meals that use it). **This database is currently "woefully incomplete"** relative to how much batch-prep potential the meal library has — only 11 rows exist today, and only 2 meals are actually linked to a component despite several obvious matches sitting unlinked (see Phase 5).
- `🕰️ Meal Plan` database (`7eb4d481-ee06-4d5f-981a-37c7bf12c14a`) — one row per planned meal occasion (currently a single "This Week" row — no per-day assignment, dinners are a pool). Relations: `Meals`, `🥩 Meal Components` (a *separate, currently manual* relation), plus rollups `Grocery List` (meal leg) and `Component Ingredients` (component leg). **Important:** these Meal Plan rollups are *display-only* — the actual grocery-list engine lives on `Add to List`'s `Needed This Week` formula, which is keyed off each ingredient's own `Meal` relation → the meal's `Add to Meal Plan` membership. Keep this straight in Phase 5 so you fix the right layer.
- Grocery routing: five stores with deliberate lanes — **Aldi** (cost savings), **Sam's Club** (bulk), **Food Lion** (quality overflow / catch-all — the de-facto default when unsure), **GMart** (Asian ingredients, ~40 min away → `Grocery Location = Asian Grocery Middle Aisles`), **Compare Foods** (Latin ingredients & produce → `Grocery Location = Latin`). When you draft new ingredients for new cuisines, route them sensibly — e.g. a Thai curry paste or fish sauce → GMart/Asian Grocery Middle Aisles, not Food Lion.

## Phase 0 — Schema Setup + Finish What Was Left Half-Done

1. Add a new `select` property called `Origin` to the `🍱 Meals` database with exactly two options: `Original` and `Generated`.
2. Backfill every existing row in `🍱 Meals` with `Origin = Original`, since I wrote all of them myself.
3. Add the same `Origin` property (`Original` / `Generated`) to `🥩 Meal Components`, and backfill all 11 existing rows with `Original`. You're about to roughly double this database in Phase 3 — track provenance there too.
4. Every new row you create in this project (Meals or Meal Components) must be tagged `Origin = Generated`.
5. **Resume and finish the in-progress ingredient-correction pass across Meals** (it was left roughly half-complete). Fetch every Meals row's linked `Ingredients` in full and audit for: near-duplicate ingredient names that should be the same `Add to List` row (e.g. "Red Onion" vs "Red Onions"), ingredients linked to the wrong meal, and obviously miscategorized `Ingredient Type`/`Grocery Location` on the ingredient side. Fix what's unambiguous. Where a fix is a judgment call, don't guess — list it in your Phase 1 write-up for me to confirm.

## Phase 1 — Taste Profile Analysis

Fetch every row of the `Meals` and `Add to List` databases in full (not just the schema). Analyze and report back:

1. **Cuisine distribution** — which cuisines dominate, which are barely represented, and what that suggests about my actual taste vs. what I might *think* my taste is. Compare against the July 2026 audit's finding (American/Mexican/Italian ~70%) and flag anything that's shifted.
2. **Flavor/ingredient patterns** — look at `Ingredient Type` and `Cooking Role(s)` across meals to infer recurring flavor bases (e.g. reliance on specific proteins, fats, aromatics, spice families). Call out ruts if you see them.
3. **Format habits** — skew across `Meal Type`, `Cook Time`, and `Tags` (e.g. am I heavy on fast weeknight bowls and light on soups/braises?).
4. **Gaps** — cuisines, meal types, or techniques that are conspicuously absent given what's already there.

**Also fold in this input from me and Maizah** on what we specifically want to eat more of (we already had this conversation — use it to steer Phase 2, weighted alongside whatever whitespace you find yourself):

> [Sebastian: paste your and Maizah's takeaways here before sending this prompt to Fable — specific dishes, cuisines, proteins, or "more/less of X" notes]

Give me this as a concise written analysis before moving on — I want to sanity-check it.

## Phase 2 — Expand the Meals Database

Generate **~50 new meals**, split roughly **50/50**:
- **Half "adjacent"**: new recipes that clearly fit the taste profile from Phase 1 — same flavor territory, maybe a cuisine I already like but haven't explored deeply.
- **Half "expansion"**: cuisines, techniques, or ingredient combinations genuinely new to me, chosen deliberately to broaden my palate rather than just being random. Weight this toward the whitespace already identified — seafood, Thai/Indian/Vietnamese/Greek/Korean, vegetable range, and 1–2 project-style weekend meals — reconciled with whatever Maizah's input and your own Phase 1 analysis add or change.

For each meal, produce:
- All `Meals` properties, using **only the valid select/multi-select options listed above** — do not invent new option values. `Origin = Generated` on every one.
- A full ingredient list. For each ingredient, note whether it already exists in `Add to List` (match by name — check against the corrected list from Phase 0) or is new. For new ones, draft the full row: `Ingredient Type`, `Grocery Location`, `Cooking Role(s)`, `Store` (best guess, per the store-routing notes above), `Stock Status` = Out of Stock, `How often I use these` (best guess given how often it'd recur across my meals).
- Where a meal would naturally use one of the bulk-prepped items from Phase 3 (e.g. a taco meal using batched barbacoa), link it via `🥩 Meal Components` instead of listing those ingredients directly, **and set `Requires Component? = true`** — note this explicitly.
- If a meal is genuinely Blackstone-appropriate (flat-top griddle territory — smashburgers, stir-fries, hibachi-style, quesadillas, etc.), tag it `Blackstone`.
- Leave `Recipe Link` blank — these are your own compositions, not sourced from a specific recipe I found. Don't generate a cover image; just flag in your notes which new meals would most benefit from one so I can request it separately if I want.
- A one-line note on which side of the "adjacent vs. expansion" split it falls on and why.

## Phase 3 — Populate the Meal Components Database

Generate **at least 20 meal components** — bulk-batch, freezer-portion items in the spirit of the barbacoa/gyoza examples (proteins, sauces, doughs, stocks, fillings — anything worth a weekend prep session and multiple future meals). This database is currently thin relative to how much of the (now-expanded) meal library could lean on batch prep, so **aim deliberately at real gaps** — e.g. a Thai curry paste base, a Korean marinade, a Vietnamese nuoc cham, a stock — not just padding to a headcount. For each one, produce:
- All `Meal Components` properties (`Meal Type`, `Cook Time`, `Tags`, `Recipe Link`), using only valid option values. `Origin = Generated`.
- A full ingredient list, same new-vs-existing treatment as Phase 2.
- `In Stock` = unchecked (false) by default.
- A note on which new/existing Meals it could plug into — and actually link it via `🍱 Meals` where relevant (setting `Requires Component? = true` on the meal side too), including back to the Phase 2 meals that reference it.

## Phase 4 — Browse Views for the Expanded Library

Once Phases 2 and 3 are confirmed and written to Notion, the library will be nearly double its previous size. Propose (and build, if straightforward via the Notion connector) supporting views so it's still easy to browse:
- A **"Browse by Cuisine"** view (board or gallery, grouped by `Cuisine`) and a **"Browse by Cook Time"** view (grouped by `Cook Time`), most usefully placed alongside the existing Quick-Pick surface on the Meal Planning ritual page (block `36e76d53-4265-809a-8388-c545d2bf55eb`) rather than as a separate page — that page is the one I actually use week-to-week.
- If either view can't be created cleanly via the API (Notion's view DSL has known limitations — e.g. it can't always set certain filter types), tell me exactly what's blocked and what the one in-app step to finish it would be, rather than leaving it half-built silently.
- Don't restructure the ritual page itself — just add these as new views/blocks in a sensible spot.

## Phase 5 — Fix the Grocery List Logic

Right now, adding a meal to `🕰️ Meal Plan` only rolls that meal's own `Ingredients` into the `Grocery List` rollup. A meal's linked `🥩 Meal Components` are never automatically pulled in. Concretely, this is why: **the real grocery engine is `Add to List`'s `Needed This Week` formula, keyed off each ingredient's own `Meal` relation → the meal's `Add to Meal Plan` membership — it only traces ingredient→meal, never ingredient→component→meal-plan.** The Meal Plan page's rollups (`Grocery List`, `Component Ingredients`) are display-only and don't feed this formula. Confirm this against the live schemas yourself (don't just take my word for it — things may have shifted), but start your analysis there instead of re-deriving the whole chain from scratch.

Before the systemic fix, **link the two already-known unlinked matches** as concrete repro cases: **Focaccia Pizza ↔ Foccacia** (the component), and **Chicken Enchilada Soup ↔ Chicken Enchilada Mix** (the component). Then do a light pass across the rest of the (now-larger) library for any other meal/component pairs that clearly should be linked via `🥩 Meal Components` but aren't — link what's unambiguous, flag anything uncertain.

I want: when a meal is added to a Meal Plan row, the ingredients for that meal **and** the ingredients for any Meal Components it uses should show up on the grocery list — **unless** that specific Meal Component is currently marked `In Stock`.

Propose a concrete fix — this may mean a formula property, a restructured rollup, an automation, or a database relation change. Explain the tradeoffs of your proposed approach, then implement it, and test it against one real Meal Plan entry (including at least one of the two now-linked component matches above) before declaring it done.

---

**Not in scope for this project** (flagging so you don't drift into them): the voice-to-execution quick-capture pipeline, the nutrition layer, a dedicated in-store shopping-list page, and the pantry Stock Status re-audit. All are known, separately-tracked follow-ups — leave them alone here.

**Sequencing:** Do Phase 0 first (schema + finish the ingredient-correction pass). Do Phase 1 and show me the analysis before generating anything — this is also where I'll have pasted in Maizah's input above. For Phases 2 and 3, give me everything as a review table/doc first — don't write to Notion until I confirm. Once I confirm, use `notion-create-pages` to create everything and wire up the relations. Do Phase 4 (browse views) once 2 and 3 are live. Do Phase 5 (grocery fix) last, after the new components exist, so you can test it against real data that actually includes the new library.

Ask me anything you need before starting.
