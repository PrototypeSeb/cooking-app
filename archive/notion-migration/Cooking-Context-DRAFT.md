# Cooking — System Context Document (DRAFT v0.2)

> **Status:** Near-final for the Cooking subsystem — ready to move to project memory on Sebastian's sign-off. Purpose: give any future chat an accurate, self-contained understanding of the current Notion **Cooking / meal-planning** system, in the same format as the Tasking doc, so we can make changes efficiently. This is the second system reviewed (after Tasking) on the way to a full cross-system, top-down optimization.
>
> **Snapshot date:** 2026-07-03. Counts and statuses are point-in-time and will drift.
>
> **Important prior context:** In a previous chat ("session 1"), we ran a full workflow interview + audit and executed a **Layer 1 schema/page rebuild** of this system. That work is *already live* and is reflected below as the current state — this review verifies what persisted and surfaces what's still outstanding. Session 1 paused before **Step 4 (quick-capture pipeline)**, a **data-quality pass** on the most-used meals, and a later **nutrition layer**. This document is the review deliverable; it does not itself change anything (read-only pass).
>
> **Changes in v0.2:** recorded Sebastian's answers to the open questions — ghost "Pantry Ingredients" DB confirmed **merged into Add to List** (deletion approved, no migration needed); **Meal Type → format-only + a kept, to-be-backfilled Cuisine property**; Stock Status skew confirmed a **stale audit** (re-audit deferred, rebuild prioritized); **quick capture = a voice-to-execution pipeline** like Tasking's (large later project); ~106 unlinked ingredients **left as-is** for now. Open-questions list resolved.

---

## 1. Who this system is for

- **Primary user / owner-operator:** Sebastian. Builder and maintainer. An intuitive, concept-driven home cook who enjoys the *act* of cooking (improvises, doesn't measure) but finds the **planning and grocery-list generation** the frustrating part — which is exactly what this system exists to remove friction from.
- **Maizah:** Sebastian's wife. Unlike in Tasking (where she's a barely-present light user), she is an **active participant in meal planning** — she has food preferences and likes to weigh in on what gets cooked. She still finds Notion unintuitive and prefers simple interfaces, so her involvement is **conversational, not hands-on-in-Notion**: the Saturday ritual has an explicit "wife review" step where Sebastian drives the app and they decide together.
- **Household context:** cooking is for the two of them, largely from home. **3–5 dinners cooked per week**, lunches handled informally, plus occasional Sunday **batch prep**. A **Blackstone flat-top grill** was recently added to the rotation.

**Usage rhythm (specific to Cooking).** This system has a genuine **weekly cadence with a real anchor event**: a **Saturday planning ritual** at the desktop that resets last week, picks the week's dinners, plans batch prep, reviews with Maizah, audits the pantry, and works out which of the five stores to hit. Mid-week interaction is light. This is a more mature, better-defined ritual than anything in Tasking — the Cooking system is arguably the **template case** for what a good weekly-review surface looks like.

**Grocery routing is a defining constraint.** Shopping is spread across **five stores with deliberate lanes**: Aldi (cost savings), Sam's Club (bulk), Food Lion (quality overflow / catch-all), GMart (Asian ingredients, ~40 min away), Compare Foods (Latin ingredients & produce). The system's grocery output is grouped by store so a shopping trip can target the right lanes.

**Mobile ease-of-use still governs.** As with everything in the workspace, the phone is the judge. That said, Cooking is more **desktop-anchored** than Tasking by nature — the Saturday ritual is a sit-down session — so the mobile burden here is lighter (mid-week "what are we eating / what's in the freezer" glances) than the planning burden.

---

## 2. Origin & template lineage

Unlike Tasking (a Thomas Frank "Ultimate Tasks" template), the Cooking system reads as **largely homegrown** — assembled by Sebastian over time rather than dropped in from one named template. There's no `[UT]`-style suffix or template onboarding scaffolding. The consequence is different from Tasking: fewer fragile load-bearing template formulas, but **more organic cruft** — near-duplicate schemas between databases, overlapping select taxonomies, and at least one orphaned relation to a deleted database (see §5).

