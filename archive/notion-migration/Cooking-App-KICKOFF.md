# Cooking App — Claude Code Kickoff Guide

**Companion to:** `Cooking-App-PRD.md`
**Date:** 2026-08-06

---

## 1. Project setup — start a new one

**Yes, new project. New folder. New CLAUDE.md. New git repo.**

Do not run this inside "Personal Organization." That project carries system-review docs for ten Notion systems, a top-down optimization blueprint, phase logs, and accumulated memory about Notion schema decisions. **Almost none of it helps you write a React app**, and all of it competes for context on every single message.

Three reasons the split matters:

1. **Token economics.** Standing project context is re-read constantly. Personal Organization's context is large and, for this work, ~95% noise.
2. **Claude Code wants a repo.** It works best rooted at a git repository with its own CLAUDE.md, its own commands, its own test suite.
3. **The portfolio argument (§12 of the PRD).** A clean standalone repo is showable. One buried inside a personal-Notion-organization folder is not.

**Suggested location:** `C:\Users\smoro\Claude\Projects\cooking-app\` — a sibling of Personal Organization, not a child.

---

## 2. What to bring over — and what to leave behind

### Bring exactly this — it's one file

| File | Destination | Why |
|---|---|---|
| `Cooking-App-PRD.md` | `docs/PRD.md` | The single source of truth. Referenced by path, never pasted. |

**That's the whole list.** Everything else the app needs is *generated* in Phase 0.

### ⚠️ Not yet created — Phase 0 produces these

**As of 2026-08-06, no data has been extracted from Notion and no images have been downloaded.** The PRD's audit numbers came from live *queries* against the Notion API, not from an export. Nothing is sitting on disk waiting to be copied.

| Artifact | Created by | Lands in |
|---|---|---|
| Notion data snapshot (193 meals, 39 components, 389 ingredients, 53 recipe bodies) | Phase 0 extraction script | `data/notion-export/` |
| The 86 existing cover images | Same script, same run | `data/images-raw/` |

**On image URLs:** Notion returns *signed* S3 URLs that go stale roughly an hour after they're issued. They are re-issued on every API read, so nothing is permanently lost — but it does mean the script must **download bytes in the same run that reads the metadata**. A two-pass approach where you collect URLs today and fetch them tomorrow will fail on dead links. That's a script-design constraint, not a deadline.

**Do not attempt the extraction by hand through a chat interface.** 700+ records and 86 binary downloads through individual tool calls is slow, expensive, and error-prone. This is precisely what a script is for: write it once, run it locally against the Notion API, no model in the loop.

### Deliberately leave behind

### Deliberately leave behind

- All System Review docs — they describe the Notion design being *replaced*
- `Notion-Top-Down-Optimization-Blueprint.md` — different project entirely
- `about-me.md`, the Fable prompts, taste-profile audits — the constraints that matter (no peanuts, pork solo-only, shrimp minimal) are already captured in the PRD
- Anything Notion-schema-related — after extraction, Notion is a read-only fallback, not a dependency

**The rule:** if a file wouldn't change a line of code, it doesn't belong in the repo.

---

## 3. CLAUDE.md — paste this into the new project root

Keep it short. CLAUDE.md is loaded every session, so it should carry *standing rules*, not content. Detail lives in the PRD and gets read on demand.

```markdown
# Cooking App

Mobile-first PWA replacing a Notion meal-planning system for a two-person
household. Full spec: `docs/PRD.md` — read the relevant section before
building a feature. Do not re-derive decisions already logged there (§13).

## Stack
- React + TypeScript + Vite, installable PWA
- Tailwind
- Cloudflare: Pages (host) · Workers (API) · D1 (SQLite) · R2 (images)
- One shared household passcode. No per-user accounts.

## Commands
- `npm run dev` · `npm run build` · `npm run test`
- `npm run deploy` — Cloudflare Pages
- `npm run db:migrate` · `npm run db:seed`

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

## Conventions
- Server is the source of truth. Local storage is cache + idempotent
  write queue, never authoritative.
- Never convert mass↔volume when aggregating quantities. Show both lines.
- Every destructive action is undoable.
- Colocate tests with source.

## Working agreement
- One roadmap phase per session (`docs/PRD.md` §10). Don't run ahead.
- At the end of each phase, append to `docs/PROGRESS.md`: what shipped,
  what's stubbed, what the next session needs to know. Next session reads
  that file, not the whole codebase.
- Ask before adding a dependency.
- Anything in PRD §2.2 (non-goals) is out of scope. Say so rather than
  building it.
