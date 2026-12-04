<!-- PLAN-REVIEW-REPORT -->
# Plan Review: S-23: blokada logowania hasłem po 3 błędach

- **Plan**: context/changes/password-lockout-and-self-unlock/plan.md
- **Mode**: Deep (kod sprawdzony bez osobnego agenta)
- **Date**: 2026-12-03
- **Verdict**: REVISE (przed poprawkami), SOUND (po poprawkach)
- **Findings**: 0 critical, 2 warnings, 3 observations

## Verdicts

Stan przed poprawkami.

| Dimension | Verdict |
|-----------|---------|
| End-State Alignment | PASS |
| Lean Execution | PASS |
| Architectural Fitness | PASS |
| Blind Spots | WARNING |
| Plan Completeness | WARNING |

## Grounding

Ścieżki ✓, funkcje ✓, skrót = plan ✓, Progress ✓

## Findings

### F1 — Strona Konto: brak reguł na zmianę stanu w trakcie

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — warto się zatrzymać
- **Dimension**: Plan Completeness
- **Location**: Faza 2, pkt 1
- **Detail**: Plan nie mówił, co odpowiedzieć, gdy w trakcie zmiany ktoś zablokuje albo zmieni hasło. Końcowy `reset` mógł zdjąć nową blokadę, a warunkowe zerowanie licznika nie miało swojej operacji.
- **Fix**: Operacja `succeed`, odpowiedzi `password_locked` albo 409, sprawdzenie blokady w końcowej transakcji i test e2e.
- **Decision**: FIXED

### F2 — Trzeci błąd tuż przed końcem 15 minut może nie zablokować hasła

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — warto się zatrzymać
- **Dimension**: Blind Spots
- **Location**: Faza 1, pkt 2
- **Detail**: Próba z początku następnego okresu ustawia licznik na 1, zanim trzecia próba skończy się błędem. Zgadujący zyskuje 1 próbę na 15 minut.
- **Fix A ⭐ Recommended**: Przy liczniku 3 nowe liczenie po 16 minutach.
- **Fix B**: Zapisać jako przyjęte ryzyko.
- **Decision**: FIXED (Fix A)

### F3 — Wolne zgadywanie nigdy nie nałoży blokady

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — szybka decyzja
- **Dimension**: Blind Spots
- **Location**: What We're NOT Doing, skrót planu
- **Detail**: 2 błędy co 15 minut to ok. 192 próby dziennie bez blokady, maila i logu.
- **Fix**: Dopisać do przyjętych ryzyk.
- **Decision**: FIXED

### F4 — Brakuje kilku plików na listach

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — szybka decyzja
- **Dimension**: Plan Completeness
- **Location**: Fazy 1–3
- **Detail**: Brak `auth.module.ts`, `auth.service.spec.ts`, `password-errors.ts`, testów ze starym tekstem 401 i testów frontu w fazie 2.
- **Fix**: Dopisać do faz.
- **Decision**: FIXED

### F5 — Niejasne, kiedy strona Konto pokazuje blokadę

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — szybka decyzja
- **Dimension**: Plan Completeness
- **Location**: Desired End State
- **Detail**: Cel mówił o stronie Konto, a faza 3 pokazuje komunikat tylko w oknie zmiany hasła, po odmowie.
- **Fix**: Doprecyzować cel.
- **Decision**: FIXED
