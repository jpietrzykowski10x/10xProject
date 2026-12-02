<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Miesięczny e-mail z aktywnymi alertami (S-21)

- **Plan**: context/changes/periodic-alert-summary-email/plan.md
- **Scope**: Full plan
- **Reviewed phases**: 1, 2, 3
- **Date**: 2026-12-02
- **Verdict**: APPROVED
- **Findings**: 0 critical, 2 warnings, 6 observations

Automated criteria re-run on the final branch state (e8cc19d): backend `migration:show` lists AlertSummaryEmails as run, `npm test` 1092 passed, `npm run test:e2e` 321 passed / 2 skipped, lint and build exit 0; frontend `npm run test:ci` 903 passed in both time zones, `npm run build` and `build:e2e` OK, browser e2e 36/36 (after the owner-requested slide-toggle theme change). Manual rows 2.4 (mail preview) and 3.4 (/account section) confirmed by the owner. Plan drift: every planned item MATCH including addendum 2a („Podsumowanie”); one low test gap (F2). Account scoping, escaping, logs without addresses, Warsaw month boundary and migration checked without findings.

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | PASS |
| Scope Discipline | PASS |
| Safety & Quality | WARNING |
| Architecture | PASS |
| Pattern Consistency | WARNING |
| Success Criteria | WARNING |

## Findings

### F1 — A lasting send failure for one account alerts the operator every day until the month ends

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: backend-subtracker/src/subscriptions/services/alert-summary.service.ts:189-191; alert-summary.scheduler.ts:17
- **Detail**: `send_failed` and `lookup_failed` release the claim, so a refusal that is not a typo (e.g. mailbox full) or a lasting lookup failure is retried at every 09:00 run and every restart; each makes the run `partial` (job alert) plus a mail-failure alert of the type. Worst case ~2 operator mails a day for up to ~30 days; the trial reminder is bounded by its 7-day window, this job is not.
- **Fix A ⭐ Recommended**: Stop retrying after the 7th day of the month (from then a failed send keeps the claim and counts as lost)
  - Strength: Bounds the exposure to one week like the trial reminder, one condition in the outcome handling.
  - Tradeoff: An account whose mail keeps failing gets no summary that month.
  - Confidence: HIGH — same shape as the trial window.
  - Blind spot: Exact alert count per day with restarts not measured.
- **Fix B**: Accept and document the ~30-day exposure in backend-patterns.md
  - Strength: No code change.
  - Tradeoff: Up to a month of daily operator mails for one broken mailbox.
  - Confidence: HIGH.
  - Blind spot: None significant.
- **Decision**: FIXED via Fix A — ALERT_SUMMARY_RETRY_DAYS = 7 (alert-summary.ts): a failed send (send_failed, lookup_failed, exception after the claim) is released through the 7th day of the month; from the 8th the claim stays and the user counts as lost (one error line, no address). e2e: failure on the 7th releases, failure on the 8th keeps the claim; unit tests for days 1, 7, 8, 31.

### F2 — The /health e2e does not run the new job's cron pass

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: backend-subtracker/test/jobs/health.e2e-spec.ts:39-48
- **Detail**: `beforeAll` runs a cron pass of the other four jobs but not `AlertSummaryScheduler.daily()`, and its comment still names only the trial reminders as the background startup run. An old local `alert-summary` cron row (> 26 h) can make „every job ok” report `stale` locally; CI starts clean.
- **Fix**: Add `await e2e.app.get(AlertSummaryScheduler).daily()` to `beforeAll` and update the comment.
- **Decision**: FIXED — health.e2e-spec beforeAll runs AlertSummaryScheduler.daily(); comment updated.

### F3 — An account blocked after the claim keeps it, unlike the trial reminder

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: backend-subtracker/src/subscriptions/services/alert-summary.service.ts:185-188
- **Detail**: `blocked` keeps the claim (as the plan said), while `TrialReminderService` releases it (`trial-reminder.service.ts:205-208`); plan, backend-patterns.md and the `mail.service.ts` comment say an unblocked account catches up, which holds only for a block before the claim.
- **Fix**: Release the claim on `blocked` as the trial reminder does (`no_account` keeps it).
- **Decision**: FIXED — blocked after the claim releases it (no_account keeps it), like the trial reminder; e2e blocks the account inside totals() and checks the mail after unblocking.

### F4 — The startup run can mail at night, and the hint says „1. dnia”

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: backend-subtracker/src/subscriptions/alert-summary.scheduler.ts:39-41; frontend-subtracker/src/app/pages/account/account.html:31-33
- **Detail**: A deploy or restart between 00:00 and 09:00 on the 1st sends the summaries at that time; retries and the first deploy mid-month also mail on other days, so „Raz w miesiącu, 1. dnia” is not strictly true.
- **Fix**: Soften the hint to „Raz w miesiącu, na początku miesiąca, …” (the startup catch-up stays).
- **Decision**: FIXED — hint: „Raz w miesiącu, na początku miesiąca, …”; spec and e2e updated.

### F5 — Local test runs mark dev accounts as summarised for the month, undocumented

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: dev-local/README.md:56,115
- **Detail**: Every `npm run test:e2e` and `npm run e2e` runs the job against `subtracker-db-dev` (fake or console transport), so local accounts get `alert_summary_sent_for` for the month and a SENT mail row without delivery; the README covers this only for trial reminders.
- **Fix**: Add a PL/EN paragraph next to the trial note with how to reset the marker (`alert_summary_sent_for = NULL` for the account, then restart `start:dev`).
- **Decision**: FIXED — dev-local/README.md (PL and EN): local test runs mark accounts for the month; how to reset alert_summary_sent_for and restart start:dev.

### F6 — Claim/release invariants without a test

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: backend-subtracker/test/subscriptions/alert-summary.e2e-spec.ts
- **Detail**: No test covers `totals()` throwing after the claim (must release and count failed) or two overlapping `sendDue()` calls (exactly one mail per account); breaking either would fail no test. Typo/no_account/lost paths are also untested (same as the trial reminder).
- **Fix**: Add two e2e cases: `totals` rejects once → claim released, next run mails; `Promise.all([sendDue(), sendDue()])` → one mail.
- **Decision**: FIXED — e2e: totals() rejecting once for the file own account → claim released, next run mails; two overlapping sendDue() → one mail.

### F7 — Mail labels are a hand-kept copy of the frontend's

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: backend-subtracker/src/subscriptions/alert-summary.ts:90-102; context/foundation/backend-patterns.md
- **Detail**: The unit test hard-codes the strings; a change of `BUDGET_ALERT_LABELS` in the frontend fails no test, while backend-patterns.md presents the match as guarded by a test.
- **Fix**: Reword backend-patterns.md: the texts are a copy to keep in step with `subscription-labels.ts` (the test pins the backend copy only).
- **Decision**: FIXED — backend-patterns.md: mail texts are a hand-kept copy of subscription-labels.ts; the unit test pins the backend copy only.

### F8 — The switch label is an instruction

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: frontend-subtracker/src/app/pages/account/account.html:28
- **Detail**: With the switch on a screen reader reads „Włącz powiadomienia mailowe, przełącznik, włączony”, which is ambiguous.
- **Fix**: Label „Powiadomienia mailowe” (and update the spec and e2e locators).
- **Decision**: FIXED — label „Powiadomienia mailowe”; spec and e2e locators updated.
