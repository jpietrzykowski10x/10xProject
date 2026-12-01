# Własne progi alertu budżetowego (S-20) — plan implementacji

## Overview

Użytkownik ustawia na `/budget` dwa progi alertu limitu: **próg ostrzeżenia** W (pomarańczowy) i **próg alarmowy** A (czerwony), zamiast stałych 80% i 100% (FR-017). Progi są wspólne dla limitu całościowego i wszystkich limitów kategorii, obowiązują na dashboardzie, w kolumnie sum kosztów, na `/budget` i w prognozie formularza subskrypcji (S-19). Bez ustawienia zostają 80% i 100%, więc dla kont, które progów nie ruszą, nic się nie zmienia. Nowy stan `alarm` mówi „przekroczono Twój próg alarmowy”, gdy wydatki przekroczyły A%, ale nie sam limit.

Zmiana idzie przebiegiem `/goal` + `/10x-goal-implement`: każdy commit tej zmiany ma w treści linię `Run: /goal + /10x-goal-implement` (trailer, wymaganie certyfikacji 10xDevs).

## Current State Analysis

- Reguła alertu jest jedna, na backendzie: `budgetAlert(spentGrosze, limitGrosze)` (`backend-subtracker/src/subscriptions/budget-alert.ts:16`) ze stałą `BUDGET_ALERT_NEAR_PERCENT = 80` (`:11`). Stany: `none` (brak limitu, 0 zł albo poniżej 80%), `near` (od 80%), `reached` (równo limit), `exceeded` (ponad limit; przy limicie 0 od pierwszego grosza). Porównanie na całych groszach, bez dzielenia.
- Regułę wołają tylko sumy kosztów (`cost-totals.ts:58-59`, `alertOf`) i prognoza (`budget-forecast.ts:44`). Obie dostają ustawienia z `BudgetService.budgetSettings()` (`services/budget.service.ts:58`), które `SubscriptionsService` czyta w `totals` (`subscriptions.service.ts:183`) i `forecast` (`:221`). Typ ustawień: `UserBudgetSettings` (`cost-totals.ts:53`).
- Ustawienia konta: encja `BudgetSettings` (`entities/budget-settings.entity.ts`), jeden wiersz na konto, kolumna na ustawienie, brak wiersza = wartości domyślne. `PUT /budget` (`dtos/update-budget.dto.ts`, `BudgetService.update/write`, `budget.service.ts:111-160`) zmienia tylko nazwane pola (upsert po `userId`), a puste ciało odrzuca walidacja `categories` (`update-budget.dto.ts`, `ValidateIf` na `categories`).
- Frontend tylko mapuje stan z API na kolor: `BUDGET_LEVEL` (`frontend-subtracker/src/app/subscriptions/budget-alert.ts:12`): `near`/`reached` → pomarańczowy, `exceeded` → czerwony (decyzja S-19: od 80% do równo 100% pomarańczowo, czerwono tylko ponad limitem). Napisy: `BUDGET_ALERT_LABELS` i `budgetAlertsSummary` (`subscription-labels.ts:214-280`), prognoza: `forecastNote` (`subscription-labels.ts:323`). Typ `BudgetAlert` (`subscription.types.ts:18`).
- `/budget` (`pages/budget/budget.ts`, `budget.html`): jeden formularz z dwoma białymi panelami (domyślne: próg ilościowy i limit całościowy; lista kategorii), jeden „Zapisz”, a `PUT /budget` dostaje tylko zmienione pola (`budget.ts:103`). Typy kontraktu: `src/app/budget/budget.types.ts`.
- Stałe „80%” występują w tekstach: wstęp `/budget` (`budget.html:4-7`), strona startowa (`pages/home/home.html:147`), komentarze (`subscription.types.ts:16`, `subscription-form.ts:204`, `subscription-labels.ts:319-322`) i opis reguły w `context/foundation/backend-patterns.md:169`.

## Desired End State

