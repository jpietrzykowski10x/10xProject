<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Własne progi alertu budżetowego (S-20)

- **Plan**: context/changes/configurable-budget-alert-thresholds/plan.md
- **Scope**: Full plan
- **Reviewed phases**: 1, 2, 3
- **Date**: 2026-12-01
- **Verdict**: APPROVED
- **Findings**: 0 critical, 2 warnings, 3 observations

Automated criteria re-run on the final branch state (bd627ae): backend `migration:show` lists BudgetAlertThresholds as run, `npm test` 1055 passed, `npm run test:e2e` 299 passed / 2 skipped, lint and build exit 0; frontend `npm run test:ci` 894 passed in both time zones, `npm run build` and `npm run build:e2e` OK. The full browser run could not start on this re-run (port 3000 held by another API); it passed 32/32 at 6e80378, and after the only later code change (budget.scss, c8735cf) the /budget browser specs passed 6/6. Manual rows 3.3 and 3.4 were confirmed by the owner (bd627ae). Plan drift check: every planned item MATCH, no DRIFT or MISSING; extras (`_budget-bar.scss` alarm rule, exported `alertOf`/`alertThresholdsOf`, `formatPercent`, the post-run `@container` fix asked for by the owner) are small and follow the plan's intent.

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | PASS |
| Scope Discipline | PASS |
| Safety & Quality | WARNING |
| Architecture | PASS |
| Pattern Consistency | WARNING |
| Success Criteria | PASS |

## Findings

### F1 — The alarm text shows a share at or below the threshold it says was crossed

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: frontend-subtracker/src/app/subscriptions/subscription-labels.ts (forecastNote, alarm branch; budgetUsageText)
- **Detail**: The share is rounded down (plan, "What We're NOT Doing"), so 90,01 zł of 100 zł with an alarm of 90% reads "przekroczysz próg alarmowy (90%) … wykorzystasz 90%", and 185,01 of 200 zł at 92,5% reads "(92,5%) … wykorzystasz 92%" (pinned in budget-alert.spec.ts). The totals bar shows the same "(90%)" next to "Przekroczono próg alarmowy". A plan decision, but the text contradicts itself at the boundary.
- **Fix A ⭐ Recommended**: In the alarm sentence show the share with up to 2 decimals rounded down (90,01%, 92,5%), keep whole percent elsewhere
  - Strength: The number is always above the threshold it names; formatPercent ('1.0-2') already exists.
  - Tradeoff: One more format path; the bar text stays whole-percent.
  - Confidence: HIGH — integer hundredths are already available.
  - Blind spot: Long decimals in the narrow form at 390 px not checked.
- **Fix B**: Drop the share from the alarm sentence, keep only the amounts ("…próg alarmowy (90%) limitu całościowego (90,01 z 100,00 zł).")
  - Strength: Shortest text, nothing to contradict.
  - Tradeoff: Loses the share the owner chose in planning.
  - Confidence: HIGH.
  - Blind spot: None significant.
- **Decision**: FIXED via Fix A, adjusted — the alarm sentence shows the share to two decimals rounded UP (alarmUsageHundredths), because rounding down still gave "(92,5%) … 92,5%" at 185,01 of 200 zł; below the limit capped at 99,99%. Texts now 90,01% / 92,51% / 99,99%; the totals bar keeps whole percent.

### F2 — The pair error is announced only on the warning field

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: frontend-subtracker/src/app/pages/budget/budget.html:90-99, budget.ts:276-288 (WARNING_ERROR_STATE)
- **Detail**: Lowering the alarm below the warning and leaving the alarm field marks only the warning field invalid; the alarm input keeps aria-invalid="false" and no error in its aria-describedby, so a screen-reader user on that field hears nothing.
- **Fix**: Give the alarm field the same pair error state and its own mat-error "Próg alarmowy musi być wyższy niż próg ostrzeżenia.", with a component test on aria-invalid.
- **Decision**: FIXED — the alarm field uses the same pair error state and its own mat-error "Próg alarmowy musi być wyższy niż próg ostrzeżenia."; component tests check both errors and aria-invalid on the alarm field.

### F3 — The thresholds group uses div role=group instead of fieldset/legend

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: frontend-subtracker/src/app/pages/budget/budget.html:85-86
- **Detail**: The category group in the same form is a fieldset with a legend; the new panel is a div with role="group" and aria-labelledby to an h2. Accessible either way, but inconsistent within one form.
- **Fix**: Leave as is (works, the browser test finds it by role group) or switch to fieldset/legend styled like budget__box-title.
- **Decision**: FIXED — fieldset.budget__group with legend "Progi alertu limitu" (class budget__box-title); same look, native group (the browser test still finds it by role group).

### F4 — container-type on every panel and a repeated comment

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: frontend-subtracker/src/app/pages/budget/budget.scss:51-52, 60, 75-81
- **Detail**: The post-run fix made every .budget__box a size container, while only the defaults panel needs it (before, only .budget__fieldset was one). Nothing breaks (the 599.98px category rule still resolves against the fieldset), and the comment "Two fields of 320px…" repeats the one above the @container rule.
- **Fix**: Put container-type only on the defaults box and drop the duplicate comment.
- **Decision**: FIXED — container-type only on the defaults panel (.budget__box.budget__defaults), duplicate comment merged, unused selector kept only for the legend.

### F5 — No component test for the alarm state on /dashboard

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: frontend-subtracker/src/app/pages/dashboard/dashboard.spec.ts; frontend-subtracker/src/styles/_budget-bar.scss:22
- **Detail**: The dashboard shows alarm through budgetAlertLevel, data-alert and the new `[data-alert='alarm']` bar rule, but no dashboard spec uses alarm; only the browser test covers it once.
- **Fix**: Add one dashboard component test: overall limit in alarm → data-alert="alarm", red level and "Przekroczono próg alarmowy".
- **Decision**: FIXED — dashboard component test: overall limit and a category in alarm → data-alert="alarm", red icon and "Przekroczono próg alarmowy".
