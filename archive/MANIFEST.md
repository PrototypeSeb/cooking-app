# Cooking App Archive — Manifest

This archive preserves historical Notion-era planning documents, architectural reviews, prompts, and source cookbook photography used during the initial conception and buildout of the cooking application.

> [!WARNING]
> **Quarantine Notice for LLMs & Search Tools**
> Files in this directory are historical reference only. They describe superseded Notion database schemas, obsolete extraction prompts, and early phase proposals that have already been integrated, superseded, or deployed to production.
> **Never cite or use schemas in this directory for active cooking-app feature development.** The canonical architecture and data model live in `../docs/PRD.md` and active migration scripts in `../workers/api/migrations/`.

---

## 1. Notion Migration & Early Phases (`notion-migration/`)

Documents from July–August 2026 covering the transition away from the Notion meal planning system to the standalone React/Cloudflare PWA.

| File | Description | Status |
|---|---|---|
| `Cooking-App-KICKOFF.md` | Initial architecture brief proposing the React PWA build to replace Notion. | **Superseded** — Shipped to production (`cooking.sebastianmoronta.com`). |
| `Cooking-Context-DRAFT.md` | Pre-PWA Notion database properties, schema dump, and relation architecture. | **Integrated** — Extracted into production D1 database via `npm run extract`. |
| `Cooking-Expansion-Phase2-3-Review.md` | Architectural review of pantry resolution, component graph walking, and isolated meal plans. | **Integrated** — Both Phase 2 pantry logic and Phase 3 planning shipped. |
| `Cooking-Taste-Profile-and-Completeness-Audit.md` | Audit of missing metadata across the 232 Notion recipes. | **Integrated** — Cleaned up during Phase 4 and Session 11 `/gaps` hub. |
| `Phase4-Cooking-Finish-Proposal.md` | Implementation proposal for web import, clone & vary, manual entry, cook mode. | **Superseded** — Shipped in commit `ba7473eb`. |
| `fable-meal-system-prompt-v2.md` | Assistant system prompt designed to query Notion databases. | **Superseded** — Notion meal system retired. |
| `recipe-import-prompt-v1.md` | Execution prompt from 2026-07-17 for Claude Sonnet to transcribe cookbook scans into Notion. | **Superseded** — Batch import completed. |

---

## 2. Historical Cookbook Source Scans (`cookbook-scans/`)

Contains original camera captures of physical cookbook spreads photographed in July 2026 for initial data entry into the Notion database.

| Directory | Content |
|---|---|
| `Recipes/Dominican Kitchen/` | 15 photographs of Dominican Kitchen recipes. |
| `Recipes/Nutrí Ninja/` | 11 photographs of Nutri Ninja smoothie/blend recipes. |
| `Recipes/Wok/` | 46 photographs of The Wok recipes and two-page spreads. |
| `Recipes/_wok_jpeg_scratch/` | Intermediate conversion scratch files from HEIC to JPEG. |

*Note: All corresponding recipes are now persisted in production D1 SQLite with standard source citations (e.g., `"The Dominican Kitchen, p. 118"`, `"The Wok, p. 142"`).*