- `budget_settings` ma dwie kolumny progów (`numeric(5,2)`, NOT NULL, domyślnie 80 i 100); migracja dodaje je z wartościami domyślnymi dla istniejących wierszy.
- `GET /budget` zwraca `budgetWarningPercent` i `budgetAlarmPercent` (napisy w formacie API, `"80.00"`); `PUT /budget` przyjmuje oba naraz albo żaden (liczby JSON od 0 do 100, najwyżej 2 miejsca po przecinku, ostrzeżenie < alarm), inaczej 400 bez zapisu.
- `budgetAlert` liczy według progów konta, z nowym stanem `alarm` (tabela w „Implementation Approach”). Sumy kosztów i prognoza używają progów konta; `GET /subscriptions/forecast` zwraca też oba progi.
- Na `/budget` między panelem domyślnych a listą kategorii jest nowy panel „Progi alertu limitu” z dwoma polami i walidacją; zapis tym samym „Zapisz”.
- Stan `alarm` jest czerwony i ma napis „Przekroczono próg alarmowy” na dashboardzie, w sumach kosztów i w podsumowaniach dla czytnika; prognoza w formularzu ma na czerwono „Po zapisie przekroczysz próg alarmowy (90%) limitu całościowego: wykorzystasz 95% (95,00 z 100,00 zł).”
- Teksty z „80%” mówią o progach użytkownika (z domyślnymi 80% i 100%).

Weryfikacja: testy jednostkowe i e2e obu aplikacji, nowy test w przeglądarce, zrzuty `/budget` w trzech szerokościach.

### Key Discoveries:

- `IsAmount(max)` (`backend-subtracker/src/shared/validation/amount.ts:6`) to już ogólny walidator „liczba JSON, ≤ 2 miejsca, 0…max”; progi używają go z max 100 (zasada `shared/` z `lessons.md`: nie pisać drugiego).
- Frontend wysyła w `PUT /budget` tylko zmienione pola (`budget.ts:103-110`), więc kontrakt „oba progi albo żaden” pozwala sprawdzić W < A w DTO, bez czytania bazy i bez wyścigu z innym zapisem.
- `parseDecimal(value, maxFractionDigits)` (`frontend-subtracker/src/app/shared/decimal.ts:7`) parsuje polskie liczby z przecinkiem; walidacja pól progów idzie na nim, jak limit.
- Prognoza (S-19) i alert po zapisie muszą się zgadzać (`budget-forecast.ts:57`, komentarz) — dlatego progi przechodzą przez te same `UserBudgetSettings`, a nie osobnym odczytem.

## What We're NOT Doing

- Progi osobne dla kategorii albo osobne dla limitu całościowego — jedna para na konto (decyzja planu).
- Progi powyżej 100% (tolerancja ponad limit) — odrzucone: aplikacja ma wspierać kontrolę budżetu.
- Wyłączenie pomarańczowego etapu (W = A) — W musi być ściśle mniejsze od A.
- Zmiana progów duplikatów (S-07) ani ich wyglądu.
- Mail z alertami (S-21) — osobna zmiana; użyje tej samej reguły, gdy powstanie.
- Zmiana koloru albo napisów stanów `near`, `reached`, `exceeded`.
- Udział w prognozie z częścią ułamkową — zostaje zaokrąglenie w dół do całych procent (`budgetUsagePercent`), także przy progu z częścią ułamkową.

## Implementation Approach

Jedna reguła na backendzie dostaje progi w setnych procenta (liczby całkowite, np. 92,5% → 9250), więc porównanie zostaje na liczbach całkowitych: `spentGrosze × 10000` kontra `limitGrosze × progBp`. Kolejność warunków (W, A od 0 do 100, W < A; domyślnie 80 i 100):

| Wydatki (S) przy limicie L | Stan | Kolor | Napis |
|---|---|---|---|
| brak limitu albo S = 0 | `none` | — | — |
| S > L | `exceeded` | czerwony | „Przekroczono limit” |
| S > A% L (i S ≤ L) | `alarm` | czerwony | „Przekroczono próg alarmowy” |
| S = L (możliwe tylko przy A = 100) | `reached` | pomarańczowy | „Wykorzystano limit” |
| S ≥ W% L | `near` | pomarańczowy | „Zbliżasz się do limitu” |
| poniżej | `none` | — | — |

