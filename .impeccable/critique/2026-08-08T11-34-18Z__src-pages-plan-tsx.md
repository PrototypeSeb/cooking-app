---
target: Plan (weekly planning + guided pick)
total_score: 24
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
timestamp: 2026-08-08T11-34-18Z
slug: src-pages-plan-tsx
---
⚠️ DEGRADED: single-context (subagent spawn for this task was denied by the permission classifier — spawning an isolated agent with instructions to use a live browser session on an app with authentication deliberately bypassed was flagged, correctly, as a sensitive pattern. Rather than reword the prompt to route around that gate, both assessments below were done directly in this context: Assessment A via live browser interaction — real data, real interactions, computed styles, not screenshots, since screenshot compositing is also broken in this session — plus source reading; Assessment B via the CLI detector.)

## Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 3 | Good: `EntryRow` dims to 60% opacity while a day-assignment write is in flight, Pick shows "Thinking…" while busy, both screens use shaped skeletons. No persistent "N of 7 assigned" progress signal on Plan though. |
| 2 | Match System / Real World | 3 | Plain language throughout ("Breakfasts fill themselves in from your rotation," "Haven't made it lately"). No real jargon leaks. |
| 3 | User Control and Freedom | 2 | Pick's reroll/lock/surprise is excellent control. Plan's "remove from plan" is immediate, unconfirmed, and has no undo — the one truly destructive action on the screen has the least protection. |
| 4 | Consistency and Standards | 2 | Day-chip / "+Add" / card patterns are visually consistent across Plan, Pick, and the library. But touch-target sizing is wildly inconsistent — the primary CTAs hit 44px, nearly everything else (day chips, Remove, steppers, Keep/Swap, cuisine chips) sits at 24–32px. |
| 5 | Error Prevention | 1 | No confirmation on removing a plan entry — a real mistake (fat-finger, one-handed, distracted) is unrecoverable. |
| 6 | Recognition Rather Than Recall | 2 | Cuisine chips and shortlist reasons are fully visible (good). `IngredientMultiSelect` (Use up / On special / Avoid) requires recalling and typing 2+ characters of an exact ingredient name with no browse option. |
| 7 | Flexibility and Efficiency | 3 | Reroll-one-without-losing-the-rest and Surprise-me genuinely serve two different user modes well. No bulk actions (e.g. assigning several entries to a day at once) and no keyboard shortcuts, but consistent with the rest of the app. |
| 8 | Aesthetic and Minimalist Design | 3 | Pick's 3-visible-inputs-plus-disclosure layout is restrained and well-judged. Plan's repeated 8-button day-chip row per entry gets visually loud at real household scale (9 dinner entries = 72 buttons in one section). |
| 9 | Error Recovery | 2 | Pick's offline/error copy is a genuine strength (specific, honest, reassuring — see Strengths). But there is no recovery path at all for an accidental plan-entry removal. |
| 10 | Help and Documentation | 3 | No dedicated help, but strong inline contextual copy ("Answer as much or as little as you like," "Breakfasts fill themselves in from your rotation") does the job without a separate affordance. |
| **Total** | | **24/40** | **Acceptable** |

## Design Specificity Verdict

**LLM assessment**: Pick.tsx is the more confidently *this product's own* of the two screens — its own code comment explicitly rejects a "seven-step wizard" as failing the Maizah test, and the shipped layout (3 visible inputs, "More options" disclosure, Surprise-me reachable without touching anything) is a real, considered answer to that stated constraint, not a generic form. Plan.tsx is more generic: a flat list of cards each carrying an identical 8-button day-picker row is a pattern that could belong to almost any scheduling tool, and it's a visible trade-off (real drag-and-drop was cut for time, per `docs/PROGRESS.md`) rather than a deliberate alternative design — the comment at `Plan.tsx:18-24` frames it as "the whole interaction" rather than as a considered replacement for the calendar-grid PRD §7.3 describes.

