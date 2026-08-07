# Cooking App

Mobile-first PWA replacing a Notion meal-planning system for a two-person
household. Full spec: `docs/PRD.md` — read the relevant section before
building a feature. Do not re-derive decisions already logged there (§13).

## Current state (2026-08-07)

Phases 0–3 are code-complete on `main`. **Phases 0–2 are deployed live**
(https://cooking-app-api.smorontablanco.workers.dev, passcode-gated) and
**Phase 2's real exit criterion is met** — §8.4's non-negotiable two-phone
airplane-mode acceptance test passed on real hardware on the third attempt.
The first two attempts each found a real gap; see docs/PROGRESS.md's Phase
2B addenda. The third attempt's "loaded very slowly" report led to bounding
every remaining unbounded `fetch()` in the offline path (a lying
`navigator.onLine` is a documented iOS Safari quirk), but that fix's actual
speed improvement is **unverified** beyond code review — this environment
can't measure real click-to-response latency. If anyone hears "still feels
slow," treat it as open, not closed.

**Phase 3 is NOT deployed.** Guided pick, the breakfast rotation + monthly
nudge, and the remaining pantry automation are built, tested (331 passing)
and verified locally, but shipping them needs `npm run deploy` plus a
remote `migrations apply` for **0004 and 0005**. Phase 3's exit criterion
("Sebastian stops opening Notion to choose meals") is behavioral and can
only be judged by using it for a real Saturday.

Two Phase 3 findings worth knowing before touching anything:
- **A pre-existing Phase 2A bug made every grocery rebuild 500** whenever
  two planned meals required the same out-of-stock component (duplicate
  `grocery_item_sources` rows against its UNIQUE constraint). Fixed in two
  layers with six regression tests — read that section of PROGRESS.md
  before touching `grocery/generate.ts` or `grocery/aggregate.ts`.
- **D6's peanut rule was enforced by nothing** until migration 0004 seeded
  it, and the pork rule was missing six genuinely-pork ingredients until
  0005. Both are now verified end-to-end against the real library.

Read docs/PROGRESS.md for exactly what each phase shipped/stubbed before
starting Phase 4 — don't re-derive any of this from the code.

## Stack
- React + TypeScript + Vite, installable PWA
- Tailwind
- Cloudflare Workers: one Worker serves the built SPA (via the `ASSETS`
  binding) *and* the API from a single origin — not a separate Pages
  project (Phase 0's Pages project exists but is unused; see
  workers/api/wrangler.jsonc's comment for why same-origin was chosen).
  D1 (SQLite) · R2 (images).
- One shared household passcode, session via an HMAC cookie
  (workers/api/src/auth.ts) — no per-user accounts.

## Commands
- `npm run dev` · `npm run build` · `npm run test`
- `npm run deploy` — builds the SPA and deploys the single Worker (`wrangler
  deploy`), which serves both the app and the API
- `npm run db:migrate` · `npm run db:load` — the real §9.3 transform (not a seed);
  always wipes and reloads recipes/ingredients/images from the latest
  `npm run extract` snapshot — re-run `images:upload` after every `db:load`
- `npm run images:build` · `npm run images:upload` — thumbnail pipeline + R2 upload
- `npm run extract` — one-shot Notion extraction (needs `NOTION_TOKEN` in `.env`)

## Non-negotiables
- **Offline shopping is P0.** The grocery list must work fully with no
  network. Home-screen PWA install is a functional requirement, not a
  nicety. Offline images are thumbnails only (≤40KB) — Safari caps
  cache at ~50MB.
- **Maizah is the acceptance test.** If a screen needs explaining, it's a bug.
- **Hide the machinery.** Sourcing types, override flags, and relation
  plumbing never appear during planning or shopping.
- **Dietary rules are enforced constraints, not tags.** No peanuts, ever.
  Pork only in lunch slots. These cannot be violated by any recommender.
  Enforced in `workers/api/src/pick/constraints.ts` as a **filter that runs
  before any scoring** — never as a weight, which a strong enough candidate
  could outvote. Anything new that must never be recommended goes there,
  not in `score.ts`.
- **A grocery item is never dropped** because its quantity failed to parse.
  Degrade to a name-only line.
- **Step-level timeline fields ship in the Phase 0 schema** — `duration_minutes`,
  `is_passive`, `depends_on_steps[]`, `station`. The UI that uses them is
  Phase 7, but they must be populated during the recipe-generation pass
  (PRD §9.2). Adding them later means regenerating all 140 recipes. See §6.12b.

## Conventions
- Server is the source of truth. Local storage is cache + idempotent
  write queue, never authoritative.
- Never convert mass↔volume when aggregating quantities. Show both lines.
- Every destructive action is undoable.
- Colocate tests with source.
- Secrets live in `.env`, which is gitignored. Never commit a token.

## Notion extraction notes
- Requires a Notion **internal integration** token, and each of the four
  Cooking databases must be explicitly shared with that integration —
  integrations see nothing by default. Database IDs are in PRD §14.
- Notion returns **signed S3 image URLs that go stale in about an hour**.
  They are reissued on every read, so nothing is lost permanently — but the
  script must download bytes in the *same run* that reads metadata. A
  collect-URLs-now-fetch-later design will hit dead links.

## Working agreement
- One roadmap phase per session (`docs/PRD.md` §10). Don't run ahead.
- At the end of each phase, append to `docs/PROGRESS.md`: what shipped,
  what's stubbed, what the next session needs to know. Next session reads
  that file, not the whole codebase.
- Ask before adding a dependency.
- Anything in PRD §2.2 (non-goals) is out of scope. Say so rather than
  building it.
- Push back on the spec if something looks wrong. Arguing now beats
  refactoring later.
