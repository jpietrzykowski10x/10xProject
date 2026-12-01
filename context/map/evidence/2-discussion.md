# Evidence: discussion

Sources: gh (jpietrzykowski10x/10xProject, read-only) + git. Window: 2026-09-21..2026-12-01 (whole history, ~10 weeks).
Limits hit: none (99 PRs, 0 issues; one page each). PR → files mapped through git merge commits (`Merge pull request #N`,
`git diff M^1...M^2`), attributed with `attribute.mjs` after the contract's noise filter: 1800 PR-file entries, **0 unmapped**.
Baseline: 2 humans, the owner authors ~all work (false-signal rule 6); every PR is the owner's own.

## Buzz per capability

"PRs touched" = merged PRs with ≥1 file in the capability (git). "Named changes" = change folders / branch ids
attributed by name using the scopes in the scan contract. Reviews = files in `reviews/` of those changes; "NA" = review
files carrying a `NEEDS ATTENTION` verdict token (no `REJECTED` found anywhere). Fix = `fix(<change-id>)` commits of
those changes (most are review-triage commits, see Mechanical). Reverts are git-only. Open bugs: no issues exist.

| capability | PRs touched | named changes | reviews (NA) | fix commits | reverts | open bugs | follow-ups | TODO/FIXME |
|---|---|---|---|---|---|---|---|---|
| ops-monitoring | 15 | 7 + 2 audits | 15 (4) | 16 | 0 | n/a | 2 | 0 |
| shared | 34 | 5 (test + UI foundation) | 9 (2) | 6 | 1 (planned sabotage) | n/a | 0 | 0 |
| platform | 44 | 2 + bootstrap-verification | 3 (1) | 6 | 1 (archive revert) | n/a | 0 | 0 |
| subscriptions | 27 | 3 | 6 (3) | 5 | 0 | n/a | 0 | 0 |
| budget-alerts | 10 | 4 | 4 (0) | 6 | 0 | n/a | 0 (1 aimed at /budget, see Friction) | 0 |
| sign-in | 21 | 2 | 4 (2) | 4 (incl. `fix(home)`) | 0 | n/a | 0 | 0 |
| categories-duplicates | 11 | 2 | 3 (1) | 2 | 0 | n/a | 1 | 0 |
| lifecycle-reminders | 9 | 2 | 2 (1) | 2 | 0 | n/a | 0 | 0 |
| account | 6 | 1 | 3 (0) | 2 | 0 | n/a | 0 | 0 |
| admin | 9 | 1 | 2 (0) | 2 | 0 | n/a | 0 | 0 |
| mail | 11 | 0 dedicated (independent-alert-channel partly) | — | — | 0 | n/a | 0 | 0 |
| docs-planning | 95 | 1 (test-plan refresh) | 1 (0) | 0 | 0 | n/a | — | — |

