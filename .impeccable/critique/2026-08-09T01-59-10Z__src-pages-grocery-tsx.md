---
target: Grocery screen (src/pages/Grocery.tsx)
total_score: 29
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
timestamp: 2026-08-09T01-59-10Z
slug: src-pages-grocery-tsx
---
Method: dual-agent (A: a3b41c873f94e3540 · B: af116ab34803932b7)

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 3 | Check-off flips in ~4ms live (measured), no spinner — genuinely meets the D-26 bar on this connection |
| 2 | Match System / Real World | 2 | Live data surfaces raw internal fragments as shopping-list items ("boneless", "Reserved flour", "neutral oil — 1005½ ml") |
| 3 | User Control and Freedom | 3 | One-tap Undo, reversible Skip, store filter, Rebuild escape hatch |
| 4 | Consistency and Standards | 3 | Same-name clustering works for some items, silently fails for others — breaks a pattern the shopper just learned |
| 5 | Error Prevention | 3 | Skip requires a confirm tap; quantities never silently drop; docked for undersized/adjacent Bought+Skip |
| 6 | Recognition Rather Than Recall | 3 | Store/aisle grouping matches the physical trip; docked because broken clustering forces remembering an already-resolved row |
| 7 | Flexibility and Efficiency | 3 | Quick-add, per-shopper attribution, substitute flow, store filter |
| 8 | Aesthetic and Minimalist Design | 3 | Restrained palette; no trip-progress indicator for a genuinely long list |
| 9 | Error Recovery | 3 | Rebuild-timeout copy explicitly reassures "nothing gets duplicated" |
| 10 | Help and Documentation | 3 | WhySheet + IngredientDetailModal are well-sequenced inline help; unexplained staples "(239)" badge breaks this |
| **Total** | | **29/40** | **Good** |

## Design Specificity Verdict

**LLM assessment**: High specificity — the store/aisle grouping mirrors the actual physical walk path, `clusterByName` exists specifically because a real-device test found "Ginger ×3" reading as duplicates, `WhySheet` is scoped to the current plan to fix a named Notion failure mode, and the honest "amount not specified" line is a direct implementation of the §5.3 non-negotiable. What undermines it is execution: several of the "already solved" problems reappear in the live data because the fix doesn't hold under real-world ordering/content — a more damaging gap than unpolished visuals, since it's a broken promise on the exact screen whose whole premise is "trustworthy under pressure."

