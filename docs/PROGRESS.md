# Progress

## Phase 0 — Foundation (2026-08-06)

### Shipped

**Repo.** Committed and pushed to `https://github.com/PrototypeSeb/cooking-app`.
The remote had a pre-existing GitHub-generated placeholder commit (a
one-line `README.md`); rebased Phase 0's commit on top rather than force-
pushing over it, keeping the real README. `.env`, `workers/api/.dev.vars`,
`data/notion-export/`, and `data/images-raw/` were confirmed absent from
`git status` before every commit in this phase, and the actual token/
passcode values were grepped for in the committed diff before pushing —
verified by hand each time, not assumed.

**Scaffold.** Vite + React + TS + Tailwind v4 (`@tailwindcss/vite`), Vitest +
Testing Library wired to `npm run test`. `manifest.json` declares
`"display": "standalone"` with valid 192/512 PNG icons — build and test
both verified passing. Icons are hand-generated placeholders (flat accent
square, no branding) via a zero-dependency PNG encoder
(`node:zlib` + hand-built chunks) — real icons are a Phase 5/design-pass
concern, not Phase 0's. No service worker / offline caching yet — that's
Phase 2 per the roadmap; Phase 0 only needed the manifest + installability.

**Cloudflare.** Namespaced explicitly, no defaults accepted:
- Pages project `cooking-app` — created, nothing deployed to it.
- D1 database `cooking-app-db` — created; schema migrated **locally only**
  (`--local`); remote is untouched (no deploy this session).
- Worker `cooking-app-api` — code written and tested via `wrangler dev
  --local`, never deployed. Bindings: `DB` (D1), `IMAGES` (R2),
  `APP_PASSCODE` (secret, local `.dev.vars` only — gitignored).
- R2 bucket `cooking-app-images` — created, after the user enabled R2 on
  the account (a one-time manual dashboard step only the account owner
  could do). Everything that depends on R2 (the nightly backup, the
  restore proof) was built and proven against Wrangler's **local** R2
  emulation first, before the real bucket existed — the bucket itself is
  currently empty; nothing's been pushed to it remotely yet since this
  session never deployed the Worker. Next session that touches remote
  data should re-run `npm run backup:restore -- --remote` once there's
  real remote D1 data worth backing up, to prove the same thing against
  the real bucket, not just local emulation.

**D1 schema** (`workers/api/migrations/0001_initial_schema.sql`) — all 15
tables from PRD §5.2, including the four `recipe_steps` timeline fields
(`duration_minutes`, `is_passive`, `depends_on_steps[]`, `station`) per
§6.12b/D-21. A few things beyond a literal transcription, all verified
working against real data, not just applied cleanly:
- `ingredients.is_specialty` is a real `GENERATED ALWAYS AS (...) VIRTUAL`
  column (`default_store IN ('GMart', 'Compare Foods')`) rather than an
  app-computed field — confirmed via query, and confirmed the restore
  script correctly excludes it from `INSERT`s (generated columns can't be
  targeted; the loader/restore scripts read `PRAGMA table_xinfo` to find
  insertable columns rather than hardcoding which ones are generated).
- Two triggers enforce "a component link must point at a recipe with
  `is_component = 1`" (`recipe_components`, `component_stock`) — tested,
  confirmed it rejects a bad insert. This is the exact drift class §4.8
  found in Notion (10 orphaned components, a 5-meal discrepancy); it's now
  structurally impossible in the new schema.
- `grocery_items` deliberately has **no** `UNIQUE(list_id, ingredient_id)`
  — §5.3 requires mismatched-unit lines to render separately ("5 cloves +
  1 tbsp minced"), so that constraint would have silently broken a
  requirement. Worth remembering if anyone's tempted to add it later.
- `unit` columns are deliberately unconstrained (no CHECK) — §5.3 specifies
  canonical-enum-plus-freeform-fallback, so constraining them would fight
  the spec.
- Two dietary-rule mechanisms exist in the schema and their interaction
  isn't resolved here: `ingredients.contains_allergens[]` (broad, any
  ingredient with an allergen) and `household_rules` (specific rule →
  specific ingredient). **Phase 3 (guided pick) needs to decide how these
  combine** — flagging now rather than guessing.

