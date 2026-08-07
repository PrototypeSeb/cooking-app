-- Phase 2A — meal planning, grocery generation, shop mode (docs/PRD.md
-- §6.5–§6.7). Three additions, all discussed and decided in this phase's
-- plan (see docs/PROGRESS.md):
--
-- (a) grocery_items.ingredient_id becomes nullable, plus a new
--     display_name column — the exact same "never drop it" pattern 0002
--     applied to recipe_ingredients (see that migration's header), now
--     applied one hop downstream. 259 of 2253 recipe_ingredients rows are
--     display_text-only (no ingredients-master match); under 0001's
--     NOT NULL ingredient_id, those lines could never become grocery
--     lines at all — directly contradicting §5.3's "a grocery item must
--     never be dropped because its quantity couldn't be parsed." A
--     grocery_items row now means either "a real ingredient" (ingredient_id
--     set) or "this literal line of text" (display_name set) — never
--     neither, enforced by CHECK exactly as recipe_ingredients does.
--
-- (b) grocery_items.updated_at + substituted_ingredient_id, and
--     meal_plan_entries.updated_at. `updated_at` here is deliberately NOT
--     driven by an AFTER UPDATE trigger (unlike recipes.updated_at in
--     0001) — §8.4's conflict policy is "last-write-wins per item, keyed
--     by timestamp," and the timestamp that has to win is the client's
--     own `client_ts` from the op it sent (Phase 2B), not the server's
--     clock at apply time. The application sets this column explicitly on
--     every write for exactly that reason. `substituted_ingredient_id`
--     records what a "skip — substituting" action swapped in (§6.5.2),
--     the data that strengthens ingredients.substitutes[] over time.
--
-- (c) sync_ops — the idempotency ledger for the single write endpoint
--     (`POST /api/ops`) all of Phase 2A's mutations go through. Every op
--     carries a client-generated `op_id`; a duplicate hits this table's
--     PRIMARY KEY and is skipped rather than double-applied. Built now,
--     while everything is online, so Phase 2B's offline write queue is
--     purely additive — same endpoint, same idempotency guarantee, just
--     replayed from a local queue instead of called directly.
--
-- No new triggers. docs/PROGRESS.md records that `wrangler d1 migrations
-- apply --remote` fails on multi-statement `CREATE TRIGGER ... BEGIN...
-- END;` blocks — this migration is written to apply cleanly via that path
-- again rather than needing the `execute --file` workaround.
--
-- grocery_items needs a full rebuild (SQLite can't relax NOT NULL or add a
-- CHECK via ALTER); meal_plan_entries only gains a column, handled with a
-- plain ADD COLUMN. No trigger anywhere references grocery_items, so the
-- 0002 "drop triggers before DROP TABLE" workaround isn't needed here —
-- confirmed by inspecting every trigger in 0001/0002 before writing this.

PRAGMA foreign_keys = OFF;

-- ── grocery_items: rebuild for nullable ingredient_id + display_name ──────
CREATE TABLE grocery_items_new (
  id                        INTEGER PRIMARY KEY AUTOINCREMENT,
  list_id                   INTEGER NOT NULL REFERENCES grocery_lists(id) ON DELETE CASCADE,
  ingredient_id             INTEGER REFERENCES ingredients(id), -- nullable: see file header (a)

  display_name              TEXT, -- literal line text when there's no ingredients-master match
                                  -- (e.g. "warm water", "thinly sliced red pepper")

  amount_total              NUMERIC,
  unit                      TEXT,

  source                    TEXT NOT NULL CHECK (source IN ('from_meal', 'from_component', 'manual', 'staple')),
  store                     TEXT,
  aisle                     TEXT,

  status                    TEXT NOT NULL DEFAULT 'needed' CHECK (status IN ('needed', 'bought', 'skipped')),
  resolved_at               TEXT,
  resolved_by               INTEGER REFERENCES users(id),
  skip_reason               TEXT CHECK (skip_reason IS NULL OR skip_reason IN (
                              'have_it', 'substituting', 'not_needed'
                            )),
  substituted_ingredient_id INTEGER REFERENCES ingredients(id), -- set only when skip_reason = 'substituting' (§6.5.2)

  updated_at                TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, -- app-set per write; see file header (b)

  CHECK (ingredient_id IS NOT NULL OR display_name IS NOT NULL)
);

INSERT INTO grocery_items_new (
  id, list_id, ingredient_id, amount_total, unit, source, store, aisle,
  status, resolved_at, resolved_by, skip_reason
)
SELECT
  id, list_id, ingredient_id, amount_total, unit, source, store, aisle,
  status, resolved_at, resolved_by, skip_reason
FROM grocery_items;

DROP TABLE grocery_items;
ALTER TABLE grocery_items_new RENAME TO grocery_items;

CREATE INDEX idx_grocery_items_list_id ON grocery_items(list_id);
CREATE INDEX idx_grocery_items_ingredient_id ON grocery_items(ingredient_id);
CREATE INDEX idx_grocery_items_status ON grocery_items(status);

-- ── meal_plan_entries.updated_at ───────────────────────────────────────
ALTER TABLE meal_plan_entries ADD COLUMN updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- ── sync_ops ────────────────────────────────────────────────────────────
-- The idempotency ledger for POST /api/ops (see file header (c)).
CREATE TABLE sync_ops (
  op_id      TEXT PRIMARY KEY, -- client-generated
  type       TEXT NOT NULL,
  applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

PRAGMA foreign_keys = ON;
