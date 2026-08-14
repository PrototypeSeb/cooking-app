---
target: Recipe Library / browse screen
total_score: 23
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
timestamp: 2026-08-08T04-50-51Z
slug: src-pages-recipelibrary-tsx
---
Method: dual-agent (A: abe0929b7f5a092d9 · B: abb52cb996c683bd4)

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 3 | Good: skeleton grid + 4s "still loading" banner, live filter-badge count. No persistent "N of 232 shown" once the sheet closes. |
| 2 | Match System / Real World | 2 | "Verified recipes only" is unexplained schema jargon — the household has no real-world concept of `recipe_verified`. |
| 3 | User Control and Freedom | 2 | Filters reset on remount, no persistence; zero-result and error states offer no recovery action. |
| 4 | Consistency and Standards | 3 | Control-per-datatype mapping is sound, but focus-ring styling is inconsistent across the search input vs. card links vs. filter pills. |
| 5 | Error Prevention | 3 | Browse-only screen, no destructive actions, forgiving free-text search. |
| 6 | Recognition Rather Than Recall | 2 | All 8-9 filter selections are silently discarded the moment the user leaves the Recipes tab and returns. |
| 7 | Flexibility and Efficiency | 2 | No saved presets, no deep-linkable filter state, no keyboard shortcuts — a real cost for the weekly Saturday-planning ritual. |
| 8 | Aesthetic and Minimalist Design | 3 | Generally restrained and Cook Well-aligned; dense but not visually cluttered. |
| 9 | Error Recovery | 1 | Both the load-error and zero-results states are literal dead ends — no reload button, no reset action — contradicting the product's own "never a dead end" principle. |
| 10 | Help and Documentation | 2 | No tooltip/inline explanation for "Verified" anywhere on this screen. |
| **Total** | | **23/40** | **Acceptable** |

## Design Specificity Verdict

**LLM assessment**: The *content and state model* are unusually well-grounded in this specific product — the code cites exact real numbers from this household's library (232 recipes, 146 without photos, 173 without written steps) and the honest "no recipe written yet" / typographic-placeholder states are direct expressions of the product's own principles. But the *visual composition* undercuts its own stated thesis: `src/index.css`'s own header comment says the screen should browse "like a shelf of the household's own well-used cookbooks," yet `RecipeCard` surfaces zero use-history signal (no "cooked 4×," no "last made 3 weeks ago") even though that data already drives two of the four sort options. Combined with 146/232 cards rendering a flat gray placeholder, the dominant texture of the grid is a mostly-gray, mostly-generic recipe-catalog look — the honest-state *logic* is this product's own, but the visual expression of it hasn't caught up to the "well-used cookbook shelf" ambition yet.

**Deterministic scan**: `detect.mjs` ran clean against `RecipeLibrary.tsx`, `RecipeCard.tsx`, `RecipePlaceholderArt.tsx`, `FilterSheet.tsx`, and `Skeleton.tsx` — **zero findings**, confirmed not a silent no-op (files exist, no inline suppression comments, no `.impeccable/config.json` ignore rules, `--no-advisory` re-run also empty). This means no hardcoded-color, saturated-pattern, or similar mechanical anti-pattern fired — but a clean mechanical scan doesn't cover contrast ratios, empty-state dead ends, or missing spec'd features, all of which the LLM review caught. The two assessments are complementary here, not redundant: the detector confirms no *mechanical* red flags, while the LLM review found the real issues (see Priority Issues).

**Visual overlays**: Not available this run. Browser visualization was skipped — the target sits behind the household's `PasscodeGate`, and entering any passcode/credential into a field is a hard rule with no exception, so no live-server injection was attempted. No user-visible overlay exists in a browser tab from this run; both assessments relied on source-code and token inspection instead.

## Overall Impression

Solid bones, cold execution. The state-handling logic (honest empty states, weak-network loading treatment, safe-area fixes) is careful, well-reasoned, and specific to this product's real constraints. But the screen doesn't yet look or feel like what its own design intent says it should — the majority visual state (no-photo, no-recipe-yet) reads as unfinished rather than intentional, two states have no recovery path at all, and the filter surface asks more of working memory than the working-memory rule tolerates, with no persistence to make repeat use forgiving. The biggest single opportunity: make the card itself carry the "well-loved cookbook" signal the codebase already has the data for (times cooked, last made) instead of leaving 146 gray tiles indistinguishable from a stock recipe app.

## What's Working

- **The safe-area sticky-header fix** (`RecipeLibrary.tsx:87-93`) is a genuinely well-reasoned, well-documented real-device fix, not a cargo-culted class — it explains *why* `top-0` alone fails on notched iPhones.
- **The 4-second "still loading" banner** (`RecipeLibrary.tsx:169-171`) is a targeted response to a documented real finding (a prior real-device pass found "barely-visible Loading…" reads as broken) and correctly distinguishes "arriving" from "broken" on a weak connection, in line with the product's weak-network priority.
- **Right-sized responsive images** (`RecipeCard.tsx:21-23`) — `srcSet`/`sizes` tuned to measured real payload sizes (thumb ~19KB vs. card ~69KB) rather than generic responsive-image boilerplate, directly serving the same weak-network priority.

## Priority Issues