Human review: **none** (evidence). All 37 review items on PRs come from `github-actions` (automation, rule 7), on 3 PRs only
(#62, #72, #76). PRs are merged minutes after opening (median open time ~0 h, max 11.9 h for #62). 99/99 merged,
0 closed without merge. 34 of 99 PRs touch more than 3 capabilities. Largest PRs (additions+deletions): #91
observability-audit-fixes 8578, #51 admin-account-management 6949, #6 magic-link-sign-in 5732, #16 first-subscription-in-list
4748, #44 category-duplicate-warning 4227.

## Friction

- **ops-monitoring, operator watchdog** (evidence): PR #62 (operator-liveness-alerts) got 27 automated review comments and
  7 `claude[bot]` impl-review commits in two days — the only PR reviewed that many times, and the longest open (11.9 h).
  `deploy/mydevil/watchdog.sh` changed in 5 commits over 8 days: feat (11-22), two fixes the same day (lock, orphaned lock and
  timeout), `fix(watchdog)` "sixth CI review" (11-23), then reworked again in observability-audit-fixes (11-30, "Watchdog
  odporny na siebie"). Inference: watchdog/alerting is the area that needed repeated second attempts.
- **ops-monitoring, alert rate limiting** (evidence): observability-audit-fixes carries three behavioural fixes beyond review
  triage — request-path alerts with growing pauses, watchdog state mail at most 4×/day, mail-failure summary "without a
  per-minute loop". Inference: the first versions of alerting (S-11..S-15 era) could flood the operator mailbox; the fix came
  from the audit, not from an incident visible in the repo (unknown whether production saw it).
- **ops-monitoring, review rounds**: independent-alert-channel fixed after CI review (11-23) and again after local review
  (11-24); client-and-ssr-error-visibility "Poprawki po drugim impl-review"; failure-causes-and-audit-trail an extra F6 fix
  plus a `follow-ups/review-fixes.md`. Two observability audits (`context/audits/observability/2026-11-22_*`, `2026-11-25_*`).
- **platform, production-database-wiring** (evidence): archived, archive reverted (`Revert "chore(archive): close
  production-database-wiring"`, 10-28), 4 fixes incl. rollback/restore output, re-archived the same day. Later `fix(deploy)`
  (11-23, last `PORT=` line in deploy.sh/rollback.sh) and `fix(account-deletion)` for a shellcheck finding in
  prune-backups.sh (spillover: platform script fixed under an account change id). Rule 5 applies: deploy/CI iteration.
- **budget-alerts** (evidence): 4 changes in 17 days (dashboard-cost-totals, budget-limits-and-alerts, budget-forecast-before-add,
  configurable-budget-alert-thresholds — the last two both on 12-01, with a p1 fix of the /dashboard table and a /budget
  layout fix). Open follow-up from categories: `own-category-rename-and-delete/follow-ups/separate-budget-saves.md` (separate
  save for defaults and categories on /budget). Inference: active growth, not breakage; whether the follow-up was done is unknown.
- **subscriptions**: 3 of 6 review files flag NEEDS ATTENTION; first-subscription-in-list needed 3 fix rounds (11-11).
- Reverts in total: 2, neither a code rollback (one archive move, one deliberate test-sabotage revert in browser-critical-paths).
- Closed-unmerged PRs: 0. Long-open bugs: no issue tracker use (0 issues).

## Planning attention

All 30 archived changes have `change.md`, `plan.md`, `plan-brief.md` and `reviews/`; 19 also `research.md`. Per capability:
ops-monitoring 7 changes (all 11-22..11-27, the most recent stream before budget) + 2 audit reports; shared 5 (test rollout
and UI foundation, 11-10..11-14); budget-alerts 4 (newest, 11-15..12-01); subscriptions 3; platform 2 (+ `context/deployment/
deploy-plan.md`, `context/changes/bootstrap-verification`); sign-in, lifecycle-reminders, categories-duplicates 2 each;
account, admin 1 each; mail 0 dedicated. Open follow-ups: 3 (`failure-causes-and-audit-trail/review-fixes.md`,
`own-category-rename-and-delete/separate-budget-saves.md`, `client-and-ssr-error-visibility/s5-s6-messages.md` — S5: a 400
on category creation looks like an outage; S6: stale totals without a marker). Only `bootstrap-verification` sits in
`context/changes/`.

## Debt markers

`rg -w 'TODO|FIXME|HACK|XXX'` over 532 tracked source files (without context/, .claude/, .agents/, lock files, *.md): **0**
in every capability (0 per 1000 lines). Case-insensitive hits exist only in `.claude/skills/roadmap-project/` (17, the
roadmap's own "todo" status vocabulary), README.md (2) and one spec — mechanical, not debt. Debt lives in follow-up files
instead (above).

## Mechanical signals

- Fix share is inflated by process: 35 of 51 `fix(...)` commits are "poprawki z przeglądu / triage" commits — the
  workflow mandates an impl-review fix step per change (rule 5 / process). Rank by second attempts, not by fix count.
- ops-monitoring leads plans, reviews and fixes because 7 consecutive changes built it in one week (rule 4: shared cause,
  count once). Its watchdog friction above is independent of that count (repeat fixes of one file across changes).
- platform's 44 PRs and docs-planning's 95 PRs: every change ships plan/archive files and many touch CI/config (rules 4, 8).
- `github-actions` review comments and `claude[bot]` impl-review commits are automation, not human review (rule 7).
- PR line counts include plans and docs; the largest PRs are whole feature slices, not risk on their own.

## Unknowns

- No human review and no issue tracker: defects found in production are not visible here (unknown, not zero).
- Production errors: logs go to MyDevil server logs and operator mail (`RequestFailureMonitor`, watchdog); no external error
  tracker; none of that is visible to this run.
- Whether the 3 follow-ups were resolved (not read in depth).
- `impl-review` label count is 2 of 99 PRs although CLAUDE.md says every M-2 plan PR got it until S-12 — labels may have been
  removed after merge (unknown).

Commands run: `gh pr list --state all --json number,title,createdAt,mergedAt,closedAt,state,headRefName,additions,deletions,labels`;
`gh pr list --json number,reviews,comments`; `gh issue list --state all`; `git log --merges` + `git diff M^1...M^2 --name-only`
per PR → `attribute.mjs`; subject scans of `.work/git-log.txt` (fix/revert/archive); `git log -- deploy/mydevil/watchdog.sh`;
`ls`/`grep` of verdict tokens in `context/archive/*/reviews`; `rg -c -w 'TODO|FIXME|HACK|XXX'` over `git ls-files`.
Raw: `context/map/.work/{prs.json,pr-reviews.json,issues.json,pr-merges.txt,pr-files.txt}`.
