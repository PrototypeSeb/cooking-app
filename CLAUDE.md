# Cooking App

Mobile-first PWA replacing a Notion meal-planning system for a two-person
household. Full spec: `docs/PRD.md` — read the relevant section before
building a feature. Do not re-derive decisions already logged there (§13).

## Current state (2026-08-07)

Phases 0–2 are code-complete on `main`, **deployed live**, and **Phase 2's
real exit criterion is met**: https://cooking-app-api.smorontablanco.workers.dev
(passcode-gated, verified on both phones), including §8.4's non-negotiable
two-phone airplane-mode acceptance test, which passed on real hardware on
the third attempt. The first two attempts each found a real gap — see
docs/PROGRESS.md's Phase 2B addenda for the full account: attempt 1 failed
because Phase 2B simply hadn't been deployed yet; attempt 2 found a real
bug (an unbounded fetch hanging instead of failing fast, compounded by no
error boundary anywhere in the app); attempt 3's "loaded very slowly"
report led to finding several *other* unbounded `fetch()` calls in the
offline path (the write queue, the service worker's image fallback, one
pre-existing in `AddToPlanSheet.tsx`) that a lying `navigator.onLine`
(a documented iOS Safari quirk) could hang indefinitely on, each fixed with
a shared bounded-timeout helper. That last fix is deployed but its actual
speed improvement is **unverified** beyond code review — this environment
can't reliably measure real click-to-response latency, so if Phase 3 or a
future session hears "still feels slow," treat it as open, not closed.
Read docs/PROGRESS.md for exactly what each phase shipped/stubbed before
starting Phase 3 — don't re-derive any of this from the code.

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
