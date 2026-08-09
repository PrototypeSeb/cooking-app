# Cooking App

Mobile-first PWA replacing a Notion meal-planning system for a two-person
household. Full spec: `docs/PRD.md` — read the relevant section before
building a feature. Do not re-derive decisions already logged there (§13).

## Current state (2026-08-09)

**Phases 0–4 are code-complete and deployed live**
(https://cooking-app-api.smorontablanco.workers.dev, passcode-gated).
**Phase 2's real exit criterion is met** — §8.4's non-negotiable two-phone
airplane-mode acceptance test passed on real hardware on the third attempt.
The first two attempts each found a real gap; see docs/PROGRESS.md's Phase
2B addenda. Per **D-26** (PRD §13), that test is now a required regression —
the queue/cache machinery must not regress — rather than the active bar for
new offline-adjacent work; see PRD §8.4a for the weak-network benchmark that
replaces it as the priority.

**Phase 4 (Create) shipped and deployed** — web import, clone & vary, manual
entry, Cook Mode, and photo capture (version `ba7473eb`, commit `a1f562c`) —
followed by two real-device follow-up fixes, both deployed together as
version `9d72636b`: six visual/parsing bugs found testing on Sebastian's
iPhone 15 Pro (commit `cb4578d`), and an expanded ingredient-unit vocabulary
to shrink the bare-count grocery bucket (commit `6477bbe`).

A **Phase 4 follow-up** (not a new roadmap phase) shipped Cook Mode's
step-length fit (the real 232+ recipe library, not short examples), the
photo resizer's real-photo rejection bug, the offline/weak-network reframe
above, and a new read-only ingredient-detail popup (commit `0ff88a3`).

An **`/impeccable` critique pass on the Grocery screen** then found two
live content-quality bugs in the "Other" bucket: mixed-unit volume/mass
sums always displayed in ml/g instead of a unit the household's stores
actually sell in ("1005½ ml" for 1 quart + ¼ cup oil), and unmatched
ingredient-extraction fragments ("boneless", "Reserved flour") shipped as
full grocery-item names. Fixed in `grocery/aggregate.ts` and
`src/lib/format.ts` (commit `ec0e91b`) — see docs/PROGRESS.md for the two
product-judgment calls made before implementing. Deployed together with
the Phase 4 follow-up above, both undeployed until this pass, as version
`b3045438`.

Two Phase 3 findings still worth knowing before touching pantry/grocery code:
- **A pre-existing Phase 2A bug made every grocery rebuild 500** whenever
  two planned meals required the same out-of-stock component (duplicate
  `grocery_item_sources` rows against its UNIQUE constraint). Fixed in two
  layers with six regression tests — read that section of PROGRESS.md
  before touching `grocery/generate.ts` or `grocery/aggregate.ts`.
- **D6's peanut rule was enforced by nothing** until migration 0004 seeded
  it, and the pork rule was missing six genuinely-pork ingredients until
  0005. Both are now verified end-to-end against the real library.

Read docs/PROGRESS.md for exactly what each phase shipped/stubbed before
starting anything new — don't re-derive any of this from the code.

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
  cache at ~50MB. The §8.4 airplane-mode test has passed on real hardware
  and stays a **required regression** — don't weaken the write queue or
  cache — but per D-26 it's no longer the active bar for new work.
- **Weak network is the active bar for new offline-adjacent work** (PRD
  §8.4a). The real store condition is slow-and-connected, not disconnected —
  new work is measured against a bad-wifi benchmark (grocery list readable
  in <1s from cold launch, no spinners on check-off), not airplane mode.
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
