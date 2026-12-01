# Evidence: history

Window 2026-09-21 (first commit) .. 2026-12-01 (HEAD 1e5c6ef), whole history, ~10 weeks. Buckets: ISO week
(2026-W39 .. W49; W41 has no commits; **W49 is partial**, Mon 30 Nov – Tue 1 Dec). Commits: 367 non-merge, 9 bot
commits excluded (`claude[bot]`, CI review reports), **358 counted**. File-change entries of counted commits: 2648,
of which 60 removed by the contract's noise filter → **2588 counted changes** (1708 outside docs-planning). One
commit is empty after the noise filter. The contract's 2659 entries included the bot commits (difference: inference).
Humans in window: 2 (owner 357 commits, one other author 1) — concentration is baseline, not finding (rule 6).

## Activity per capability

Attribution through `attribute.mjs` (`capabilityOf`). **Unmapped: 0 changes (0%).** No code paths were renamed in the
window (0 `R` entries outside `context/`), so no path folding was needed. Agent-authored as author: 0; **332 of 358
commits (93%) carry a `Co-Authored-By: Claude` trailer** — human commits, agent-assisted (rule 7: activity, not people).

| Capability | Changes | % all | % code (w/o docs) | Commits | Claude co-authored |
|---|---:|---:|---:|---:|---:|
| docs-planning | 880 | 34.0 | – | 339 | 313 |
| shared | 318 | 12.3 | 18.6 | 91 | 91 |
| platform | 282 | 10.9 | 16.5 | 99 | 98 |
| subscriptions | 274 | 10.6 | 16.0 | 66 | 66 |
| sign-in | 212 | 8.2 | 12.4 | 42 | 42 |
| ops-monitoring | 202 | 7.8 | 11.8 | 48 | 48 |
| budget-alerts | 155 | 6.0 | 9.1 | 29 | 29 |
| admin | 72 | 2.8 | 4.2 | 15 | 15 |
| categories-duplicates | 67 | 2.6 | 3.9 | 18 | 18 |
| mail | 59 | 2.3 | 3.5 | 20 | 20 |
| lifecycle-reminders | 46 | 1.8 | 2.7 | 16 | 16 |
| account | 21 | 0.8 | 1.2 | 8 | 8 |

Evidence: docs-planning touches 339/358 commits (95%) — every change ships with its plan/roadmap update (rule 8:
discussion, not a hot area). Among product capabilities, subscriptions leads (274 changes), then sign-in, ops-monitoring.

## Top files in top capabilities

(changes in window; all files below exist at HEAD — checked with `git cat-file -e`)

| Capability (distinct files) | Top files |
|---|---|
| shared (128) | `frontend-subtracker/src/styles/_theme.scss` 13, `frontend-subtracker/src/app/app.routes.server.ts` 12, `backend-subtracker/test/routes.e2e-spec.ts` 11, `backend-subtracker/test/support/e2e-app.ts` 10, `backend-subtracker/src/shared/filters/safe-logging-exception.filter.ts` 9 (+ spec 9) |
| platform (74) | `deploy/mydevil/README.md` 27, `.gitignore` 14, `backend-subtracker/src/app.module.ts` 14, `backend-subtracker/.env.example` 12, `frontend-subtracker/angular.json` 12, `backend-subtracker/src/config/env.spec.ts` 10 |
| subscriptions (53) | `frontend-subtracker/src/app/pages/subscriptions/subscriptions.ts` 18 (+ spec 16, html 15), `frontend-subtracker/src/app/subscriptions/subscription-labels.ts` 14, `backend-subtracker/src/subscriptions/services/subscriptions.service.ts` 13, `backend-subtracker/test/subscriptions/account-isolation.e2e-spec.ts` 11 |
| sign-in (65) | `backend-subtracker/src/auth/services/auth.service.ts` 10 (+ spec 9), `.../auth/controllers/auth.controller.ts` 8, `frontend-subtracker/src/app/auth/auth.guard.ts` 8, `.../pages/sign-in/sign-in.ts` 8, `.../pages/register/register.ts` 7 |
| ops-monitoring (73) | `frontend-subtracker/src/server.ts` 9, `backend-subtracker/src/jobs/job-run.service.ts` 7 (+ spec 8), `backend-subtracker/src/health/health.controller.ts` 8, `backend-subtracker/src/watchdog/run-watchdog.ts` 6 (+ spec 6) |
| budget-alerts (39) | `frontend-subtracker/src/app/pages/budget/budget.ts` 9 (+ spec 9, html 7), `.../pages/dashboard/dashboard.spec.ts` 7, `.../subscriptions/cost-totals/cost-totals.spec.ts` 7, `backend-subtracker/src/subscriptions/services/budget.service.ts` 7 |
| mail (15) | `backend-subtracker/src/mail/services/mail.service.ts` 15 (+ spec 14) — one file carries the capability |
| categories-duplicates (34) | `backend-subtracker/src/subscriptions/services/categories.service.ts` 7 |
| lifecycle-reminders (19) | `trial-reminder.scheduler.ts` 5, `services/trial-reminder.service.ts` 5, `services/subscription-lifecycle.service.ts` 4 |
| admin (35) | `backend-subtracker/src/admin/services/admin-users.service.ts` 5, `test/admin/admin-users.e2e-spec.ts` 5, `auth/services/account-access.service.ts` 4 |
| account (13) | `test/auth/account-deletion.e2e-spec.ts` 4, `auth/services/account-deletion.service.ts` 3 |

