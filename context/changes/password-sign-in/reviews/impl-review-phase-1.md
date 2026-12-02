<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: S-22 logowanie i rejestracja z hasłem

- **Plan**: `context/changes/password-sign-in/plan.md`
- **Scope**: Phase 1 of 7
- **Reviewed phases**: 1
- **Date**: 2026-12-02
- **Verdict**: APPROVED
- **Findings**: 0 critical, 1 warning, 0 observations

Przegląd zrobił główny agent, bez podagentów; kod fazy napisał podagent. Commit: `26191c3`.

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | PASS |
| Scope Discipline | PASS |
| Safety & Quality | WARNING |
| Architecture | PASS |
| Pattern Consistency | PASS |
| Success Criteria | PASS |

Dowody: `npm test` 1211/1211, `npm run test:e2e` 325 zaliczonych i 2 pominięte, lint bez błędów, build, migracje bez dalszych zmian, 4 próby z celowo zepsutym kodem wykryte. Sprawdzenie hasła trwa lokalnie ok. 23 ms. Próbę komendy potwierdził właściciel; argon2 na MyDevil zaliczony na podstawie jego potwierdzenia z dwóch innych projektów.

## Findings

### F1 — Hasło ze znakiem zerowym spowoduje błąd 500

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: `backend-subtracker/src/shared/validation/normalized-text.ts`
- **Detail**: Reguła hasła przepuszcza znak U+0000, a PostgreSQL go nie przyjmuje (sprawdzone: błąd 22021 przy odczycie `banned_password`). Od fazy 3 każdy mógłby tak wywołać 500 na publicznej rejestracji, a 5 takich błędów w 10 minut wysyła mail do operatora.
- **Fix**: `NormalizedText` odrzuca znak U+0000 (zwykłe 400), z testem; tak samo reguła komendy operatora.
- **Decision**: FIXED
