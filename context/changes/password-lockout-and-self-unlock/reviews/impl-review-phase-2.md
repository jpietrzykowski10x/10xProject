<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: S-23: blokada logowania hasłem po 3 błędach

- **Plan**: context/changes/password-lockout-and-self-unlock/plan.md
- **Scope**: Phase 2 of 3
- **Reviewed phases**: 2
- **Date**: 2026-12-03
- **Verdict**: APPROVED
- **Findings**: 0 critical, 1 warning, 1 observation
- **Uwaga**: przegląd bez osobnych agentów; testy sprawdzone celowym psuciem kodu (7 zmian)

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | PASS |
| Scope Discipline | PASS |
| Safety & Quality | PASS |
| Architecture | PASS |
| Pattern Consistency | PASS |
| Success Criteria | WARNING |

## Findings

### F1 — Warunek blokady w `succeed` bez testu

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: backend-subtracker/src/auth/services/password-attempts.service.ts (`succeed`)
- **Detail**: Po usunięciu `passwordLocked: false` wszystkie testy dalej przechodziły, bo blokadę wykrywała dopiero końcowa transakcja.
- **Fix**: Test: blokada w trakcie sprawdzania i zakazane nowe hasło dają `password_locked`.
- **Decision**: FIXED (przed commitem fazy, 93ece4b)

### F2 — `password_locked` także wtedy, gdy blokady jeszcze nie ma

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: backend-subtracker/src/auth/services/account-password.service.ts (`changedOrLocked`)
- **Detail**: Gdy 3 próby są zajęte, ale trzecia się jeszcze nie skończyła, czwarta dostaje `password_locked`. Tak mówi plan. Po awarii serwera w tym momencie może to trwać do 16 minut; zalogowanie linkiem pomaga od razu.
- **Fix**: Bez zmian.
- **Decision**: ACCEPTED