**[P1] Dead-end empty and error states**
- **Why it matters**: `RecipeLibrary.tsx:157-161` ("Couldn't load recipes. Check your connection and reload.") and `:180-182` ("No recipes match these filters.") are inert text with no action — a direct contradiction of the product's own "never a dead end" principle, which this same codebase honors elsewhere (the grocery list's substitution sheet).
- **Fix**: Add a "Reload" button to the error state and a "Reset filters" button to the zero-results state — the reset handler already exists (`RecipeLibrary.tsx:197`) and just isn't exposed outside the filter sheet.
- **Suggested command**: `/impeccable harden`

**[P1] Low-contrast text on the majority (no-photo / no-recipe) state**
- **Why it matters**: Computed from the declared neutral-scale tokens, `RecipePlaceholderArt`'s cuisine line (~2.2:1) and title (~3.3:1), and `RecipeCard`'s "Time unknown" / "No recipe written yet" lines (~2.5:1) all fail WCAG AA (4.5:1). This is the *dominant* visual state of the grid (146/232 no-photo, 173/232 no-recipe), not an edge case, and it's the exact scene — bright grocery-aisle or kitchen light — this product cares most about being legible in.
- **Fix**: Shift these to darker neutral tokens for real text; reserve the lightest neutral for genuinely decorative use only.
- **Suggested command**: `/impeccable audit`

**[P2] Spec'd "AI draft" marker missing from the library grid**
- **Why it matters**: PRD §6.2 states explicitly that `recipe_verified = false` should render a subtle "AI draft" marker as part of *this* feature. It only exists one screen later on Recipe Detail. The library's own "Verified recipes only" filter lets a user filter by a signal they can't see on the cards being filtered.
- **Fix**: Add the same marker treatment already established on Recipe Detail to `RecipeCard`.
- **Suggested command**: `/impeccable layout`

**[P2] Filter state silently discarded on tab navigation**
- **Why it matters**: The library unmounts on every non-Recipes route and filter state isn't persisted, so a user who filters, checks Grocery mid-thought, and returns loses all 8-9 selections — directly costly for the stated Saturday-ritual efficiency goal and a real risk for an interrupted one-handed phone session.
- **Fix**: Lift filter state above the unmount boundary, or persist to sessionStorage/URL.
- **Suggested command**: `/impeccable harden`

**[P2] Touch targets under the thumb-first minimum**
- **Why it matters**: The Filters button, sort select, search input, and filter pills resolve to roughly 32–36px tall — below the ~44px minimum the product's own "thumb-first" principle is meant to guarantee, in exactly the primary sticky-header chrome used one-handed.
- **Fix**: Increase vertical padding on the sticky-header controls and filter pills to reach ≥44px effective height.
- **Suggested command**: `/impeccable adapt`

## Persona Red Flags

**Sam (Accessibility-Dependent)**: The contrast failures above mean Sam's default view of a majority-gray grid is hard to read in practice, not just non-compliant on paper — worse in the bright grocery-aisle/kitchen light this app is meant for. Focus-visible styling is inconsistent (the search input gets a custom ring; card links and filter pills don't), so keyboard/switch navigation behaves differently depending on which control Sam lands on. The cook-time range slider has no `aria-valuetext`, so a screen reader announces a raw index rather than "up to 45 minutes."

**Casey (Distracted Mobile)**: A single tab-away destroys all filter work — a plausible "check Grocery, come back" interruption wipes 8-9 selections with zero warning. The filter sheet's last control group sits below a scrollable region with no scroll-shadow hinting there's more below the fold, so Casey scrolling quickly could miss that "Show components" exists at all.

**Riley (Stress-Tester)**: Searching for a component's own name while "Show components" is off (the default) produces a silent, generic "No recipes match these filters" — components are filtered out *before* the search match even runs, with no hint that one checkbox would surface the exact thing being searched for. Combined with the dead-end zero-results state above, this is a real trap: the recipe genuinely exists in the household's library and the UI gives no path to it.

## Minor Observations

- A real, already-fixed layout bug is documented in-line (`RecipeLibrary.tsx:128-135`, native `<select>` squeezing the search input) — good that it's fixed, but the underlying three-unequal-sibling flex row remains inherently fragile; worth a regression test if one doesn't already exist.
- `RecipeDetail.tsx`'s existing "Unconfirmed draft" marker introduces a second UI color beyond DESIGN.md's stated "one accent color" — reasonable as a semantic caution color, but if the P2 fix above brings that marker onto the grid, its color choice deserves the same scrutiny in this denser context.
- Sort options (recent, least-cooked, most-cooked, A–Z) have no documented tiebreak key for `timesCooked = 0` ties — low risk at this library size, worth a code comment if it ever matters.

## Questions to Consider

- Given the codebase's own stated thesis ("browses like a shelf of well-used cookbooks"), why does the card surface zero use-history when that data already exists and drives two of the four sort options — is the card hiding the one thing that would make this feel like *this household's* shelf instead of a stock recipe catalog?
- If "hide the machinery" is a hard product principle, does "Verified recipes only" as raw filter copy actually comply, or does it just relocate the leaked schema term to a screen Maizah browses casually?
- The grocery list has a whole feature built specifically to answer "why am I seeing this" — should the recipe library's zero-result state get the equivalent treatment (which filter is doing the excluding) rather than a flat, unexplained "no matches"?
