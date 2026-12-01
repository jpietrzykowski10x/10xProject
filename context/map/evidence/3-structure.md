# Evidence: structure

Static import graph of tracked TypeScript, folded to capabilities with `context/map/.work/attribute.mjs`.
Production code only (tests are a separate edge set, used in "Test risks"). Raw data in `context/map/.work/`:
`edges-ts-frontend.csv`, `edges-ts-backend.csv`, `edges-typescript.csv` (both), `*-tests.csv`, `*.capabilities.csv`
(folded), `capability-fold.txt`, `metrics-*.md`, `capability-graph.mmd` (full, 63 edges), `test-risk.tsv`,
`unresolved-*.txt`.

## Graph sources

| Language / app | Source | Level | Confidence | Files parsed | Internal edges (runtime / type / build) | Blind spots |
|---|---|---|---|---|---|---|
| TypeScript, `frontend-subtracker` (Angular 22) | TypeScript 6.0.3 compiler API from the app's own `node_modules`: AST walk + `ts.resolveModuleName` with the app's `tsconfig.json` | 2 (toolchain) | high for imports; medium for type/runtime split | 159 tracked .ts/.mjs (incl. tests) | 180 / 22 / 1 (prod); 154 test edges | Angular templates (selectors, pipes) only seen through the `imports: []` TS import; SCSS `@use`; HTTP calls to the API (URL strings) |
| TypeScript, `backend-subtracker` (NestJS 12, ESM) | same, backend's own TypeScript 6.0.3, `nodenext` resolution | 2 (toolchain) | high for imports; medium for type/runtime split | 273 tracked .ts (incl. tests) | 408 / 64 / 0 (prod); 426 test edges | Nest DI by token (`@Inject(MAIL_TRANSPORT / OPERATOR_ALERTS / DEPLOYED_VERSION / BOOT_ID)`), `@Global()` `ObservabilityModule`, `APP_GUARD`/`APP_FILTER`/`APP_PIPE`, cron schedulers, DB-level coupling (FK `ON DELETE CASCADE`, SQL) |
| Shell (`deploy/mydevil/*.sh`), YAML (`.github`) | none | — | unknown | — | — | no graph; these call the apps by process / HTTP, not imports |

- Level 1 checked: no dependency rules in the repo (`.oxlintrc.json` has 2 rules, none about imports; no dependency-cruiser/madge config). Level 3: no dependency-cruiser, madge, skott or ast-grep installed.
- Unresolved relative imports: 0 in both apps. Dynamic `import()`: 11, all resolved, all in `frontend-subtracker/src/app/app.routes.ts` (lazy pages; kept as runtime).
- type vs runtime (evidence + heuristic): `import type` / all-`type` specifiers = 237 imports; another 50 imports classified `type` because every use of the imported name sits in a type position. With `emitDecoratorMetadata` (backend) a constructor parameter type or decorated member type counts as **runtime** (Nest DI metadata). `kind=build`: 1 edge (frontend root config file).
- Unmapped by `capabilities.tsv`: 0 files. **Attribution gap (evidence):** `frontend-subtracker/src/app/admin/` (4 .ts files: `admin.service.ts`, `admin-action-dialog`, `admin-labels.ts`, `admin.types.ts`; 15 edges) has no pattern and falls into `shared` via the `frontend-subtracker/src` prefix. It is admin code; the `shared` numbers below include it.

## Capability graph

Ca / Ce = number of *other capabilities* depending on / depended on (runtime). Edges = cross-capability runtime file edges.
All 362 cross-capability runtime edges; 60 of them start in config-as-code (Nest `*.module.ts`, `app.routes.ts`, `app.config*.ts`).