**Deterministic scan**: `detect.mjs` ran clean against `Plan.tsx`, `Pick.tsx`, `RecipePickerSheet.tsx`, and `IngredientMultiSelect.tsx` — zero findings. As with the Recipe Library pass, this confirms no mechanical anti-pattern (hardcoded color, saturated pattern, etc.) fired, but doesn't cover touch-target sizing, missing undo, or a currently-uninformative UI signal — all three below came from live interaction, not the scan.

**Visual overlays**: Not available — same screenshot-compositing failure noted in a prior session's `DESIGN.md` entry. Evidence instead came from live `getComputedStyle()` measurements against the real rendered DOM (more precise than a screenshot for exact pixel/contrast values, though it can't speak to overall visual rhythm the way a picture would).

## Overall Impression

Two screens with opposite lessons. Pick is the better-designed of the two — it already applies the progressive-disclosure fix the Recipe Library screen needed a critique pass to arrive at, and its reroll/lock mechanics are a faithful, well-built realization of the PRD spec. Plan is where the real problems live: touch targets across both screens sit well under the product's own thumb-first bar, but on Plan that undersizing lands on the one action with no undo (removing an entry), and the screen gets zero responsive treatment on the desktop/iPad surface PRD §7.3 explicitly names as where "the Saturday ritual runs." None of this needs redesigning the flow — the interaction model (tap a day chip to assign) is fine — it needs the targets, the confirmation, and the wide-viewport layout treated as seriously as the rest of the app already treats them.

## What's Working

- **Pick's progressive disclosure** (`Pick.tsx:19-33`, live-confirmed) — 3 visible inputs (how many / cuisines / effort mix) plus "More options," exactly the pattern that had to be retrofitted onto the Recipe Library's filter sheet last session. This screen got it right the first time.
- **Honest, specific offline messaging** (`Pick.tsx:271-278`, live-confirmed) — "Choosing meals needs a connection — it looks across your whole library" plus the reassurance "Your plan and grocery list still work offline" is a real example of disclosing a constraint without leaving a dead end.
- **Reroll genuinely only touches one card** (`Pick.tsx:228-237`) — live-verified: rerolling a single card kept the other 6 cards' recipes identical, matching PRD §6.4's "reroll any single card without losing the others" exactly.

## Priority Issues

**[P1] Touch targets well under the thumb-first minimum, on the app's own primary interaction**
- **Why it matters**: Live-measured on real rendered DOM: day-assignment chips 41×24px, the Remove (✕) button 13×24px, guided-pick steppers 32×32px, cuisine chips 76×28px, Keep/Swap 49×24px — all well below the ~44px minimum. This isn't decoration; day-chip tapping is explicitly "the whole interaction" per `Plan.tsx:18-24`'s own comment, on the exact one-handed/thumb-first use case PRD principle 2 exists to protect.
- **Fix**: Raise vertical padding on day chips, the Remove button, cuisine/equipment chips, and Keep/Swap to reach ≥44px effective height — same treatment already applied to Recipe Library's filter controls last session.
- **Suggested command**: `/impeccable adapt`

