---
target: Home screen (src/pages/Home.tsx)
total_score: 26
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
timestamp: 2026-08-09T01-33-26Z
slug: src-pages-home-tsx
---
Method: dual-agent (A: a5bf8e867c4be5c03 · B: aa5774f8df4674a4c)

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 3 | Shaped skeleton on cold load + live counts; no "N of 7 assigned to a day" progress signal |
| 2 | Match Between System / Real World | 4 | Plain language throughout, no jargon leaks |
| 3 | User Control and Freedom | 2 | "Remove from plan" is immediate with zero undo on this screen |
| 4 | Consistency and Standards | 2 | Same `PlanEntryCard` component behaves differently here than on Plan (no undo, no "Move to day…") |
| 5 | Error Prevention | 2 | No confirmation before removing a plan entry |
| 6 | Recognition Rather Than Recall | 4 | Everything needed is visible at once |
| 7 | Flexibility and Efficiency of Use | 3 | Quick-add + Add-a-meal give fast paths appropriate for an overview screen |
| 8 | Aesthetic and Minimalist Design | 2 | Blank gray thumbnail boxes on 8/9 real cards dominate the visual field; flat 6-size type scale (detector-confirmed) |
| 9 | Error Recovery | 1 | Load-error state is a static sentence with no reload action |
| 10 | Help and Documentation | 3 | No dedicated help, but self-explanatory via plain labels |
| **Total** | | **26/40** | **Acceptable** |

## Design Specificity Verdict

**LLM assessment**: Home reads as this product's own screen where it counts most — the code comment documents a real, already-executed decision (moving Add-a-meal/Quick-add up "per direct feedback" because they're used more casually/often than the weekly Pick ritual), and the loading state exists specifically to defeat a named §8.4a failure mode ("a barely-visible 'Loading…' reads worst"). But its visual expression doesn't match the product's own "photography-forward" identity: 8 of 9 real dinner-plan entries currently render a flat gray box with nothing in it — the same placeholder gap the Recipe Library critique already flagged, except here it's the literal first screen opened, not a browse-only shelf.