| Capability | Files in graph | Intra edges | In edges | Out edges | Ca | Ce | Instability | FE Ca/Ce | BE Ca/Ce |
|---|--:|--:|--:|--:|--:|--:|--:|---|---|
| shared | 57 | 19 | 134 | 35 | 10 | 7 | 0.41 | 8/6 | 9/2 |
| ops-monitoring | 35 | 39 | 60 | 31 | 10 | 3 | 0.23 | 8/1 | 9/3 |
| sign-in | 33 | 56 | 39 | 47 | 8 | 7 | 0.47 | 2/3 | 7/6 |
| subscriptions | 21 | 33 | 34 | 60 | 6 | 7 | 0.54 | 5/5 | 5/7 |
| budget-alerts | 15 | 16 | 19 | 39 | 6 | 5 | 0.45 | 5/4 | 3/4 |
| mail | 9 | 13 | 23 | 9 | 7 | 4 | 0.36 | — | 7/4 |
| platform | 10 | 13 | 14 | 19 | 7 | 6 | 0.46 | — | 7/6 |
| admin | 18 | 22 | 8 | 52 | 4 | 7 | 0.64 | 1/4 | 3/7 |
| categories-duplicates | 14 | 9 | 21 | 25 | 2 | 6 | 0.75 | 2/3 | 2/6 |
| account | 4 | 1 | 4 | 17 | 2 | 6 | 0.75 | 1/4 | — (in sign-in files) |
| lifecycle-reminders | 7 | 5 | 6 | 28 | 1 | 5 | 0.83 | 1/3 | 1/5 |

Grounded diagram — runtime edges with at least 5 file edges (25 of 63 capability edges; label = file edges):

```mermaid
graph LR
  subscriptions -->|27| shared
  admin -->|23| shared
  sign-in -->|21| shared
  ops-monitoring -->|20| shared
  shared -->|16| ops-monitoring
  budget-alerts -->|14| shared
  admin -->|14| sign-in
  sign-in -->|11| ops-monitoring
  budget-alerts -->|11| subscriptions
  budget-alerts -->|11| categories-duplicates
  shared -->|10| sign-in
  categories-duplicates -->|10| shared
  lifecycle-reminders -->|10| subscriptions
  subscriptions -->|10| categories-duplicates
  subscriptions -->|9| budget-alerts
  lifecycle-reminders -->|9| shared
  platform -->|9| ops-monitoring
  categories-duplicates -->|8| subscriptions
  ops-monitoring -->|8| mail
  account -->|6| sign-in
  subscriptions -->|6| ops-monitoring
  subscriptions -->|6| lifecycle-reminders
  platform -->|5| shared
  lifecycle-reminders -->|5| ops-monitoring
  sign-in -->|5| mail
```

Backend Nest module graph (evidence, 17 module→module edges): `app.module` → 8 modules; `admin` → `auth`, `subscriptions`;
`auth`, `subscriptions`, `health` → `jobs`; `auth`, `jobs`, `observability`, `subscriptions` → `mail`. Acyclic; `mail` is the module sink.

## Blast radius per capability

High-criticality first. "Contracts" = files of the capability imported by other capabilities (runtime).

