# Design

<!-- impeccable:design-doc -->

## World

Restrained/Operate direction, brief-pinned to Cook Well (PRD §7.4) rather than rolled — confirmed with the user (accent color, typeface) instead of run through the concept tournament, since the brief already named a reference. Light mode only (no dark-mode requirement in PRD; the real use scene — kitchen counter, grocery aisle — is ordinarily well-lit).

- **Ground:** warm, low-saturation neutral scale (`--color-neutral-0` through `-900`), not cream/parchment — deliberately avoided the "warm family subject → cream + serif" default.
- **Accent:** deep sage/herb green (`--color-accent-50`–`-900`), used sparingly — active filter chips, the accent button, links, step numbers. Never a page-scale wash.
- **Type:** system font stack throughout (`-apple-system, Segoe UI, Roboto…`), confirmed with the user for zero web-font weight against the PWA offline budget. No display face.
- **Cards:** photography leads (`aspect-4/3`, `object-cover`), quiet metadata below, restrained typographic placeholder (title + cuisine only, no icon/illustration/hashed color) for the 146 of 232 recipes with no photo yet.
- **Chrome:** no bottom tab bar this phase (only one real destination exists); a sticky search/filter bar is the only persistent chrome. Filters live in a bottom sheet (mobile) / centered panel (desktop), not a page.

## Layout

- **Phone (< `lg`):** single column, one screen at a time — library grid or recipe detail, never both.
- **Tablet/desktop (`lg`+):** master/detail split — library stays mounted in a 420px left column, detail renders in the remaining space. Matches PRD §7.3's "iPad: two-pane" without a separate desktop-only build.

## Components

- `RecipeCard` — photo-forward grid item; cook time, cuisine, and an honest "No recipe written yet" line when `hasRecipe` is false.
- `RecipePlaceholderArt` — the no-photo state; purely typographic, same treatment everywhere (never per-recipe decoration).
- `FilterSheet` — meal type / cuisine (select), cook-time slider with an explicit "include unknown time" toggle, attribute/equipment pill facets (OR-within-group), photo/verified/show-components checkboxes.
- `PasscodeGate` — full-screen, single field anchored in the lower half of the viewport (thumb-first, PRD §7.1 principle 2), not centered.
- `RecipeDetail` — hero image or placeholder, origin badge, source citation, a `Requires` section for linked components (shown regardless of whether the parent has written steps), grouped ingredients with a serving-count stepper, numbered steps, notes. The `NoRecipeYet` state replaces ingredients/steps/notes but never the `Requires` section — a blank recipe can still have a real component dependency.

## States handled

Loading, error (network failure), 404 (unknown slug), empty search results, no-photo placeholder, no-recipe-yet (with and without known ingredients, with and without a required component), verified vs. not-yet-written content, unauthenticated (passcode gate) vs. tampered/expired session cookie (401 → gate).

## Known limitation, disclosed rather than silently skipped

This session's Browser pane could not composite frames (screenshot/click tooling errored consistently), so the formal pixel-level finish review (screenshot capture → `impeccable-finish-reviewer` subagent) could not run. Verification instead relied on: the mechanical detector (`detect.mjs`, clean pass, zero findings), full DOM/accessibility-tree inspection, `get_page_text` content checks against real data across every state above, computed-style checks for the responsive breakpoint behavior, and real end-to-end interaction via dispatched DOM events (search, filter toggling, client-side navigation through a real component dependency chain). A genuine visual pass (does the sage accent actually read as intended at a glance, is spacing rhythm consistent, does text wrap cleanly on real long titles) has not been done and is worth a short follow-up once the Browser pane is available.
