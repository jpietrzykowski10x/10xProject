<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Prognoza przekroczenia budżetu przed zapisem subskrypcji (S-19)

- **Plan**: context/changes/budget-forecast-before-add/plan.md
- **Scope**: Full plan
- **Reviewed phases**: 1, 2, 3, 4
- **Date**: 2026-12-01
- **Verdict**: APPROVED
- **Findings**: 0 critical, 1 warning, 4 observations

Phase 4 has its manual row 4.8 (screen reader) still pending; it is treated as pending, not missing. Automated criteria re-run on the final branch state: backend `npm test` 1016 passed, `npm run test:e2e` 284 passed / 2 skipped, lint and build exit 0; frontend `npm run test:ci` 860 passed in both time zones, build OK; browser e2e 28 passed (after phase 4 code).

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | WARNING |
| Scope Discipline | PASS |
| Safety & Quality | PASS |
| Architecture | PASS |
| Pattern Consistency | PASS |
| Success Criteria | PASS |

Scope note: the `/dashboard` table rework, the payment note in `/subscriptions` and the single alert colour pair are outside FR-012 but recorded in the plan as owner-approved changes during phase 1, so they are not findings.

## Findings

### F1 — Edit mode waits the debounce before the first forecast

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: frontend-subtracker/src/app/subscriptions/subscription-form/subscription-form.ts:254
- **Detail**: The plan (Critical Implementation Details, timing) says that while editing the first forecast is worked out right after `setValue` in `ngOnInit`. The stream always goes through `timer(this.forecastDebounceMs)`, so an opened edit shows its forecast 400 ms late. The component test passes only because it sets the debounce to 0.
- **Fix**: Skip the pause for the first complete query of an edited subscription (the one from `ngOnInit`), keep it for every later change; extend the edit test with a non-zero debounce.
- **Decision**: FIXED — first complete query of an edited subscription goes without the pause; edit test runs with a 60 s debounce. Side effect: subscriptions.spec.ts drops forecast reads in afterEach (the page tests had passed only because they ended before 400 ms).

### F2 — "One request per pause" is not proven by separate changes

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: frontend-subtracker/src/app/subscriptions/subscription-form/subscription-form.spec.ts ("asks once after the pause")
- **Detail**: The test sets the amount in one harness call; no test sends several value changes inside the debounce window and checks that only one read goes out.
- **Fix**: Add a test that changes the amount and the cycle within the pause and expects exactly one forecast read.
- **Decision**: FIXED — test "sends one read for several changes inside the pause" (three amounts within 300 ms, one read with the last one).

### F3 — Forecast DTO is looser than the save for odd amount strings

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: backend-subtracker/src/subscriptions/dtos/budget-forecast.dto.ts:20
- **Detail**: With `@Type(() => Number)` an empty `amount=` becomes 0 and `1e2` / `0x10` pass as 100 / 16, while POST/PUT take a JSON number. Nothing is written, so the impact is nil, but the comment claims the forecast "takes exactly what a save takes".
- **Fix**: Reword the comment (same range and decimals as a save, the string parsed as a number), or add a `@Matches` for `^\d+(\.\d{1,2})?$` before the transform.
- **Decision**: FIXED — DTO comment reworded (same range and decimals; Number() leniency stated as harmless); no extra validator.

### F4 — A 400 from the forecast is reported without saying why

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: frontend-subtracker/src/app/subscriptions/subscription-form/subscription-form.ts:257
- **Detail**: The ErrorReporter rule says recognised 400s are not reported. Here a 400 can only mean the form's `parseAmount` and the API's `IsAmount` drifted apart, so reporting it is right, but the code does not say so.
- **Fix**: Add a one-line comment that a 400 here is unexpected and reported on purpose.
- **Decision**: FIXED — comment at the catchError: a 400 is reported on purpose.

### F5 — The foreign-category e2e case does not exercise `firstUnusable`

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: backend-subtracker/test/subscriptions/budget-forecast.e2e-spec.ts ("neither leaves out nor reveals…")
- **Detail**: The other account cannot hold a limit for the owner's category, so `category: null` would come back even without the `firstUnusable` branch; the branch itself has no test that would fail without it.
- **Fix**: Add a service unit test (CategoriesService mocked to answer unusable) expecting `categoryId: null` passed to the forecast, or accept as covered by design.
- **Decision**: FIXED — SubscriptionsService.forecast unit tests: usable category, unusable category gives category: null (fails without the firstUnusable branch), edited row left out by id within the account.