| Capability | Incoming (who breaks) | Outgoing | Contracts others import | Transitive runtime reach (other-capability files) |
|---|---|---|---|---|
| sign-in (high) | admin 14, shared 10 (FE shell/routes/config), account 6, mail 3, platform 2, categories-duplicates 2, budget-alerts 1, subscriptions 1 | shared 21, ops-monitoring 11, mail 5, admin 3, account 3, platform 3, budget-alerts 1 | `users/entities/user.entity.ts` (Ca 20 files, 6 capabilities: every entity FKs it), FE `auth/auth.service.ts` (Ca 7), `auth/auth.module.ts`, `users/normalize-email.ts`, FE interceptors and `auth.guard.ts` | 51 |
| subscriptions (high) | budget-alerts 11, lifecycle-reminders 10, categories-duplicates 8, admin 3, platform 1, shared 1 | shared 27, categories-duplicates 10, budget-alerts 9, ops-monitoring 6, lifecycle-reminders 6, sign-in 1, mail 1 | BE `subscription.types.ts` (Ca 15, leaf), `subscription.entity.ts` (Ca 5), `subscriptions.module.ts` (Ce 17), `subscription-denials.ts`; FE `subscriptions.service.ts` (Ca 8: the one HTTP client for subscriptions, totals, forecast, cancel/resume and categories), `subscription.types.ts`, `subscription-labels.ts` | 86 |
| budget-alerts (high) | subscriptions 9, shared 4 (FE shell, routes), account 2, admin 2, sign-in 1, categories-duplicates 1 | shared 14, subscriptions 11, categories-duplicates 11, ops-monitoring 2, sign-in 1 | FE `cost-totals.store.ts` (Ca 8; imported by sign-in, account, subscriptions, shared), `cost-totals/cost-totals.ts`, `budget-alert.ts`; BE `services/budget.service.ts` (admin, subscriptions), `entities/budget-settings.entity.ts`, `dtos/budget-forecast.dto.ts` | 42 |
| admin (high) | sign-in 3, account 2, shared 2 (routes), platform 1 | shared 23, sign-in 14, ops-monitoring 4, subscriptions 3, platform 3, mail 3, budget-alerts 2 | `admin/admin-audit-insert.ts` + `admin-audit.types.ts` (imported by sign-in `users/role-grants.ts` and account deletion), `auth/services/account-access.service.ts` | 128 (pulls `subscriptions.module`, hence most of the BE) |
| account (high) | sign-in 3, shared 1 | sign-in 6, ops-monitoring 3, shared 2, budget-alerts 2, admin 2, mail 2 | `account-deletion.service.ts`, `delete-account.dto.ts` (wired by `auth.module` / `auth.controller`) | 32 |
| ops-monitoring (high) | shared 16, sign-in 11, platform 9, subscriptions 6, lifecycle-reminders 5, admin 4, categories-duplicates 3, account 3, budget-alerts 2, mail 1 | shared 20, mail 8, platform 3 | FE `shared/error-reporter.ts` (Ca 21 files, 8 capabilities), BE `shared/logging/denial.ts` (Ca 12, 6 capabilities), `log-format.ts`, `jobs/jobs.module.ts`, `job-run.service.ts`, `auth/auth-denials.ts` | 24 |
| platform (high) | admin 3, sign-in 3, ops-monitoring 3, mail 2, shared 1, categories-duplicates 1, lifecycle-reminders 1 | ops-monitoring 9, shared 5, sign-in 2, admin 1, mail 1, subscriptions 1 | `config/env.ts` (Ca 17 files, 7 capabilities), `database/database.options.ts` | 120 (composition root) |
| mail (medium) | ops-monitoring 8, sign-in 5, admin 3, lifecycle-reminders 3, account 2, platform 1, subscriptions 1 | shared 3, sign-in 3 (`user.entity`, `auth.constants`), platform 2, ops-monitoring 1 | `mail.module.ts` (4 capabilities), `mail.service.ts` (4), `mail.types.ts` (4), `auth/mail-templates.ts`, `mail.entity.ts`, `mail.transport.ts` | 13 |
| categories-duplicates (medium) | budget-alerts 11, subscriptions 10 | shared 10, subscriptions 8, ops-monitoring 3, sign-in 2, platform 1, budget-alerts 1 | `categories.service.ts` (Ca 4), `category-setting.entity.ts`, FE `unusable-category.ts`, `duplicate-warning-icon`, the two category dialogs on `/budget` | 29 |
| lifecycle-reminders (medium) | subscriptions 6 (module wiring + `subscription-lifecycle.ts`, cancel dialog) | subscriptions 10, shared 9, ops-monitoring 5, mail 3, platform 1 | schedulers and services wired by `subscriptions.module.ts`; FE cancel dialog | 42 |

## Cycles

Runtime, file level (evidence): **1 cycle, 2 files** — `backend-subtracker/src/users/entities/user.entity.ts` ↔ `user-role.entity.ts`
(TypeORM bidirectional relation, `() => User` targets; the `Relation<T>` pattern from lessons.md). No other runtime file cycle in either app.

Capability level: all 11 capabilities form one strongly connected component (FE: 9 of 9). Smallest real loops (bidirectional runtime pairs, file edges each way):