## Trend

Commits per ISO week (W41 = 0, omitted).

| Capability | W39 | W40 | W42 | W43 | W44 | W45 | W46 | W47 | W48 | W49* | Label |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| docs-planning | 9 | 13 | 1 | 3 | 16 | 10 | 103 | 85 | 69 | 30 | constant (follows all work) |
| shared | 0 | 1 | 0 | 0 | 3 | 5 | 35 | 21 | 19 | 7 | fading after W46 peak |
| platform | 1 | 8 | 0 | 0 | 9 | 5 | 22 | 29 | 19 | 6 | fading after W47 peak |
| subscriptions | 0 | 0 | 0 | 0 | 1 | 1 | 27 | 20 | 8 | 9 | constant after W46 build-out |
| sign-in | 0 | 0 | 0 | 0 | 0 | 5 | 15 | 10 | 8 | 4 | fading |
| ops-monitoring | 0 | 2 | 0 | 0 | 1 | 3 | 3 | 6 | 24 | 9 | **rising** |
| budget-alerts | 0 | 0 | 0 | 0 | 0 | 0 | 2 | 11 | 4 | 12 | **rising** (12 in 2 days of W49) |
| admin | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 7 | 5 | 2 | seasonal (one campaign) |
| categories-duplicates | 0 | 0 | 0 | 0 | 0 | 0 | 5 | 6 | 5 | 2 | constant, low |
| mail | 0 | 0 | 0 | 0 | 0 | 5 | 0 | 4 | 7 | 4 | seasonal (pulled by sign-in, then ops) |
| lifecycle-reminders | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 10 | 4 | 2 | seasonal, fading |
| account | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 5 | 2 | 1 | seasonal (one campaign) |
| all counted | 9 | 15 | 1 | 3 | 17 | 10 | 106 | 94 | 70 | 33 | |

\* partial week. Campaigns (inference from commit scopes): W46 spike = ui-foundation, magic-link-sign-in,
first-subscription-in-list, test-plan stages; W48 ops-monitoring = operator-liveness-alerts, independent-alert-channel,
request-context-and-denial-reasons, observability-audit-fixes; W49 budget-alerts = budget-forecast-before-add,
configurable-budget-alert-thresholds; W47 lifecycle/account = subscription-lifecycle, trial-end-reminder, account-deletion.

## Fix pressure

Heuristic (contract): subject starts with `fix(`/`fix:`. Reverts: subject contains `revert`. Cross-cutting = commit
touching more than 3 capabilities. Per-commit signals count for every capability touched. Additional split (this
agent): **review-triage fixes** — subject names a review (`przegląd…`, `impl-review`, `triage`, `review`, excluding
„przeglądarkowe” = browser) — vs **other fixes**.

Totals: 51 fix commits, **34 are review-triage** (fixes of findings from the project's own implementation review before
merge), 17 other. 2 revert-subject commits.

