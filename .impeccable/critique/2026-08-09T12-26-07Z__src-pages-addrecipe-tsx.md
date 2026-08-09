---
target: Recipe-creation flow (src/pages/AddRecipe.tsx)
total_score: 23
max_score: 40
na_heuristics: 
p0_count: 1
p1_count: 2
timestamp: 2026-08-09T12-26-07Z
slug: src-pages-addrecipe-tsx
---
Method: dual-agent (A: a87bc217c00d3f430 · B: a66740deda42b5a3f) — the P0 finding below was additionally verified a third time directly in the parent context before synthesis, given its severity.

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 3 | Distinct busy copy per action ("Reading the page…", "Checking ingredients…", "Saving…") |
| 2 | Match System / Real World | 2 | "No steps found on that page" shown verbatim on the manual-paste path, where there is no page |
| 3 | User Control and Freedom | 2 | "Start over"/"Back" exist everywhere, but "Type it in myself" has no path *into* the task, only out of it |
| 4 | Consistency and Standards | 1 | Primary buttons here are 36px tall; RecipeDetail explicitly bumped equivalent-stakes buttons to 44px this same session |
| 5 | Error Prevention | 2 | Title-only save gate lets a completely empty recipe (0 ingredients, 0 steps) save silently via the manual dead-end |
| 6 | Recognition Rather Than Recall | 3 | Matched-ingredient name shown inline next to each raw line; "or leave it as written" removes ambiguity |
| 7 | Flexibility and Efficiency | 3 | Three real entry paths for different needs — would be 4 if manual entry actually worked |
| 8 | Aesthetic and Minimalist Design | 3 | Quiet, on-brand, no clutter |
| 9 | Error Recovery | 2 | Error banners render in the same neutral card as informational notes — no visual distinction |
| 10 | Help and Documentation | 2 | Fine everywhere except "Type it in myself," which needs explaining because it doesn't do what it says |
| **Total** | | **23/40** | **Acceptable** |

## Design Specificity Verdict