**Notion extraction** (`npm run extract`) — connectivity check first
(fails loudly by name), then full pull, page bodies, images, versioned
snapshot. Actually run against live Notion, twice:
- Counts matched the PRD's audit exactly: 193 meals, 39 components, 389
  ingredients, 1 meal-plan row.
- **Found and fixed a real bug before trusting the data:** the extraction
  initially read `page.cover` (Notion's page-level cover attribute) for
  images and got 9/193 meal covers instead of the expected 78. The actual
  image lives in a Files & Media **property** literally named `"Cover"`,
  not the page attribute — confirmed by inspecting a raw extracted row.
  Fixed and re-run: **78 meal + 8 component covers = 86/86**, matching
  §4.4 exactly. All 86 downloaded, verified non-empty, spot-checked one
  (a real food photo, not garbage/placeholder bytes).
- Page-body extraction uses `pages.retrieveMarkdown` (not manual block
  walking) for both Meals and Meal Components. 65/193 meals came back
  with non-empty body text against the PRD's stated ~53 "cookbook-sourced"
  count — not a bug, a looser definition (any non-empty markdown vs. the
  PRD's stricter "ingredients+quantities+numbered directions"). Flagging
  the gap rather than silently reconciling it; Phase 1's transform should
  look at what's actually in those extra ~12 before deciding if they're
  real recipes or stray notes.
- Uses `@notionhq/client` v5's newer `dataSources.query` API
  (`databases.query` no longer exists in this SDK version — databases now
  hold one or more data sources, queried separately). Confirmed by reading
  the installed SDK's type definitions rather than assuming the older API
  shape still worked.
- `data/notion-export/` and `data/images-raw/` are gitignored (pre-existing
  decision, not overridden) even though PRD §9.1 calls the JSON snapshot
  "the rollback point ... in the repo." The gitignore's own comment
  ("may contain private notes") is the more defensible call — the nightly
  R2 backup is the real durable rollback point instead, once R2 exists.

**Minimal raw loader** (`npm run db:seed`, `scripts/seed-raw.ts`) —
deliberately *not* the §9.3 transform (no unit normalization, no
cuisine cleanup, no component reconciliation, no ingredient-linking).
Just `title`/`slug` → `recipes`, `name` → `ingredients`, straight from the
latest extraction snapshot, so the backup/restore proof below has real
rows to work with instead of synthetic ones. Loaded 232 recipes (193
meals + 39 components) and 389 ingredients into local D1; one meal had a
blank Notion title and degraded to `"Untitled (<id>)"` rather than
crashing the load — same "never drop it" instinct as the grocery-list
parsing rule, applied here too.

**Backup + restore (§8.5) — actually proven, not just written.** Nightly
backup lives as a Cron Trigger (`0 8 * * *`, i.e. ~3am ET) in
`workers/api/src/backup.ts`, exporting every D1 table to JSON and writing
it to `cooking-app-images/backups/<date>.json` (reusing the images bucket
under a prefix rather than provisioning a second bucket — see the R2 note
above for why a second bucket wasn't created either way). Proof, run
against the real loaded data:
1. Fired the actual `scheduled()` handler via Wrangler's local cron
   simulator (`/cdn-cgi/local/scheduled`), not a hand-rolled substitute.
2. Confirmed the backup JSON landed in local R2 with all 15 tables and
   correct counts (232 recipes, 389 ingredients, 2 users).
3. **Deliberately deleted** all rows from `recipes`, `ingredients`, and
   `users` in local D1 — confirmed counts at zero.
4. Ran `npm run backup:restore` (`scripts/restore.ts`) — pulls the R2
   backup, wipes every table, reinserts every row, verifies row counts
   against the backup.
5. All 15 tables matched exactly. Spot-checked actual content, not just
   counts: `"Cajun Chicken Pasta"`, `"Greek Pizza Night"` and the one
   blank-title row all came back correctly, including the degraded title.

This is the strongest evidence Phase 0 has that the backup story isn't
theoretical — it was actually broken on purpose and actually recovered.

### Explicitly deferred (flagged, not forgotten)

- **Auth / passcode gate** — PRD §10's Phase 0 roadmap row lists "auth" as
  content, but there's no API surface yet to protect it. Deferred to when
  real routes exist (Phase 1+), per explicit confirmation this session.
  The one place a secret check already exists (`/internal/backup`, a
  manual trigger route) is gated on `APP_PASSCODE` as a stopgap, not a
  real auth system.
- **§9.3 transform** (unit normalization, cuisine dedup, component
  reconciliation, ingredient linking) — Phase 1 work, per explicit
  confirmation this session. The raw loader above is scaffolding for the
  restore proof only, not a shortcut version of this.

### What Phase 1 needs to know

- Real DB IDs and extraction mechanics all work — `npm run extract` is
  safe to re-run anytime (read-only, idempotent, versions each run).
- The `"Cover"` property gotcha (see above) — if anyone touches image
  handling again, remember it's a Files & Media property, not
  `page.cover`.
- The two dietary-rule mechanisms (`contains_allergens[]` vs
  `household_rules`) need a decision before the guided-pick recommender
  (Phase 3) is built, but that's not blocking Phase 1's read-only library.
- The 65-vs-53 body-count gap is worth a look before assuming all "has
  body" recipes are real cookbook recipes.
- Local D1 currently holds the raw-loaded data (232 recipes, 389
  ingredients, 2 users) from the minimal loader — Phase 1's real transform
  should probably wipe and reload from a fresh `npm run extract` snapshot
  rather than building on top of the raw-loaded rows.

## Phase 1 — Read-only recipe library (2026-08-06)

**Exit criterion met:** both phones can browse all 193 recipes — the app is
live at `https://cooking-app-api.smorontablanco.workers.dev`, passcode-gated,
verified end-to-end against real remote data (not just local).

### Shipped

**Migration 0002** (`workers/api/migrations/0002_transform_support.sql`) —
`recipe_ingredients.ingredient_id` made nullable + `display_text` added
(cookbook ingredient lines that don't match the 389-row master, e.g.
"dashi", now get a real row instead of being dropped or fabricated into the
master); `notion_page_id` added to `recipes`/`ingredients` for future
upsert-based reruns. Hit and fixed a real SQLite quirk before trusting it:
`DROP TABLE recipes` fails ("no such table: main.recipes") while *any*
trigger elsewhere in the schema references `recipes` in its body, even one
that never fires during the migration — reproduced against a scratch DB
first, fixed by dropping and recreating the three affected triggers around
the rebuild.

**The real §9.3 transform** (`npm run db:load`, `scripts/transform.ts` +
`scripts/transform/*`) replaces Phase 0's raw loader. Verified against the
§4 audit exactly: 232 recipes, 389 ingredients, 45 `recipe_components`
links, 1994 relation-sourced `recipe_ingredients` rows. Real reconciliation,
not guessed:
- The 5-meal `Requires Component?` discrepancy: the relation link is
  authoritative, the checkbox becomes `is_required`. All 45 links load.
- The "10 orphaned components" aren't drift — verified Notion's meal↔component
  relation is fully symmetric (45 pairs both directions); they're simply
  components no meal currently uses. Loaded as standalone recipes.
- Two enum mismatches between the schema (§5.2) and live data would have
  failed every affected row's constraint: `"Sams Club"` vs `"Sam's Club"`,
  `"Couple times a year"` vs `"Rare"`. Mapped in `taxonomy.ts`.
- §9.3's "drop `Recently Added` from Tags" was stale — it's a separate
  checkbox property in live data, never a Tag value. Nothing to drop.
- Parses the 59 recipes with real authored content (52 cookbook meals + 7
  cookbook components — not 53; one component body ("Shredded Chicken
  Filling") is a placeholder, "Not captured — page 46 wasn't photographed",
  detected and excluded rather than turned into a fake one-item recipe) into
  real `recipe_ingredients` amounts/units/groups and `recipe_steps`, scoped
  per-recipe to keep ingredient-line matching precise (~10-15 candidates,
  not all 389).
- **Found and fixed a real safety issue while validating the parser against
  actual data, not anticipated up front:** cookbook text contains "peanut,
  rice bran, or other neutral oil" (25×, generic frying-oil guidance) and
  two explicit `~~struck-through~~ (omitted — peanut allergy)` lines. A
  naive parser would have produced a literal "peanut" ingredient entry on
  a real recipe — directly contradicting CLAUDE.md's "no peanuts, ever."
  Fixed in `cookbook-parser.ts`; verified zero "peanut" mentions survive
  anywhere across all 654 parsed ingredient lines.
- **Separately found: no ingredient named after peanuts exists anywhere in
  the 389-row master.** The D6 hard rule has nothing to structurally attach
  to yet. The transform does **not** insert a null-`ingredient_id`
  `household_rules` placeholder (that would look like enforcement exists
  when it doesn't) — it warns loudly instead. **Needs a real ingredient
  added in Notion before Phase 3's recommender can enforce this.**
  `household_rules` did seed 6 pork rows (`solo_lunch_only`) and 1 shrimp
  row (`minimize`) against a hand-verified ingredient list, not a name
  regex — an earlier regex pass matched "Graham Crackers" as pork.
- 1 recipe still has a blank Notion title (`Untitled (...)`) — flagged for
  manual Notion cleanup, not silently patched.
- `scripts/seed-raw.ts` deleted; `npm run db:seed` → `npm run db:load`.

**Image pipeline** (`npm run images:build` / `images:upload`,
`scripts/images.ts`) — 86 source covers (1024×1024 PNG, 121 MB total) →
258 webp variants (thumb 320w / card 640w / full 1280w), thumb capped at
40 KB (§8.4/R11) via stepped-down quality, actual max landed at 32.2 KB.
R2 layout `recipes/<notion-page-id>/{variant}.webp`; `images.r2_key` stores
just the prefix so the Worker resolves the variant — no schema change
needed to add a variant later. Local upload runs sequentially (concurrency
crashed the local `workerd` binary — a real, reproducible native crash,
"std::terminate", when several `wrangler r2 object put --local` processes
open Miniflare's WAL-mode sqlite state concurrently); remote runs at
concurrency 8 against the real API, which is fine and fast.

**Worker API** (`workers/api/src/`) — one Worker now serves the built SPA
(`ASSETS` binding) *and* the API from a single origin, replacing Phase 0's
separate never-deployed Pages project (still exists, unused — same-origin
is what lets the passcode be a first-party cookie and `<img>` tags carry
auth for free). `auth.ts`: HMAC-over-a-fixed-claim session cookie keyed by
`APP_PASSCODE` — no session table, and rotating the passcode invalidates
every existing cookie for free. `routes/recipes.ts` + `routes/images.ts`:
list/detail/image-serving, all gated. Verified live against `wrangler dev`
before deploying: full auth flow (401/200 paths), tampered-cookie rejection
(confirmed via curl, not just `document.cookie` — HttpOnly correctly blocks
JS from touching it at all), real recipe content end-to-end.

**Frontend** (`src/`) — hand-rolled router (no dependency), passcode gate,
photo-forward 2-up library grid with filter sheet (meal type, cuisine,
cook-time slider with an explicit "unknown time" toggle for the 11 unset
recipes, attribute/equipment facets, has-photo/verified/show-components),
client-side search, and a recipe detail view (hero, grouped ingredients
with a serving-count scaler, numbered steps, source citation, required-
component links, an honest "No recipe written yet" state that still shows
known ingredients and any required component). Desktop/tablet gets a
master-detail split per §7.3; phone gets one screen at a time. No bottom
tab bar this phase — deliberate: 4 of 5 destinations don't exist yet, and a
dead-end nav tab is worse than no nav. Components hidden from browsing by
default (toggle to reveal) — they're real recipes now but shouldn't leak
into casual browsing.

Design process: read `docs/PRD.md` §7 first, wrote `PRODUCT.md` from it
directly rather than re-running a fresh interview (the PRD already answers
what init.md asks), confirmed the two genuinely-open choices (accent color:
deep sage; typeface: system stack) with the user in one round rather than
running the full concept-tournament — the brief already pinned Cook Well as
reference, and a pinned brief is exempt from the roll. `DESIGN.md` records
the built system. **Disclosed limitation:** this session's Browser pane
never composited frames (screenshot/click tooling errored consistently), so
the formal pixel-level finish review couldn't run. Verified instead via the
mechanical detector (clean, zero findings), full DOM/content inspection
against real data, and real interaction via dispatched DOM events. A
genuine visual pass — does the accent read right at a glance, is spacing
rhythm consistent — hasn't happened and is worth a short follow-up.

**Remote deploy — done, not simulated.** Both blockers Phase 0 flagged are
now actually exercised:
- `wrangler d1 migrations apply --remote` **fails** on migrations containing
  multi-statement `CREATE TRIGGER ... BEGIN...END;` blocks — a
  request to D1's remote HTTP API errors `incomplete input: SQLITE_ERROR`
  on the very first statement. `wrangler d1 execute --remote --file` (the
  same mechanism `transform.ts`/`restore.ts` already use) handles the same
  file correctly. Worked around by applying both migrations via
  `execute --file` and manually inserting the corresponding
  `d1_migrations` bookkeeping rows so future `migrations apply` runs see
  them as already applied. **If a future migration needs `--remote` and
  contains triggers/multi-statement blocks, use `execute --file`, not
  `migrations apply`, and record it in `d1_migrations` by hand.**
- **Found a second real bug only remote could reveal:** `backup.ts`'s
  table-export loop hit `D1_ERROR: access to _cf_KV.key is prohibited` —
  real D1 has a Cloudflare-internal `_cf_KV` system table that local
  Miniflare emulation doesn't have, so Phase 0's local-only backup/restore
  proof never caught it. Fixed by excluding the whole `_cf_*` namespace
  (not just naming `_cf_KV` specifically — future Cloudflare-internal
  tables should self-exclude). Backup and restore then re-proven against
  the real bucket: triggered a real backup (15 tables, 3709 rows), wiped
  via `backup:restore --remote`, all 15 tables matched exactly.
- `APP_PASSCODE` secret set (value chosen by Sebastian, never written to
  any file — piped directly into `wrangler secret put` via stdin). Flagged
  once that it's a short 4-digit code and there's no rate limiting on
  `/api/session` yet; Sebastian's call to make for a household-only gate.
- Cron trigger (`0 8 * * *`) deployed and confirmed present in the deploy
  output; not fired live this session (next real firing is the actual
  nightly schedule).
- Transient `error code: 1101` / stale `404`s immediately after each deploy
  turned out to be ordinary Cloudflare edge-propagation lag (~60-90s),
  confirmed by cache-busted requests returning correctly immediately and
  everything stabilizing on retry — not a real defect, noted so a future
  session doesn't chase it as one.

### Explicitly deferred (flagged, not forgotten)

- **§9.2 AI enrichment** — quantities/steps for the ~173 still-blank
  recipes, `substitutes[]`, refined `cook_time_minutes`, component
  `yield_*`. Deliberately out of scope: a read-only browse phase doesn't
  need it, and the honest "No recipe written yet" state is a permanent UI
  requirement either way, not a placeholder for this pass alone.
- **§9.5 real photo sourcing** — 146/232 recipes render a typographic
  placeholder card. Curation work, not code.
- **The D6 peanut rule has no ingredient to attach to** (see above) — needs
  a real "Peanuts" or similar ingredient added in Notion, then a
  `household_rules` row, before Phase 3's recommender can enforce it.
- **`contains_allergens[]` vs `household_rules`** — still unresolved from
  Phase 0, still not blocking (no enforcement exists yet either way).
- **The `GET /api/recipes` all-232-in-one-payload design** is a scale
  assumption (~40 KB gzipped today), not a permanent architecture — revisit
  if the library grows past roughly 1000 recipes.
- **No dark mode.** Not in the PRD; not invented. Light mode only.
- **No formal pixel-level visual QA this session** (Browser pane
  limitation, see above) — worth a short follow-up pass.

### What Phase 2 needs to know

- **Recipe ids are not stable across `db:load` reruns** — the transform
  always wipes and reassigns ids. `images.ts` re-resolves recipe ids by
  `notion_page_id` on every upload for exactly this reason; anything Phase
  2 builds that stores a raw `recipe_id` needs the same care, or needs to
  resolve through `notion_page_id` instead.
- **Rerun `images:upload` after every `db:load`** — `db:load` wipes the
  `images` table too (ids would otherwise dangle).
- The single-Worker-serves-everything decision (wrangler.jsonc's `assets`
  binding) means Phase 2's Plan/Grocery/Pantry routes are more `/api/*`
  additions to the same `index.ts`, not a new deploy target.
- Bottom tab bar (§7.2) should land in Phase 2 once Plan/Grocery exist —
  it was deliberately withheld this phase rather than shipped half-dead.
- `PRODUCT.md` and `DESIGN.md` (repo root) now exist — read `DESIGN.md`
  before touching visual work again rather than re-deriving the system.
- The `d1 migrations apply --remote` + trigger-block bug above will bite
  again the moment a Phase 2 migration adds another trigger and needs a
  remote apply — use `execute --file` and hand-record `d1_migrations`.
