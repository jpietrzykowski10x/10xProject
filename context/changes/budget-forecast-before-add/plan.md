# Prognoza przekroczenia budżetu przed zapisem subskrypcji (S-19) Implementation Plan

## Overview

Formularz subskrypcji (dodawanie i edycja) pokazuje na bieżąco, jaki będzie stan miesięcznego limitu całościowego i limitu kategorii **po zapisie**: pomarańczowy komunikat od 80% do równo 100% limitu, czerwony „przekroczysz … o X zł” powyżej limitu (FR-012, S-19). Prognozę liczy API tymi samymi funkcjami, co alert po zapisie (S-08), więc obie odpowiedzi nie mogą się rozjechać. Przy okazji kolory alertów budżetu w całej aplikacji przechodzą na dwa stany: pomarańczowy do 100% włącznie, czerwony tylko powyżej limitu. Fazy 2 i 3 idą przez `/10x-tdd` (test przed kodem).

## Current State Analysis

- Reguła alertu żyje tylko w backendzie: `budgetAlert(spentGrosze, limitGrosze)` (`backend-subtracker/src/subscriptions/budget-alert.ts:18`) na całych groszach, stany `none | near | reached | exceeded`, próg near = `BUDGET_ALERT_NEAR_PERCENT` (80). Frontend dostaje gotowy `budgetAlert` i niczego nie liczy (`frontend-subtracker/src/app/subscriptions/budget-alert.ts:1`).
- Sumy: `costTotals()` (`backend-subtracker/src/subscriptions/cost-totals.ts:69`) sumuje wiersze ze statusem z `COUNTED_STATUSES` (`trial`, `active`, `cancelled_pending`, `cost-totals.ts:20`), kwota miesięczna to `monthlyGrosze()` (roczna /12 zaokrąglona na subskrypcji, `cost-totals.ts:28`). `SubscriptionsService.totals()` (`services/subscriptions.service.ts:170`) czyta wiersze konta i `BudgetService.budgetSettings()` (`services/budget.service.ts:58`, mapa limitów kategorii `limitByCategory`).
- `costTotals` pokazuje tylko kategorie, które mają subskrypcje — limit kategorii bez subskrypcji nie jest w `GET /subscriptions/totals`, więc frontend nie mógłby policzyć prognozy dla pierwszej subskrypcji w takiej kategorii.
- Formularz `SubscriptionForm` (`frontend-subtracker/src/app/subscriptions/subscription-form/subscription-form.ts:105`) służy do dodawania i edycji (`subscription` input), żadnej podpowiedzi przed zapisem dziś nie ma. Kwotę w formacie polskim zamienia na żądanie `toCreateSubscriptionRequest()` (`subscription-request.ts`).
- Kolory: `BUDGET_LEVEL` mapuje `reached → 'exceeded'` (czerwony, `frontend-subtracker/src/app/subscriptions/budget-alert.ts:15`); pasek limitu barwi `reached` na czerwono (`frontend-subtracker/src/styles/_budget-bar.scss:20`); wstęp `/budget` mówi „albo do 100% (czerwone)” (`frontend-subtracker/src/app/pages/budget/budget.html:5`).

## Desired End State

- `GET /subscriptions/forecast?categoryId=&amount=&billingCycle=&status=[&subscriptionId=]` zwraca stan obu limitów po zapisie: `{ overall: LimitForecast | null, category: LimitForecast | null }`, `LimitForecast = { limit, monthlyAfter, alert, overBy }` (kwoty w formacie API `"123.45"`, `overBy` = `"0.00"`, gdy nie przekroczono). `null` = brak takiego limitu.
- Formularz po wybraniu kategorii i wpisaniu poprawnej kwoty (także przy zmianie cyklu i statusu) pokazuje nad przyciskiem zapisu do dwóch komunikatów (limit całościowy, limit kategorii): pomarańczowy przy `near`/`reached`, czerwony przy `exceeded` z kwotą przekroczenia. Komunikat zależy wyłącznie od stanu po zapisie (także przy edycji bez zmian i przy obniżeniu kwoty, które nie wystarcza). Zapis nigdy nie jest blokowany.
- Ikony, paski i tekst `/budget`: `reached` (równo 100%) jest pomarańczowy jak `near`; czerwony tylko `exceeded`.
- Weryfikacja: testy jednostkowe funkcji prognozy (backend), e2e API endpointu, testy komponentu formularza i zaktualizowane testy kolorów; ręcznie formularz w trzech szerokościach.