Przykład (limit 100 zł, W = 60, A = 90): 59,99 zł → `none`; 60,00–90,00 zł → `near`; 90,01–100,00 zł → `alarm`; 100,01 zł → `exceeded`. Przy domyślnych progach wszystko jest jak dziś (100 zł z 100 zł → `reached`, pomarańczowy). W = 0: od pierwszego grosza `near`. Limit 0: od pierwszego grosza `exceeded`.

Kolejność faz: backend (stan i kontrakt) → frontend (konsument kontraktu) → test w przeglądarce i dokumentacja. Każda faza kończy się zielonym pełnym zestawem swojej aplikacji, bo `/10x-goal-implement` commituje po każdej.

## Critical Implementation Details

- **Kontrakt `PUT /budget`:** progi idą parą. Jeśli żądanie ma choć jeden, muszą być oba, a `budgetWarningPercent < budgetAlarmPercent` — inaczej 400 (walidacja DTO, nic nie zapisane). Warunek „przynajmniej jedno pole” w DTO musi uwzględniać progi (ciało z samymi progami jest poprawne). Frontend wysyła oba progi, gdy zmieniło się którekolwiek pole progów.
- **Migracja:** zmiana encji → `npm run migration:generate -- BudgetAlertThresholds` względem `subtracker-db`, przegląd pliku, `npm run migration:run`, commit razem z kodem (`lessons.md`). Kolumny NOT NULL z `DEFAULT`, więc istniejące wiersze dostają 80 i 100 bez osobnej migracji danych.

## Faza 1: API — reguła i progi konta

### Overview

Progi w bazie i w kontrakcie `/budget`, reguła ze stanem `alarm`, sumy kosztów i prognoza liczone według progów konta.

### Changes Required:

#### 1. Reguła alertu

**File**: `backend-subtracker/src/subscriptions/budget-alert.ts` (+ `budget-alert.spec.ts`)

**Intent**: Reguła przyjmuje progi konta i zna nowy stan `alarm`; stałe domyślne i granice progów żyją tu, bo to logika domeny.

**Contract**: `BudgetAlert.ALARM = 'alarm'`; `budgetAlert(spentGrosze, limitGrosze, thresholds: BudgetAlertThresholds): BudgetAlert`, gdzie `BudgetAlertThresholds = { warningPercent: string; alarmPercent: string }` (format kolumny, `"80.00"`) albo przeliczone setne procenta — wybór implementującego, byle porównanie było na liczbach całkowitych. Eksport `BUDGET_WARNING_PERCENT_DEFAULT = 80`, `BUDGET_ALARM_PERCENT_DEFAULT = 100`, `BUDGET_ALERT_PERCENT_MAX = 100`; `BUDGET_ALERT_NEAR_PERCENT` znika. Kolejność warunków jak w tabeli „Implementation Approach”. Testy: domyślne progi dają dzisiejsze wyniki (79,99/80/99,99/100/100,01 przy limicie 100), przykład W = 60, A = 90 na granicach 59,99 / 60 / 90 / 90,01 / 100 / 100,01, próg z częścią ułamkową (92,5% przy limicie 200 zł: 185,00 → `near`, 185,01 → `alarm`), W = 0 (0,01 zł → `near`, 0 zł → `none`), limit 0.

#### 2. Kolumny progów

**File**: `backend-subtracker/src/subscriptions/entities/budget-settings.entity.ts`, nowa migracja w `src/database/migrations/`

**Intent**: Dwa ustawienia konta w istniejącym wierszu `budget_settings`; brak wiersza = domyślne.

**Contract**: `budgetWarningPercent` (kolumna `budget_warning_percent`) i `budgetAlarmPercent` (`budget_alarm_percent`), `numeric(5,2)`, NOT NULL, `default` 80 i 100, typ TS `string`. Migracja `BudgetAlertThresholds` wygenerowana i uruchomiona na `subtracker-db`; bez indeksu (nikt po nich nie filtruje).

#### 3. Ustawienia czytane razem

**File**: `backend-subtracker/src/subscriptions/services/budget.service.ts`, `backend-subtracker/src/subscriptions/cost-totals.ts`

