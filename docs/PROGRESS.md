# Progress

## Phase 0 — Foundation (2026-08-06)

### Shipped

**Repo.** `git init` done. First commit is staged next — **blocked on the
GitHub remote URL**, which wasn't provided (the repo already exists per the
brief, but `gh` isn't installed in this environment, so it can't be
discovered or created headlessly). `.env`, `data/notion-export/`, and
`data/images-raw/` are confirmed absent from `git status` before every
commit in this phase — verified by hand each time, not assumed.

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
- R2 bucket `cooking-app-images` — **not created.** The account returns
  `[code: 10042] Please enable R2 through the Cloudflare Dashboard` — a
  one-time manual enable only the account owner can click. Everything that
  depends on R2 (the nightly backup, the restore proof) was built and
  proven against Wrangler's **local** R2 emulation instead, which doesn't
  require the real bucket to exist. Once R2 is enabled, next session should
  run `wrangler r2 bucket create cooking-app-images` and re-run
  `npm run backup:restore -- --remote` once there's real remote data worth
  backing up.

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

### Blocked — needs the user

1. **GitHub remote URL** — not yet provided. First commit is staged and
   ready; nothing has been pushed anywhere.
2. **R2 not enabled on the Cloudflare account** — needs a one-time manual
   click in the dashboard (R2 → Enable R2). Once done: create the
   `cooking-app-images` bucket, then this phase's exit criterion ("restore
   proven") should be re-run once against the real remote bucket, not just
   local emulation, before fully trusting it in production.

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