**Formulas that exist are homegrown and worth understanding, not template black-boxes:**
- `Needed This Week` (Add to List) — the grocery-trigger formula. It was **broken and fixed in session 1**: the original attempted a three-hop relation chain (ingredient → meal → meal-plan) inside one formula, which Notion cannot evaluate (nested relation traversal is unsupported). The fix flattened it to reference direct relation properties only.
- `Comp. Ingredients` (Meals) — surfaces the ingredients of a meal's linked components so they can flow into the grocery list.

**Decisions recorded (from session 1, still standing):**
- **Meal Plan stays a single "This Week" row** — no per-day assignments. Dinners are a *pool* chosen nightly by energy level, not a Mon/Tue/Wed schedule.
- **Option A for the grocery-chain gap** — components that a meal needs are **manually added to the Meal Plan** alongside the meal, rather than auto-pulled. This matches Sebastian's deliberate batch-prep mental model.
- **Keep both stock fields** — `On Hand` (a checkbox used *at the store*, tick to make an item disappear from the list) and `Stock Status` (a select used *during the pantry audit*, In/Out of Stock). They serve two different moments and were deliberately not merged.
- **Meal Components = batch-prep inventory**, tracked with a **binary `In Stock` checkbox** only (no portion counts).

---

## 3. Architecture

### 3.1 Entry point & page hierarchy

The **`🍴 Cooking` page** is the system hub. Homebase's launcher *links* to it, but it physically lives a couple of levels down under two untitled section pages (Homebase → [untitled] → [untitled] → Cooking) — a linked-vs-nested distinction that doesn't matter day-to-day but is worth knowing.

The Cooking page itself is light: a Thomas Keller epigraph, a button, the four core databases shown as links, the **Meal Planning** sub-page, and one inline **Meal Plan** widget. **The real workhorse surface is the `Meal Planning` sub-page**, which session 1 rebuilt from scratch into the Saturday-ritual sequence.

```
🏡 Homebase
 └─ 🍴 Cooking   ← system hub (light launcher page)
     ├─ 🍱 Meals              (89 meals — the recipe/dish library)
     ├─ 🥩 Meal Components    (11 batch-prep items)
     ├─ 🛒 Add to List        (260 ingredients / grocery items)
     ├─ 🕰️ Meal Plan (inline) (1 row: "This Week")
     └─ 📄 Meal Planning  ← THE RITUAL SURFACE (rebuilt session 1)
          ├─ 🗓️ Ritual header callout (the 7-step sequence)
          ├─ 🧊 Freezer snapshot   → Meal Components, filtered In Stock
          ├─ 🍽️ This week's plan   → Meal Plan (the single row)
          ├─ 🍱 Quick pick         → Meals gallery, browse & +add
          ├─ 🧂 Pantry review      → Add to List, By-Exception items
          └─ 🛒 Grocery list       → Add to List, auto-generated, grouped by store
```

The Meal Planning page's section order **is** the ritual: freezer check → pick dinners → add batch prep → wife review → pantry audit → store routing → done. This is the single best-designed workflow surface in the workspace so far and is a useful reference model for the Tasking weekly-review.

### 3.2 The core databases

**🍱 Meals** — the dish library (89 rows):