| Capability | Commits | Fix | Fix % | of which cross-cutting | Review-triage | Other fix | Reverts |
|---|--:|--:|--:|--:|--:|--:|--:|
| mail | 20 | 9 | 45 | 6 | 7 | 2 | 0 |
| sign-in | 42 | 13 | 31 | 8 | 11 | 2 | 0 |
| ops-monitoring | 48 | 14 | 29 | 6 | 9 | 5 | 0 |
| categories-duplicates | 18 | 5 | 28 | 5 | 5 | 0 | 0 |
| shared | 91 | 23 | 25 | 12 | 19 | 4 | 1 |
| budget-alerts | 29 | 7 | 24 | 3 | 5 | 2 | 0 |
| platform | 99 | 21 | 21 | 9 | 14 | 7 | 0 |
| subscriptions | 66 | 14 | 21 | 7 | 13 | 1 | 0 |
| docs-planning | 339 | 46 | 14 | 17 | 34 | 12 | 1 |
| admin | 15 | 2 | 13 | 1 | 1 | 1 | 0 |
| lifecycle-reminders | 16 | 2 | 13 | 1 | 2 | 0 | 0 |
| account | 8 | 0 | 0 | 0 | 0 | 0 | 0 |

Reading the subjects (rules 5 and 12):
- **mail 45%** is spillover: 6 of 9 fixes are cross-cutting, 4 are from the observability-audit-fixes campaign and
  2 each from independent-alert-channel and magic-link-sign-in reviews. Mail-specific non-review fixes: 2
  (`Podsumowanie porażek maili bez pętli co minutę`, `Alarmy ze ścieżki żądania z rosnącą przerwą` — both about alert
  throttling, i.e. ops-monitoring work). Evidence: mail's fix share is inherited, not its own.
- **ops-monitoring** has the most non-review fixes among product capabilities (5): watchdog lock/timeout (2,
  operator-liveness-alerts), startup alert in background, mail-failure summary loop, watchdog mail cap. Inference:
  real behavioural corrections of alerting rate and liveness — the one place where fix subjects describe runtime
  behaviour rather than review triage.
- **platform** 7 non-review fixes are trial-and-error infra (deploy PORT line, shellcheck SC2044, crash-loop stop,
  rollback output, CORS sharing, e2e mail) — mechanical per rule 5.
- **subscriptions / sign-in / categories** fixes are almost entirely review triage (13/14, 11/13, 5/5).
- Reverts are both mechanical: `a7d3989` reverts a deliberate `TEMP sabotaż` commit (`248fdac`, a deliberate-break
  check of the browser e2e test); `44f3806` reverts an archive move (`chore(archive): close production-database-wiring`).
  Product reverts: **0**.

## Co-change between capabilities

Commits used: 358 counted, minus single-capability commits, minus 4 commits touching more than 6 capabilities →
**179 multi-capability commits**. 72 commits are cross-cutting (>3 capabilities). Confidence = shared ÷ commits of the
less active side.

| Pair (code only, docs-planning excluded) | Support | Confidence |
|---|--:|--:|
| categories-duplicates + subscriptions | 14 | 0.78 |
| budget-alerts + subscriptions | 22 | 0.76 |
| categories-duplicates + shared | 13 | 0.72 |
| shared + subscriptions | 42 | 0.64 |
| shared + sign-in | 26 | 0.62 |
| admin + shared | 9 | 0.60 |
| budget-alerts + categories-duplicates | 10 | 0.56 |
| budget-alerts + shared | 15 | 0.52 |
| mail + shared | 10 | 0.50 |
| ops-monitoring + shared | 23 | 0.48 |
| ops-monitoring + platform | 21 | 0.44 |
| platform + shared | 33 | 0.36 |
| sign-in + subscriptions | 14 | 0.33 |
| ops-monitoring + sign-in | 14 | 0.33 |
| platform + sign-in | 10 | 0.24 |

docs-planning pairs with everything at 0.67–0.95 confidence (platform 87, shared 84, subscriptions 63) — workflow
lockstep (plan + roadmap per change), rules 3/8.

Evidence: the strongest product couplings are inside the subscription domain — subscriptions ↔ categories (0.78) and
subscriptions ↔ budget-alerts (0.76); categories ↔ budget-alerts (0.56) closes the triangle. Inference: these three
share backend module `src/subscriptions` and the `/budget` page, so they behave as one change unit.

## Hub files and freshness

Files co-changing with the most distinct partner capabilities (partner counted only if seen in ≥2 commits).

