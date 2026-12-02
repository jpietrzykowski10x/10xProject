<!-- PLAN-REVIEW-REPORT -->
# Plan Review: S-22 logowanie i rejestracja z hasłem

- **Plan**: `context/changes/password-sign-in/plan.md`
- **Mode**: Deep (kod sprawdzony bez sub-agenta)
- **Date**: 2026-12-02
- **Verdict**: REVISE → SOUND (po poprawkach)
- **Findings**: 0 critical, 2 warnings, 2 observations

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| End-State Alignment | PASS |
| Lean Execution | PASS |
| Architectural Fitness | WARNING |
| Blind Spots | WARNING |
| Plan Completeness | WARNING |

## Grounding

Ścieżki ✓, symbole ✓, brief↔plan ✓, Progress 40/40 ✓.

## Findings

### F1 — Zalew prób logowania może spowolnić całe API

- **Severity**: ⚠️ WARNING
- **Impact**: 🔬 HIGH — architectural stakes; think carefully before deciding
- **Dimension**: Blind Spots
- **Location**: Faza 2
- **Detail**: Argon2 używa wspólnej puli wątków, a plan ogranicza tylko pamięć. S-23 nie obejmie prób na nieistniejące adresy.
- **Fix**: Ograniczyć liczbę sprawdzeń naraz i dodać kolejkę.
- **Decision**: ACCEPTED — ryzyko zaakceptowane przez właściciela 2026-12-02; nice-to-have w Parked

### F2 — Reguły hasła i lista startowa w dwóch miejscach

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Architectural Fitness
- **Location**: Fazy 1, 5 i 6
- **Detail**: Limity 12 i 50 oraz kody błędów będą w API i na froncie, a lista startowa w seederze i migracji.
- **Fix**: Testy zgodności wzorem `backend-subtracker/test/contract/`.
- **Decision**: FIXED

### F3 — Limity dwóch rodzajów maili mogą się mieszać

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Completeness
- **Location**: Faza 3
- **Detail**: `blockedMailInFlight` trzyma samo id konta.
- **Fix**: Osobny limit dla każdego rodzaju maila (klucz: rodzaj i id konta).
- **Decision**: FIXED

### F4 — Zgadywanie obecnego hasła na stronie konta

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Blind Spots
- **Location**: Faza 4
- **Detail**: Opis S-23 nie mówi, czy limit obejmie `PUT /account/password`.
- **Fix**: Dopisać to do S-23 w roadmapie.
- **Decision**: FIXED