### Key Discoveries:

- Jedno źródło reguły: prognoza składa sumę z `monthlyGrosze` i `COUNTED_STATUSES`, a stan z `budgetAlert` — S-20 (własne progi) zmieni `budgetAlert`/jego parametry i prognoza przejmie to bez zmian (`budget-alert.ts:18`, `cost-totals.ts:20`).
- Statyczna ścieżka `forecast` musi stać przed trasami `:id` w `SubscriptionsController` (jak `totals`, `controllers/subscriptions.controller.ts:42`).
- Lista tras z dostępem jest sprawdzana testem `backend-subtracker/test/routes.e2e-spec.ts:107` — nowa trasa trafia tam jako `access: 'session'`.
- `IsAmount` (`backend-subtracker/src/shared/validation/amount.ts`) waliduje liczbę z JSON-a; w zapytaniu GET wartość jest stringiem, więc DTO zamienia ją przez `@Type(() => Number)` przed `IsAmount` (wzorzec `@Type` w `dtos/list-subscriptions.dto.ts:28`).
- Duplikaty (S-07) mają osobne poziomy `reached`/`exceeded` w tym samym `AlertLevel`; zmiana dotyczy tylko mapowania stanów budżetu, nie ostrzeżeń o duplikatach.

## What We're NOT Doing

- Nie zmieniamy reguły alertu w backendzie (`budgetAlert`, enum `BudgetAlert` zostaje z `reached`) ani progów — to S-20.
- Nie blokujemy zapisu i nie dodajemy dialogu potwierdzenia.
- Nie pokazujemy prognozy przy samym `PATCH`/akcjach cyklu życia (anuluj/wznów) ani na liście — tylko w formularzu.
- Nie pokazujemy komunikatu poniżej 80% limitu ani „ile dokłada ta subskrypcja” (X = całe przekroczenie po zapisie).
- Nie tworzymy nowego `Denials` kodu domenowego dla prognozy: zła kategoria nie jest błędem (patrz Faza 3), a 400 walidacji loguje istniejący mechanizm.
- Brak zmian schematu bazy, brak migracji.

## Implementation Approach

Najpierw (Faza 1) wyrównujemy kolory, żeby komunikaty prognozy od razu korzystały z docelowego mapowania. Potem test-first czysta funkcja prognozy w backendzie (Faza 2), na niej endpoint z DTO i e2e (Faza 3), na końcu formularz (Faza 4): strumień z wartości pól → debounce → `switchMap` na `GET /subscriptions/forecast` → sygnał z prognozą → komunikaty. Błąd prognozy jest raportowany (`ErrorReporter`) i ukrywa komunikat, nie dotyka stanu zapisu.

## Critical Implementation Details

- **Timing & lifecycle**: zapytanie tylko przy kompletnych polach prognozy (kategoria ≠ pusta i ≠ „Dodaj własną…”, poprawna kwota); niekompletne pola od razu czyszczą prognozę i anulują lecące zapytanie. Debounce ok. 400 ms i `switchMap`, więc przy pisaniu jedno zapytanie na pauzę, nie na klawisz, a starsza odpowiedź nie nadpisze nowszej (zasada „no spammy retries”: bez ponawiania po błędzie). W edycji pierwsza prognoza liczy się od razu po `setValue` z `ngOnInit`.
- **State sequencing**: przy edycji wiersz edytowanej subskrypcji jest wykluczany z sumy po `id` **i** `userId` (obcy `subscriptionId` niczego nie wyklucza), a dopiero potem dodawana jest wersja z formularza — także gdy kategoria się zmienia (stara kategoria traci kwotę, nowa ją dostaje).

## Phase 1: Spójne kolory alertów budżetu

### Overview