**Deterministic scan**: `detect.mjs --json` on `Home.tsx` (+ `PlanEntryCard.tsx`, `QuickAdd.tsx`, `Skeleton.tsx`) returned exit 0, zero findings — clean across three separate invocations (including `--no-config`). The runtime overlay detector (browser-injected, catches computed-style issues the static scanner can't) found 5 anti-patterns: **4 low-contrast instances** (3.3:1 vs. the 4.5:1 requirement, `#8c8276` on `#f3f1ec` — the "Unassigned" day-chip pairing), **flat-type-hierarchy** (six sizes — 11/12/14/16/18/20px — at only a 1.8:1 ratio), and **overused-font** (100% Roboto). Cross-checked against source: the contrast and type-scale findings hold up exactly (`PlanEntryCard.tsx:133`'s pill, Tailwind's `text-xs`–`text-xl` scale). The font finding is a **false positive** of the sandboxed headless-Chromium environment — `index.css` declares a real system-font stack (`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto…`) that a real user's OS resolves to San Francisco/Segoe UI; only this environment lacks those fonts and falls through to Roboto.

Manual measurement (getComputedStyle) extended the overlay's 4 contrast hits with two more it missed: `text-neutral-500` directly on the page background (e.g. "65 items needed") at **3.77:1**, and the inactive bottom-nav icon at **2.49:1** — both real AA failures the mechanical scan under-counted.

## Overall Impression

A well-reasoned, evidence-driven screen (the in-code comments show it's already being tuned against real usage) undercut by two concrete regressions against the app's own prior standards: it silently drops the undo affordance Plan.tsx just earned on the identical destructive action via the identical shared component, and it leans on a photography-forward visual identity while showing photography for only 1 of 9 real cards. Fix those two and the contrast gaps, and this clears "Good."

## What's Working

1. **Evidence-driven iteration, documented in-code** — quick actions were moved up specifically because real usage showed they're used more often than the weekly Pick ritual; this is a screen being genuinely refined against behavior, not shipped once and abandoned.
2. **The Plan.tsx undo fix already benefits Home for free where it's wired** — the 190×44px "Remove from plan" touch target (up from a previous 13×24px inline ✕) is inherited automatically via the shared `PlanEntryCard`, confirming the component itself is sound.
3. **Weak-network-aware loading state** — deliberately shaped like the real page rather than a spinner, with a code comment reasoning explicitly about §8.4a's cold-start UX.

## Priority Issues

**[P1] Home silently drops the undo capability Plan.tsx just gained, on the identical destructive action, via the identical component**
- **Why it matters**: `PlanEntryCard`'s `onRemoved` prop now powers a ghost-row + "Undo" affordance on Plan.tsx. Home.tsx renders the same component but never passes `onRemoved` — live-confirmed: tapping the kebab → "Remove from plan" on Home deletes instantly with zero recovery path, while the identical action on Plan shows an undo. This directly contradicts CLAUDE.md's "every destructive action is undoable," and the fix is two props away since the mechanism already exists.
- **Fix**: Wire `onRemoved`/undo state into Home the same way Plan.tsx does.
- **Suggested command**: `/impeccable harden`

**[P1] 8 of 9 real dinner-plan cards render a blank gray box — no fallback art, unlike the rest of the app**
- **Why it matters**: Live-confirmed against the real plan API response — only 1 of 9 dinner entries has a `heroImageKey`; the rest render a flat `bg-neutral-100` square with no else-branch. `RecipeCard.tsx` already solved this exact problem with `RecipePlaceholderArt` (typographic fallback). Home is the single most-viewed screen in the app and currently looks placeholder-heavy rather than photography-forward.
- **Fix**: Reuse `RecipePlaceholderArt` (or a smaller variant) inside `PlanEntryCard`'s and `FreezerStrip`'s thumbnail slot when `heroImageKey` is null.
- **Suggested command**: `/impeccable clarify`

**[P2] Sub-AA contrast on decision-relevant status text (dual-confirmed)**
- **Why it matters**: Measured ratios, all failing WCAG AA's 4.5:1: "65 items needed" 3.74–3.77:1, slot counts like "(7)"/"(2)" 2.47:1, the "Unassigned" day chip 3.34:1, inactive bottom-nav icon 2.49:1. None of these are decorative — the grocery count is arguably the most decision-relevant number on the screen, and "Unassigned" is the exact signal telling a user a meal still needs a day.
- **Fix**: Darken these to at least a `neutral-600`/`-700` equivalent, matching the already-passing day chip (`accent-700` on `accent-100`, 6.66:1).
- **Suggested command**: `/impeccable accessibility-review`

**[P2] Several of Home's own touch targets fall under the 44×44pt minimum**
- **Why it matters**: Measured directly on Home.tsx's own elements (not shared-shell chrome): "Add a meal" and "Quick-add item" are 168×42, and all three slot-header disclosure toggles ("This week's dinners," "Lunches," "Batch prep") are 343×24 — well under the touch-target floor on the screen's primary and most-repeated controls, on a mobile-first, thumb-driven product.
- **Fix**: Bump vertical padding on the two quick-action buttons to reach 44px height; give the slot-header row a taller hit area (padding, not just line-height) even if the visible text stays compact.
- **Suggested command**: `/impeccable adapt`

**[P2] "Tonight" callout has no slot filter — will mislabel a lunch or batch-prep task as tonight's dinner**
- **Why it matters**: The callout's lookup finds the first plan entry dated today with no `slot === 'dinner'` check, despite the surrounding code's own comment calling it "the §6.1 'Tonight' callout." Not visible in the current data snapshot (no entry happens to be dated today), but ordinary use will eventually date a batch-prep task or lunch for today, and it will surface under a label that unambiguously reads as dinner.
- **Fix**: Add a dinner-slot check to the lookup, or confirm intent and reword the label if "Tonight" is meant to mean "anything today."
- **Suggested command**: `/impeccable harden`

## Persona Red Flags

**Sam (Accessibility-dependent)**: Two independent, compounding gaps — sub-AA text contrast on real decision-relevant information (grocery count, unassigned status, inactive nav) and no `aria-expanded` on the three collapsible slot-header toggles, so a screen-reader user gets no signal that "Lunches (2)" is a collapsed disclosure versus a static label. Neither is about size; both are about whether Sam can perceive state at all.

**Alex (Power user, real data volume)**: With 11 real plan entries live-confirmed, the flat expand/collapse list has no per-week summary ("N of 7 assigned") — Alex has to visually scan every chip to know how much of the week is actually scheduled versus dumped in the unassigned pool.

**Casey (Distracted mobile)**: Removing a plan entry from Home is one tap in a small dropdown menu with zero undo (P1 above) — precisely Casey's failure mode (fat-finger while distracted), and it's a regression relative to Plan.tsx, which just fixed the identical scenario.

## Minor Observations

- No `aria-expanded` on the three slot-header disclosure buttons (`+`/`−` glyph is purely visual).
- No custom `focus-visible` ring classes on Home's buttons/links — browser default outline still applies (confirmed via keyboard Tab), so functional but unbranded.
- `FreezerItem.expiresAt` exists in the type and real API response but `FreezerStrip` never renders it — currently null in the one real item, not urgent, but no UI surface is ready if expiry dates start populating.
- Home's kebab menu never shows "Move to day…" (Plan's does) — likely an intentional overview-vs-working-surface distinction, worth a deliberate confirmation since it's the same affordance doing less here.
- At desktop width, the shared `TabBar` (`lg:hidden`) leaves zero visible primary navigation — shared-shell code, not Home.tsx, flagged for awareness since it affects reaching/leaving Home on the iPad/desktop planning surface.
- **[Phase 5 concern]** `InstallBanner` (shared app shell, not Home.tsx) pushes all content down ~90px on first paint at mobile width — install-onboarding is out of scope for this pass.
- **[Phase 5 concern]** The load-error state has no reload/retry action, only static instructional text — error-handling hardening is Phase 5 work.

## Questions to Consider

- Should the undo affordance become a required prop on `PlanEntryCard` rather than opt-in, so a future screen can't silently ship the no-undo version by omission the way Home currently does?
- Should `RecipePlaceholderArt` become the shared default for any place a recipe thumbnail renders (`PlanEntryCard`, `FreezerStrip`), rather than something only Recipe Library opted into?
- Is "Tonight" specifically about dinner, or literally "whatever's assigned to today"? Worth resolving before a batch-prep task lands on today's date in real use.
