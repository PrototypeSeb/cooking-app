# Design

<!-- impeccable:design-doc -->

Current direction: **Blend, draft 3** (2026-08-19), implemented from
`Redesign C - Blend.dc.html` in the Claude Design project
`7bd2c005-3847-4423-9677-23bd0a5ce532`. The canvas is the brief — it was
pinned by the user rather than rolled through a concept tournament.

It replaces the Phase 1 "Restrained/Operate" direction wholesale. That
direction's world is recorded at the bottom of this file rather than
deleted, because two of its decisions were reversed on purpose and the
reasons are worth keeping.

## World

**Thesis: a pool of meals, not a calendar.** The household cooks what it
feels like, in any order; the app's job is to hold the week's meals, the
list they imply, and what's already in the freezer — not to schedule
anything.

- **Ground:** cool grey (`--color-neutral-50` `#f3f2f2`), pure white
  surfaces. Explicitly **no cream anywhere** — that is the sharpest break
  from the palette this replaces.
- **Accents, two, doing different jobs:** terracotta = *act on this*
  (primary buttons, quick-add, the grocery badge, "probably out"); sage =
  *this is settled* (checked-off items, progress, finish actions, active
  filter chips). A screen should never need both to mean the same thing.
- **Type:** Author over Figtree, and the split is by ROLE not by size.
  Author (weights 600/700 only) carries content — headings, recipe titles
  wherever they appear, grocery item names, sheet titles, primary button
  labels. Figtree carries interface — metadata, chips, counts, controls.
  This reverses Phase 1's "system stack, no web font, zero offline
  weight" decision — see the reversal note below.
- **Form:** white sections at 22–30px radii, pill buttons, 44px round
  controls, recipe artwork as a tinted tile with a soft organic blob and
  the cuisine overprinted in white.
- **Chrome:** four tabs around a raised terracotta + FAB — Home · Grocery
  · [+] · Recipes · Pantry. The + owns every create action in the app and
  is reachable from every screen. Active tab is a filled pill rather than
  a color change. Grocery carries the outstanding-item count.

### Color fidelity — where this departs from the canvas, and why

Three canvas hexes fail WCAG AA for normal-size text: white on `#c67139`
(3.61:1), white on `#7a8a5e` (3.73:1), and `#7d7979` on the ground
(3.85:1). Rather than drop the palette, **each role splits in two**: the
canvas hex stays for non-text fills (artwork, progress bar, status dots,
the big display numeral), which only owe the 3:1 graphical floor; a
one-step-deeper sibling carries anything with body text on it —
`accent-700 #a85a27` (5.06:1), `sage-700 #67754b` (4.97:1), `neutral-600
#6f6b6b` (4.71:1 on ground). At phone size they read as the same color.

**The neutral ramp inverted meaning** from the old palette: `neutral-400`
and `-500` are now near-white border tones, not mid-grey text tones. Text
starts at `-600`.

## Layout

- **Phone (< `lg`):** single column, one screen at a time.
- **Tablet/desktop (`lg`+):** master/detail split for Recipes only — the
  library stays mounted in a 420px left column. PRD §7.3's "iPad:
  two-pane" without a separate desktop build. Home/Pool/Grocery/Pantry are
  single full-width surfaces at every breakpoint.

## Components

- `RecipeTile` / `RecipePlaceholderArt` / `RecipeBlob` — the artwork
  system. A tile shows the photo when there is one and deterministic
  hashed-tint blob art when there isn't, with the cuisine overprinted the
  same way in both cases over a scrim. Before this, photographed and
  unphotographed recipes showed their cuisine in different places, so a
  mixed grid read as two card designs interleaved. `RecipeBlob` is the
  44px row avatar — a letter is legible at that size where a cropped
  photo of a finished dish is mush.
- `BlendIcons` — the canvas's icon set transcribed path-for-path, inline,
  no dependency. Every glyph is `aria-hidden`; call sites own the label.
- `Toast` / `useToast` — confirmation for actions whose result is
  off-screen (adding to the pool from two tabs away, skipping a grocery
  line into a collapsed drawer). Never the only signal for anything.
- `PlanEntryCard` — pool row: blob, title, meta, a cooked toggle and a
  remove. The cooked toggle is not in the canvas; it stays because
  `plan.set_status` feeds `times_cooked`, which the recommender scores
  against.
- `PlusMenu` — the "New…" sheet behind the tab bar's + . Four create
  actions collected from four different screens; the reason Home could
  drop its biggest button and still get faster to use.
- `QuickAdd` — two modes. `add` searches to put an item on the list;
  `out` searches to mark something out of stock, and does BOTH halves of
  that intent (sets the pantry status AND adds to the next list). The row
  meta says so rather than leaving the double effect as a surprise.
- `AddToPlanSheet` / `SubstitutePicker` — the other bottom sheets, at the
  same 34px top radius. All sheets are sized against the **visual**
  viewport (iOS Safari's keyboard shrinks only that, never the layout
  viewport a `fixed` element measures against).
- `FilterSheet`, `PasscodeGate`, `RecipeDetail`, `CookMode` — carried
  over; restyled by the token sweep rather than relaid out.

## States handled

Loading (skeletons shaped like the real screen, never a spinner — a
barely-visible "Loading…" read as "broken" on real hardware), error,
offline (honest per-screen: the grocery list works, the library and picker
don't and say so), empty pool, empty grocery list, everything-bought
("Cart's full!"), no-photo placeholder, no-recipe-yet, draft vs. verified,
unauthenticated vs. expired session.

## Verification

`blend-preview.html` + `src/blend-preview.tsx` mount the **real** app
against a stubbed `window.fetch` with realistic data. The app is
passcode-gated and the local-dev auth bypass is correctly blocked, so this
is how the screens get looked at without credentials. It stubs the network
and nothing else, and it cannot reach the shipped build (Vite's default
input is `index.html` only).

All six screens were walked at 375×812. Across two passes it found sub-44px
tap targets on seven controls and raw ISO dates on two screens — all since
fixed, and none caught by the test suite. Still unverified anywhere but real
hardware: safe-area behaviour on a notched iPhone, the iOS keyboard
sheets, and PWA install.

---

## Reversed from the Phase 1 direction, deliberately

Kept because both reversals overturned a decision that was reasoned and
confirmed at the time, not an accident.

1. **"System font stack, no web font, zero offline weight."** Blend leads
   with a content face, so two web fonts are now loaded — but the offline
   cost is paid off rather than accepted. They are **self-hosted** from
   `public/fonts/` (~76KB across four files), which makes them
   ordinary precached build assets rather than a third-party dependency in
   the critical path of a screen used in a grocery aisle. `font-display:
   swap` plus real fallback stacks means a cold load paints immediately
   regardless. The original "zero offline weight" concern was right; it is
   answered by where the files live, not by giving up the face.
2. **"A placeholder that tried to look 'fun' per-recipe would make the
   honest gap look like decoration instead of a to-do."** Already partly
   reversed in Phase 6 on user feedback ("using the recipes page without
   images is becoming a little tiresome"); Blend finishes the job. With
   146 of 232 recipes unphotographed, the majority state of the grid was
   unscannable, and scannability beat the principle. The art is
   deterministic per title — same recipe, same art, forever — so it still
   isn't decoration, it's identity.

Phase 1's original world, for the record: warm low-saturation neutral
ground (deliberately not cream), one deep sage accent used sparingly,
system type throughout, photography-forward cards with purely typographic
placeholders, and no bottom tab bar (only one real destination existed
then).
