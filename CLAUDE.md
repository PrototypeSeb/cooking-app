# Cooking App

Mobile-first PWA replacing a Notion meal-planning system for a two-person
household. Full spec: `docs/PRD.md` — read the relevant section before
building a feature. Do not re-derive decisions already logged there (§13).

## Current state (2026-09-10, Session 9 — NOT YET DEPLOYED)

Read the newest docs/PROGRESS.md entry ("Session 9 — three weeks of daily
use, ten workstreams"). Ten workstreams off one field report. **Branch
`session-9-10`; the code is committed but migration 0009 has NOT been
applied to remote D1 and nothing has been deployed** — both were refused by
the permission classifier. Finish that first (see "What's left", below).

- **`PRAGMA foreign_keys = OFF` IS A NO-OP ON D1.** Migration 0002 opens
  with it and its rebuild pattern therefore does not work on a populated
  table — it only ever succeeded because 0002 ran when `recipes` had no
  referencing rows. Verified: set the pragma and read it straight back in
  the same batch and it still reports 1, because SQLite ignores it inside a
  transaction and D1 wraps every migration in one. `legacy_alter_table`
  **reads back as 1 but is not honored either** (after a rename,
  `images.recipe_id` said `REFERENCES "recipes_old"(id)`), and
  `writable_schema` is blocked with `SQLITE_AUTH`. **Migration 0009 is the
  pattern that works**: rebuild the parent AND all nine referencing tables,
  in the one order that never drops a table anything still points at, with
  the column lists *generated from the live schema* rather than hand-typed.
  Copy 0009, not 0002.
- **Snacks are modelled twice, on purpose (D-31).** `recipes.meal_type =
  'Snack'` is a thing you make; `ingredients.ingredient_type = 'Snack'` +
  `preferred_brand` is a thing you buy. In the planner's "Snacks & Extras"
  they sit side by side with **different add actions** — a recipe fires
  `plan.add_entry`, a pantry snack fires `grocery.add_manual`. Never unify
  them: planning a bag of Takis into a slot puts it in Home's dinner pool.
  79 snack ingredients + 20 snack recipes are seeded in
  `data/snacks/snack-seed.json` via `npm run load:snacks` (idempotent).
  **`preferred_brand` is null on all 79 and must stay that way until
  Sebastian fills them in** — the app must never invent that Maizah likes
  barbecue.
- **`SLOT_MEAL_TYPES.snack = ['Snack', 'Dessert', 'Side']`** — which is
  also the first slot Side and Dessert can ever be proposed for. They were
  eligible for none, which was right when nothing could hold them.
- **Every ingredient-creating op MUST also write a `pantry_state` row.**
  `getPantry` inner-joins the two, so an ingredient without one is
  invisible on the Pantry screen forever. The two `INSERT INTO ingredients`
  sites in `import/create-recipe.ts` did not, which meant **every**
  ingredient ever born from `recipe.create` was invisible — fixed and
  regression-tested this session. Don't add a sixth op that forgets.
- **`component.set_stock` is deliberately NOT last-write-wins guarded**,
  matching `rotation.reorder` and the pre-existing writer. `component_stock`
  has no `updated_at`, and `made_at` is data rather than a write-ordering
  column and goes NULL on the out-of-stock transition, so a guard can't be
  expressed consistently in both directions. Reasoned out in its docblock.
- **A cleanup split COPIES amounts across its parts, never divides them.**
  The source line never said how much of each; inventing a division puts
  wrong numbers on a grocery list. `lib/cleanupText.ts` proposes names and
  is deliberately timid — it **never strips a bare leading participle**,
  because "Ground Beef", "Diced Tomatoes", "Toasted Sesame Oil" and
  "Crushed Red Pepper" are all real ingredients.
- **The Recipes header is one control row now** (search · count · view ·
  controls). `FilterSheet` is deleted — `RecipeControlsMenu` is a **pop-up,
  not a bottom sheet**, by direct instruction, and its badge counts sort and
  grouping as well as filters. That badge is what keeps collapsing three
  visible controls into one from hiding state; don't drop it back to a
  filter-only count.
- **Pick's reroll pin list is still built at call time and never stored.**
  Re-collapsing it into state is the exact Phase 6 regression. Its "Current
  plan" section overlays locally-added synthetic entries on the fetched
  plan because `plan.add_entry` is deliberately not applied optimistically
  offline — the optimistic layer itself is untouched, and should stay so.
- **The equipment filter is gone from Pick** and this is a known, flagged
  scope reduction, not an oversight: the six tiles are the six Sebastian
  named. `PickRequest.equipment` still works server-side and is simply
  never sent. Needs a decision (PRD §13, Still open).
- **D-29: `cooking.sebastianmoronta.com` is the canonical origin.** The
  Worker 301s workers.dev **navigations only** — never `/api/*`, because a
  cross-origin redirect drops the session cookie and a POST body and would
  strand writes queued in the old origin's IndexedDB. The manifest pins an
  absolute `id`; without one iOS derives app identity from origin +
  `start_url`, which is what silently un-installed the PWA.

### What's left before this ships

1. `npm run db:migrate:remote` — 0009 against production. A verified export
   of the pre-migration state is in the session scratchpad
   (`backup/pre-0009-remote.sql`); take a fresh one if that's gone.
2. `npm run load:snacks -- --remote`.
3. `npm run deploy`, then verify: the manifest serves `application/json`
   with the new `id`, workers.dev 301s, and Settings' Install panel reads
   correctly.
4. **Sebastian deletes and re-adds the home-screen icon** from
   `https://cooking.sebastianmoronta.com/` (bare path). This cannot be
   fixed from code — an origin-anchored identity can't be repaired in place.
5. Review `data/images-sourced/review.html` (84 of 147 recipes have CC
   candidates), save approvals to `data/images-sourced/approved.json`, then
   `npm run images:source -- apply --remote`.
6. The Claude Design pass on the rebuilt Pick screen — sequenced after the
   backend deliberately, so it tweaks something real. Fetch the design file
   live via `DesignSync`; the zip in `docs/` is a stale snapshot.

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
  including the "Amount not specified" honesty case that CLAUDE.md's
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
app relaid out from `Redesign C - Blend.dc.html` (Claude Design project
`7bd2c005-3847-4423-9677-23bd0a5ce532`). Read the two newest entries in
docs/PROGRESS.md before touching any screen.

> **The zip in `docs/` is a snapshot, not the source.** The first pass was
> built from it and shipped several iterations behind. Always fetch the
> design file through `DesignSync get_file` from the project, even when a
> local copy is sitting right there.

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
  grid, no day chips, no "Tonight". PRD §6.5 F6 is retired. `plan.move_entry`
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
(https://cooking-app-api.smorontablanco.workers.dev, passcode-gated).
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