| File | Own capability | Partners | Changes | What it is |
|---|---|--:|--:|---|
| `context/foundation/roadmap.md` | docs-planning | 10 | 69 | roadmap, updated per change — prose (rule 8) |
| `context/foundation/backend-patterns.md` | docs-planning | 9 | 41 | pattern notes — prose (rule 8) |
| `context/foundation/test-plan.md` | docs-planning | 9 | 36 | test plan — prose (rule 8) |
| `backend-subtracker/test/support/e2e-app.ts` | shared | 9 | 10 | shared e2e test harness for the API |
| `CLAUDE.md` | docs-planning | 8 | 58 | agent instructions — prose (rule 8) |
| `frontend-subtracker/e2e/http/render-modes.e2e-spec.ts` | shared | 8 | 8 | e2e check of each route's render mode (guarded routes list) — workflow lockstep, guarded by test (rule 3) |
| `backend-subtracker/src/mail/services/mail.service.ts` (+ spec) | mail | 6 (7) | 15 (14) | the single mail service every feature sends through |
| `backend-subtracker/src/app.module.ts` | platform | 7 | 14 | Nest root module, new modules register here — config as code (rule 2) |
| `frontend-subtracker/src/app/app.routes.server.ts` | shared | 7 | 12 | SSR render-mode table — config as code (rule 2), guarded by render-modes e2e (rule 3) |
| `backend-subtracker/package.json` | platform | 7 | 9 | manifest — dependency additions (rule 7) |
| `frontend-subtracker/e2e/support/accounts.ts` | shared | 7 | 6 | e2e account fixtures |
| `frontend-subtracker/src/app/pages/subscriptions/subscriptions.ts` / `.html` | subscriptions | 6 | 18 / 15 | main list page; partners categories, shared, sign-in, platform, ops |
| `frontend-subtracker/src/styles/_theme.scss` | shared | 6 | 13 | global theme |

Freshness: every file named in this evidence exists at HEAD (`git cat-file -e`, 33 paths checked, 0 missing). No
hot code file was deleted or moved (rule 11 not triggered).

Non-mechanical hubs (inference): `mail.service.ts` (one file, 15 changes, 6–7 partner capabilities, top fix share
by spillover) and `pages/subscriptions/subscriptions.ts` (most-changed product file, 18).

## Mechanical signals

- docs-planning activity (34% of changes, 95% of commits) and all its hub files — prose and planning churn (rule 8).
- Fix share overall — 34/51 fixes are review-triage commits of the project's own pre-merge review process; they measure
  how the workflow works, not defects that escaped (rule 5 spirit; also rule 4: one common cause, the review step).
- platform non-review fixes — deploy/CI trial-and-error (rule 5).
- mail's 45% fix share — spillover from cross-cutting observability and sign-in review commits (rule 12).
- Both reverts — deliberate-break test and archive move; 0 product reverts.
- `app.module.ts`, `app.routes.server.ts`, `package.json` hub status — registration/config-as-code (rule 2/7).
- `render-modes.e2e-spec.ts` ↔ `app.routes.server.ts` — lockstep guarded by an e2e check (rule 3).
- 93% Claude co-authored commits — agent assistance on one human's commits, not a second contributor (rules 6/7).
- Week W46 (106 commits) — initial build-out of several capabilities in parallel, not instability.

## Unknowns

- **Hand-kept twins that co-change cannot show** (unknown): backend DTOs/response shapes vs frontend types in
  `frontend-subtracker/src/app/subscriptions/*` (no generated client); `backend-subtracker/.env.example` vs `src/config/env.ts`
  vs the server `.env` (not in repo); `deploy/mydevil/*.sh` uploaded by hand (CLAUDE.md) — server copy may drift from repo,
  invisible to git; entity changes vs migrations (guarded by `migration:generate` workflow only, not by a CI check visible
  in history).
- Production incidents: no fix subject references an issue or incident; whether any fix responded to a production failure
  is unknown from history alone (the discussion/PR agent may know).
- History is ~10 weeks and almost entirely greenfield build-out: "rising/fading" reflects the roadmap order, not decay or
  maturity. Low-activity capabilities (account, lifecycle-reminders, admin) are untested by time, not proven stable.
- Commit-scope → capability is inferred via file paths only; review-triage classification is a subject regex (may misfile
  a few commits).
- Tool suggestion (not installed): a churn × complexity tool (e.g. `code-maat` or `git-of-theseus`) would add per-file
  complexity to the hotspot list.

## Commands run

- `node context/map/.work/history.mjs` → `.work/history-out.txt` (activity, top files, weekly trend, fix/revert counts,
  co-change pairs, hub files, fix subjects; imports `capabilityOf` from `attribute.mjs`, parses `.work/git-log.txt`)
- `node context/map/.work/history2.mjs` (fix split, revert subjects, code renames, TEMP commits)
- `node context/map/.work/history3.mjs` (review-triage vs other fixes per capability)
- `git -c core.quotepath=off cat-file -e HEAD:<path>` for 33 named paths
