# Cooking App

A mobile-first PWA replacing a Notion meal-planning system for a two-person
household — meal planning, a guided recipe picker, and an offline-capable,
store-routed grocery list. Full spec in [docs/PRD.md](docs/PRD.md); working
agreement and phase log in [CLAUDE.md](CLAUDE.md) and
[docs/PROGRESS.md](docs/PROGRESS.md).

## Stack

React + TypeScript + Vite (installable PWA) · Tailwind · Cloudflare Pages
(host) · Workers (API) · D1 (SQLite) · R2 (images + backups).

## Commands

```bash
npm run dev              # Vite dev server
npm run build             # typecheck + production build
npm run test               # vitest
npm run db:migrate         # apply D1 migrations (local)
npm run db:migrate:remote  # apply D1 migrations (remote)
npm run extract            # one-shot Notion extraction — needs NOTION_TOKEN in .env
npm run db:seed            # minimal raw loader — extracted Notion data → D1 (no transform)
npm run backup:restore     # restore D1 from the latest R2 backup
npm run deploy             # build + deploy to Cloudflare Pages
```

## Layout

```
src/            React app
workers/api/    Cloudflare Worker (D1 + R2 bindings, nightly backup cron)
migrations/     D1 SQL migrations           (workers/api/migrations)
scripts/        extract.ts · seed-raw.ts · restore.ts
data/           Notion export + raw images  (gitignored — see docs/PROGRESS.md)
docs/           PRD.md · PROGRESS.md
```
