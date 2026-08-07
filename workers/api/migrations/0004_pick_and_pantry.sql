-- Phase 3 — guided pick, breakfast rotation, pantry automation
-- (docs/PRD.md §6.4, §6.4.1, §6.6). Four additions, all decided in this
-- phase's plan (see docs/PROGRESS.md's Phase 3 section):
--
-- (a) pantry_state.updated_at. Every other mutable table gained this in
--     0003 for §8.4's last-write-wins conflict policy; pantry_state was
--     deliberately skipped then, on the reasoning that pantry edits are
--     low-frequency online settings-page actions outside the offline
--     shopping trip. That reasoning turns out to be incomplete: the
--     grocery `bought` / `skip — have it` actions (§6.5.2) write
--     pantry_state as a side effect, and `grocery.set_status` IS an
--     offline-queued op — so two phones shopping offline can already land
--     pantry writes out of arrival order, and the older one wins. This
--     column is what lets that write carry the same `WHERE updated_at <= ?
--     clientTs` guard as every other write in the system. NOT a trigger,
--     for the same reason 0003 gave: the timestamp that must win is the
--     client's, not the server's clock at apply time.
--
-- (b) breakfast_rotation — §6.4.1's "standing rotation, editable in
--     settings rather than re-litigated every Saturday." Breakfasts
--     auto-fill from this; it is the load-bearing half of §6.4.1.
--     `auto_joined` records the "accepted and cooked twice auto-joins the
--     standing rotation" path, so a hand-curated entry is distinguishable
--     from one the app added by observing use.
--
-- (c) breakfast_suggestions — the nudge's own memory. Needed for two of
--     §6.4.1's explicit design constraints: "never re-surfaces the same
--     option twice in a row" (read the last row), and the
--     accepted-and-cooked-twice promotion (count accepted rows whose
--     recipe has since been cooked). Also carries the cadence: the nudge
--     runs MONTHLY, not weekly — §6.4.1 required measuring the low-effort
--     breakfast pool before building, and the measurement came back 5
--     (25 breakfasts, 0 at cook_time <= 20, 5 tagged `Fast`) against the
--     PRD's own ~8 go/no-go threshold. Monthly is the PRD's stated
--     fallback for exactly this result; `suggested_at` is what enforces it.
--
-- (d) app_settings — a plain k/v store. Two keys today:
--     `breakfast_nudge_enabled` (§6.4.1's required off switch — "if it
--     becomes noise, it dies") and `staple_overdue_hint_enabled` (the
--     one remaining piece of §6.6 automation that can generate noise; see
--     the Phase 3 note in docs/PROGRESS.md for why the broader
--     pantry-automation kill switch D-3/R5 called for is not needed —
--     the cooked-meal decrement it would have governed is deliberately
--     not wired, and component expiry is derived from `expires_at` rather
--     than being a stored mutation, so it is inherently reversible).
--
-- One data seed, deliberate and load-bearing: a `never_recommend` rule
-- scoped to `peanuts`. D6 ("no peanuts, ever") has been enforced by
-- nothing since Phase 0 — `ingredients.contains_allergens[]` is `[]` for
-- all 389 rows and no `never_recommend` row existed, so the library is
-- currently peanut-free by accident rather than by construction. Phase 3
-- is the phase that ships a recommender, and a recommender that silently
-- cannot enforce its one absolute rule is worse than no recommender.
-- grocery/rules.ts already matches a rule by allergen scope as well as by
-- ingredient id (that was Phase 2A's resolution of the two-mechanism
-- ambiguity), so this row fires against ANY ingredient that is ever
-- tagged `contains_allergens: ["peanuts"]` — by §9.2's enrichment pass,
-- by Phase 4's web importer, or by hand. It needs no "Peanuts" ingredient
-- to exist first, which is what unblocks the standing §13 open question.
--
-- No new triggers, so this applies cleanly via plain `wrangler d1
-- migrations apply --remote` (0003 confirmed that the `execute --file`
-- workaround docs/PROGRESS.md records is specific to multi-statement
-- CREATE TRIGGER blocks, not to migrations generally). No table rebuilds
-- either — every change here is an ADD COLUMN or a CREATE TABLE.

-- ── (a) pantry_state.updated_at ─────────────────────────────────────────
-- Backfilled to epoch rather than CURRENT_TIMESTAMP: a row that has never
-- been written should lose every LWW comparison, not win the ones against
-- ops queued before this migration ran.
ALTER TABLE pantry_state ADD COLUMN updated_at TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z';

-- ── (b) breakfast_rotation ──────────────────────────────────────────────
CREATE TABLE breakfast_rotation (
  recipe_id   INTEGER PRIMARY KEY REFERENCES recipes(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL DEFAULT 0, -- rotation order; ties broken by recipe_id
  auto_joined INTEGER NOT NULL DEFAULT 0 CHECK (auto_joined IN (0, 1)),
                                          -- 1 = added by the §6.4.1 accepted-and-cooked-twice rule
  added_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_breakfast_rotation_position ON breakfast_rotation(position);

-- ── (c) breakfast_suggestions ───────────────────────────────────────────
CREATE TABLE breakfast_suggestions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id    INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  suggested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  outcome      TEXT CHECK (outcome IS NULL OR outcome IN ('accepted', 'dismissed'))
                                          -- NULL = surfaced, not yet acted on
);

CREATE INDEX idx_breakfast_suggestions_suggested_at ON breakfast_suggestions(suggested_at);

-- ── (d) app_settings ────────────────────────────────────────────────────
CREATE TABLE app_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO app_settings (key, value) VALUES
  ('breakfast_nudge_enabled', 'true'),
  ('staple_overdue_hint_enabled', 'true');

-- ── D6 enforcement seed (see file header) ───────────────────────────────
INSERT INTO household_rules (rule_type, ingredient_id, scope, note) VALUES (
  'never_recommend',
  NULL,
  'peanuts',
  'D6 hard rule. Scope-matched, not ingredient-matched: fires against any ingredient tagged contains_allergens ["peanuts"], so it needs no specific ingredient row to exist first. See grocery/rules.ts.'
);