**[P1] Removing a plan entry is destructive, unconfirmed, and sits on the smallest target on the page**
- **Why it matters**: `Plan.tsx:36-41`'s `remove()` calls `submitOp('plan.remove_entry', ...)` immediately on click, with no confirmation and no undo — live-measured target is 13×24px, directly beside the tappable recipe title. This contradicts CLAUDE.md's "every destructive action is undoable" convention, which the Grocery screen already implements (`Grocery.tsx`'s undo pattern) but Plan does not.
- **Fix**: Either add a brief undo toast (matching Grocery's existing pattern) or require a confirm step before the entry actually leaves the plan, and widen the target regardless.
- **Suggested command**: `/impeccable harden`

**[P2] No responsive treatment on the desktop/iPad surface the Saturday ritual is supposed to run on**
- **Why it matters**: Live-measured at 1280px: the Plan screen still caps at `max-w-3xl` (768px) and centers, leaving ~250px empty on each side — the identical single-column list, same 24px-tall day chips, as phone. PRD §7.3 explicitly promises "iPad: two-pane... drag-and-drop planning shines here" and "Desktop: two/three-pane; the Saturday ritual runs here." `docs/PROGRESS.md` already discloses drag-and-drop was cut for time — this isn't a hidden bug — but it's worth surfacing as a live, measured gap between what's promised and what ships, especially since the undersized targets (P1 above) now have to carry the desktop ritual too, with no extra room used to compensate.
- **Fix**: At minimum, use the reclaimed width for something (a wider grid of entries, or a real day-of-week column layout) rather than leaving it as dead margin.
- **Suggested command**: `/impeccable adapt`

**[P2] The "Haven't made it lately" reason is currently meaningless — confirmed live on 100% of cards**
- **Why it matters**: Live-confirmed: all 7 cards in a real shortlist showed this exact reason, because the app is brand new and no real cooking history exists yet (all `timesCooked` are effectively 0). Right now this isn't a signal, it's noise repeated on every card — the opposite of PRD §6.4's intent for `reasons` to help someone judge a suggestion.
- **Fix**: Suppress a reason chip when it's true for every candidate in the current result set (cheap, no schema/data change) rather than showing it unconditionally.
- **Suggested command**: `/impeccable clarify`

**[P3] The "+Add" recipe picker (Plan) is much thinner than the Recipe Library for the same underlying task**
- **Why it matters**: `RecipePickerSheet.tsx` shows nothing until 2+ characters are typed — no recent/suggested list, no filters, no photos — a real step down from the browsing experience the Recipe Library was just polished into, for what's functionally the same "find a recipe" task.
- **Fix**: Not urgent, but worth a deliberate decision — either a lighter thumbnail grid of recent/popular recipes before typing, or accept the gap as an intentional "you already know what you want" shortcut.
- **Suggested command**: `/impeccable layout`

## Persona Red Flags

**Casey (Distracted Mobile)**: The exact failure mode this persona is defined by — a 41×24 day chip and, worse, a 13×24 Remove button, tapped one-handed while distracted, with zero recovery if the tap lands wrong. This is the same screen PRD explicitly wants to be fast and low-friction during a real kitchen/store moment, not just Saturday's sit-down session.

**Sam (Accessibility-dependent)**: The same undersized targets are a motor-access problem independent of "distracted" — sub-44px controls fail Sam for a different underlying reason (precision, not attention). Focus-visible styling wasn't re-tested this pass (already flagged as inconsistent on Recipe Library); worth assuming it recurs here given shared button styling conventions, but not asserted as confirmed.

**Alex (Power User)**: No bulk actions — assigning Sebastian's real 9-dinner week to specific days is 9 separate multi-tap interactions with no "assign the rest to remaining weekdays" shortcut, and no keyboard path at all. Reasonable for a two-person household tool, but worth naming since Alex is exactly who'd notice it during the actual Saturday ritual.

## Minor Observations

- The cuisine chip list (20 options) isn't alphabetically sorted, unlike the Recipe Library's `distinctCuisines` (which explicitly sorts A–Z) — may be intentional (frequency-order), but worth a deliberate choice rather than an accident of API ordering.
- `IngredientMultiSelect` (three stacked instances under "More options": Use up / On special / Avoid) and `RecipePickerSheet` implement near-identical "type 2+ chars, pick from a dropdown" search patterns without sharing a component — not urgent, but a real extraction opportunity.
- Plan's per-entry day-chip row repeats all 8 buttons (Unassigned + 7 days) on every entry — at real household scale (9 dinners) that's 72 buttons in one scrollable section; worth considering a more compact per-entry control (e.g. a single popover) if the list keeps growing.

## Questions to Consider

- Pick.tsx's own comment rejects a multi-step wizard because it fails the Maizah test — does Plan's every-entry-shows-all-8-day-buttons layout risk the same failure at real scale, just spread across scrolling instead of steps?
- Now that Pick has proven progressive disclosure works well in this app, should Plan borrow the same idea — a compact "Unassigned (N)" state with day-assignment opening in a lighter control, instead of every entry always showing the full day-chip row?
- Is "Haven't made it lately" worth showing at all before the household has actually cooked enough for staleness to differentiate anything — or should it simply be withheld until it's a real signal?
