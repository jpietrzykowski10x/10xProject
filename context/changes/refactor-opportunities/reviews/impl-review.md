<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Strażnik kontraktu BE↔FE

- **Plan**: context/archive/2026-12-02-refactor-opportunities/plan.md
- **Scope**: Full plan
- **Reviewed phases**: 1, 2, 3, 4
- **Date**: 2026-12-02
- **Verdict**: APPROVED
- **Findings**: 0 critical, 0 warnings, 5 observations

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | PASS |
| Scope Discipline | PASS |
| Safety & Quality | PASS |
| Architecture | PASS |
| Pattern Consistency | PASS |
| Success Criteria | PASS |

Scope: `git diff 68c7032..HEAD` (commits 71a1347, 4650ff9, e2393a0, b14b55a, cc16b55), 20 files, all named in the plan; no MISSING items, "What We're NOT Doing" respected. Success criteria re-run on HEAD: backend `npm test` 1143 passed, `npm run lint` exit 0, `update-budget.dto.spec.ts` 66 passed, `budget.e2e-spec.ts` 43 passed, frontend `npm run test:ci` 911 + 911 passed, grep "kept in step by hand" 0 hits. Manual rows 1.6, 2.5, 3.5, 4.4 confirmed by the owner during implementation. No spec can pass vacuously (every parse failure throws inside `describe`, enums are string enums, vectors ≥ 8, maps compared with `toEqual`); `IsAlertPercent` equals `IsAmount(BUDGET_ALERT_PERCENT_MAX)` in validators, options, order and messages; the vectors file never reaches the bundle.

## Findings

### F1 — duplicateWarningNote lost its default → null

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: frontend-subtracker/src/app/subscriptions/subscription-labels.ts:186-191
- **Detail**: The `switch` returned `null` through `default:` for any value outside the union; the new ternary returns `"undefined: 3 z 2"` for such a value. Identical for every typed value (plan: "wynik funkcji bez zmian"), different only for out-of-contract input from the API.
- **Fix**: Return null unless the key is in the map: `warning in DUPLICATE_WARNING_LABELS ? … : null` (or keep `'none'` check plus a lookup guard).
- **Decision**: FIXED — `warning in DUPLICATE_WARNING_LABELS` guard + FE spec case (unknown code → null)

### F2 — Set comparison hides a duplicated value

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: backend-subtracker/test/contract/contract-values.contract.spec.ts:158-160
- **Detail**: `[...new Set(x)].sort()` makes a value repeated in the frontend `SUBSCRIPTION_SORTS` array (shown twice in the sort select) pass.
- **Fix**: Compare `[...x].sort()` without the Set on the frontend side (the backend enum cannot repeat a value).
- **Decision**: FIXED — sorted without the Set; the message lists values repeated in the frontend

### F3 — Missing-file branch untested and without a symbol name

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: backend-subtracker/test/support/frontend-source.ts:38
- **Detail**: A missing frontend file throws `Cannot read the frontend source <path>` (never silent), but the plan's Critical Implementation Details mention symbol and path; the symbol is unknown at read time. The helper spec does not cover this branch.
- **Fix**: Add one helper spec case: `readFrontendSource('no/such-file.ts')` throws with the path.
- **Decision**: FIXED — helper spec case for a missing frontend file

### F4 — IsAlertPercent copies IsAmount's body

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: backend-subtracker/src/subscriptions/dtos/update-budget.dto.ts:63-74
- **Detail**: Same three validators as `shared/validation/amount.ts`, kept local per the plan (a percent is not a PLN amount; sits next to `BelowAlarmPercent`). The two may drift later.
- **Fix**: Leave as planned; parameterise `IsAmount` only if a third such decorator appears.
- **Decision**: SKIPPED — kept local, as planned

### F5 — Small tidy-ups in the helper and spec

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: backend-subtracker/test/support/frontend-source.ts:168-176; contract-values.contract.spec.ts (`it.each(CONSTANTS)`)
- **Detail**: `recordArray` repeats the string-literal check instead of reusing `stringOf`; the constants table re-reads and re-parses the frontend file per row (negligible cost).
- **Fix**: Reuse `stringOf` in `recordArray`; read each frontend file once in the spec.
- **Decision**: FIXED — `recordArray` reuses `stringOf` (`ts.isStringLiteralLike`); each frontend file parsed once for the constants table