Stan `reached` (równo 100% limitu) jest w całej aplikacji pomarańczowy jak `near`; czerwony zostaje tylko dla `exceeded`. Teksty stanów się nie zmieniają („Blisko limitu”/„Wykorzystano limit”/„Przekroczono limit”), zmienia się kolor i opis na `/budget`.

### Changes Required:

#### 1. Mapowanie poziomu ikony

**File**: `frontend-subtracker/src/app/subscriptions/budget-alert.ts`

**Intent**: `budgetAlertLevel('reached')` zwraca `'reached'` (pomarańczowy), więc ikony w kolumnie sum, na `/dashboard` i najbardziej dotkliwy stan kategorii biorą ten kolor.

**Contract**: `BUDGET_LEVEL = { none: 'none', near: 'reached', reached: 'reached', exceeded: 'exceeded' }`; zaktualizować komentarze w pliku („at the limit or above it is red” → „only above the limit is red”).

#### 2. Kolor paska limitu

**File**: `frontend-subtracker/src/styles/_budget-bar.scss`

**Intent**: pasek przy `data-alert='reached'` ma kolor ostrzeżenia, nie błędu.

**Contract**: `[data-alert='near']` i `[data-alert='reached']` → kolor ostrzeżenia; `[data-alert='exceeded']` → kolor błędu; komentarz nagłówka pliku zgodny.