| Property | Type | Notes |
|---|---|---|
| Meals | title | dish name |
| Meal Type | select | 16 options — **overloaded taxonomy** (see §5); mixes format, weight, and cuisine |
| Cuisine | select | Other / Japanese / Dominican / Chinese / American / Mexican — **sparsely filled** (22/89) |
| Cook Time | select | 120+ / 60–120 / 30–60 / Under 30 Min — well-populated |
| Tags | multi-select | Healthy, Treat, Protein, Fast, Heavy, Weekend, Uses Leftovers, Gluten Free, **Blackstone**, **Recently Added** (last two added session 1) |
| Cover | file | dish photo; **appears AI-generated** (filenames reference an image-gen prototype). Drives the visual Quick-Pick browse |
| Ingredients | relation → Add to List | the grocery leg; 88/89 meals have ingredients linked |
| 🥩 Meal Components | relation → Meal Components | which batch-prep item a meal uses; only 2 meals linked |
| Recipe Link | text | external URL; **nearly empty (3/89)** |
| Last Planned | date | *added session 1* — meant to sort Quick-Pick so stale meals rise; **unpopulated (0/89)**, ritual hasn't run since |
| Requires Component? | checkbox | *added session 1* — **unpopulated (0/89)** |
| Recently Added | checkbox | *added session 1* — surfaces new meals in browse; **unpopulated (0/89)** |
| Add to Meal Plan | relation → Meal Plan | +button target |
| Comp. Ingredients | formula | pulls linked components' ingredients into the grocery flow |
| Pantry Ingredients | relation → **[DELETED DB]** | **orphaned** — points to a data source that 404s; 10 meals still hold values (see §5) |

**🥩 Meal Components** — batch-prep inventory (11 rows). Near-duplicate schema of Meals (same Meal Type, Tags, Cook Time, Ingredients, Recipe Link, plus the same orphaned Pantry Ingredients relation):

| Property | Type | Notes |
|---|---|---|
| Meals | title | component name (note: title field is confusingly named "Meals") |
| In Stock | checkbox | *added session 1* — the freezer-snapshot driver; **0/11 currently checked** |
| Ingredients | relation → Add to List | all 11 have ingredients linked |
| 🍱 Meals | relation → Meals | which meals use this component |
| Meals That Use This | rollup (count) | *added session 1* — count of linked meals |
| Meal Type / Tags / Cook Time / Recipe Link | — | duplicated from Meals |
| Add to Meal Plan | relation → Meal Plan | |
| Pantry Ingredients | relation → **[DELETED DB]** | same orphaned relation as Meals |

**🛒 Add to List** — ingredients / grocery master (260 rows). The most data-rich and best-maintained database:

| Property | Type | Notes |
|---|---|---|
| Name | title | ingredient/item |
| Store | select | GMart / Aldi / Sams Club / Food Lion / Compare Foods / Online — **all 260 assigned** |
| Grocery Location | multi-select | aisle grouping (Produce, Meat, Dairy, Frozen, Canned, Middle Aisles, Latin, Asian Middle Aisles, Deli, Bread, Optional) |
| Stock Status | select | In Stock / Out of Stock — the **pantry-audit** field (256 set; **186 currently Out of Stock**) |
| On Hand | checkbox | the **at-the-store** field; tick to drop from list (transient; 1 set now) |
| Sourcing Type | select | By Exception / Auto-Trigger — controls how an item reaches the list |
| Needed This Week | formula | *fixed session 1* — the grocery-trigger logic |
| Meal | relation → Meals | which meal(s) use it; 154/260 linked (~106 unlinked staples) |
| List | rollup | meal-linkage rollup feeding the grocery view |
| Manual Override | checkbox | force an item onto the list |
| Cooking Role(s) | multi-select | Salt-Fat-Acid Essential, Dried Flavorings, Baking, Meal Component, Frying, Sauce Creation, Wet Flavoring |
| How often I use these | multi-select | Daily / Weekly / Biweekly / Monthly / Couple times a year |
| How to store / Shelf Life / Other Notes / Premium option? | text | reference metadata |

**🕰️ Meal Plan** — the weekly pool (1 row, "This Week"):

