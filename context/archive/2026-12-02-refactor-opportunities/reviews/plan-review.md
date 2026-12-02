<!-- PLAN-REVIEW-REPORT -->
# Plan Review: Strażnik kontraktu BE↔FE

- **Plan**: context/archive/2026-12-02-refactor-opportunities/plan.md
- **Mode**: Deep
- **Date**: 2026-12-02
- **Verdict**: SOUND
- **Findings**: 0 critical, 2 warnings, 3 observations

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| End-State Alignment | PASS |
| Lean Execution | PASS |
| Architectural Fitness | PASS |
| Blind Spots | WARNING |
| Plan Completeness | PASS |

## Grounding
9/9 paths ✓, 8/8 symbols ✓, brief↔plan ✓, Progress↔Phase ✓. Codebase verification done inline: CI job `backend` has no path filters and does a full checkout; `**/*.spec.ts` picks up `test/contract/`; lint covers `test/`; the only "kept in step by hand" is `alert-summary.ts:101`; vector arithmetic checked.

## Findings

### F1 — Wzorzec ścieżki z CJS w backendzie ESM

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Blind Spots
- **Location**: Critical Implementation Details; Faza 1 #1
- **Detail**: Plan resolved frontend paths "like accounts.ts:20", which uses `__dirname` (Playwright, CJS). The backend is native ESM and already uses `import.meta.dirname` (`test/routes.e2e-spec.ts:143`).
- **Fix**: Name `resolve(import.meta.dirname, '../../../frontend-subtracker/src/app', relativePath)` in the plan.
- **Decision**: FIXED

### F2 — Strażnik nie pilnuje formatu zdania wokół etykiety

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Blind Spots
- **Location**: Faza 1 #2–#4; What We're NOT Doing
- **Detail**: K1 compares only the label maps; each side builds `${label}: ${count} z ${threshold}` (and the amounts in parentheses) on its own, so a format drift passes the guard.
- **Fix**: Add the boundary to "What We're NOT Doing".
- **Decision**: FIXED

### F3 — Para progów procentowych bez nazwanych stałych w BE

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Faza 2 #1
- **Detail**: BE has no `BUDGET_ALERT_PERCENT_MIN` / `…_FRACTION_DIGITS`; 0 and 2 decimals live only in the shared `@IsAmount`. FE has no constants for the 80/100 defaults.
- **Fix**: Leave the pairs out of the spec with a comment.
- **Decision**: FIXED (fixed differently, owner's choice) — Faza 2 #2 adds both constants to `budget-alert.ts`, used by a local decorator in `update-budget.dto.ts` built from the same validators (no behaviour change; criterion 2.4 runs the DTO spec and the budget e2e). Default thresholds stay out with a comment (FE takes them from `GET /budget`).

### F4 — Wektory: „pół grosza w dół” i minimalna liczba

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Faza 3 #1, #3
- **Detail**: Under `Math.round`, a half grosz never rounds down; 95.93 is a remainder below half. The minimum number of vectors was not stated.
- **Fix**: Correct the wording; spec checks a minimum count.
- **Decision**: FIXED (fixed differently, owner's choice) — added the case where a half-to-even rounding would go down: `96.06` → 800.5 → `8.01` (95.94 → 799.5 cannot tell half-up from half-even); minimum 8 vectors.

### F5 — Treść nowych komentarzy w kodzie

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Faza 4 #1
- **Detail**: The plan gave the new comment text in Polish, while code comments are in English.
- **Fix**: Give the English wording.
- **Decision**: FIXED
