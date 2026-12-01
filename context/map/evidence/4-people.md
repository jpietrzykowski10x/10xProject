# Evidence: people

- Window: 2026-09-21 .. 2026-12-01 (whole history, ~10 weeks), head 1e5c6ef. 367 non-merge commits, 358 counted.
- Humans in window: **2** — Jakub Pietrzykowski (357 commits) and InfoProgLang (1 commit: `Initial commit`, adds `README.md` only). Identities are distinct (not merged); InfoProgLang reads as the account that created the repository.
- Excluded: 9 `claude[bot]` commits (CI impl-review reports, `chore(review): impl-review for <id>`) — automation, not people (false-signals rule 7).
- Agent co-authorship: 332 of 358 counted commits (93%) carry a `Co-authored-by: Claude …` trailer. They stay human commits (the owner steered them) — context, not a filter.
- Baseline (false-signals rule 6): **small team — concentration is the baseline.** No bus-factor language below.
- Attribution: every touched path through `capabilityOf()` (`.work/attribute.mjs`), noise filter from the contract; commits counted once per capability they touch. Topic groups come from commit scopes (change ids) and types.

## People per capability

Areas: all high/medium-criticality capabilities (all except docs-planning) plus docs-planning, which is top by counted changes (prose, rule 8).

| Capability | Crit. | Commits | People | Topic groups (top change-id scopes; feat/fix) | Active period |
|---|---|---|---|---|---|
| platform | high | 99 | Jakub Pietrzykowski | production DB wiring, CI impl-review workflow, deploy/alert channel, hooks (36 feat / 21 fix / 10 ci) | 2026-09-22 .. 12-01 |
| shared | medium | 91 | Jakub Pietrzykowski | UI foundation/theme, error visibility, browser test helpers, request context (60 / 23) | 2026-09-30 .. 12-01 |
| subscriptions | high | 66 | Jakub Pietrzykowski | first subscription in list, edit/delete, list sort/filter/paging, forecast on add (46 / 14) | 2026-10-28 .. 12-01 |
| ops-monitoring | high | 48 | Jakub Pietrzykowski | observability-audit fixes, operator liveness alerts, log format/access log, denial reasons, SSR/client errors (29 / 14) | 2026-09-30 .. 11-30 |
| sign-in | high | 42 | Jakub Pietrzykowski | magic-link sign-in, UI foundation pages, admin/account-deletion side effects, failure causes (26 / 13) | 2026-11-03 .. 12-01 |
| budget-alerts | high | 29 | Jakub Pietrzykowski | forecast before add, configurable alert thresholds, limits and alerts, dashboard totals (20 / 7) | 2026-11-15 .. 12-01 |
| mail | medium | 20 | Jakub Pietrzykowski | observability fixes, magic-link mail, independent alert channel, trial reminder mail (11 / 9) | 2026-11-03 .. 11-30 |
| categories-duplicates | medium | 18 | Jakub Pietrzykowski | duplicate warning, own-category rename/delete, account isolation tests (12 / 5) | 2026-11-11 .. 12-01 |
| lifecycle-reminders | medium | 16 | Jakub Pietrzykowski | subscription lifecycle job, trial-end reminder, job failure causes (13 / 2) | 2026-11-16 .. 11-30 |
| admin | high | 15 | Jakub Pietrzykowski | admin account management, audit trail (12 / 2) | 2026-11-03 .. 12-01 |
| account | high | 8 | Jakub Pietrzykowski | account deletion (7 / 0) | 2026-11-20 .. 11-30 |
| docs-planning | low | 339 | Jakub Pietrzykowski (338), InfoProgLang (1, initial README) | plans, archives (31 archive moves), change docs for every slice | 2026-09-21 .. 12-01 |

## Concentration

- Small team (2 humans, one with a single commit): concentration is the baseline, not a finding.
- Capabilities only one person has ever touched: **all eleven code capabilities** (platform, shared, subscriptions, ops-monitoring, sign-in, budget-alerts, mail, categories-duplicates, lifecycle-reminders, admin, account). The second human appears only in docs-planning (the initial README). — evidence

## Agent co-authorship

| Capability | Agent co-authored share |
|---|---|
| shared, subscriptions, ops-monitoring, sign-in, budget-alerts, mail, categories-duplicates, lifecycle-reminders, admin, account | 100% |
| platform | 99% (98/99) |
| docs-planning | 92% (313/339) |
| overall | 93% (332/358) |

Commits without the trailer are almost all prose/archive work; every code capability is built in human + agent pairs. — evidence. Implication: much of the reasoning lives in plans (`context/changes/*`, `context/archive/*`) and agent sessions, not in one head. — inference

## Implications

- Whom to ask: Jakub Pietrzykowski for every capability; there is no second person with code history. — evidence
- Before a change, read the archived change folder for its scope instead of asking around, e.g. `context/archive/*-magic-link-sign-in` (sign-in), `*-admin-account-management` (admin), `*-account-deletion` (account), `*-observability-audit-fixes` / `*-operator-liveness-alerts` (ops-monitoring), `*-production-database-wiring` (platform), `*-configurable-budget-alert-thresholds` / `*-budget-forecast-before-add` (budget-alerts). — evidence (all eight folders checked with `ls context/archive`)
- The CI impl-review bot's reports (9 commits) are review artefacts worth reading per change, but they are not a second reviewer. — evidence / inference

## Unknowns

- Whether InfoProgLang is a separate person or another account of the owner (different identity in git; cannot be resolved from history). — unknown
- Formal ownership (no CODEOWNERS consulted; not part of this brief's source). — unknown
- Review by other people on PRs (discussion evidence is another agent's source). — unknown here

## Commands run

- `cat` of the brief, `false-signals.md`, scan contract; `ls` of `.work/`
- `grep '^@' git-log.txt | awk -F'\t' '{print $2}' | sort | uniq -c` — authors
- identity check (privately, no e-mail written) and the initial commit's files via `awk` on `git-log.txt`
- `node people.mjs` (scratchpad): parses `git-log.txt`, applies the noise filter and bot exclusion, attributes via `capabilityOf()`, counts commits/authors/agent trailers/scopes/types/periods per capability
