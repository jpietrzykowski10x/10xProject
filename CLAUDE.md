# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository notes (not synced by 10x-cli — safe to edit)

Everything between the `BEGIN`/`END @przeprogramowani/10x-cli` markers below is overwritten by `10x get` / `10x sync`; put project-specific guidance here instead.

### Tripwires

- **No root `package.json`.** Two independent apps, no monorepo tooling — run every `npm` command from inside `frontend-subtracker/` or `backend-subtracker/`.
- **Node 24 is required** (Angular CLI 22 refuses Node < 22.22.3 / 24.15.0). The machine uses `fnm`, not `nvm`.
- **The backend is native ESM** (`"type": "module"`, `module: nodenext`). Relative imports must carry the `.js` extension (`import { AppModule } from './app.module.js'`), and `src/main.ts` uses top-level `await`.
- **Every frontend route is prerendered at build time** — `src/app/app.routes.server.ts` maps `'**'` to `RenderMode.Prerender`. Routes that depend on the logged-in user or live data need an explicit `RenderMode.Server` (or `Client`) entry, or they will ship stale HTML. Today `register`, `sign-in`, `auth/verify`, `subscriptions`, `dashboard`, `budget`, `account`, `admin/users` and `admin/users/:id` are `Client` (the admin pages sit behind `adminGuard`: `ADMIN` or `SUPER_ADMIN`; a new `authGuard` or `adminGuard` page also goes into `GUARDED_ROUTES` in `e2e/http/render-modes.e2e-spec.ts`); `/` is the exception among `guestGuard` routes: it is `RenderMode.Server` with `Cache-Control: private, no-store`; on the server `guestGuard` forwards the `subtracker_session` cookie to `GET /auth/session` and redirects a signed-in visitor before any HTML is sent (no cookie = no API call). `/auth/session` is excluded from the HTTP transfer cache in `app.config.ts`.
- **Recurring rules live in @context/foundation/lessons.md** — follow them when planning and implementing.
- **Backend auth, roles, CORS and mail patterns live in `context/foundation/backend-patterns.md`** — read it before planning or implementing any slice that touches sign-in, sessions, guards, roles, CORS or e-mail (S-01, S-09 first). Roles are a separate `role` + `user_role` table pair, not a column on `user`.
- **Production PostgreSQL is `C.UTF-8` (collate and ctype), local databases are `Polish_Poland.1250`.** Text sorted in SQL needs `COLLATE "pl-PL-x-icu"` (`POLISH_COLLATION`, `src/shared/database/`), and case-insensitive uniqueness uses an application-folded key column (`toNameKey`), not `lower()` in SQL. Local e2e tests will not catch a sorting mistake here; only the CI job `backend-e2e` (Postgres 16 on `C.UTF-8`) does.
- **The frontend turns an API 401 (outside `/auth/`) into a redirect to `/sign-in`** (`auth/session-expired.interceptor.ts`); a page never has to handle an expired session itself. Adding a subscription has no route of its own: it is one "adding" state on `/subscriptions` (panel on desktop, full content area on the phone). The list's order, filters and page live in the address of `/subscriptions` (`?sort=&category=&status=&page=`, read and written only by `subscriptions/subscription-list-query.ts`; 25 rows per page, the fields above the table, the paginator under it), so a reload or a link restores the view.
- **Manual-test helpers live in `dev-local/`** (committed), never in system temp folders. No secrets or personal data in them: credentials come from `backend-subtracker/.env`, an account e-mail is an argument (or `DEV_USER_EMAIL` in `.env`), session tokens are never written to disk. E.g. `node --env-file=.env ../dev-local/test-session.mjs create|seed|cleanup [email]` (run from `backend-subtracker/`) makes a temporary session in `subtracker-db-dev` instead of signing in by e-mail, adds sample subscriptions through the API, and removes both. Every script refuses to run unless `MODE=DEV` (`dev-local/local-only.mjs`); usage and rules for new scripts: `dev-local/README.md`.
- **`.claude/skills/10x-*`, `.claude/skills/{pack-init,setup-cicd,tf-registry}` (m5l4) and `.agents/skills/` are generated** by the `10x` CLI and git-ignored; don't hand-edit them. The exception is `.claude/skills/roadmap-project/`, a project-owned, committed skill. `.claude/skills/10x-impl-review-ci/` is generated but committed (a `.gitignore` exception), because `impl-review.yml` takes it from `origin/main` with `git archive`: refresh it with `10x get m5l3`, never edit it. `skills-lock.json` and `.claude/.10x-cli-manifest.json` track their provenance. Behaviour changes belong upstream in `przeprogramowani/10x-cli`.
- **Never request anything from Google**: IBM Plex Sans comes from `@fontsource`, icons are inline SVG, Angular Material is installed with `npm install`, not `ng add` (it adds Google Fonts).
- **Architecture details live in `context/foundation/architecture.md`** — read the section of the area before planning or changing it.

