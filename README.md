# Cooking App

A mobile-first PWA replacing a Notion meal-planning system for a two-person
household — meal planning, a guided recipe picker, and an offline-capable,
store-routed grocery list. Full spec in [docs/PRD.md](docs/PRD.md); working
agreement and phase log in [CLAUDE.md](CLAUDE.md) and
[docs/PROGRESS.md](docs/PROGRESS.md).

**Live:** https://cooking.sebastianmoronta.com (passcode-gated). The
original `cooking-app-api.smorontablanco.workers.dev` address still
resolves but 301s here — one canonical origin is what keeps the installed
PWA in standalone mode (PRD §13, D-29).

## Stack

React + TypeScript + Vite (installable PWA) · Tailwind · one Cloudflare
Worker serving both the built SPA (via an `ASSETS` binding) and the API from
a single origin · D1 (SQLite) · R2 (images + backups). No separate Pages
deploy — see `workers/api/wrangler.jsonc`'s comment for why same-origin was
chosen over PRD §8.1's originally-separate Pages project.

## Commands

```bash
npm run dev                # Vite dev server
npm run build               # typecheck + production build
npm run test                 # vitest
npm run lint                 # oxlint
npm run deploy               # build + deploy the Worker (serves app + API)
npm run db:migrate           # apply D1 migrations (local)
npm run db:migrate:remote    # apply D1 migrations (remote) — see CLAUDE.md's
                              # note on a real quirk with trigger-bearing migrations
npm run extract              # one-shot Notion extraction — needs NOTION_TOKEN in .env
npm run db:load              # the real §9.3 transform — extracted Notion data → D1
                              # (always wipes and reloads; not a seed)
npm run images:build         # 86 covers → thumb/card/full webp variants
npm run images:upload        # upload variants to R2 + write `images` rows
                              # (run again after every db:load — see docs/PROGRESS.md)
npm run backup:restore       # restore D1 from the latest R2 backup
```

## Layout

```
src/            React app — router.tsx, pages/, components/, lib/
workers/api/    Cloudflare Worker (D1 + R2 + ASSETS bindings, nightly backup cron)
migrations/     D1 SQL migrations                (workers/api/migrations)
scripts/        extract.ts · transform.ts (+ transform/) · images.ts · restore.ts
data/           Notion export + raw/processed images  (gitignored — see docs/PROGRESS.md)
docs/           PRD.md · PROGRESS.md
PRODUCT.md      Durable product truth (impeccable skill's product record)
DESIGN.md       The built visual system, recorded from what actually shipped
```