**Deterministic scan**: `detect.mjs --json` on `Grocery.tsx` + its four composed components returned exit 2, **1 finding**: `gray-on-color` at `IngredientDetailModal.tsx:59`. Cross-checked against source — **likely false positive**: the line is a ternary (`tone === 'warning' ? 'bg-amber-100 text-amber-800' : 'bg-neutral-100 text-neutral-600'`), and the detector paired `text-neutral-600` (the neutral branch) with `bg-amber-100` (the warning branch) — classes that never co-occur at runtime. Zero findings against `Grocery.tsx` itself. The live-DOM overlay (different detection tier, catches computed/layout sizing the static scan can't) separately found `undersized-ui-text` — the "Specialty trip" badge renders at 10px, under the 11px floor, confirmed against `Grocery.tsx:410`'s `text-[10px]` class, real and actionable. It also flagged `overused-font`, but that's an aggregate measurement across the whole rendered page (nav bar, install banner), not specific to this file.

## Overall Impression

The hardest screen in the app to get right is also the one with the most evidence of deliberate engineering — the perceived-performance work is real and measured (not just claimed in a comment), and the honest-degradation rule is genuinely honored in the live list. But two of its own signature fixes are unreliable under real conditions: same-name clustering only works when rows happen to be adjacent, and aggregation/extraction leaks raw internal fragments onto the list a shopper is supposed to trust completely, one-handed, under time pressure. Those two, plus undersized/adjacent tap targets on the single most-repeated interaction on the screen, are the real priorities here — the visual language itself is in good shape.

## What's Working

1. **The perceived-performance work actually holds up live.** Cache-first reads plus the optimistic write-queue patch mean the UI updates from local state, not a network round trip — measured live at ~4ms for a check-off state flip, no spinner observed at any sampled point (dual-confirmed: B's independent timing poll found content ready within 547ms of a cold client-side nav, well under the §8.4a <1s bar).
2. **Honest degradation is real, not aspirational.** "amount not specified" renders correctly for real items (Red Onion, Eggs, Green Onion) in the live list — §5.3 is genuinely honored, not just documented in a comment.
3. **WhySheet → IngredientDetailModal is a well-sequenced pair** ("why is this here," then "what is this"), reachable in one tap, with zero sourcing/override plumbing exposed — "hide the machinery" followed cleanly.

## Priority Issues

**[P1] Same-name items intermittently fail to cluster, recreating the exact "duplicate Ginger" bug the code claims is fixed**
- **Why it matters**: Live-confirmed — "Bell Pepper" appears as two unrelated full rows (one resolved, one live) separated by an unrelated item, while other same-name items (Red Onion, Eggs) clustered correctly. `clusterByName` only merges *consecutive* items sharing a name, but the server query has no `ORDER BY`, so same-name rows only stay adjacent by chance. Intermittent clustering is arguably worse than none — the shopper can't build a reliable mental model of whether "already resolved" items are grouped or not, and this reproduces on every real trip where items get resolved out of order (which is every real trip).
- **Fix**: Add an `ORDER BY` (ingredient id or display name) to the grocery-list query so same-name rows are always contiguous before clustering runs, or make `clusterByName` group by name across the whole aisle instead of assuming adjacency.
- **Suggested command**: `/impeccable harden`

**[P1] Aggregated quantities and unmatched-ingredient names leak raw internal fragments onto the list**
- **Why it matters**: Live-confirmed in the "Other" bucket: "neutral oil — 1005½ ml" (correctly summed from 1 quart + ¼ cup, but converted to a unit no one shops in, with an absurd half-milliliter of display precision), plus bare fragments like "boneless," "Reserved flour," "Reserved water" standing in as full item names. This is the content equivalent of the machinery the product principles explicitly forbid showing — internal extraction artifacts reaching the shopper's screen at the exact moment trust matters most, and a direct miss against the Maizah bar ("boneless" *what*?).
- **Fix**: Pick a shopper-appropriate display unit for volume aggregation instead of always normalizing to ml, and cap the fraction-glyph formatting to small magnitudes; route fragment-like unmatched names back through extraction with a lower-confidence flag rather than shipping them as literal items.
- **Suggested command**: `/impeccable harden`

**[P2] Bought/Skip/Undo and nearly every other control on the screen are undersized (dual-confirmed)**
- **Why it matters**: Measured live: "Bought" 60×28, "Skip" 45×30 (only 6px apart), "Undo" 30×16 (fails even WCAG 2.5.8's 24×24 AA minimum, not just the comfortable 44×44 bar), "Rebuild from plan" 114×20, store/shopper filter pills 74×24/72×24, and even "Quick-add item"/"Complete trip" land at 42px height. Bought/Skip is the single most-repeated interaction on the screen (up to 65 times a trip), performed one-handed, often with a cart — exactly the shape of a mis-tap.
- **Fix**: Increase vertical padding on Bought/Skip to reach ≥44px height and widen the gap between them; bump Undo, Rebuild, and the filter pills to the same floor.
- **Suggested command**: `/impeccable adapt`

**[P2] Sub-AA contrast on the text carrying quantities, degraded lines, and aisle labels (dual-confirmed)**
- **Why it matters**: Measured live: struck-through/resolved item names and aisle-label caps (`text-neutral-400`) both measure ~2.36:1 against the page background — below even the 3:1 non-text floor, let alone 4.5:1; quantity subtext (`text-neutral-500`) measures ~3.58:1. This is precisely the text a shopper needs to read fast in variable store lighting.
- **Fix**: Darken these to a neutral-600/-700 equivalent (matching the fix already applied elsewhere in the app), reserving the lightest neutrals for genuinely decorative use only.
- **Suggested command**: `/impeccable accessibility-review`

**[P3] "Staples you may be out of (239)" reads as a data bug, not a curated staples list — flag for investigation**
- **Why it matters**: Expanding the section shows specialty proteins like "Whole Snapper" and "Goat Meat (Bone-In)" alongside 239 total entries — close to the entire ingredient master, not a curated staples set. Even collapsed, the "(239)" badge is a visible, alarming number on this screen; if the underlying query is really "everything not currently in_stock" rather than a genuine staple flag, it will erode trust the moment someone opens it.
- **Fix**: Not a UI fix — check whether the server-side query filtering `list.staples` uses a real "staple" flag or just `in_stock = false`.
- **Suggested command**: `/impeccable harden`

## Persona Red Flags

**Casey (Distracted mobile)**: A 6px gap between 28-30px-tall Bought/Skip buttons, repeated up to 65 times per trip, is the textbook shape of a mis-tap in a moving cart.

**Sam (Accessibility-dependent)**: Two of the three text-color tiers used across the entire item list fail WCAG AA contrast, and the Undo control's 16px-tall hit target fails even the AA *minimum* target size, not just the comfortable one.

**Riley (Stress-tester)**: Resolving items out of order — exactly what a real trip does — is what exposes the Bell Pepper clustering failure. This isn't an edge case; it will happen on literally every real trip.

## Minor Observations

- No trip-progress indicator ("12 of 65") for a genuinely long list.
- Skip submenu items (~36px tall) are better than the primary buttons but still under the 44px floor.
- "Complete trip" wasn't exercised live in this pass (mutates real household list state, no visible confirmation step in code) — worth a deliberate, deliberate smoke test since it's the one plausibly-irreversible-feeling action on this screen.
- QuickAdd's substring search ("gar" → sugar, vinegar, garlic) is loose but harmless.
- Detector false positive: `gray-on-color` at `IngredientDetailModal.tsx:59` pairs classes from opposite branches of the same ternary that never co-occur at runtime.
- `overused-font` (live overlay) is an app-wide aggregate (nav bar, install banner), not specific to this file.

## Questions to Consider

- If `clusterByName`'s whole justification is the duplicate-Ginger bug, was it ever tested against a partially-resolved real list — the realistic mid-trip case — given the underlying query has no `ORDER BY` at all?
- Is ml really the right common display unit for volume aggregation in a household that shops at stores that sell oil in quarts and cups, not milliliters?
- Is "staple" computed as a genuine pantry-staple flag, or as "anything not currently in stock"? Would Sebastian recognize Whole Snapper as a staple?
- Should fragment-like unmatched-ingredient names ("boneless," "Reserved flour") ever reach a shopper's phone, or should they get a lower-confidence flag back in extraction first?