### Project

**SubTracker** — a web app for tracking personal subscriptions, with duplicate detection, budget alerts, and a subscription lifecycle state machine. How to run it: `README.md`. The specs live in `context/foundation/`:

- `prd.md` — requirements (structure defined by `.claude/skills/10x-shape/references/prd-schema.md`)
- `tech-stack.md` — stack decisions and the deployment plan; source of truth when this file and it disagree
- `context/changes/bootstrap-verification/verification.md` — how the apps were scaffolded and the audit at the time
- UI mockups — private claude.ai design canvas https://claude.ai/artifact/1GnVVi4MbScvb9CFMBT53J (owner-only; the chosen direction is row **F2**, other variants are rejected). The decisions taken from it are in `context/archive/2026-11-10-ui-foundation/change.md` (Notes); when the canvas and the repo disagree, the repo wins.

### Architecture

- **Frontend** (`frontend-subtracker/`): Angular 22, standalone components, SSR via `@angular/ssr` (`src/server.ts`, port `PORT`, default 4000), SCSS, Angular Material 22. Details: `context/foundation/architecture.md`, section „Frontend”.
  - Theme: only `src/styles/_theme.scss` (colours as `--st-*`), shared partials `_forms.scss` and `_notices.scss`; phone layout below 840px, with CSS media queries.
  - The window never scrolls (`100dvh` app-shell). A new page with a long list gives its root `flex: 1 1 0; min-height: 0` and the list its own scroll region.
  - Unknown errors go to `inject(ErrorReporter).report('<Context>', error)`; recognised answers (400, 404, 409, `account_blocked`) and any 401 are not reported, except a 401 from `GET /auth/session` in the guards (`{ unexpected401: true }`). A report or log never holds the query.
  - `/unavailable` must not be a lazy route. Test-only routes live in `src/app/e2e-routes.e2e.ts`, never in the production build.
- **Backend** (`backend-subtracker/`): NestJS 12, strict TypeScript, port `PORT` (default 3000), PostgreSQL via TypeORM (`src/database/`), env checked at startup (`src/config/env.ts`). Modules: `auth/`, `users/`, `mail/`, `subscriptions/`, `admin/`, `jobs/`, `health/`, `observability/`. Details: `context/foundation/architecture.md`, section „Backend”; patterns: `backend-patterns.md`.
  - Subscriptions and budget: sums and alerts are worked out on read, never stored; lists are sorted, filtered and cut in SQL with `id` last. Patterns: `backend-patterns.md`, section „Dane domenowe”.
  - Jobs: run at every start and on a cron (most daily) in `Europe/Warsaw`, always through `JobRunService.track`; a startup run that sends mail goes in the background, so SMTP cannot delay the deploy health-check. Rules: section „Cykl życia i zadania cykliczne”.
  - Mail: to users only through `MailService.sendToUser`; operator mail goes through a separate alert mailbox, required in PROD (`NOTIFICATION_SMTP_*`).
  - Refusals: mark a new one with `withDenial`, never log it yourself; ids and field names only. Rules: section „Logi błędów i odmów”.
  - Passwords (S-22): argon2 only through `src/shared/security/password-hash.ts` and outside transactions; a password never in a log, denial or mail. Every password check claims an attempt through `PasswordAttemptsService` first (S-23: 3 errors lock it, a link lifts it). Rules: section „Hasła”.
  - Accounts: a block goes through `AccountAccessService` under the user-row lock; roles are granted and revoked only by CLI scripts; deleting an account cascades from `user`, and its `mail` rows stay with an anonymized recipient.