| Pair | A→B / B→A | Nature (inference) |
|---|---|---|
| subscriptions ↔ budget-alerts | 9 / 11 | one Nest module (`subscriptions.module.ts`) and one FE folder split into two capabilities; `subscriptions.service.ts` (BE) calls `budget.service`, `cost-totals`, `budget-forecast` |
| subscriptions ↔ categories-duplicates | 10 / 8 | same module split; categories are part of the subscription aggregate |
| subscriptions ↔ lifecycle-reminders | 6 / 10 | module wiring one way, domain types the other |
| shared ↔ ops-monitoring | 16 / 20 | backend `shared/logging`, `shared/alerts` are mapped to ops-monitoring but live in `shared/`; FE `app.config*` wires error handlers |
| shared ↔ sign-in | 10 / 21 | FE composition root (`app.routes.ts`, `app.config.ts`) and `app-shell` are mapped to shared |
| sign-in ↔ admin | 3 / 14 | `auth.module` wires `account-access.service`; `users/role-grants.ts` writes `admin-audit` |
| sign-in ↔ account | 3 / 6 | account deletion lives in `auth/` and is wired by `auth.module` / `auth.controller` |
| sign-in ↔ mail | 5 / 3 | `mail.service` reads `user.entity` (sends only to an active account) |
| budget-alerts ↔ categories-duplicates | 11 / 1 | `categories.service.ts` imports `budget-settings.entity.ts` |

Inference: the capability SCC comes from capabilities cut finer than the code's modules plus composition roots, not from code cycles (the file graph is acyclic apart from the entity pair).

## Broken boundaries

Intended layering (inference from folders and CLAUDE.md/lessons.md): BE `shared/` is a leaf without feature knowledge → entities/data → feature services → controllers/modules → `app.module`/`main.ts`; FE `shared`/`layout` → feature services/stores → pages → `app.routes`/`app.config`.

| Edge (runtime) | Count | Why it is against the layering | Label |
|---|--:|---|---|
| FE `auth/session-expired.interceptor.ts` → `subscriptions/cost-totals.store.ts` | 1 | the sign-in layer injects a budget feature store (`inject(CostTotalsStore)`, line 17) | evidence (edge) / inference (violation) |
| FE `layout/app-shell/app-shell.ts` → `cost-totals.store.ts`, `cost-totals/cost-totals.ts`, `auth.service.ts`, `auth/roles.ts`, `error-reporter.ts` | 5 | shared layout knows two features (budget totals in the shell, roles) | evidence / inference |
| FE `pages/account/*` → `cost-totals.store.ts` | 2 | account page reaches into budget state | evidence / inference |
| BE `users/role-grants.ts` (sign-in foundation) → `admin/admin-audit-insert.ts`, `admin-audit.types.ts` | 2 | foundation layer writes the admin feature's audit table | evidence / inference |
| BE `subscriptions/services/categories.service.ts` → `entities/budget-settings.entity.ts` | 1 | categories depend on budget storage (same module) | evidence / inference |
| BE `admin/services/admin-users.service.ts` → `subscriptions.service.ts`, `budget.service.ts`; `admin.module` → `subscriptions.module` | 3 | admin reads other features through their services (not a contract layer) — acceptable but widens admin's reach to 128 files | evidence / inference |
| BE `shared/filters/safe-logging-exception.filter.ts` → `config/env.ts`, `shared/alerts/request-failure-monitor.ts` | 2 (+5 into `shared/logging`) | `shared/` is not a leaf: the global filter depends on env config and the alert monitor | evidence / inference |
| BE `shared/*` → any domain capability (subscriptions, sign-in, budget…) | 0 | — clean | evidence |

## Test risks

`test-risk.tsv`: spec / e2e files per capability (by test-file path) and mock calls (`vi.mock|fn|spyOn`, `useValue:`).

