# Prognoza przekroczenia budżetu przed zapisem subskrypcji (S-19) — Plan Brief

> Full plan: `context/changes/budget-forecast-before-add/plan.md`

## What & Why

Użytkownik wypełniający formularz subskrypcji widzi przed zapisem, w jakim stanie będzie jego miesięczny limit całościowy i limit kategorii po zapisie: „Po zapisie przekroczysz limit … o X zł” (FR-012, gwiazda przewodnia M-3). Decyzja zapada w chwili wpisywania kwoty, a nie dopiero po alercie z S-08. To pierwszy slice prowadzony przez `/10x-tdd` (certyfikacja C3).

## Starting Point

Reguła alertu (`budgetAlert`, 80% / 100%, całe grosze) i sumy (`costTotals`) są tylko w backendzie; frontend dostaje gotowy stan z `GET /subscriptions/totals`, który pomija kategorie bez subskrypcji. Formularz (dodawanie i edycja to jeden komponent) nie ma dziś żadnej podpowiedzi przed zapisem. Stan „równo 100%” jest czerwony w ikonach i paskach.

## Desired End State

Przy kompletnych polach formularz na bieżąco pokazuje do dwóch komunikatów nad przyciskiem zapisu: pomarańczowy od 80% do równo 100% limitu, czerwony z kwotą przekroczenia powyżej limitu. Komunikat opisuje stan po zapisie, niezależnie od stanu przed nim (także edycja bez zmian albo zbyt małe obniżenie). W całej aplikacji równo 100% jest pomarańczowe, czerwone jest tylko przekroczenie.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) |
| --- | --- | --- |
| Gdzie liczona prognoza | Endpoint `GET /subscriptions/forecast` w API | Te same funkcje co alert po zapisie, więc nic się nie rozjedzie, a S-20 przejmie progi bez zmian. |
| Zakres | Dodawanie i edycja | Spójne zachowanie formularza; w edycji stara wersja wykluczona z sumy po `id`. |
| Stany | Pomarańczowy 80–100% włącznie, czerwony > 100%, brak komunikatu < 80% | Do 100% to nadal poprawny stan; czerwony zawsze znaczy „za dużo” i ma kwotę. |
| Spójność kolorów | `reached` pomarańczowy w ikonach, paskach i tekście `/budget` | Ten sam stan ma ten sam kolor w każdym oknie. |
| Budżet już przekroczony | Komunikat o stanie po zapisie, X = całe przekroczenie | Każdy zapis kończący się przekroczeniem informuje, także obniżenie, które nie wystarcza. |
| Moment pokazania | Na bieżąco, debounce ~400 ms, `switchMap`, bez blokady zapisu | Skutek widać przed kliknięciem; jedno zapytanie na pauzę w pisaniu. |
| Błąd prognozy | `ErrorReporter` + brak komunikatu, bez ponawiania | Prognoza jest pomocą, nie może blokować formularza ani spamować API. |
| Kategoria obca / nie do użycia | Tylko prognoza całościowa, bez błędu | Zapis i tak ją odrzuci swoim komunikatem. |

## Scope

**In scope:**
- Wyrównanie kolorów alertów budżetu (frontend)
- Czysta funkcja `budgetForecast` w backendzie, test-first
- `GET /subscriptions/forecast` z DTO, e2e API, wpis w liście tras
- Komunikaty prognozy w formularzu dodawania i edycji, wariant `st-notice--warning`

**Out of scope:**
- Zmiana reguły i progów alertu w backendzie (S-20)
- Blokada zapisu albo dialog potwierdzenia
- Prognoza przy akcjach anuluj/wznów i na liście
- Migracje, zmiany schematu

## Architecture / Approach

Formularz → (kategoria, kwota, cykl, status, przy edycji `subscriptionId`) → debounce → `GET /subscriptions/forecast` → `SubscriptionsService.forecast()` czyta wiersze konta w `COUNTED_STATUSES` bez edytowanej subskrypcji, ustawienia budżetu i dostępność kategorii → `budgetForecast()` (`monthlyGrosze` + `budgetAlert`) → `{ overall, category }` → `forecastNote()` zamienia każdy limit na komunikat albo nic.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Spójne kolory alertów | `reached` pomarańczowy wszędzie | Pominięte miejsce z czerwonym `reached` (ikona, pasek, tekst) |
| 2. `budgetForecast` (TDD) | Czysta funkcja z testami granic | Rozjazd z `costTotals` przy rocznych kwotach i `cancelled` |
| 3. `GET /subscriptions/forecast` (TDD e2e) | Endpoint, DTO, izolacja kont | Wyciek danych przez obcy `subscriptionId` lub kategorię |
| 4. Prognoza w formularzu | Komunikaty na bieżąco w dodawaniu i edycji | Lawina zapytań lub stara odpowiedź nadpisująca nową; układ w wąskim desktopie |

**Prerequisites:** limity z S-08 na `main` (są); lokalny Postgres i `.env` do e2e.
**Estimated effort:** ok. 1 sesja na fazy 1–3 i 1 sesja na fazę 4 z ręczną kontrolą.

## Open Risks & Assumptions

- S-20 zmieni `budgetAlert` (własne progi); prognoza zakłada, że S-20 zmienia tylko tę funkcję i jej parametry, więc przejmie progi bez zmian w S-19.
- Kolor „równo 100%” zmienia się w całej aplikacji; użytkownik może to zauważyć jako zmianę zachowania istniejących alertów (świadoma decyzja).

## Success Criteria (Summary)

- Przed zapisem widać, czy i o ile limit zostanie przekroczony, a po zapisie alerty mówią to samo.
- Równo 100% limitu jest pomarańczowe w każdym oknie, czerwone tylko przekroczenie.
- Formularz działa i zapisuje także wtedy, gdy prognoza się nie wczyta.