- The two apps run as separate Node processes on separate subdomains of MyDevil (FreeBSD), so the API needs CORS and a session cookie scoped to the parent domain. GitHub Actions: `ci.yml` checks every branch except `main` and PRs into `main`; `impl-review.yml` reviews a PR labelled `impl-review` against its `plan.md` with `/10x-impl-review-ci` (Claude Code Action, secret `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token` on the owner's subscription, no API key; commits `reviews/impl-review.md` with `[skip ci]` and posts the verdict as the status `impl-review-ci/verdict`, then dispatches `ci.yml` on the PR branch so the required checks run on its `[skip ci]` commit (the PR ignores check runs of a dispatched run, so `ci.yml`'s job `pr-statuses` posts each job's result as a commit status of the same name; a new CI job goes into its `needs`); label `impl-review-override` lets a REJECTED verdict through) — every plan-based PR of M-2 gets the label; `deploy-*.yml` deploy on push to `main` (i.e. after a merge) by piping the `.mydevil/` package over SSH to `deploy/mydevil/deploy.sh`, which runs `npm ci --omit=dev` on the server (never ship Linux-built `node_modules` to FreeBSD). Work on a `change/<change-id>` branch, never commit straight to `main`.
- **API deploy has a short downtime**: stop the API, `pg_dump`, `migration:run`, swap, health-check on `/health`; on failure the database is restored from the dump and the previous version starts. Database dumps older than 180 days are deleted by `prune-backups.sh` (after an API deploy, after a restore and daily from crontab), which first takes a fresh dump when none is younger than 30 days. Details and manual restore: `deploy/mydevil/README.md`. The server scripts are uploaded by hand (`scp`), not by CI.
- **Config files**: `backend-subtracker/.env` (local dev) and `.env.mydevil` (template for the server's `~/apps/subtracker/api/shared/.env`) are both git-ignored; `.env.example` documents the keys.

### Commands

Plain commands (start, build, format, coverage): `README.md` and the README of each app. Below only those with a trap.

Frontend (`cd frontend-subtracker`):

- `npm test` — unit and component tests (`ng test`, Vitest via `@angular/build:unit-test`, `src/**/*.spec.ts`); `npm run test:ci` — the whole suite once per time zone (Warsaw, New York), as the CI job `frontend` runs it. How to add a test: `context/foundation/test-plan.md` §6.1–6.2.
- `npm run build:e2e` — build in the `e2e` configuration (production optimisation, local API on :3000) to `dist/frontend-subtracker-e2e/`; `npm run e2e` — Playwright browser e2e (`e2e/**/*.e2e-spec.ts`, projects `http` and `chromium`) against that build on :4000 and the real API, as the CI job `browser-e2e` runs it. Tests run on the build: re-run `build:e2e` after changing app code. Needs the local PostgreSQL and `backend-subtracker/.env` with `MODE=DEV` and `http://localhost:4000` in `CORS_ORIGINS` (comma-separated, not a JSON array; the config stops with a message otherwise); the API is never reused: it is always started from the backend build (`npm run build` there first) with empty `SMTP_HOST` and `NOTIFICATION_SMTP_HOST`, so mail goes to the console, and a running `start:dev` on :3000 must be stopped first (Playwright stops with "already used"). How to add an e2e test: `context/foundation/test-plan.md` §6.5.
- No lint target exists yet.

Backend (`cd backend-subtracker`):

- `npm run lint` — oxlint (type-aware)
- `npm test` — vitest unit tests (`src/**/*.spec.ts`); `npm run test:e2e` — e2e tests in `test/` (shared helper `test/support/e2e-app.ts`); `npm run test:cov` — coverage
- Single test file: `npx vitest run src/app.controller.spec.ts`; single e2e file: `npx vitest run --config ./vitest.config.e2e.ts test/<path>`
- `start:dev` and `test:e2e` need the local PostgreSQL (`database/create-local-databases.sql`) and `.env`. In CI the job `backend-e2e` runs `test:e2e` on Postgres 16 with `C.UTF-8` (like production) and a schema built by `migration:run`, so text sorting without `COLLATE` fails only there. How to add an API test: `context/foundation/test-plan.md` §6.4.

Database (`cd backend-subtracker`) — two local databases with the same owner:

- `subtracker-db-dev`: the app's database in `MODE=DEV`; `DATABASE_AUTO_SYNCHRONIZATION=true` lets TypeORM rebuild the schema from entities.
- `subtracker-db`: reference database, changed only by migrations; every `migration:*` script targets it (`POSTGRES_DATABASE`).
- `npm run migration:generate -- <Name>` — diff entities vs `subtracker-db` into `src/database/migrations/` (exit 1 with "No changes in database schema were found" when nothing changed); `npm run migration:create -- <Name>` — empty migration
- `npm run migration:run` / `migration:show` — apply / list on `subtracker-db`; `migration:revert` locally only, never in production

Formatting: @frontend-subtracker/.prettierrc, @backend-subtracker/.prettierrc.

### Skills installed here beyond the synced block

- `/10x-idea-check` (`.claude/skills/`) — pre-shaping check of whether an idea is worth shaping at all.
- `/10x-cli-setup` (`.agents/skills/`) — installs and troubleshoots the `10x` CLI itself; only relevant when downloads or auth misbehave.
- `/roadmap-project` (`.claude/skills/roadmap-project/`, ours, committed) — recomputes roadmap progress (items, must-have FRs, test-plan stages, streams) from `roadmap.md` and rebuilds the progress page with the dependency graph; the page URL lives in its `state.json`. Change the page in `scripts/build-roadmap-page.mjs`, never by hand.
- Skills from earlier lessons stay installed after the block moves on: `/10x-impl-review` + `/10x-lesson` (m2l3), `/10x-research` + `/10x-frame` (m2l4: research before `/10x-plan`, framing when a plan won't converge), `/10x-ui` (m2l5: audit and restyle a view that already renders).
- All lessons of modules 1–5 are downloaded (`10x sync --all --lang pl`, 2026-11-21). The course rules block below holds only the latest lesson (m5l5 since 2026-11-22); the m3l1 test-plan rules it replaced live on in `/10x-test-plan` and `context/foundation/test-plan.md`. The CLI hashes the block byte for byte against `managedRules.upstreamHash` in the manifest, so `CLAUDE.md`, `.claude/prompts/`, `.claude/config-templates/` and `.agents/skills/` are checked out with LF (`.gitattributes`; with CRLF every one shows up as a conflict on `10x sync`) and the block is never edited by hand or pasted from `get --print` — either one makes every later `10x get` skip it as `locally_modified`. Module 3: `/10x-tdd` + prompt `m3l2-ad-hoc-testing` (m3l2), `/10x-configure-hook` (m3l3; hooks already exist, `test-plan.md` §6.7 — audit, do not duplicate), `/10x-e2e-setup` + `/10x-e2e` (m3l4; Playwright is already set up in `frontend-subtracker/e2e/`, do not let setup overwrite it), `/10x-observability-audit` (m3l5). Module 4: `/10x-ray` (m4l1), `/10x-repo-map` (m4l2), `/10x-domain-distillation` (m4l5), prompts `m4l*`. Module 5: `/10x-opportunity-map` + `/10x-mom-test` (m5l1), `/10x-impl-review-ci` (m5l3), `pack-init`/`setup-cicd`/`tf-registry` (m5l4), `/10x-goal-implement` (m5l5), prompts `m5l*` and templates in `.claude/config-templates/`. Newer upstream versions of module 2 also added `/10x-new-plan` (m2l2) and `/10x-new-research` (m2l4).

### Known drift vs. the synced block

When the synced block and an installed `SKILL.md` disagree, the `SKILL.md` wins.

- `/10x-init` creates only `context/{changes,archive,foundation}/` with a `README.md` in each. `docs/reference/contract-surfaces.md` does not exist and nothing here creates it; `context/foundation/lessons.md` is created by `/10x-lesson`.
- `/10x-bootstrapper` scaffolds a single starter into the repo root; SubTracker's two sibling apps were an adaptation made during the run.

<!-- BEGIN @przeprogramowani/10x-cli -->

## Zestaw narzędzi AI 10xDevs — moduł 5, lekcja 5 (agenci asynchroniczni i zdalni)

Deleguj ograniczoną, zaplanowaną zmianę i wróć, aby ją przejrzeć. Kontrola nie znika; przenosi się do kontraktu zadania, konfiguracji sandboxa i końcowego przeglądu.

```
/10x-plan -> /goal + /10x-goal-implement (interactive or claude -p) -> review the commits and the manual checklist
```

### Router zadań — od czego zacząć

| Umiejętność | Użyj jej, gdy |
| --- | --- |
| `/10x-goal-implement <change-id>` | Zatwierdzony `context/changes/<id>/plan.md` powinien zostać wykonany bez nadzoru. Połącz go z `/goal <condition>`; zapisuje commit po każdej zielonej fazie i kończy się oczekującymi ręcznymi kontrolami. |
| `/10x-implement` | Chcesz samodzielnie kierować każdą fazą. |

### Twarde zasady

- **Deleguj wyłącznie zaplanowaną pracę.** Brak zatwierdzonego `plan.md` oznacza brak działania bez nadzoru.
- **Ogranicz każde uruchomienie.** Warunek `/goal` określa stan końcowy i limit tur.
- **Zielone uruchomienie nie oznacza ukończonej zmiany.** Przejrzyj commity i wykonaj ręczną checklistę przed mergowaniem.
- **Przyznaj sandboxowi tylko te sekrety i dostęp do sieci, których zadanie potrzebuje.**
- **Monitoruj równoległe i zdalne uruchomienia w jednym miejscu.** Uruchamiaj każdą sesję bez nadzoru w osobnym obszarze roboczym herdr, aby widzieć, którzy agenci pracują, są zablokowani lub skończyli, oraz interweniować z przeglądarki (konfiguracja w M2L6 Deep Dive).

<!-- END @przeprogramowani/10x-cli -->