```

---

## 4. Model strategy

Per [Anthropic's Claude Code guidance](https://support.claude.com/en/articles/11940350-claude-code-model-configuration):

| Model | Use for | In this project |
|---|---|---|
| **Sonnet** | Default. Features, tests, known bugs, refactors. Fast and cost-efficient. | The bulk of it — UI components, CRUD screens, styling, forms, the entire recipe library and browse surface |
| **Opus** | Deeper reasoning: architecture calls, cross-cutting refactors, hard debugging. Uses meaningfully more quota. | Schema design, the offline write-queue and sync logic, unit aggregation, the grocery generation engine, the migration transform |
| **Haiku** | Quick mechanical work — renames, boilerplate, log lines. | Cleanup passes |

**The main lever: `/model opusplan`.** Opus plans, Sonnet executes, and switching models does not clear the conversation — Sonnet still sees everything Opus produced. That's the best quality-per-token trade available and should be your default for any phase involving new architecture.

**Concretely:**

- Phases 0, 2, 3 (schema, grocery engine + offline, pantry automation) → **opusplan**
- Phases 1, 4, 5 (library UI, import screens, polish) → **Sonnet**
- Migration transform script → **Opus**, it's a one-shot you can't easily verify by eye

---

## 5. Token efficiency — the five things that actually matter

1. **One phase per session, then `/clear`.** Context is dominated by conversation history, not by CLAUDE.md. A session that has read twenty files and produced fifteen diffs carries all of it on every subsequent message. Phase boundaries are natural reset points.

2. **Reference files by path; never paste them.** Anything pasted sits in context in full for the rest of the session. `"read docs/PRD.md §6.5"` costs almost nothing and lets Claude read selectively. Pasting the PRD costs you its full length on every message thereafter.

3. **Make `docs/PROGRESS.md` the handoff.** Ending each phase with a written summary means the next session reads one short file instead of re-reading the codebase to orient. This is the single highest-leverage habit here.

4. **`/compact` when the window fills mid-task; `/clear` when the task is done.** Different tools. Compact preserves the thread; clear discards it.

5. **Don't re-litigate settled decisions.** The PRD has 21 logged decisions. If Claude proposes rethinking one, point at §13 rather than re-arguing it. Re-deciding is expensive and you already paid for it.

---

## 6. Session flow

| Session | Phase | Model | Output |
|---|---|---|---|
| 1 | Phase 0 — foundation | opusplan | Repo, Cloudflare stack, schema, extraction script run, **images downloaded**, backup + tested restore |
| 2 | §9.2 enrichment | Opus | 140 recipes generated *with step durations, passive flags, dependencies, stations* |
| 3 | Phase 1 — library | Sonnet | Browse, detail, images |
| 4–5 | Phase 2 — plan & shop | opusplan | Planning, grocery engine, offline, **airplane-mode test** |
| 6 | Phase 3 — pick & pantry | opusplan | Guided pick, pantry automation |
| 7 | Phase 4 — create | Sonnet | Import, clone, cook mode, photos |
| 8 | Phase 5 — harden | Sonnet | Polish, install onboarding, Maizah test |
| — | Phase 6 | — | One-month parallel run. No code. |

**Session 1 is urgent in a way the others aren't:** Notion's image URLs are signed and expire within roughly an hour. The extraction script must download bytes in the same run that reads metadata.

---

## 7. The kickoff prompt

Start a new Claude Code session in the new folder, run `/model opusplan`, and paste:

```
I'm building a mobile-first PWA to replace a Notion meal-planning system
for my two-person household. The full spec is at docs/PRD.md — read it
before doing anything else, then read CLAUDE.md.

This session is Phase 0 only (PRD §10). Do not start Phase 1.

Phase 0 deliverables:
1. Initialize the repo — React + TypeScript + Vite, Tailwind, PWA manifest
   configured for standalone display (this matters: PRD §8.4 explains why
   home-screen install is a functional requirement, not a nicety).
2. Cloudflare setup — Pages, Workers, D1, R2. Wrangler config, no deploy yet.
3. Implement the D1 schema from PRD §5.2 as migrations. Every field,
   including the step-level timeline fields — they're needed in Phase 0
   even though the timeline UI is Phase 7 (§6.12b explains the ordering).
4. Write the Notion extraction script. Source IDs are in PRD §14. It must:
   - pull all four databases with full property values
   - pull page bodies for the 53 cookbook-sourced recipes
   - DOWNLOAD all 86 image files to disk in the same run — Notion's signed
     URLs expire within about an hour, so downloading later is not an option
   - write versioned JSON to data/notion-export/
5. Nightly backup to R2, and a restore script. Prove the restore works
   against real extracted data before you call Phase 0 done.

Start by reading the PRD and giving me a plan. Flag anything in the spec
that's ambiguous or that you think is wrong before you write code — I'd
rather argue now than refactor later.

When Phase 0 is done, write docs/PROGRESS.md per CLAUDE.md.
```

**Why this prompt is shaped this way:**

- **Scopes to one phase and says so twice.** The most common failure is Claude helpfully racing ahead into Phase 1 and burning a session's context on work you can't yet review.
- **Points at the PRD by path.** No pasting.
- **Calls out the two ordering traps explicitly** — expiring image URLs and the timeline fields — because both are cheap now and expensive later.
- **Asks for a plan before code.** With opusplan, this is where Opus earns its cost.
- **Invites disagreement.** You want the spec's flaws surfaced in session 1, not in session 6.

---

## 8. Before you start — a 10-minute pre-flight

- [ ] Cloudflare account created (free tier)
- [ ] GitHub repo created — private is fine
- [ ] Node installed and current
- [ ] **Notion internal integration created, API token in hand** — this is the blocker most likely to stall session 1. Notion Settings → Connections → Develop or manage integrations → New internal integration. Then **share each of the four Cooking databases with it** (Notion integrations see nothing by default). Database IDs are in PRD §14.
- [ ] Token stored in `.env`, and `.env` in `.gitignore` before the first commit
- [ ] `docs/PRD.md` copied into the new repo
- [ ] CLAUDE.md pasted in from §3 above
- [ ] Both phones and the iPad handy — you'll want the install test early, not at the end

> The Notion token is a hard dependency for the extraction script. Without it, session 1 stops at step 3 of 5.

---

## 9. One caution

PRD §12 exists for a reason: this is a multi-week build starting three weeks after Career Engine became your stated #1 priority.

**Time-box each phase.** Blowing a budget triggers a scope cut, not an extension. The launch bar is *"replaces Notion,"* not *"beats Cook Well"* — the moment Notion is retired, this moves to maintenance.

And make it count twice. Clean repo, a real README, and a short write-up of the 193-recipe migration turns this from a detour into something you can show.
