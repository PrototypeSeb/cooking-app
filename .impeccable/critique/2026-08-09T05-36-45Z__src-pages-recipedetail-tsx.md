---
target: Recipe Detail + Cook Mode (src/pages/RecipeDetail.tsx, src/components/CookMode.tsx)
total_score: 26
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 1
timestamp: 2026-08-09T05-36-45Z
slug: src-pages-recipedetail-tsx
---
⚠️ DEGRADED: single-context (Assessment A's subagent hit the session usage limit mid-run — "resets 1:30am America/New_York" — and could not be retried since the limit is session-wide, not per-agent. Assessment A below was performed directly in the parent context, including live-browser verification against real recipes, rather than by an isolated subagent. Assessment B ran as a normal isolated subagent.)

Method: degraded (A: parent context, direct · B: adb82c3212d820f01)

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 3 | Cook Mode's step counter, chunk-dot indicator, and "Added ✓" confirmation are all clear |
| 2 | Match System / Real World | 2 | Live-confirmed duplicate ingredient lines on two separate real recipes contradict the honest, plain-language tone the rest of the screen sets |
| 3 | User Control and Freedom | 3 | Cook Mode: Escape key, close button, Back always available past step 1; reversible serving stepper |
| 4 | Consistency and Standards | 2 | Detail-page action buttons (36-38px) are noticeably smaller than the 44px floor every other screen converged on this session |
| 5 | Error Prevention | 3 | Clone failure surfaces inline without destroying state; no destructive actions on this screen |
| 6 | Recognition Rather Than Recall | 2 | Duplicate ingredient entries force the user to wonder "did I already see this?" — exactly the burden the app's own grocery-clustering code exists to prevent |
| 7 | Flexibility and Efficiency | 3 | Serving stepper, clone & vary, and Cook Mode's arrow-key navigation are real accelerators |
| 8 | Aesthetic and Minimalist Design | 3 | Cook Mode is genuinely minimal and focused, exactly matching its stated intent; undercut by the ingredient duplication |
| 9 | Error Recovery | 2 | Clone failure shows plain text ("Couldn't copy that one") but no retry action |
| 10 | Help and Documentation | 3 | The ingredient-detail popup (§6.9) functions as real contextual help; the "Unconfirmed draft" banner explains itself |
| **Total** | | **26/40** | **Acceptable** |

## Design Specificity Verdict

**LLM assessment (direct)**: This screen carries real, hard-won engineering specific to this product — Cook Mode's font auto-fit and sentence-chunking logic is measured against the real 267-step library (not guessed), and live-verified in this pass: a short step renders at the 48px ceiling with no chunking, a 237-character step renders at 34px still without chunking (the fit logic genuinely works, not just claimed in a comment). The Wake Lock implementation is unusually careful — feature-detected, try/caught, and explicitly re-acquires on `visibilitychange`, with a code comment reasoning through the exact real failure mode (a cook checking a text mid-recipe silently losing the lock). The honest "No recipe written yet" state, live-confirmed on Barbacoa, never fabricates content.

What undermines the verdict is a live-confirmed data defect: the ingredient list on two separate real, verified recipes (Japanese Katsu and Greek Pizza Night) contains duplicate/near-duplicate entries — the same ingredient name appearing twice, once with a real quantity and once bare with none, no grouping or visual distinction between them. This isn't a hypothetical edge case; it reproduced on the second real recipe checked, unprompted.

**Deterministic scan**: `detect.mjs --json` on `RecipeDetail.tsx`, `CookMode.tsx`, and their composed components returned exit 2, 1 finding: `gray-on-color` at `IngredientDetailModal.tsx:59`. Cross-checked against source — a false positive, the same pattern already seen in this session's Grocery critique: the detector paired `text-neutral-600` and `bg-amber-100` from opposite branches of one ternary that never co-occur at runtime. The live overlay separately found 2 anti-patterns specific to Cook Mode (not the still-mounted desktop sidebar): a `low-contrast` finding on the recipe-title label (3.7:1, confirmed by direct measurement too) and a `clipped-overflow-container` structural-fragility finding, detailed in Priority Issues below.

## Overall Impression

The two pieces of this screen that got real, recent engineering attention — Cook Mode's step-fitting and the Wake Lock handling — hold up under live verification; this is not aspirational documentation. But the ingredient list, the part of this screen a shopper or cook actually depends on being correct, has a live, reproducible data-quality bug that echoes a defect already found on Grocery this session (the same "Bell Pepper" duplication pattern), suggesting one shared root cause rather than two unrelated screen bugs.

## What's Working

1. **Cook Mode's auto-fit and chunking logic genuinely works, verified live, not just documented.** Step 1 (short) rendered at the 48px ceiling; step 4 (237 characters, the length the code comment specifically calls out as needing the fitting logic) rendered at 34px and fit entirely within the box with no scrolling and no chunk indicator — exactly the "measure, don't guess" behavior the code comments describe.
2. **The Wake Lock implementation is unusually careful for a browser API with known gaps.** Gated on `'wakeLock' in navigator` (iOS Safari doesn't have it), wrapped in try/catch (a `NotAllowedError` is a real, documented failure mode), and re-acquires on `visibilitychange` — the exact failure mode ("the cook checks a text mid-recipe, the lock silently doesn't come back") is named and handled, not assumed away.
3. **The honest "No recipe written yet" state is genuinely honest, live-confirmed on Barbacoa** — plain language, lists only the known ingredients, no fabricated steps, no dead-end (Add to plan / Clone & vary still offered).

## Priority Issues

**[P1] Duplicate/near-duplicate ingredient entries, live-confirmed on two separate real recipes**
- **Why it matters**: On Japanese Katsu, "Panko Breadcrumbs," "Vegetable Oil," and "Short-Grain Rice (Sushi Rice)" each appear twice in the ingredient list — once with a real quantity, once bare with none — with no grouping or visual signal that they're related. On Greek Pizza Night, "Bell Pepper" appears twice the same way (bare, then "1 cup"). Both are `hasRecipe: true` recipes a cook is meant to trust completely while actually cooking. This is the same "Bell Pepper" duplication pattern already found on Grocery this session (the clustering-order bug flagged as a background task) — strongly suggesting one shared root cause in ingredient extraction/storage rather than two independent screen bugs.
- **Fix**: Investigate whether `recipe_ingredients` genuinely has duplicate rows for these recipes (likely the same root cause as the Grocery clustering bug) — dedupe at the data layer, or if the duplicates are intentional (e.g. one line from the base recipe, one from a component), group and label them so they don't read as an error.
- **Suggested command**: `/impeccable harden`

**[P2] Recipe Detail's primary action buttons and serving stepper are the one screen in this session's pass still under the 44px floor**
- **Why it matters**: Measured live: "Add to plan" 107×36, "Cook" 67×38, "Clone & vary" 115×38, serving stepper ±buttons 28×28, and every ingredient-line button (12-14 per recipe) ~20px tall. Home, Grocery, and Pantry all converged on a 40-44px floor this session — this screen is now the visible outlier, on the screen where "Add to plan" and "Cook" are arguably the two most important taps in the whole app.
- **Fix**: Bump the three action buttons and the serving stepper to the same ≥40px floor established elsewhere this session.
- **Suggested command**: `/impeccable adapt`

**[P2] Sub-AA contrast on meta/source/ingredient-amount text, in both files (dual-confirmed)**
- **Why it matters**: Measured live: `text-neutral-500`/`-600` (source citation, ingredient amounts, cuisine/origin meta, and Cook Mode's own recipe-title label) measures 3.58-3.7:1 against the page background, below WCAG AA's 4.5:1 — the same systemic token issue already found and fixed on Home, Grocery, and Pantry this session, now confirmed here too.
- **Fix**: Darken to a neutral-600/-700 equivalent, matching the fix already applied on the other three screens this session.
- **Suggested command**: `/impeccable accessibility-review`

**[P3] Cook Mode's full-screen dialog is structurally fragile against a future ancestor style change**
- **Why it matters**: Cook Mode's `fixed inset-0` root lives as a DOM descendant of the desktop split-pane's `lg:overflow-hidden` wrapper. In this Chromium engine it currently renders at the full viewport (measured `{x:0,y:0,w:1280,h:720}`, not visibly clipped), because `position: fixed` only escapes an ancestor when that ancestor has no `transform`/`filter`/`will-check` making it a containing block. But that means Cook Mode's full-screen guarantee is silently dependent on the split-pane wrapper never gaining one of those properties — a common thing to add later for a panel-transition animation — with no visual warning if it ever does.
- **Fix**: Portal Cook Mode to `document.body` (e.g. via `createPortal`) so its full-screen behavior doesn't depend on an ancestor's styling staying inert.
- **Suggested command**: `/impeccable harden`

## Persona Red Flags

**Riley (Stress-tester)**: The duplicate-ingredient bug wasn't found by hunting for edge cases — it showed up on the second real recipe checked, unprompted. This is a live, reproducible defect at normal usage scale, not a hypothetical.

**Casey (Distracted mobile)**: Every action button on this screen (Add to plan, Cook, Clone & vary, the serving stepper, every ingredient-line tap target) sits under the 44px floor the rest of the app converged on this session — on a screen that's otherwise clearly built mobile-first (photo-forward hero, thumb-reachable action row).

**Sam (Accessibility-dependent)**: Sub-AA contrast repeats across both files on this screen — the same systemic gap already found three times this session, now confirmed a fourth.

## Minor Observations

- Step-level timeline fields are genuinely wired into the UI already, not just stored: `CookMode.tsx`'s header renders `step.station` and `stepMeta()` (duration/passive) when present — live evidence that CLAUDE.md's "step-level timeline fields ship in the Phase 0 schema... populated during generation" non-negotiable is already paying off, ahead of the Phase 7 UI that will use it more fully.
- Detector's `gray-on-color` finding at `IngredientDetailModal.tsx:59` is a false positive — same ternary-branch-mismatch pattern already seen in this session's Grocery critique.
- Recipe Detail's loading state is a bare "Loading…" text, not the shaped-skeleton pattern Home/Grocery/Pantry all got this session — flagged lightly since it's a Phase-5-adjacent polish gap, not incorrect.
- Clone failure shows static text with no retry button (same pattern as the rebuild-error/load-error states on other screens) — Phase 5 territory, noted not fixed.

## Questions to Consider

- Given the same "Bell Pepper" duplication symptom now appears independently on both Grocery (clustering order) and Recipe Detail (ingredient list), is this actually one root-cause data bug rather than two separate ones — worth investigating together rather than as two isolated fixes?
- Now that Cook Mode's fitting logic is proven to work against the real step distribution, would portalling it to `document.body` be worth doing preemptively, before a future desktop-layout animation accidentally breaks its full-screen guarantee with no warning?