| Property | Type | Notes |
|---|---|---|
| Name | title | currently just "Meal Plan" |
| Date | date | unused (consistent with no-day-assignment design) |
| Meals | relation → Meals | current dinner pool (6 meals now) |
| 🥩 Meal Components | relation → Meal Components | batch-prep for the week (5 now) |
| Grocery List | rollup | meals → ingredients (first grocery leg) |
| Component Grocery Items | rollup | *added session 1* — components → ingredients (second grocery leg) |
| Component Ingredients / Meal Comp. Ing. | rollups | **overlapping/experimental leftovers** from wiring the second leg (see §5) |

### 3.3 The grocery-generation engine

The core automation is: **Meal Plan (This Week) → rolls up the Ingredients of each planned meal *and* the ingredients of each planned component → the Grocery List view filters to what's `Needed This Week` and groups by `Store`.** The `On Hand` checkbox lets items vanish as you shop; `Stock Status` (set during the pantry audit) and `Sourcing Type` (By Exception vs. Auto-Trigger) govern what's considered "needed." Because Notion can't traverse the three-hop meal→component→ingredient chain in a single formula, the component leg is handled by **manually adding components to the plan** (the "Option A" decision) plus a second rollup, rather than fully automatically.

---

## 4. Current inventory (2026-07-03)

- **Meals: 89.** Type distribution: Sandwich/Wrap 15, Breakfast 15, Pasta/Noodle 11, Mexican 9, Meat & Veg 9, Light Meal 7, Soup 6, Side 6, Salad 4, Pizza 3, Main Protein 2, Salad/Bowl 1, Dessert 1. A real, everyday library (Western Omelet, Hot Dogs, Chicken Tenders & Fries, Rigatoni & Vodka, One-Pot Lasagna, Greek Salad…). Meal **bodies are blank** — a meal is a *set of properties + a photo + linked ingredients*, not a written recipe. That fits Sebastian's improvisational style and shapes what "quick capture" needs to produce.
- **Meal Components: 11.** Small, focused batch-prep set. All have ingredients; only 2 are linked back to the meals that use them.
- **Add to List: 260 ingredients.** By store: Food Lion 162 (the de-facto catch-all), GMart 50, Aldi 36, Sams Club 8, Compare Foods 3, Online 1.
- **Meal Plan: 1 row**, currently holding 6 meals + 5 components.

---

## 5. Landscape & data hygiene

**The good news:** this system is in **noticeably better shape than Tasking**. Ingredient linkage is strong (88/89 meals, 11/11 components, all with ingredients). Every ingredient has a store. Most meals have photos (79/89) and cook times. The ritual surface is genuinely well-built. Session 1's Layer 1 changes all **persisted correctly**.

**Outstanding issues, roughly in priority order:**

1. **Orphaned "Pantry Ingredients" relation → a merged-away database.** Both Meals and Meal Components carry a `Pantry Ingredients` relation pointing at `collection://58141c74…`, which now **404s**. **10 meals still hold live values** in it. **Confirmed:** this was the *predecessor* ingredient database, since **merged into Add to List** — so the data already lives in the current source of truth and **nothing needs migrating**. Deletion of the relation from both databases is **approved**; it's pure schema cleanup, to run when the tasking/rebuild work resumes (Sebastian is prioritizing the system reviews first). See §7.2-C.

2. **Meal Type taxonomy is overloaded and overlapping** — the session-1 "fix the taxonomy" item was **flagged but not executed**. The single `Meal Type` select is trying to express three different axes at once: *format* (Sandwich/Wrap, Pasta/Noodle, Soup, Salad, Bowl, Pizza), *weight* (Heavy Meal, Light Meal), and even *cuisine* (Mexican — which **also** exists as a Cuisine value). Overlaps: Salad / Bowl / Salad-Bowl; Meat & Veg / Main Protein / Heavy Meal. Several options are **unused** (Bowl, Snack, Heavy Meal = 0). This muddies the Quick-Pick browse and any future filtering.