**LLM assessment**: Specific, not a generic template. The peanut-warning copy, the footnote/price-stripping ingredient-name fix (grounded in a real live-import failure from Budget Bytes, per the code's own comment), and the graceful `no_recipe_found → paste` fallback are all traceable to real bugs and decisions, not boilerplate. But specificity is uneven in a way that matters: one of the three advertised entry points is functionally incomplete, which undercuts the otherwise careful craft on the other two.

**Deterministic scan**: `detect.mjs --json` on `AddRecipe.tsx` (self-contained — `ConfirmStep`, `IngredientRow`, `Field` are all defined in the same file) returned exit 0, zero findings. The live overlay found one `flat-type-hierarchy` anti-pattern, but its "6 sizes" count is computed over the whole live page at the moment of injection — the two outlier sizes (11px, 18px) trace to global chrome (TabBar, install banner), not to AddRecipe's own markup (which uses 12/14/16/20px). Scoped correctly, this file has no deterministic findings.

## Overall Impression

Two of the three advertised ways to add a recipe (paste a URL, paste text) are genuinely well-built — specific copy, honest failure fallbacks, a correctly-scoped peanut warning. The third, "Type it in myself," is **live-verified — independently, three times across this pass — to be a complete functional dead end**: it leads to a screen with no way to enter a single ingredient or step, just Name/Serves/Minutes and a Save button. This is the most severe finding of the entire critique pass, on a screen whose whole job is letting the household add real content.

## What's Working

1. **The peanut/allergen warning is exactly right** — correct severity (non-dismissible red, only for peanuts per D6), correct scope, and doesn't block the save ("it will be saved, but the guided pick will never recommend it").
2. **"Never dropped" line-preservation is grounded in a real failure, not speculative hardening** — the footnote/price-stripping fix in ingredient-name parsing traces to an actual live import (Budget Bytes) that broke, per the code's own comment.
3. **Graceful scrape-failure fallback** — a `no_recipe_found` result routes straight into the paste form rather than a dead-end error, turning failure into forward progress.

## Priority Issues

**[P0] "Type it in myself" is a functional dead end**
- **Why it matters**: Live-verified independently three times (both assessments and a direct third check): clicking it leads to a confirm screen with exactly Name/Serves/Minutes fields and Save/Start-over — zero ingredient or step entry UI anywhere, confirmed via a full DOM sweep of every input/button/textarea on the page. Because the warnings shown are hardcoded client-side rather than computed server-side for this path, there isn't even a "no ingredients yet" notice — `title.trim().length > 0` is the only save gate, so a completely empty, permanently-saved recipe can result with zero confirmation. This is one of three advertised ways to add a recipe, and it cannot do the one thing its own label promises.
- **Fix**: Either give this path real ingredient/step textareas (reuse the "paste" stage's fields), or remove the button and repoint users at "Paste the text instead" with clearer copy.
- **Suggested command**: `/impeccable harden`

**[P1] Primary CTAs are below the app's own established 44px floor (dual-confirmed)**
- **Why it matters**: Measured live at both desktop and mobile width: "Import" (76×36), "Continue" (90×36), and "Save recipe" (104×36) all share the same undersized padding. RecipeDetail's own code comment this session names the exact same class of action ("the highest-stakes taps on the screen") and bumped it to a 44px floor — saving a whole recipe is at least as high-stakes, and was missed.
- **Fix**: Bump padding on all three buttons to match the floor established elsewhere this session.
- **Suggested command**: `/impeccable adapt`

**[P1] "No steps found on that page" leaks web-import framing into manual paste**
- **Why it matters**: Live-verified: pasting ingredients with an empty Steps field via "Paste the text instead" produces "No steps found **on that page** — you can paste or type them in." There is no "page" in the manual-paste flow — the shared warning-building logic is unparameterized between the URL-import and text-paste routes, so the copy actively describes something that didn't happen.
- **Fix**: Thread an origin flag through the shared warning builder and vary the string, or drop the "on that page" clause entirely.
- **Suggested command**: `/impeccable clarify`

**[P2] Systemic `text-neutral-500` contrast failure reappears on this screen (dual-confirmed)**
- **Why it matters**: Measured live: ~3.58:1 against the page background, under WCAG AA's 4.5:1 — present on the field labels (Recipe link/Name/Serves/Minutes/etc.), the pending-ingredient counter, the matched-ingredient confirmation tag next to each linked line, "or leave it as written," and unchecked allergen toggle chips. The matched-ingredient tag specifically is the exact signal a user needs to trust the parser got it right — the same systemic token issue already fixed on every other screen this session.
- **Fix**: Swap to `text-neutral-600`, matching the fix already applied elsewhere.
- **Suggested command**: `/impeccable accessibility-review`

**[P2] Suggestion and allergen chips are undersized touch targets (dual-confirmed)**
- **Why it matters**: Measured live: the "Add '…'" ingredient-suggestion chips and allergen toggle chips are ~26px tall (129×26, 204×26, 126×26, 106×26) — these are the exact repeated taps during import review, on the screen most likely used one-handed on a phone.
- **Fix**: Increase vertical padding to reach the same 40-44px floor established elsewhere this session.
- **Suggested command**: `/impeccable adapt`

## Persona Red Flags

**Jordan (First-timer)**: Taps "Type it in myself" — the most literal, inviting label for someone entering a family recipe from memory — and lands on a screen that can't accept a single ingredient. No error, no hint; looks broken.

**Sam (Accessibility-dependent)**: Matched-ingredient confirmation text and the pending count sit at ~3.6:1 contrast; focus state on text inputs is a 1px border-color shift only, no ring; suggestion/allergen chips are ~26px tall.

**Riley (Stress-tester)**: Can mash through "Type it in myself" → fill Name → Save, and produce a real, permanently-saved recipe with zero ingredients and zero steps, with no confirmation dialog at any point.

## Minor Observations

- Steps textarea has no placeholder example, unlike the Ingredients textarea two lines above it (which shows a two-line worked example) — minor asymmetry.
- Error banners render in the same neutral card style as informational notes — no color/icon differentiates "this failed" from "here's a note." **[Phase 5-adjacent]**
- The install banner persists above "Add a recipe" through every stage of this flow, eating vertical space — not unique to this screen, **[Phase 5]**.
- The four timeline fields (duration/passive/station/dependsOn) are captured server-side during import but never surfaced anywhere on the confirm screen — consistent with the code's stated intent (read-only, no re-parse risk), but worth asking whether even a one-line summary is warranted so a bad extraction is visible before it surfaces days later in Cook Mode.
- Stylistically compatible with RecipeDetail's Clone & vary (similar secondary-button language), just out of sync on touch-target sizing (see P1 above).

## Questions to Consider

- What is "Type it in myself" actually for if it can't accept ingredients or steps — should it be deleted, or does it need the paste form's textareas?
- Since the confirm screen already treats web-import and manual-paste identically (same warnings, same copy), is it time to make all warning strings origin-neutral rather than special-casing "page"?
- If the timeline fields extracted at import time are invisible on this screen, how would a bad extraction ever surface before Cook Mode?