**Intent**: `budgetSettings()` czyta progi w tym samym zapytaniu co limit całościowy i podaje je dalej, więc sumy i prognoza liczą według tych samych progów.

**Contract**: `UserBudgetSettings` dostaje `budgetWarningPercent: string` i `budgetAlarmPercent: string` (domyślne `"80.00"`/`"100.00"` bez wiersza); `alertOf` w `cost-totals.ts` i `budgetForecast` przekazują je do `budgetAlert`.

#### 4. Kontrakt `/budget`

**File**: `backend-subtracker/src/subscriptions/dtos/update-budget.dto.ts` (+ spec), `services/budget.service.ts`, `subscription.types.ts`

**Intent**: Odczyt i zapis pary progów z regułą „oba albo żaden, W < A”.

**Contract**: `BudgetResponse` + `budgetWarningPercent: string`, `budgetAlarmPercent: string`. `UpdateBudgetDto` + `budgetWarningPercent?: number`, `budgetAlarmPercent?: number`: walidowane, gdy jest którykolwiek (więc brak drugiego albo `null` → 400), `IsAmount(BUDGET_ALERT_PERCENT_MAX)`, oraz własny warunek klasy/pola: ostrzeżenie ściśle mniejsze od alarmu (komunikat walidacji po angielsku jak reszta DTO, np. `budgetWarningPercent must be lower than budgetAlarmPercent`). Warunek „ciało nie może być puste” przy `categories` uwzględnia progi. `write()` dopisuje oba do upsertu `BudgetSettings` jako `toFixed(2)`.

#### 5. Prognoza zwraca progi

**File**: `backend-subtracker/src/subscriptions/budget-forecast.ts` (+ spec), `services/subscriptions.service.ts`, `subscription.types.ts`

**Intent**: Prognoza liczy stan według progów konta i oddaje je frontendowi do tekstu „próg alarmowy (90%)”.

**Contract**: `BudgetForecastResponse` + `budgetWarningPercent: string`, `budgetAlarmPercent: string`; `LimitForecast.alert` może być `alarm`; `overBy` dalej > 0 tylko przy `exceeded`.

#### 6. Testy API

**File**: `backend-subtracker/test/subscriptions/budget.e2e-spec.ts`, `cost-totals.e2e-spec.ts`, `budget-forecast.e2e-spec.ts`

**Intent**: Kontrakt przez HTTP: odczyt domyślnych, zapis pary, odmowy, wpływ na sumy i prognozę.

**Contract**: przypadki: `GET /budget` bez wiersza → `"80.00"`/`"100.00"`; `PUT` z parą 60 / 92.5 → zapisane i zwrócone; `PUT` z jednym progiem, z W = A, z W > A, z 100.01, z −1, z 3 miejscami po przecinku → 400 i nic nie zmienione; `PUT` samych progów nie rusza limitów ani progów duplikatów; `GET /subscriptions/totals` przy W = 60, A = 90 i 95 zł z 100 zł → `alarm` (całościowy i kategorii); prognoza zwraca progi i `alarm`; inne konto nie widzi cudzych progów.

### Success Criteria:

#### Automated Verification:

- Migracja wygenerowana i zastosowana na `subtracker-db`: `npm run migration:show` pokazuje `BudgetAlertThresholds` jako wykonaną (z `backend-subtracker/`)
- Testy jednostkowe backendu przechodzą: `npm test` (z `backend-subtracker/`)
- Testy e2e backendu przechodzą: `npm run test:e2e` (z `backend-subtracker/`)
- Lint i build backendu bez błędów: `npm run lint` i `npm run build` (z `backend-subtracker/`)

**Implementation Note**: przebieg `/goal` nie zatrzymuje się na kroki ręczne; ta faza ich nie ma.

---

## Faza 2: Frontend — stan alarmu i panel progów

### Overview

Frontend zna stan `alarm`, pokazuje go na czerwono z własnym napisem, prognoza ma tekst progu alarmowego, a `/budget` ma panel z dwoma polami progów.

### Changes Required:

#### 1. Typy kontraktu

**File**: `frontend-subtracker/src/app/subscriptions/subscription.types.ts`, `frontend-subtracker/src/app/budget/budget.types.ts`

**Intent**: Lustro kontraktu z fazy 1.

**Contract**: `BudgetAlert` + `'alarm'` (komentarz typu bez „80%”: stany według progów konta); `BudgetForecast` + `budgetWarningPercent`, `budgetAlarmPercent` (napisy); `BudgetResponse` + oba progi (napisy); `UpdateBudgetRequest` + `budgetWarningPercent?: number`, `budgetAlarmPercent?: number` (oba albo żaden); stałe granic progów (0, 100, 2 miejsca).

#### 2. Kolor, napisy, podsumowania

**File**: `frontend-subtracker/src/app/subscriptions/budget-alert.ts`, `subscription-labels.ts` (+ specy)

**Intent**: `alarm` jest czerwony wszędzie, gdzie dziś jest `exceeded`, z napisem „Przekroczono próg alarmowy”.

**Contract**: `BUDGET_LEVEL.alarm = 'exceeded'`; `BUDGET_ALERT_LABELS.alarm = 'Przekroczono próg alarmowy'`; `budgetAlertsSummary` liczy `alarm` z formami „1 kategoria przekroczyła próg alarmowy / 2 kategorie przekroczyły… / 5 kategorii przekroczyło…”, w kolejności: przekroczony limit, próg alarmowy, wykorzystany limit, zbliżanie się. Dashboard i sumy kosztów biorą napis i kolor z tych funkcji, więc nie wymagają własnych zmian poza testem.

#### 3. Prognoza

**File**: `frontend-subtracker/src/app/subscriptions/subscription-labels.ts` (`forecastNote`), `subscription-form/subscription-form.ts` (+ specy)

**Intent**: Czerwony tekst progu alarmowego, gdy po zapisie wydatki przekroczą A%, ale nie limit; reszta tekstów S-19 bez zmian.

**Contract**: `forecastNote` dostaje próg alarmowy (np. z `BudgetForecast.budgetAlarmPercent`) i dla `alarm` zwraca `{ level: 'exceeded', text: 'Po zapisie przekroczysz próg alarmowy (90%) limitu całościowego: wykorzystasz 95% (95,00 z 100,00 zł).' }` (dla kategorii: `limitu kategorii Rozrywka`). Próg formatowany po polsku bez zbędnych zer: `90%`, `92,5%`, `92,25%` (NBSP przed „zł” jak dotąd). Udział zaokrąglony w dół jak w S-19.

#### 4. Panel progów na `/budget`

**File**: `frontend-subtracker/src/app/pages/budget/budget.ts`, `budget.html`, `budget.scss` (+ `budget.spec.ts`)

**Intent**: Nowy biały panel między panelem domyślnych a panelem kategorii, w tym samym formularzu i z tym samym „Zapisz”.

**Contract**: panel z nagłówkiem „Progi alertu limitu” i dwoma polami w wierszu jak panel domyślnych (wzorzec `budget__box budget__defaults`, ta sama gęstość pól, `subscriptSizing="dynamic"`): „Próg ostrzeżenia (%)” z podpowiedzią „Pomarańczowy alert od tej części limitu.” i „Próg alarmowy (%)” z podpowiedzią „Czerwony alert powyżej tej części limitu.”; `inputmode="decimal"`, wartości z API pokazane po polsku (`80`, `92,5`). Walidacja: liczba od 0 do 100, najwyżej 2 miejsca po przecinku (`parseDecimal`), komunikat „Podaj liczbę od 0 do 100 (najwyżej 2 miejsca po przecinku).”; walidator grupy: ostrzeżenie < alarm, błąd przy polu ostrzeżenia „Próg ostrzeżenia musi być niższy niż próg alarmowy.”. Zmiana któregokolwiek progu wysyła w `PUT /budget` oba jako liczby; pola wchodzą do wykrywania niezapisanych zmian (blokada zmiany nazwy i usuwania kategorii działa także przy zmienionych progach). Od 840 px pola w jednym wierszu, poniżej jedno pod drugim (`lessons.md`: tokeny motywu, wyrównanie do góry pól).