3. **Session-1 fields exist but are unpopulated** — expected, because the ritual hasn't run on desktop since, but they do nothing until backfilled: `Last Planned` (0/89), `Recently Added` (0/89), `Requires Component?` (0/89), the `Blackstone` tag (0 meals — despite the Blackstone being in active rotation), and Meal Components `In Stock` (0/11). The **data-quality pass** session 1 deferred is what activates these; until then Quick-Pick can't sort by staleness and the freezer snapshot reads empty.

4. **Cuisine and Recipe Link are sparse** — Cuisine 22/89, Recipe Link 3/89. **Cuisine is a keeper** (Sebastian's decision): the low fill rate is just incomplete data entry paused for the system review, not a sign the property is unwanted. It should be **backfilled** as part of the data pass, and it becomes the proper home for the cuisine values currently mis-filed in Meal Type (see §7.2-B). Recipe Link staying near-empty is fine given meals are property-driven, not recipe-bodied.

5. **Redundant rollups on Meal Plan.** Wiring the second grocery leg left **four overlapping ingredient rollups** (Grocery List, Component Grocery Items, Component Ingredients, Meal Comp. Ing.). At least two look experimental. Consolidating to the minimum the Grocery List view actually reads would de-clutter.

6. **Stock Status skew: 186 of 256 marked Out of Stock (73%).** Either the pantry is genuinely depleted or — more likely — the audit state is **stale** from an earlier session. Because the grocery trigger keys off this, a stale audit inflates the list. The audit step in the ritual is meant to reconcile this weekly.

7. **~106 ingredients unlinked to any meal** (154/260 linked). Many are legitimately standalone staples (salt, oil), but 106 is enough that some may be genuinely orphaned; a light pass would tell.

8. **Near-duplicate Meals / Meal Components schemas.** They share almost every property. That's defensible (a component is a mini-meal) but it doubles maintenance for every taxonomy change — relevant when we clean up Meal Type.

---

## 6. Friction points (relative to goals + mobile mandate)

1. **The system is built but not yet "seasoned" with data.** The structure from session 1 is sound, but the fields that make the ritual *smart* (Last Planned sorting, In-Stock freezer snapshot, Blackstone/Recently-Added surfacing) are empty. Until the first full ritual + data pass runs, the experience doesn't yet deliver on the redesign's promise.
2. **Quick capture doesn't exist yet.** The single biggest lever Sebastian named — forward a YouTube/recipe link → an AI pipeline builds a complete, populated Meals entry — is **design-only** (session 1's Step 4, never started). No template is configured on the Meals DB to support it. This is the highest-value unbuilt piece.
3. **Taxonomy noise on the browse surface.** Because Meal Type conflates three axes and has dead options, the Quick-Pick gallery — the mobile-friendly "what do we cook" moment — is fuzzier to scan and filter than it should be.
4. **Grocery accuracy depends on a fresh audit.** The list is only as trustworthy as the last Stock Status pass; a stale audit (currently 73% OOS) undermines the one output that most reduces Sebastian's stated pain.
5. **Schema cruft** (ghost relation, redundant rollups) is invisible day-to-day but will complicate the cross-system integration and any automation we layer on.

---

## 7. Goals & structural critique

### 7.1 Stated goals for this system