*Zmiana w trakcie fazy 1 (2026-12-01, po ręcznej kontroli):* pasek na `/dashboard` był dużo ciemniejszy niż w granatowej kolumnie, bo kolumna podmienia tokeny alertów na parę `-on-navy`. Decyzja właściciela (po drugiej kontroli, gdy ikona i napis pod paskiem miały różne odcienie): jedna para kolorów alertów w całej aplikacji — `--st-alert-warning` = `$alert-orange` (#dd9e2a, stonowany bursztyn wybrany przez właściciela zamiast #fdb022), `--st-alert-danger` = `$alert-red` (#ff6b6b) w `_theme.scss`; usunięta podmiana tokenów w `cost-totals.scss` i para `-on-navy`. Pasek, napisy i ikony mają ten sam kolor w kolumnie i na `/dashboard`. Świadomie zaakceptowany kontrast tekstu na jasnym tle poniżej WCAG (ok. 2,3:1 i 2,8:1; na granacie 6,3:1 i 5,3:1); stan mówią też słowa i kształt ikony. Komunikaty prognozy z fazy 4 używają tych samych tokenów.

#### 3. Tekst wstępu `/budget`

**File**: `frontend-subtracker/src/app/pages/budget/budget.html`

**Intent**: opis zgodny z kolorami: wydatki od 80% do 100% limitu pomarańczowe, powyżej limitu czerwone.

**Contract**: zdanie o limicie: „…gdy miesięczne wydatki dojdą do 80% limitu (pomarańczowe) albo go przekroczą (czerwone).”

#### 4. Testy

**File**: `frontend-subtracker/src/app/subscriptions/budget-alert.spec.ts`, `cost-totals/cost-totals.spec.ts`, `pages/dashboard/*.spec.ts`, `pages/budget/*.spec.ts` (tylko te, które sprawdzają kolor/poziom `reached`)

**Intent**: oczekiwania dla `reached` przestawione na poziom pomarańczowy; dodany przypadek „równo 100% = pomarańczowy, 100% + 1 gr = czerwony” w `budget-alert.spec.ts`.

**Contract**: bez nowych plików testowych.

#### 5. Tabela `/dashboard` w 5 kolumnach (dopisane w trakcie fazy 1, 2026-12-01)

**File**: `frontend-subtracker/src/app/pages/dashboard/dashboard.html`, `.scss`, `.ts`, `.spec.ts`; teksty w `subscriptions/subscription-labels.ts` (+ spec)

**Intent**: błąd z S-08 wykryty przy kontroli 1.3: w zakresie 840–1246 px tabela z 8 kolumnami przewija się w bok. Wybrany wariant (makieta „Mniej kolumn, scalone”): 5 kolumn we wszystkich szerokościach od 840 px, liczba i jej stan razem w jednej komórce, dwie linie.

**Contract**: kolumny `Kategoria | Miesięcznie | Rocznie | Subskrypcje | Limit`, przy czym „Subskrypcje” = „3 z progu 3” i pod spodem status progu (ikona + słowa, jak dziś), „Limit” = „73,00 z 60,00 zł” i pod spodem status limitu (bez limitu: „—” i brak statusu). Znikają osobne kolumny „Próg”, „Próg — status” i „Limit — status”. Karty na telefonie bez zmian. Tabela bez przewijania w bok od 840 px z najdłuższą realistyczną nazwą kategorii (lessons.md: trzy szerokości).

*Przy kontroli 1.5 (2026-12-01):* w kompaktowej tabeli `/subscriptions` (`pages/subscriptions/subscription-table/`) forma płatności przeniesiona pod nazwę stoi w osobnej linii pod kategorią zamiast „Rozrywka · Karta” w jednej, z ukrytym wizualnie przecinkiem dla czytnika ekranu.

### Success Criteria:

#### Automated Verification:

- Testy frontendu przechodzą: `cd frontend-subtracker && npm run test:ci`
- Build frontendu przechodzi: `cd frontend-subtracker && npm run build`
- Testy i build po zmianie układu tabeli `/dashboard` przechodzą: `cd frontend-subtracker && npm run test:ci && npm run build`

#### Manual Verification:

- Kategoria z sumą równą limitowi: ikona i pasek pomarańczowe w kolumnie sum i na `/dashboard`; po przekroczeniu o 1 gr czerwone
- Tabela `/dashboard` bez przewijania w bok w 840–950 px, 950–1246 px i na pełnym desktopie, z długą nazwą kategorii; statusy pod liczbami czytelne

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 2: Funkcja `budgetForecast` (backend, TDD)

### Overview

Czysta funkcja licząca stan obu limitów po zapisie, napisana test-first (`/10x-tdd`). Nie dotyka bazy ani Nesta.

### Changes Required:

#### 1. Funkcja prognozy

**File**: `backend-subtracker/src/subscriptions/budget-forecast.ts` (nowy), typy odpowiedzi w `subscription.types.ts`

**Intent**: z wierszy konta już policzonych do sum (bez edytowanej subskrypcji), ustawień budżetu i kandydata z formularza zwraca stan limitu całościowego i limitu kategorii kandydata po zapisie, używając `monthlyGrosze`, `COUNTED_STATUSES` i `budgetAlert` — bez własnej kopii reguły.

**Contract**:

```ts
export interface ForecastCandidate {
  categoryId: string | null; // null: kategoria obca/nie do użycia → bez prognozy kategorii
  amount: string;            // format API "12.34"
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
}
export interface LimitForecast {
  limit: string;        // "200.00"
  monthlyAfter: string; // suma miesięczna po zapisie
  alert: BudgetAlert;   // budgetAlert(monthlyAfter, limit)
  overBy: string;       // monthlyAfter - limit, gdy alert === EXCEEDED, inaczej "0.00"
}
export interface BudgetForecastResponse {
  overall: LimitForecast | null;  // null bez limitu całościowego
  category: LimitForecast | null; // null bez limitu kategorii albo bez kategorii
}
export function budgetForecast(
  rows: readonly { amount: string; billingCycle: BillingCycle; categoryId: string }[], // już COUNTED, bez edytowanej
  settings: Pick<UserBudgetSettings, 'monthlyLimit' | 'limitByCategory'>,
  candidate: ForecastCandidate,
): BudgetForecastResponse;
```

Kandydat ze statusem spoza `COUNTED_STATUSES` (`cancelled`) nie dolicza się do sumy, ale prognoza i tak zwraca stan po zapisie (np. budżet nadal przekroczony).

#### 2. Testy jednostkowe

**File**: `backend-subtracker/src/subscriptions/budget-forecast.spec.ts` (nowy)

**Intent**: test przed kodem dla każdego przypadku brzegowego; liczby na całych groszach.

**Contract**: przypadki: brak obu limitów → oba `null`; poniżej 80% → `NONE`; dokładnie 80% → `NEAR`; równo 100% → `REACHED`, `overBy "0.00"`; 100% + 1 gr → `EXCEEDED`, `overBy "0.01"`; budżet przekroczony już przed zapisem → `overBy` = całe przekroczenie po zapisie; kwota roczna liczona jako 1/12 zaokrąglona jak w `monthlyGrosze` (np. `"1233.87"` rocznie → `102.82`); kandydat `cancelled` nie zwiększa sumy; kategoria z limitem bez żadnych subskrypcji; wiersze innych kategorii liczą się do całościowego, nie do kategorii; limit `0` i kwota `0` (zgodnie z `budgetAlert`: kwota 0 przy wydanym 0 → `NONE`); `categoryId: null` → `category: null`, całościowy liczony.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe backendu przechodzą: `cd backend-subtracker && npx vitest run src/subscriptions/budget-forecast.spec.ts` oraz `npm test`
- Lint przechodzi: `cd backend-subtracker && npm run lint`
- Build przechodzi: `cd backend-subtracker && npm run build`

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 3: Endpoint `GET /subscriptions/forecast` (backend, TDD przez e2e API)

### Overview

Odczyt prognozy dla zalogowanego konta, test-first na poziomie e2e API.

### Changes Required:

#### 1. DTO zapytania

**File**: `backend-subtracker/src/subscriptions/dtos/budget-forecast.dto.ts` (nowy) + `budget-forecast.dto.spec.ts`

**Intent**: walidacja parametrów jak przy zapisie subskrypcji, żeby prognoza przyjmowała dokładnie to, co przyjmie `POST`/`PUT`.

**Contract**: `categoryId` `@IsUUID()`; `amount` `@Type(() => Number)` + `@IsAmount(AMOUNT_MAX)`; `billingCycle` `@IsEnum(BillingCycle)`; `status` `@IsEnum(SubscriptionStatus)`; `subscriptionId` `@IsOptional() @IsUUID()`. Nieznany parametr → 400 (globalny `whitelist`/`forbidNonWhitelisted`, jak `ListSubscriptionsDto`).

#### 2. Serwis i kontroler

**File**: `backend-subtracker/src/subscriptions/services/subscriptions.service.ts`, `controllers/subscriptions.controller.ts`

**Intent**: `forecast(userId, dto)` czyta (równolegle) wiersze konta w `COUNTED_STATUSES` z pominięciem `subscriptionId` (warunek po `id` i `userId`), ustawienia budżetu i — dla kategorii — czy kategoria jest do użycia przez konto (`CategoriesService.firstUnusable(userId, [categoryId])`, `services/categories.service.ts:200`); kategoria nie do użycia → `categoryId: null` w kandydacie. Kontroler: `@Get('forecast')` przed trasami `:id`, `@Header('Cache-Control', 'no-store')`.

**Contract**: `GET /subscriptions/forecast` → `200 BudgetForecastResponse`; 401 bez sesji; 400 przy złym parametrze. Brak zapisu do bazy.

#### 3. Lista tras i e2e

**File**: `backend-subtracker/test/routes.e2e-spec.ts`, `backend-subtracker/test/subscriptions/budget-forecast.e2e-spec.ts` (nowy, helper `test/subscriptions/subscriptions-e2e.ts`)

**Intent**: trasa na liście z `access: 'session'`; e2e test przed implementacją serwisu.

**Contract**: przypadki e2e: bez limitów → oba `null`; limit całościowy i kategorii ustawione przez `PUT /budget`, kandydat przekraczający → `exceeded` z `overBy`; równo 100% → `reached`; edycja: `subscriptionId` własnej subskrypcji wyklucza ją (podniesienie kwoty o 1 zł daje sumę + 1 zł, nie + cała kwota); `subscriptionId` innego konta nic nie wyklucza i niczego nie ujawnia; kategoria innego konta → `category: null`; 400 dla `amount=abc`, `amount=1.234`, złego `status`; 401 bez sesji; nagłówek `Cache-Control: no-store`.

### Success Criteria:

#### Automated Verification:

- E2E API przechodzą: `cd backend-subtracker && npx vitest run --config ./vitest.config.e2e.ts test/subscriptions/budget-forecast.e2e-spec.ts test/routes.e2e-spec.ts` oraz `npm run test:e2e`
- Testy jednostkowe, lint i build przechodzą: `npm test`, `npm run lint`, `npm run build`

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Phase 4: Prognoza w formularzu subskrypcji (frontend)

### Overview

Formularz dodawania i edycji pokazuje na bieżąco komunikaty prognozy nad przyciskiem zapisu.

### Changes Required:

#### 1. Typy i serwis

**File**: `frontend-subtracker/src/app/subscriptions/subscription.types.ts`, `subscriptions.service.ts` (+ spec)

**Intent**: typy `LimitForecast`/`BudgetForecast` zgodne z odpowiedzią API i metoda `forecast(params)` → `GET /subscriptions/forecast` z parametrami zapytania (`subscriptionId` tylko przy edycji).

**Contract**: `forecast(query: BudgetForecastQuery): Observable<BudgetForecast>`; kwota w formacie API, jak w `toCreateSubscriptionRequest`.

#### 2. Teksty komunikatów

**File**: `frontend-subtracker/src/app/subscriptions/subscription-labels.ts` (+ spec)

**Intent**: jedna funkcja zamienia `LimitForecast` i rodzaj limitu na komunikat albo `null` (poniżej 80%); kwoty w polskim formacie jak `budgetUsageText`.

**Contract**: `forecastNote(kind: 'overall' | 'category', forecast: LimitForecast, categoryName: string | null, locale): { level: 'reached' | 'exceeded'; text: string } | null`. Teksty: `exceeded` → „Po zapisie przekroczysz limit całościowy o 30,00 zł (230,00 z 200,00 zł).” / „…limit kategorii Rozrywka o …”; `near`/`reached` → „Po zapisie wykorzystasz 85% limitu całościowego (170,00 z 200,00 zł).” (procent z `budgetUsagePercent`; przy limicie 0 bez procentu); `none` → `null`.

#### 3. Formularz

**File**: `frontend-subtracker/src/app/subscriptions/subscription-form/subscription-form.ts`, `.html`, `.scss`

**Intent**: strumień z `categoryId`, `amount`, `billingCycle`, `status` → przy kompletnych, poprawnych polach debounce ok. 400 ms i `switchMap` na `forecast()`; niekompletne pola czyszczą prognozę od razu. Błąd → `reporter.report('SubscriptionForm', error)` i brak komunikatu (bez ponawiania). Komunikaty (całościowy, potem kategorii) nad `form__actions`, w regionie `role="status"` (zawsze obecnym, żeby zmiana była ogłaszana), styl `st-notice--error` z `frontend-subtracker/src/styles/_notices.scss` dla czerwonego i nowy wariant `st-notice--warning` w tym samym pliku dla pomarańczowego (dziś są tylko `--success` i `--error`; kolory z tokenów `--st-alert-warning`, bez wartości spoza `--st-*`/`--mat-sys-*`). Nie wpływa na `state` ani blokadę przycisku.

**Contract**: sygnał `forecastNotes: { level; text }[]`; przy edycji `subscriptionId = subscription().id`.

*Zmiana w trakcie fazy 4 (2026-12-01):* zamiast pudełek `st-notice` komunikat to ikona ostrzeżenia i słowa w kolorze alertu (`--st-alert-*`, `.form__forecast` w `subscription-form.scss`), jak statusy na `/dashboard` — po decyzji z fazy 1, że ten sam stan ma ten sam kolor w każdym oknie; wariant `st-notice--warning` nie powstał. Opóźnienie jest tokenem `FORECAST_DEBOUNCE_MS` (400 ms), żeby testy mogły je skrócić zamiast fałszywego czasu.

*Weryfikacja kroków ręcznych 4.4–4.7 (2026-12-01):* sprawdzone automatycznie w prawdziwej przeglądarce nowym testem `frontend-subtracker/e2e/browser/budget-forecast.e2e-spec.ts` (kwoty wokół 80/100%, zapis mimo komunikatu i alert po zapisie, edycja z za małym obniżeniem, cykl roczny, status „Anulowana”, dwa komunikaty z długą nazwą kategorii w 390/900/1400 px, ostatni komunikat nad przyklejonym przyciskiem na telefonie); przeniesienie kwoty między limitami przy zmianie kategorii w `backend-subtracker/test/subscriptions/budget-forecast.e2e-spec.ts`. Krok 4.8 (czytnik ekranu) wymaga człowieka: automatycznie sprawdzono tylko, że komunikaty są w regionie `role="status"`.

#### 4. Testy komponentu

**File**: `frontend-subtracker/src/app/subscriptions/subscription-form/subscription-form.spec.ts`

**Intent**: zachowanie formularza z prognozą na fałszywym czasie i `HttpTestingController`.

**Contract**: przypadki: brak zapytania bez kategorii albo przy niepoprawnej kwocie; jedno zapytanie po debounce przy szybkim pisaniu; czerwony komunikat z kwotą przy `exceeded`; pomarańczowy przy `reached`; brak komunikatu przy `none`; dwa komunikaty naraz; edycja wysyła `subscriptionId`; błąd API → brak komunikatu i `report`, zapis nadal działa; zmiana pól anuluje starsze zapytanie.

### Success Criteria:

#### Automated Verification:

- Testy frontendu przechodzą: `cd frontend-subtracker && npm run test:ci`
- Build frontendu przechodzi: `cd frontend-subtracker && npm run build`
- Browser e2e bez regresji: `cd frontend-subtracker && npm run build:e2e && npm run e2e`

#### Manual Verification:

- Dodawanie: limit całościowy 200 zł, wydane 150 zł; kwota 20 zł → pomarańczowy „wykorzystasz 85%”, 50 zł → pomarańczowy 100%, 50,01 zł → czerwony „o 0,01 zł”; zapis działa mimo komunikatu, alerty po zapisie zgadzają się z prognozą
- Edycja: obniżenie kwoty niewystarczające do zejścia pod limit nadal pokazuje czerwony komunikat; zmiana kategorii przenosi kwotę między limitami
- Kwota roczna liczy się jako 1/12; status „Anulowana” nie dolicza kwoty
- Układ w trzech szerokościach (telefon < 840 px, 840–950 px obok granatowej kolumny, pełny desktop) z długą nazwą kategorii i dwoma komunikatami naraz; przyklejony przycisk na telefonie nie zasłania komunikatu
- Czytnik ekranu ogłasza zmianę komunikatu (region `role="status"`)

**Implementation Note**: After completing this phase and all automated verification passes, pause here for manual confirmation from the human that the manual testing was successful before proceeding to the next phase.

---

## Testing Strategy

### Unit Tests:

- Backend: `budget-forecast.spec.ts` (granice 80%/100%/+1 gr, roczna /12, `cancelled`, kategoria bez subskrypcji, brak limitów, limit 0), `budget-forecast.dto.spec.ts`.
- Frontend: mapowanie poziomów (`budget-alert.spec.ts`), `forecastNote`, serwis, komponent formularza.

### Integration Tests:

- `test/subscriptions/budget-forecast.e2e-spec.ts`: prognoza na prawdziwej bazie, wykluczenie edytowanej subskrypcji, izolacja kont, walidacja, `no-store`; `routes.e2e-spec.ts` z nową trasą.

### Manual Testing Steps:

1. Ustaw na `/budget` limit całościowy i limit jednej kategorii.
2. Otwórz dodawanie na `/subscriptions`, wpisuj kwoty wokół 80%, 100% i powyżej; sprawdź kolory i kwotę przekroczenia.
3. Zapisz i porównaj z ikonami/paskami w kolumnie sum i na `/dashboard` (równo 100% = pomarańczowy).
4. Edytuj istniejącą subskrypcję: obniż kwotę za mało, zmień kategorię, zmień status na „Anulowana”.
5. Sprawdź trzy szerokości okna i telefon.

## Performance Considerations

Jedno zapytanie na pauzę w pisaniu (debounce + `switchMap`), odczyt to dwa zapytania SQL tego samego rozmiaru co `GET /subscriptions/totals` (wiersze jednego konta). Bez ponawiania po błędzie.

## Migration Notes

Brak zmian schematu i danych.

## References

- Roadmapa: `context/foundation/roadmap.md` (S-19), PRD FR-011, FR-012, FR-017
- Reguła alertu: `backend-subtracker/src/subscriptions/budget-alert.ts:18`
- Sumy: `backend-subtracker/src/subscriptions/cost-totals.ts:69`, `services/subscriptions.service.ts:170`
- Poprzednie slice'y: `context/archive/2026-11-17-category-duplicate-warning/`, archiwum S-08 (limity)
- Wzorzec listy w trzech szerokościach: `context/foundation/lessons.md`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Spójne kolory alertów budżetu

#### Automated

- [x] 1.1 Testy frontendu przechodzą: `cd frontend-subtracker && npm run test:ci` — 1bf1d73
- [x] 1.2 Build frontendu przechodzi: `cd frontend-subtracker && npm run build` — 1bf1d73
- [x] 1.4 Testy i build po zmianie układu tabeli `/dashboard` przechodzą: `cd frontend-subtracker && npm run test:ci && npm run build` — ba58cbf

#### Manual

- [x] 1.3 Kategoria z sumą równą limitowi: ikona i pasek pomarańczowe w kolumnie sum i na `/dashboard`; po przekroczeniu o 1 gr czerwone — 1bf1d73
- [x] 1.5 Tabela `/dashboard` bez przewijania w bok w 840–950 px, 950–1246 px i na pełnym desktopie, z długą nazwą kategorii; statusy pod liczbami czytelne — ba58cbf

### Phase 2: Funkcja `budgetForecast` (backend, TDD)

#### Automated

- [x] 2.1 Testy jednostkowe backendu przechodzą: `cd backend-subtracker && npx vitest run src/subscriptions/budget-forecast.spec.ts` oraz `npm test` — 0488a46
- [x] 2.2 Lint przechodzi: `cd backend-subtracker && npm run lint` — 0488a46
- [x] 2.3 Build przechodzi: `cd backend-subtracker && npm run build` — 0488a46

### Phase 3: Endpoint `GET /subscriptions/forecast` (backend, TDD przez e2e API)

#### Automated

- [x] 3.1 E2E API przechodzą: `cd backend-subtracker && npx vitest run --config ./vitest.config.e2e.ts test/subscriptions/budget-forecast.e2e-spec.ts test/routes.e2e-spec.ts` oraz `npm run test:e2e` — 7430df7
- [x] 3.2 Testy jednostkowe, lint i build przechodzą: `npm test`, `npm run lint`, `npm run build` — 7430df7

### Phase 4: Prognoza w formularzu subskrypcji (frontend)

#### Automated

- [x] 4.1 Testy frontendu przechodzą: `cd frontend-subtracker && npm run test:ci` — 47fed2e
- [x] 4.2 Build frontendu przechodzi: `cd frontend-subtracker && npm run build` — 47fed2e
- [x] 4.3 Browser e2e bez regresji: `cd frontend-subtracker && npm run build:e2e && npm run e2e` — 47fed2e

#### Manual

- [x] 4.4 Dodawanie: limit całościowy 200 zł, wydane 150 zł; kwota 20 zł → pomarańczowy „wykorzystasz 85%”, 50 zł → pomarańczowy 100%, 50,01 zł → czerwony „o 0,01 zł”; zapis działa mimo komunikatu, alerty po zapisie zgadzają się z prognozą — 47fed2e
- [x] 4.5 Edycja: obniżenie kwoty niewystarczające do zejścia pod limit nadal pokazuje czerwony komunikat; zmiana kategorii przenosi kwotę między limitami — 47fed2e
- [x] 4.6 Kwota roczna liczy się jako 1/12; status „Anulowana” nie dolicza kwoty — 47fed2e
- [x] 4.7 Układ w trzech szerokościach (telefon < 840 px, 840–950 px obok granatowej kolumny, pełny desktop) z długą nazwą kategorii i dwoma komunikatami naraz; przyklejony przycisk na telefonie nie zasłania komunikatu — 47fed2e
- [x] 4.8 Czytnik ekranu ogłasza zmianę komunikatu (region `role="status"`)