| Capability | Test files (BE unit / API e2e / FE unit / browser e2e) | Mock calls | Risk (inference) |
|---|---|--:|---|
| sign-in | 3 / 7 / 10 / 0 | 33 | BE tested through the full Nest app (API e2e); unit isolation hard: `auth.service.ts` Ce 17, reaches mail, jobs, denials |
| subscriptions | 4 / 4 / 9 / 3 | 30 | BE `subscriptions.module.ts` Ce 17, `subscriptions.service.ts` Ce 11 incl. budget and lifecycle → integration tests, not unit |
| budget-alerts | 5 / 3 / 5 / 2 | 3 | pure functions (`cost-totals`, `budget-forecast`) unit-testable; FE `cost-totals.store` is global state shared by 4 capabilities |
| admin | 4 / 3 / 2 / 1 | 12 | reach 128 files, pulls `subscriptions.module` → only realistic as API e2e |
| account | 0 / 1 / 2 / 1 | 7 | deletion relies on DB `ON DELETE CASCADE` — invisible to the import graph, only an integration test against Postgres proves it |
| ops-monitoring | 17 / 6 / 8 / 2 | 40 | most mocking in the repo; token-injected `MAIL_TRANSPORT` / `OPERATOR_ALERTS` make it mockable |
| mail | 6 / 0 / 0 / 0 | 5 | transport behind a DI token → unit-testable; no API e2e attributed |
| lifecycle-reminders | 3 / 3 / 1 / 1 | 2 | cron + DB + mail; integration |
| categories-duplicates | 3 / 1 / 5 / 1 | 26 | — |
| platform | 4 / 0 / 0 / 0 | 0 | deploy scripts (shell) have no graph and no TS tests |

Test edges into production (distinct test files): shared 75, subscriptions 55, ops-monitoring 54, sign-in 40, mail 22, categories-duplicates 20, budget-alerts 18, admin 14, platform 14, lifecycle-reminders 10, account 2.

## Centres and thin entry points

Load-bearing contracts (high Ca, low instability; evidence):

| File | Runtime Ca (files) | Ce | Capabilities depending |
|---|--:|--:|---|
| FE `app/shared/error-reporter.ts` (ops-monitoring) | 21 | 1 | 8 |
| BE `users/entities/user.entity.ts` (sign-in) | 20 | 1 | 6 |
| BE `config/env.ts` (platform) | 17 | 1 | 7 |
| BE `subscriptions/subscription.types.ts` | 15 | 0 | 4 |
| BE `shared/database/failure-code.ts` | 14 | 0 | 5 |
| BE `shared/logging/denial.ts` (ops-monitoring) | 12 | 0 | 6 |
| BE `shared/date/calendar-day.ts` | 12 | 1 | 4 |
| BE `shared/types/role-code.ts` | 11 | 0 | — |
| FE `subscriptions/subscriptions.service.ts` | 8 | 2 | 4 (API client for 4 capabilities) |
| FE `subscriptions/cost-totals.store.ts` (budget-alerts) | 8 | 2 | 4 |

Entry candidates (nothing imports them, evidence): BE `main.ts` (Ce 7), `database/data-source.ts`, 6 CLI scripts (`cli/watchdog.ts`, `operator-test-mail.ts`, `admin-grant|revoke`, `superadmin-grant|revoke`); FE `main.ts`, `main.server.ts`, `server.ts`.
Thin entry points (delegate only, inference): `main.ts` files, CLI role scripts (Ce 2 each → `cli/role-script.ts`), `app.module.ts` (Ce 15), `app.routes.ts` (Ce 14). Feature hubs with high Ce are the real cores: BE `auth.service.ts` (Ce 17), `subscriptions.module.ts` (Ce 17), `admin-users.service.ts` (Ce 12), `subscriptions.service.ts` (Ce 11); FE `pages/budget/budget.ts` (Ce 15), `pages/subscriptions/subscriptions.ts` (Ce 14), `subscription-form.ts` (Ce 13).

## Mechanical signals

