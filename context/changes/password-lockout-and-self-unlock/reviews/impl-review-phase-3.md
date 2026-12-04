<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: S-23: blokada logowania hasłem po 3 błędach

- **Plan**: context/changes/password-lockout-and-self-unlock/plan.md
- **Scope**: Phase 3 of 3
- **Reviewed phases**: 3
- **Date**: 2026-12-04
- **Verdict**: APPROVED
- **Findings**: 0 critical, 1 warning, 1 observation
- **Uwaga**: przegląd bez osobnych agentów (mały diff: 4 pliki kodu, 1 test Playwright, dokumenty). Bramki fazy uruchomione w tej sesji na drzewie commitu 0e446db: `test:ci` (1023), build, `build:e2e`, `e2e` (39/39), backend lint, `npm test` (1223), `test:e2e` (415 + 2 pominięte); celowe psucie tekstu 401 i tekstu blokady: oba testy komponentów czerwone, kod przywrócony. Ręczne 3.5 i 3.6 potwierdził właściciel; 3.7 czeka na deploy.

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | WARNING |
| Scope Discipline | PASS |
| Safety & Quality | PASS |
| Architecture | PASS |
| Pattern Consistency | PASS |
| Success Criteria | PASS |

## Findings

### F1 — Dokumenty nadal obiecują 403 `account_blocked` po dobrym haśle bez zastrzeżenia

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: context/foundation/backend-patterns.md:71, context/foundation/prd.md:149
- **Detail**: Od fazy 1 konto zablokowane przez administratora po 3 próbach hasła dostaje zwykłe 401 także na dobre hasło (Progress 1.6). Faza 3 miała usunąć zdania sprzeczne z nową funkcją, a te dwa miejsca mówiły o 403 / komunikacie o blokadzie bez tego wyjątku.
- **Fix**: Dopisać zastrzeżenie „przy wolnej próbie; po 3 próbach zwykłe 401” w obu miejscach.
- **Decision**: FIXED (w commicie przeglądu)

### F2 — Test Playwright nie przeszedł celowego zepsucia

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: frontend-subtracker/e2e/browser/password-sign-in.e2e-spec.ts (test „3 wrong passwords lock the sign-in…”)
- **Detail**: Zepsucie musiałoby wyłączyć blokadę w API, a te reguły już chronią e2e backendu sprawdzone celowym psuciem w fazach 1–2. Test przeglądarki sprawdza całą drogę; każdy krok czeka na nową stronę (`page.goto` w `signIn`), więc asercje nie przechodzą na starym komunikacie.
- **Fix**: Bez zmian.
- **Decision**: ACCEPTED

## Po przeglądzie: AI Code Review na PR #109 (2026-12-04)

Werdykt `fail` (poprawność 3/10). Główny dowód był błędny: test „locks at a third failure that ends after the 15 minutes” przechodził w CI, bo minuta zapasu (`HAS_FREE_ATTEMPT`) nie daje nowej próby przy liczniku 3. Trafny był przypadek teoretyczny: próba sprawdzana dłużej niż 16 minut mogła zablokować (albo wyzerować) licznik następnego okresu.

- **Poprawka (decyzja właściciela: zrobić, żeby przegląd nie miał uwag)**: `claim` zwraca start okresu liczenia (`password_attempts_since::text`, z mikrosekundami); `fail` blokuje tylko w tym okresie, `succeed` zeruje licznik tylko w tym okresie (poza nim nadal mówi, że hasło stoi, więc strona Konto nie daje fałszywego `password_locked`).
- **Testy**: nowy e2e „a third attempt that outlived its period does not lock the next one”; test minuty zapasu udaje teraz upływ czasu prawdziwym czekaniem 1,5 s zamiast przesuwania okresu. Celowe psucie: bez warunku okresu w `fail` nowy test czerwony; bez minuty zapasu dwa testy czerwone.
- **Bramki**: backend lint, `npm test` (1223), `test:e2e` (416 + 2 pominięte).
- **Nie pokryte testem**: warunek okresu w `succeed` (stary sukces nie zeruje nowego okresu); przypadek wymaga zawieszonej prośby na stronie Konto ponad 16 minut.

Drugi przebieg AI Code Review: logika poprawna, ale brak testu jednostkowego `PasswordAttemptsService` (reguła recenzenta: „logika biznesowa ma test jednostkowy z granicami”). Dodany `src/auth/services/password-attempts.service.spec.ts` (13 testów): granice zapisane w SQL (900 s włącznie, 960 s z minutą zapasu, limit 3), warunek hasła odczytanego przez wywołującego, warunki `fail` (licznik, hash, okres) i `succeed` (zerowanie tylko w swoim okresie), log z samym id i mail raz na godzinę tylko przy nałożeniu blokady, `reset` w transakcji wywołującego. Zegar jest bazy, więc upływ czasu i równoczesne próby zostają w e2e. Celowe psucie (bez minuty zapasu, bez warunku okresu, blokada po 2. próbie, `<` zamiast `<=`): za każdym razem czerwony. Backend lint i `npm test` (1236) zielone.
