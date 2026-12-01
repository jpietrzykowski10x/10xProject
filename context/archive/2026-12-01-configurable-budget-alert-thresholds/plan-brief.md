# Własne progi alertu budżetowego (S-20) — Plan Brief

> Full plan: `context/changes/configurable-budget-alert-thresholds/plan.md`

## What & Why

Użytkownik ustawia własne progi alertu limitu zamiast stałych 80% i 100% (FR-017): próg ostrzeżenia (pomarańczowy) i próg alarmowy (czerwony). Ktoś, kto chce mocniejszego sygnału wcześniej, np. od 90% limitu, dostaje go, a aplikacja dalej pilnuje budżetu, bo progi nie mogą przekroczyć 100%.

## Starting Point

Reguła alertu (S-08) jest jedna, na backendzie, ze stałą 80%; sumy kosztów i prognoza S-19 wołają ją z ustawieniami konta z `budget_settings`. Frontend tylko zamienia stan z API na kolor i napis; od S-19 pomarańczowo jest od 80% do równo 100%, czerwono dopiero ponad limitem.

## Desired End State

Na `/budget` jest panel „Progi alertu limitu” z dwoma polami między panelem domyślnych a listą kategorii. Dashboard, sumy kosztów i prognoza w formularzu liczą alert według progów konta; po przekroczeniu progu alarmowego (ale nie limitu) jest czerwone „Przekroczono próg alarmowy”. Konto bez ustawionych progów działa dokładnie jak dziś.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) |
| --- | --- | --- |
| Zakres progów | Jedna para na konto, dla limitu całościowego i wszystkich kategorii | Dwa pola „jak dziś 80 i 100”, bez nowych pól w ciasnej liście kategorii |
| Drugi próg | Ruchomy próg alarmowy (czerwony) | Użytkownik może chcieć mocniejszego sygnału przed limitem |
| Zakres wartości | 0–100%, do 2 miejsc po przecinku, ostrzeżenie < alarm | Próg ponad 100% ignorowałby przekroczony budżet; zawsze jest pomarańczowy etap |
| Domyślne | 80 i 100 | Bez ustawień zachowanie jak po S-19 (równo 100% pomarańczowe) |
| Nowy stan | `alarm`: ponad A%, ale w limicie, czerwony „Przekroczono próg alarmowy” | Napis zawsze mówi prawdę; „Przekroczono limit” tylko ponad limitem |
| Prognoza | „Po zapisie przekroczysz próg alarmowy (90%) limitu całościowego: wykorzystasz 95% (95,00 z 100,00 zł).” | Widać własny próg i ile się wyda; tekst ponad limitem bez zmian |
| Zapis | Progi parą w `PUT /budget`, W < A sprawdzane w DTO | Frontend wysyła tylko zmiany; para pozwala sprawdzić regułę bez odczytu bazy |
| Miejsce w UI | Nowy panel między panelem domyślnych a listą kategorii, ten sam „Zapisz” | Propozycja właściciela; jeden formularz jak dotąd |

## Scope

**In scope:**
- Kolumny progów w `budget_settings` z migracją
- Reguła ze stanem `alarm`, kontrakt `GET/PUT /budget`, sumy kosztów i prognoza według progów
- Panel progów z walidacją, kolor i napisy stanu `alarm`, tekst prognozy, teksty stron
- Test w przeglądarce, zrzuty w trzech szerokościach, dokumentacja

**Out of scope:**
- Progi osobne dla kategorii, progi ponad 100%, wyłączenie pomarańczowego etapu
- Mail z alertami (S-21), progi duplikatów (S-07)
- Udział w prognozie z częścią ułamkową (zostaje zaokrąglenie w dół)

## Architecture / Approach

`budgetAlert(spent, limit, progi)` porównuje grosze × 10 000 z limitem × próg w setnych procenta, więc zostaje na liczbach całkowitych. Kolejność: brak limitu / 0 zł → brak; ponad limit → `exceeded`; ponad A% → `alarm`; równo limit → `reached`; od W% → `near`. Progi czyta `BudgetService.budgetSettings()` w tym samym zapytaniu co limit, więc alert po zapisie i prognoza zawsze się zgadzają. Frontend mapuje `alarm` na czerwony, jak `exceeded`.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. API — reguła i progi konta | Kolumny + migracja, stan `alarm`, `/budget` z parą progów, sumy i prognoza | Warunek „puste ciało” w DTO i walidacja pary |
| 2. Frontend — stan alarmu i panel progów | Kolor i napisy `alarm`, tekst prognozy, panel z walidacją, teksty | Wykrywanie niezapisanych zmian obejmuje nowe pola |
| 3. Test w przeglądarce, dokumentacja, szerokości | Pełny przepływ w przeglądarce, zrzuty 390/900/1400, opisy | Port 3000 musi być wolny (testy nie używają cudzego API) |

**Prerequisites:** S-19 zmergowane (jest); lokalny Postgres z `subtracker-db` do migracji; wolny port 3000 przy fazie 3.
**Estimated effort:** jeden przebieg `/goal` przez 3 fazy, potem przegląd commitów i 2 kroki ręczne.

## Open Risks & Assumptions

- Przebieg `/goal` nie może pytać: wszystkie napisy i granice są w planie dosłownie; nowa wątpliwość → zatrzymanie, nie zgadywanie.
- Każdy commit zmiany ma linię `Run: /goal + /10x-goal-implement`.

## Success Criteria (Summary)

- Użytkownik ustawia 60 i 90; przy 95 zł z limitu 100 zł widzi czerwone „Przekroczono próg alarmowy”, a prognoza mówi o progu alarmowym.
- Konto bez ustawień wygląda i działa jak przed zmianą.
- Błędna para progów (W ≥ A, ponad 100) nie da się zapisać ani w formularzu, ani przez API.