- Config-as-code (rule 2): 99 runtime edges start in Nest `*.module.ts`, `app.routes.ts`, `app.config*.ts`; 60 of them cross capabilities (of 362 cross-capability runtime edges). A broken wiring fails at Nest bootstrap / Angular build — cheap coupling. platform's Ce and shared→{sign-in, budget-alerts, admin, subscriptions, account} FE edges are mostly this.
- Type-only (rule 9): 86 type edges in production (FE 22, BE 64); folded to capabilities 19 type-only edges, 0 type-only cycles. One extra 2-file cycle exists only with type edges: `subscriptions/services/trial-reminder.service.ts` ↔ `subscriptions/trial-reminder.ts`.
- Build (rule 1): 1 edge (FE root config file); no imports of `dist/`.
- Mapping artifacts: backend `shared/logging` and `shared/alerts` attributed to ops-monitoring (16 shared→ops edges); `account-access*` and account-deletion files live in `auth/` (sign-in→admin 1, sign-in→account 3 via `auth.module`/`auth.controller`); FE `app/admin/` attributed to shared (see Graph sources).

## Unknowns

- **Frontend ↔ backend coupling is HTTP, not imports (unknown in this graph).** FE clients: `subscriptions.service.ts` (`/subscriptions`, `/totals`, `/forecast`, `/:id/cancel|resume`, `/categories`), `budget.service.ts` (`/budget`), `auth.service.ts` (`/auth/*` incl. `/delete-account`), `admin.service.ts` (`/admin/users`). Request/response types are duplicated per app (e.g. both have `subscription.types.ts`); no shared contract or generated client — a drift between them is caught only by e2e tests.
- Nest runtime coupling not in imports: `@Global()` `ObservabilityModule` (DenialLog, `DEPLOYED_VERSION`, `BOOT_ID` injectable everywhere), token providers `MAIL_TRANSPORT`, `OPERATOR_ALERTS`, global `APP_GUARD` (session + roles), `APP_FILTER`, `APP_PIPE`; 5 cron schedulers (`auth-cleanup`, `watchdog-liveness`, `subscription-lifecycle`, `trial-reminder`, fatal handlers) run without a caller.
- Database-level coupling: account deletion by `ON DELETE CASCADE`, mail archive anonymisation, repositories registered per module (`TypeOrmModule.forFeature` — `admin` and `mail` both register `User`). Not visible as edges.
- Shell and YAML (`deploy/mydevil/*.sh`, `.github/workflows`): no graph; they reach the apps through processes, HTTP (`/health`) and files (`.deploy-info`, heartbeat).
- Angular template-only references and SCSS `@use` are not edges.
- Type/runtime split for imports used only as types relies on a heuristic AST walk (50 imports), not the type checker.
- External consumers: none expected (private app), the API's only known consumer is the in-repo frontend — `unknown (external)` otherwise.
- Tool worth installing (not installed, level 3): `dependency-cruiser` (rules for `shared/` must not import features, FE `auth/` must not import feature stores; can enforce the boundaries above in CI). `madge`/`skott` for a quick cycle check.

## Commands run

- `node <scratchpad>/ts-edges.cjs <repo> frontend-subtracker|backend-subtracker …` (TypeScript compiler API from each app's `node_modules`; produces `edges-ts-*.csv`, `unresolved-*.txt`)
- `node .claude/skills/10x-repo-map/scripts/graph-metrics.mjs context/map/.work/edges-typescript.csv [--modules context/map/.work/capabilities.tsv] --kind runtime|type|all [--emit mermaid]`, also on `edges-ts-frontend|backend.csv` and the `*.capabilities.csv` folds
- `node <scratchpad>/fold-csv.mjs`, `cap-fold.mjs`, `pairs.mjs`, `cfg.mjs`, `testrisk.mjs` (folding through `attribute.mjs`, pair listings, config-as-code count, test counts)
- `grep` for `@Inject(`, `provide:`, `@Global()`, `TypeOrmModule.forFeature`, `HttpClient`, API paths in FE services, the `CostTotalsStore` import in `session-expired.interceptor.ts`; `git ls-files` for file lists
