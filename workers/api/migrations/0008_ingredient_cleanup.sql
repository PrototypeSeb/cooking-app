-- Phase 8 — in-app ingredient cleanup (docs/PRD.md, Phase 7's "Held for
-- Phase 8" note in docs/PROGRESS.md). Three additions, all scoped with
-- Sebastian before this session started:
--
-- (a) ingredients.never_purchase — the never-buy flag for a real
--     ingredient record ("we have a standing jar of this, or we'll never
--     buy it, stop putting it on the list"). It is deliberately scoped to
--     grocery generation and the Pantry screen ONLY, and must never be
--     read by `pick/constraints.ts`. "I don't buy this ingredient" and
--     "this ingredient can never be recommended" are two different
--     household facts — the second one is D6 (no peanuts, ever; pork only
--     at lunch), enforced as a hard filter with real safety consequences,
--     and the first is a shopping-list preference with none. Collapsing
--     them would mean flagging a merely-disliked or already-stocked
--     ingredient as never_purchase silently made every recipe containing
--     it unrecommendable, which is not what anyone asking to stop buying
--     breadcrumbs would expect or want. See merge.test.ts's
--     "never_purchase is not a dietary rule" case, which asserts this by
--     proving `matchesRule`/`isNeverRecommend` do NOT fire from it.
--
-- (b) ingredients.updated_at — `ingredients` was the one mutable table in
--     the schema with no `updated_at` at all (0001 shipped it write-once
--     from the §9.3 transform; nothing since has needed to edit it from
--     the UI). Phase 8 is the first phase that does, including from the
--     read-only-until-now ingredient detail popup (§6.9), which is
--     reachable FROM THE GROCERY LIST — i.e. offline, mid-shopping-trip,
--     on either of two phones. That is exactly the situation migration
--     0004(a) found for `pantry_state`: 0003 first skipped its
--     `updated_at` on "low-frequency settings-page edits" reasoning, and
--     0004(a) had to correct it once `grocery.set_status`'s pantry side
--     effect turned out to be reachable offline after all. Same mistake,
--     same fix, applied to `ingredients` before it ships rather than
--     after a field report catches it: backfilled to epoch, not
--     `CURRENT_TIMESTAMP`, so a row that has never been explicitly
--     written LOSES every last-write-wins comparison rather than winning
--     the ones against ops that were queued before this migration ran.
--
-- (c) ingredient_text_rules — the actual fix for Phase 7's headline
--     finding: the grocery list's duplicate/junk lines are 261
--     `recipe_ingredients` rows with `ingredient_id IS NULL` (151 distinct
--     texts), not bad `ingredients` rows. Fixing it is mostly "teach the
--     app that this literal text means that ingredient" (or "never buy
--     this text"), not merging ingredient records. One row records one
--     decision about one normalized text:
--
--       * `normalized_text` is keyed by `normalizeForMatch` from
--         `shared/units.ts` — the SAME normalizer `import/match.ts` uses
--         to fuzzy-match imported recipe lines against the ingredients
--         master, deliberately NOT `grocery/aggregate.ts`'s weaker
--         `normalizeDisplayName` (which only trims and lowercases, and
--         exists for grocery-list clustering, a different job). Sharing
--         the importer's normalizer means a text decision made here
--         actually teaches the importer something (via the `aliases`
--         write in `ingredients/text-rules.ts`), not just this one screen.
--       * `action` is `'link'` (this text means a real ingredient —
--         `ingredient_id` is then required by the CHECK below) or
--         `'never_purchase'` (this text is junk / not worth buying —
--         `ingredient_id` stays NULL; this is the SAME never_purchase
--         concept as (a) above, just recorded against unlinked text
--         instead of a real ingredient row, since junk text by definition
--         has no ingredient row to flag).
--       * `linked_row_ids` exists because of a real trap documented in
--         `import/create-recipe.ts`'s `resolveDisplayText`: a
--         name-linked ingredient line writes `display_text` TOO (so that
--         a typo'd name degrades to a display line instead of tripping
--         `recipe_ingredients`' CHECK and losing the whole recipe). That
--         means a row can carry BOTH a real `ingredient_id` AND a
--         `display_text` that happens to equal some unrelated junk text
--         this table is trying to clean up. An unlink keyed purely on
--         normalized text would find that row too and wrongly sever a
--         link that was never part of this cleanup at all. Recording the
--         exact `recipe_ingredients.id`s this rule actually repointed is
--         what makes the reverse operation exact instead of a second,
--         riskier guess.
--
--     Why a rule survives as its own row instead of a flag on
--     `recipe_ingredients` directly: `npm run db:load` (scripts/
--     transform.ts) wipes and reloads `recipe_ingredients` from the
--     latest Notion/import snapshot on every run. A flag stored on that
--     table would vanish on the next `db:load` and this cleanup pass
--     would need re-doing by hand. A row keyed by normalized TEXT
--     survives that wipe and re-applies itself to any future
--     `recipe_ingredients` row that happens to carry the same junk text —
--     see `text-rules.ts`'s `buildLinkTextStatements`, which re-scans for
--     matching unlinked rows every time it runs rather than trusting a
--     stale id list, for exactly this "replay is self-healing" reason.
--     (Honestly: `db:load` also wipes and reloads `ingredients` itself,
--     so a `never_purchase` flag or an `aliases` edit made under (a)/(b)
--     above would be lost the same way. Not fixed here — `db:load`'s own
--     `assertSafeToWipe` guard already refuses to run against a database
--     with live plan/grocery data, which is every environment this
--     cleanup pass will ever run against, so that path is effectively
--     closed rather than actually safe by design. Flagging honestly
--     rather than pretending the survivability argument covers both
--     tables.)
--
-- Deliberately ABSENT: any merge tombstone / undo ledger for either the
-- text-rule actions above or `ingredients/merge.ts`'s ingredient merge.
-- Sebastian was asked directly during Phase 8's scoping conversation and
-- chose a plain confirm dialog backed by a hard delete/repoint, knowingly
-- overriding CLAUDE.md's "every destructive action is undoable" — the
-- same informed override already recorded for `recipe.delete` in Phase 6
-- (see `routes/ops.ts`'s `recipeDelete` doc comment). Do not "fix" this
-- back to a soft-delete/tombstone design without asking him again; it is
-- a deliberate choice, not an oversight this migration failed to make.
--
-- No triggers, no table rebuilds — every change below is a plain
-- `ALTER TABLE ... ADD COLUMN` or `CREATE TABLE`, so this applies cleanly
-- via plain `wrangler d1 migrations apply --remote` / `npm run
-- db:migrate:remote`, the same as 0003/0004/0007 before it. No
-- `execute --file` workaround needed — that workaround is specific to
-- multi-statement `CREATE TRIGGER ... BEGIN ... END` blocks, and there
-- are none here.

-- ── (a) ingredients.never_purchase ─────────────────────────────────────
ALTER TABLE ingredients ADD COLUMN never_purchase INTEGER NOT NULL DEFAULT 0
  CHECK (never_purchase IN (0, 1));

-- ── (b) ingredients.updated_at ─────────────────────────────────────────
-- Epoch backfill, not CURRENT_TIMESTAMP — see file header (b). A
-- never-written row must lose every LWW comparison, not win one against
-- an op that was already queued before this migration applied.
ALTER TABLE ingredients ADD COLUMN updated_at TEXT NOT NULL
  DEFAULT '1970-01-01T00:00:00.000Z';

-- ── (c) ingredient_text_rules ───────────────────────────────────────────
-- See file header (c) for the full reasoning on every column below.
CREATE TABLE ingredient_text_rules (
  normalized_text TEXT PRIMARY KEY, -- normalizeForMatch(display_text) — see file header (c)
  sample_text     TEXT NOT NULL,    -- one real example, for the UI to display ("Thinly sliced scallions")

  action          TEXT NOT NULL CHECK (action IN ('link', 'never_purchase')),
  ingredient_id   INTEGER REFERENCES ingredients(id), -- required when action = 'link', NULL when 'never_purchase'

  linked_row_ids  TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(linked_row_ids)),
                  -- recipe_ingredients.id values this rule actually repointed —
                  -- the create-recipe.ts display_text trap this reverses exactly
                  -- (see file header (c))

  created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z',
                  -- same epoch-backfill LWW reasoning as (b); irrelevant for a
                  -- freshly-created table (every row is written with a real
                  -- clientTs from the moment it's inserted) but kept consistent
                  -- with every other updated_at column in this schema rather
                  -- than defaulting it to CURRENT_TIMESTAMP as a one-off

  CHECK (action <> 'link' OR ingredient_id IS NOT NULL)
);

CREATE INDEX idx_ingredient_text_rules_ingredient_id ON ingredient_text_rules(ingredient_id);