1. **Frictionless weekly meal planning** — the Saturday ritual should be fast, visual, and decision-light (pick from a pool, don't over-schedule).
2. **Accurate, store-grouped grocery generation** — the plan should produce a trustworthy shopping list routed to the five store lanes.
3. **Quick capture** — forward a recipe/YouTube link → AI produces a complete Meals entry (name, type, cook time, ingredients linked, photo, flags), tagged Recently Added so it surfaces next planning session.
4. **Data completeness on the meals that matter** — get the most-cooked 20–30 meals fully populated first, backfill the rest over time (partly via capture).
5. **Later — a nutrition layer** (deferred; Layer 3).
6. **Feed the cross-system weekly review** — Cooking is the meal-planning step of the Tasking weekly review; the two systems are meant to meet at that seam.

### 7.2 Structural critique & candidate directions (opinionated — for discussion)

**A. Finish what session 1 started before adding anything new.** The structure is good; the value is trapped behind empty fields. Sequence: run one real ritual + a focused data pass on the top ~25 meals (backfill Last Planned baseline, apply Blackstone tags, set Requires Component? where true, reconcile Stock Status). This turns the rebuild from "scaffolding" into "working."

**B. Collapse the Meal Type overload into clean axes — DECIDED.** Split into: **Meal Type = format only** (Breakfast, Sandwich/Wrap, Pasta/Noodle, Soup, Salad, Bowl, Pizza, Side, Dessert), a **kept, separate Cuisine property** owning cuisine (move "Mexican" out of Meal Type into Cuisine, then backfill Cuisine across the library), and **Tags** carrying weight/attributes (Heavy, Light, Fast, Healthy…). Drop the unused Meal Type options (Bowl, Snack, Heavy Meal) and fold the overlaps (Main Protein / Meat & Veg / Heavy Meal; Salad / Salad-Bowl). This is the single cleanup that most sharpens the browse experience — and because Meals and Meal Components share the taxonomy, do both together.

**C. Remove the ghost Pantry Ingredients relation — APPROVED.** The predecessor DB was merged into Add to List, so the 10 referencing meals need no migration. Delete the dead relation from both Meals and Meal Components. Pure cleanup, low risk, de-clutters the schema before we build automation on it. Runs with the rest of the cleanup when the rebuild work resumes.

**D. Consolidate the Meal Plan rollups** to the minimum the Grocery List view consumes; retire the experimental duplicates.

**E. Quick capture = a voice-to-execution pipeline, like Tasking — CONFIRMED (large later project).** Sebastian wants the same paradigm as the Tasking voice loop applied here: speak/forward → an AI pipeline executes a complete Notion entry. Design note for when we build it: since meals are property-driven with blank bodies, the pipeline's job is to output a *structured record*, not prose — extract name, meal type (format), cuisine, cook time, ingredient list (linked or flagged-for-linking), Blackstone-applicable, Requires-Component; generate/attach a cover; set Recently Added. Plausible form: an iOS Shortcut / share-sheet (recipe or YouTube link, or dictation) → an inbox → an AI step (likely the **Claude Notion connector**) that creates the Meals row. Expected to be large and complex; start create-only, mirror the Tasking philosophy (create first, refine later). Sequenced after cleanup + taxonomy + the first data pass.

**F. Treat this ritual as the reference design for the Tasking weekly review.** Cooking already has what Tasking lacks: a single top-to-bottom page whose section order *is* the workflow. When we build the Tasking weekly-review surface, copy this pattern — and wire this page in as the meal-planning step of that review (the documented cross-system seam).

### 7.3 Suggested sequencing

1. **Cleanup** (C ghost relation, D rollups) → 2. **Taxonomy fix** (B) → 3. **First real ritual + data-quality pass on top ~25 meals** (A) → 4. **Quick-capture pipeline** (E, create-first) → 5. later: **nutrition layer**, and **cross-system wiring** into the Tasking weekly review (F) during the top-down phase.

*(Reasonable to pull the quick-capture pipeline earlier for motivation, since it's the feature Sebastian's most excited about — but capture feeding an un-cleaned taxonomy just scales the mess, the same argument that applied in Tasking. Cleanup-then-capture is the safer order.)*

---

## 8. Decisions made & open questions

**Decided (session 1, verified still live):**
- **Meal Plan = single "This Week" row**, no day assignments.
- **Grocery chain = Option A** (manually add needed components to the plan).
- **Keep both `On Hand` (at-store) and `Stock Status` (pantry audit).**
- **Meal Components = binary `In Stock` only**, no portion counts.
- Layer 1 schema/page rebuild executed and persisted.

**Decided (this review):**
- **Ghost "Pantry Ingredients" relation → delete from both Meals and Meal Components.** That DB was merged into Add to List; no migration needed. Approved cleanup (§7.2-C).
- **Meal Type → format only; keep a separate Cuisine property and backfill it.** Move "Mexican" out of Meal Type into Cuisine; drop unused/overlapping Meal Type options (§7.2-B). Cuisine's low fill rate was just paused data entry, not a reason to cut it.
- **Stock Status skew = stale audit.** Sebastian will re-run the pantry audit sometime this week; the rebuild is the current priority, so treat the current list state as not-yet-reconciled.
- **Quick capture = a voice-to-execution pipeline**, same paradigm as the Tasking voice loop. Acknowledged as a large, complex later project (§7.2-E).
- **~106 unlinked ingredients → leave as-is for now.**

**Deferred (by Sebastian's plan):**
- **Cleanup + taxonomy fix** (ghost relation, redundant rollups, Meal Type/Cuisine split) — approved, executes when the rebuild work resumes.
- **Step 4 quick-capture pipeline** — voice-to-execution, next major build target after cleanup.
- **Data-quality pass** on top 20–30 meals (backfill Last Planned baseline, Cuisine, Blackstone tags, Requires Component?; reconcile Stock Status).
- **Nutrition layer** (Layer 3).
- **Pantry re-audit** — this week, per Sebastian.
- Cross-system wiring into the Tasking weekly review → the top-down phase.

**Still open:** nothing meaningful for the Cooking subsystem — everything is decided above or intentionally deferred. Ready for project memory on sign-off.

---

## 9. Reference IDs (for future chats)

**Cooking core**
- 🍴 Cooking (hub page): `5ef6daa6-0f77-492e-b1c2-07ddeb9e0a93`
- 📄 Meal Planning (ritual surface): `36b76d53-4265-80f6-ba53-f07238113f20`
- 🍱 Meals: db `d048522f-bc25-43a6-b316-7bb757d9d924` · source `collection://a857e5aa-bff7-4007-be3e-91f7ae5eb85f`
- 🥩 Meal Components: db `4e776d53-4265-82b1-96a4-0120f0e13060` · source `collection://8fb76d53-4265-83fb-b884-070dc7a90732`
- 🛒 Add to List: db `3f2f52be-ecb3-4678-a95b-d355b2243609` · source `collection://d7423ed0-c052-412c-9643-ecbb6f994d5e`
- 🕰️ Meal Plan: db `7eb4d481-ee06-4d5f-981a-37c7bf12c14a` · source `collection://378416b4-d3c3-4e07-852f-70d618ae27ee`

**Meal Planning page — inline linked-view block IDs**
- Freezer snapshot: `6a7243ba-0f05-48a9-af9b-9bcbbf5cfaaaf`
- This week's plan: `58ac12cc-089c-44b5-acb4-96cb059be382`
- Quick pick (Meals browse): `36e76d53-4265-809a-8388-c545d2bf55eb`
- Pantry review: `36b76d53-4265-80a6-8811-dee302130fb2`
- Grocery list: `6be5c389-8694-477e-88bd-1264499e476b`

**Legacy / cleanup targets**
- Ghost "Pantry Ingredients" data source (404s; relation on Meals + Meal Components; 10 live references): `collection://58141c74-fe58-42f1-8428-7e4e2718edf3`

**Hub & people** (shared across systems)
- 🏡 Homebase: `b6a553c7-b9b1-44e8-9bdd-ce8348b1b1aa`
- Sebastian: `734968e2-3737-41e2-a154-4e125f21d3d2`
- Maizah: `2f55fc11-b8ef-4365-a25b-9973a35da5de`

> **Tooling note:** unlike the Tasking review, the Notion **SQL** query endpoint worked reliably this session (used for all counts/distributions above). View-mode queries remain the safe fallback if SQL starts rate-limiting. Formula values still return as opaque `formulaResult://…` references — inferred from inputs, not read directly. The ghost data source can't be fetched at all (404), so its former schema is unknown.
