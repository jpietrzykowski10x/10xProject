# Sources: code

- repo_root: C:\Repositories\10xDevs\10xProject
- code_scope: . — two independent applications: `backend-subtracker/` and `frontend-subtracker/` (no monorepo tooling)
- head: 1e5c6ef (dirty: `context/map/` untracked — not code)
- path_alias: `be/` = `backend-subtracker/src/`, `fe/` = `frontend-subtracker/src/app/`

## Stack
- Backend: TypeScript, NestJS 12 (native ESM), TypeORM, PostgreSQL, class-validator DTOs, `@nestjs/schedule` cron jobs, nodemailer
- Frontend: TypeScript, Angular 22 (standalone components, signals, SSR via `@angular/ssr` + Express `src/server.ts`), Angular Material
- Tests: Vitest (both apps), Playwright (frontend browser/HTTP e2e)

## Layers
| layer | path patterns | notes |
|---|---|---|
| entry points | `be/**/controllers/*.controller.ts`, `be/admin/controllers/`, `be/health/health.controller.ts`, `be/**/*.scheduler.ts` (cron), `be/cli/*.ts` (CLI commands), `be/main.ts`; frontend routes `fe/app.routes.ts`, `fe/app.routes.server.ts`, guards `fe/auth/*.guard.ts`, `frontend-subtracker/src/server.ts` | REST API only; no queues or webhooks |
| application logic | `be/**/services/*.service.ts`, plus plain modules next to them in each feature folder (e.g. `be/<feature>/*.ts` without `.module`/`.controller`); frontend services and stores `fe/<feature>/*.service.ts`, `fe/**/*.store.ts` | rule functions often live as standalone `.ts` files beside the services, not in a separate domain layer |
| domain types | `be/**/entities/*.entity.ts` (TypeORM entities = the model), `be/**/*.types.ts`, `be/**/dtos/*.dto.ts`; frontend `fe/**/*.types.ts` | no separate domain layer: entities double as persistence models |
| persistence | `be/database/migrations/*.ts`, `be/**/entities/*.entity.ts`, queries in services (TypeORM query builder / repositories), `be/shared/database/` helpers | migrations are the schema of record |
| UI | `fe/pages/**` (pages), `fe/<feature>/**` (components, dialogs), `fe/layout/**`, `frontend-subtracker/src/styles/**`; user-facing copy is inline Polish text in templates and in `fe/**/*-labels.ts` files | no translation files (single language) |
| tests | `be/**/*.spec.ts` (unit, next to code), `backend-subtracker/test/**/*.e2e-spec.ts` (API e2e against Postgres), `fe/**/*.spec.ts` (unit/component), `frontend-subtracker/e2e/{browser,http}/*.e2e-spec.ts` (Playwright) | |

Feature folders (backend): `be/auth`, `be/users`, `be/subscriptions`, `be/admin`, `be/mail`, `be/jobs`, `be/health`, `be/watchdog`, `be/observability`, `be/shared`, `be/config`, `be/database`, `be/cli`.
Feature folders (frontend): `fe/auth`, `fe/subscriptions`, `fe/budget`, `fe/admin`, `fe/pages`, `fe/layout`, `fe/shared`.

## Excluded
| path | reason |
|---|---|
| `context/` (all of it) | documents — read by the docs agent only; includes `context/map/` and planning |
| `context/domain/` | this distillation's own output |
| `CLAUDE.md`, `README.md` | reference documents (docs agent only) |
| `.claude/`, `.agents/`, `skills-lock.json`, `.10x-cli.json` | agent configuration and course tooling, not the product |
| `.github/`, `deploy/`, `dev-local/` | CI, deploy and local manual-test scripts — developer tooling |
| `backend-subtracker/scripts/`, `frontend-subtracker/scripts/` | build/release helper scripts |
| `**/package-lock.json`, `**/dist/`, `**/node_modules/`, `backend-subtracker/.mydevil/` | lock files, build outputs, vendored dependencies (git-ignored) |