#### 5. Teksty

**File**: `frontend-subtracker/src/app/pages/budget/budget.html` (wstęp), `frontend-subtracker/src/app/pages/home/home.html:147`, komentarze z „80%”

**Intent**: Teksty mówią o progach użytkownika.

**Contract**: wstęp `/budget`: „…a także gdy miesięczne wydatki dojdą do progu ostrzeżenia (pomarańczowe) albo przekroczą próg alarmowy (czerwone). Progi ustawisz poniżej, domyślnie to 80% i 100% limitu. Puste pole limitu oznacza brak limitu.” (bez zmian w części o progu ilościowym); strona startowa: „…a gdy wydatki dojdą do Twoich progów (domyślnie 80% i 100% limitu), dostajesz alert.”; komentarze w `subscription.types.ts`, `subscription-form.ts`, `subscription-labels.ts` bez „80%” jako stałej.

### Success Criteria:

#### Automated Verification:

- Testy frontendu przechodzą w obu strefach czasowych: `npm run test:ci` (z `frontend-subtracker/`)
- Build frontendu bez błędów: `npm run build` (z `frontend-subtracker/`)

---

## Faza 3: Test w przeglądarce, dokumentacja, szerokości

### Overview

Pełny przepływ w prawdziwej przeglądarce na prawdziwym API, zrzuty panelu w trzech szerokościach i aktualne opisy w dokumentacji.

### Changes Required:

#### 1. Test w przeglądarce

**File**: `frontend-subtracker/e2e/browser/budget-thresholds.e2e-spec.ts` (nowy)

**Intent**: Udowodnić przepływ od ustawienia progów do alertu i prognozy.

**Contract**: na nowym koncie testowym (helpery `e2e/support/accounts.ts`, `subscriptions.ts`): limit całościowy 100 zł i progi 60 / 90 na `/budget`, zapis; próba W ≥ A pokazuje błąd przy polu i nic nie wysyła; po dodaniu subskrypcji na 95 zł dashboard pokazuje czerwone „Przekroczono próg alarmowy”; formularz nowej subskrypcji na 3 zł pokazuje czerwony tekst „próg alarmowy (90%)”, a na 10 zł tekst „przekroczysz limit całościowy o 5,00 zł”. Zrzuty `/budget` w 390, 900 i 1400 px z najdłuższą treścią (długa nazwa kategorii), bez przewijania w poziomie, panel progów między panelem domyślnych a listą kategorii.

#### 2. Dokumentacja

**File**: `CLAUDE.md` (sekcja Architecture, opis `GET/PUT /budget`), `context/foundation/backend-patterns.md:169` (reguła limitu)

**Intent**: Opisy zgodne z nową regułą i kontraktem.

**Contract**: `CLAUDE.md`: `GET/PUT /budget` obejmuje też progi alertu limitu (`budgetWarningPercent`, `budgetAlarmPercent`, oba albo żaden, W < A, domyślnie 80 i 100), stan `alarm`; `backend-patterns.md`: reguła z progami konta w setnych procenta i tabelą stanów. Tylko poza blokiem `10x-cli` w `CLAUDE.md`.

### Success Criteria:

#### Automated Verification:

- Testy w przeglądarce przechodzą: `npm run build:e2e` i `npm run e2e` (z `frontend-subtracker/`, API z `npm run build` w `backend-subtracker/`, port 3000 wolny)
- Zrzuty `/budget` w 390, 900 i 1400 px zapisane przez test, bez przewijania w poziomie

#### Manual Verification:

- Panel progów na `/budget` wygląda spójnie z panelem domyślnych w trzech szerokościach (zrzuty i prawdziwa przeglądarka)
- Na dashboardzie i w prognozie stan alarmowy jest czerwony z właściwym napisem przy własnych progach, a po przywróceniu 80 / 100 wszystko wygląda jak przed zmianą

---

## Testing Strategy

### Unit Tests:

- Backend `budget-alert.spec.ts`: tabela stanów na granicach dla domyślnych progów, W = 60 / A = 90, progu 92,5%, W = 0 i limitu 0.
- Backend `update-budget.dto.spec.ts`: para progów, brak jednego, `null`, W = A, W > A, poza 0–100, 3 miejsca po przecinku, ciało z samymi progami.
- Frontend: `budget-alert` (kolor `alarm`), `subscription-labels` (napis, podsumowanie z formami, `forecastNote` z `92,5%` i NBSP), `budget.spec.ts` (panel, walidacja, wysyłka pary, niezapisane zmiany), `subscription-form.spec.ts` (tekst alarmu z odpowiedzi prognozy).

### Integration Tests:

- Backend e2e: `/budget` (domyślne, zapis, odmowy, izolacja kont), sumy i prognoza ze stanem `alarm`.
- Przeglądarka: `budget-thresholds.e2e-spec.ts` (faza 3).

### Manual Testing Steps:

1. Na `/budget` ustaw progi 60 i 90, limit całościowy 100 zł, zapisz; dodaj subskrypcje za 95 zł.
2. Dashboard: czerwone „Przekroczono próg alarmowy” przy limicie całościowym.
3. Formularz nowej subskrypcji: kwota 3 zł → czerwony tekst progu alarmowego; 10 zł → „przekroczysz limit całościowy o 5,00 zł”.
4. Przywróć 80 i 100: dashboard jak przed zmianą (95 zł → pomarańczowe „Zbliżasz się do limitu”).

## Performance Considerations

Bez zmian: progi są w tym samym wierszu i zapytaniu co limit całościowy, reguła dalej na liczbach całkowitych.

## Migration Notes

Migracja dodaje dwie kolumny NOT NULL z `DEFAULT 80` i `DEFAULT 100`; istniejące konta zachowują dzisiejsze zachowanie. Na produkcji wchodzi w `deploy.sh` po `pg_dump`; wycofanie przez `restore-db.sh`, nie `migration:revert`.

## References

- Roadmapa: `context/foundation/roadmap.md` (S-20), PRD FR-011, FR-017
- Reguła S-08: `backend-subtracker/src/subscriptions/budget-alert.ts`
- Prognoza S-19: `context/archive/2026-12-01-budget-forecast-before-add/plan.md`, `backend-subtracker/src/subscriptions/budget-forecast.ts`
- Wzorzec ustawień konta: `backend-subtracker/src/subscriptions/entities/budget-settings.entity.ts`, `services/budget.service.ts`
- Wzorzec panelu: `frontend-subtracker/src/app/pages/budget/budget.html` (`budget__defaults`)

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: API — reguła i progi konta

#### Automated

- [x] 1.1 Migracja wygenerowana i zastosowana na `subtracker-db`: `npm run migration:show` pokazuje `BudgetAlertThresholds` jako wykonaną — b1509c8
- [x] 1.2 Testy jednostkowe backendu przechodzą: `npm test` — b1509c8
- [x] 1.3 Testy e2e backendu przechodzą: `npm run test:e2e` — b1509c8
- [x] 1.4 Lint i build backendu bez błędów: `npm run lint` i `npm run build` — b1509c8

### Phase 2: Frontend — stan alarmu i panel progów

#### Automated

- [x] 2.1 Testy frontendu przechodzą w obu strefach czasowych: `npm run test:ci` — 5236447
- [x] 2.2 Build frontendu bez błędów: `npm run build` — 5236447

### Phase 3: Test w przeglądarce, dokumentacja, szerokości

#### Automated

- [x] 3.1 Testy w przeglądarce przechodzą: `npm run build:e2e` i `npm run e2e` — 6e80378
- [x] 3.2 Zrzuty `/budget` w 390, 900 i 1400 px zapisane przez test, bez przewijania w poziomie — 6e80378

#### Manual

- [ ] 3.3 Panel progów na `/budget` wygląda spójnie z panelem domyślnych w trzech szerokościach
- [ ] 3.4 Na dashboardzie i w prognozie stan alarmowy jest czerwony z właściwym napisem przy własnych progach, a po przywróceniu 80 / 100 wszystko wygląda jak przed zmianą
