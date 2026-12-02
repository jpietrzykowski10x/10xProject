# Strażnik kontraktu BE↔FE — plan implementacji

## Overview

Backend i frontend trzymają ręczne kopie kontraktu: etykiety stanów alertu (mail S-21 vs front), wartości unii i
enumów oraz stałe, regułę kwoty miesięcznej. Żaden test nie łączy kopii, więc rozjazd przechodzi przez wszystkie bramki
CI (TD-1, TD-2, TD-3 w `context/archive/2026-12-02-subscription-budget-flow-analysis/research.md`). Plan dodaje **strażnika**:
specy zgodności w jobie `backend`, które czytają źródła frontu przez AST TypeScriptu i porównują je z wartościami
backendu. Zachowanie aplikacji się nie zmienia; duplikacja zostaje (świadome decyzje projektu), ale przestaje być
niepilnowana. To pozycja #1 rankingu z `research.md` tej zmiany, w zakresie K1 + K2a + K3.

## Current State Analysis

- Etykiety alertu limitu i duplikatów w mailu: `backend-subtracker/src/subscriptions/alert-summary.ts:100-115`, prywatne
  `const` z komentarzem „kept in step by hand; the unit test pins this copy only”. Front:
  `frontend-subtracker/src/app/subscriptions/subscription-labels.ts:215-221` (`BUDGET_ALERT_LABELS`, eksport) i
  `:177-186` (teksty duplikatów wpisane w szablony w `switch` funkcji `duplicateWarningNote`).
- Kontrakt wartości: BE `subscriptions/subscription.types.ts:5-49` (enumy `SubscriptionStatus`, `BillingCycle`,
  `PaymentMethod`, `SubscriptionSort`, stałe), `budget-alert.ts:5-20` (`BudgetAlert`, progi), `duplicate-warning.ts:4-6`;
  FE `subscriptions/subscription.types.ts:4-47` (unie stringów, `SUBSCRIPTION_SORTS` jako `as const`, stałe) i
  `budget/budget.types.ts:7-15`. `Record<Union,…>` pilnuje kompletności tylko względem własnej unii (FE 10 map, BE 5 —
  weryfikacja ast-grepem w `research.md`).
- Kwota miesięczna: BE `cost-totals.ts:32-34` `monthlyGrosze` (`Math.round(grosze / 12)` dla `yearly`), FE
  `subscriptions/subscription-amounts.ts:7-14` `monthlyAmount` — ten sam algorytm, każda strona z własną wyrocznią.
- Testy BE: `vitest.config.ts` zbiera `**/*.spec.ts` z `root: './'`, więc spec w `backend-subtracker/test/` biegnie w
  `npm test` (job `backend` w CI); `tsconfig.build.json` obejmuje tylko `src`, więc nic z `test/` nie trafia do `dist/`.

### Key Discoveries:

- `subscription-labels.ts:2` importuje `@angular/common` — backend **nie może zaimportować** pliku frontu wprost;
  strażnik czyta źródło jako tekst. Wzorzec czytania źródła drugiej aplikacji:
  `frontend-subtracker/e2e/support/accounts.ts:20-29` (`readFileSync` + regex).
- `typescript` jest w devDependencies backendu (`backend-subtracker/package.json:64`) — parsowanie AST
  (`ts.createSourceFile`) zamiast regexu, odporne na formatowanie.
- Front nie ma `resolveJsonModule` (`frontend-subtracker/tsconfig*.json`) — wspólne wektory jako plik `.ts` bez importów.
- BE ma `toGrosze`/`fromGrosze` (`src/shared/money/grosze.ts:6,24`) do zamiany wektorów w formacie API na grosze.
- `alert-summary.spec.ts:248` już opisuje wyrocznię jako „BUDGET_ALERT_LABELS in frontend …” — strażnik zamienia ten
  opis w sprawdzenie.

## Desired End State

`npm test` w `backend-subtracker/` (i job `backend` w CI) zawiera specy w `backend-subtracker/test/contract/`, które
padają, gdy którakolwiek z par się rozjedzie: etykiety alertów maila vs frontu, wartości sześciu unii/enumów, wybrane
stałe kontraktu, wynik reguły kwoty miesięcznej na wspólnych wektorach. Front ma te same wektory w swoim specu. Komentarze
„kept in step by hand” i wpis w `backend-patterns.md` mówią, który spec pilnuje kopii. Weryfikacja: celowe zepsucie
jednej kopii w każdej parze czerwieni właściwy spec z czytelnym komunikatem.

## What We're NOT Doing

- Wspólny pakiet typów ani generacja z OpenAPI (decyzja „bez monorepo”, `tech-stack.md:29`; koszt L — research, „Rozważone i odrzucone”).
- Etykiety alertów w odpowiedzi API (zmiana kontraktu dla problemu, który zamyka test).
- Kształt interfejsów (nazwy pól `CostTotalsResponse` vs `CostTotals`) — decyzja właściciela: tylko wartości.
- Para `CYCLE_LABELS` w `trial-reminder.ts:41-44` ('mies.'/'rok') vs `BILLING_CYCLE_SHORT` we froncie ('/ mies.'/'/ rok'):
  to różne formaty (front dokleja ukośnik do kwoty) — decyzja właściciela: poza strażnikiem.
- Format zdania wokół etykiety (`: N z M` przy duplikatach, kwoty w nawiasie przy limitach): każda strona składa go
  sama; strażnik pilnuje tylko słów etykiet, a format przypinają specy jednostkowe każdej strony.
- Ujednolicenie `toGrosze` (FE zwraca `null`, BE rzuca — różnica celowa).
- K4 (unieważnianie sum), K5 (dwie drogi zmiany statusu), K6 (komparator kolejności) — osobne zmiany.
- `SUBSCRIPTION_PAGE_SIZE_MAX` (istnieje tylko w BE, front go nie używa) — poza porównaniem.

## Implementation Approach

Jeden czytnik źródła frontu (helper testowy w `backend-subtracker/test/support/`, z własnym specem — lekcja „kod ogólny
w `shared/` z testem obok” w wersji dla kodu testowego), a na nim trzy specy zgodności, każdy w osobnej fazie i osobnym
commicie. Każdy spec opisuje dzisiejszy stan, więc wchodzi włączony (decyzja właściciela: „od razu zielone + celowe
zepsucie”); dowodem skuteczności jest celowe zepsucie jednej kopii w każdej fazie, odwrócone przed commitem. Zmiany kodu
produkcyjnego (wszystkie bez zmiany zachowania, pod istniejącymi specami): eksport dwóch map w `alert-summary.ts`,
wyciągnięcie tekstów duplikatów we froncie do mapy oraz dwie nazwane stałe progów procentowych w BE (faza 2).

## Critical Implementation Details

- **Ścieżki między aplikacjami**: helper rozwiązuje pliki frontu względem własnej lokalizacji:
  `resolve(import.meta.dirname, '../../../frontend-subtracker/src/app', relativePath)` (backend to ESM: idiom z
  `test/routes.e2e-spec.ts:143`, nie `__dirname` z CJS-owego `accounts.ts`, który jest tylko wzorcem „czytaj źródło +
  wyjątek z nazwą”). Każdy job CI
  robi pełny checkout repo, więc plik frontu istnieje w jobie `backend`; brak pliku albo nazwy w pliku = błąd z nazwą
  szukanego symbolu i ścieżką, nigdy cichy pusty wynik (inaczej spec przejdzie, porównując nic z niczym).

## Faza 1: Czytnik źródła frontu i zgodność etykiet alertów (K1)

### Overview

Helper AST, mapa tekstów duplikatów we froncie, eksport map maila i pierwszy spec zgodności.

### Changes Required:

#### 1. Czytnik źródła frontu

**File**: `backend-subtracker/test/support/frontend-source.ts` (+ `frontend-source.spec.ts` obok)

**Intent**: Jedno miejsce, które parsuje plik frontu przez `ts.createSourceFile` i zwraca wartości literałów
eksportowanych symboli, żeby specy zgodności nie powtarzały parsowania ani regexów.

**Contract**: `readFrontendSource(relativePath: string)` → obiekt z metodami: `stringUnion(typeName): string[]`
(alias typu będący unią literałów string), `constArray(name): string[]` (tablica literałów, także `as const`),
`numberConst(name): number` (literał liczbowy, także z separatorami `_`), `stringRecord(name): Record<string, string>`
(literał obiektu z kluczami-identyfikatorami lub stringami i wartościami-stringami), `recordArray(name)` (tablica
literałów obiektów o polach string/number). Ścieżka względem `frontend-subtracker/src/app/`. Nieznaleziony symbol albo
nieobsługiwany kształt → wyjątek z nazwą symbolu i pliku. Spec helpera działa na małych źródłach podanych w teście
(wariant `parseFrontendSource(text, fileName)`), bez dotykania prawdziwych plików frontu.

#### 2. Teksty duplikatów we froncie jako mapa

**File**: `frontend-subtracker/src/app/subscriptions/subscription-labels.ts`

**Intent**: Wyciągnąć „Osiągnięto próg” / „Przekroczono próg” z szablonów w `duplicateWarningNote` do eksportowanej mapy,
tak jak `BUDGET_ALERT_LABELS`, żeby strażnik miał co porównać. Teksty i wynik funkcji bez zmian.

**Contract**: `export const DUPLICATE_WARNING_LABELS: Record<Exclude<DuplicateWarning, 'none'>, string>`; `duplicateWarningNote`
składa `${DUPLICATE_WARNING_LABELS[...]}: ${count} z ${threshold}`. Istniejący `duplicate-warning.spec.ts:24-33` zostaje
bez zmian i musi przejść.

#### 3. Eksport map maila

**File**: `backend-subtracker/src/subscriptions/alert-summary.ts`

**Intent**: Wyeksportować `BUDGET_ALERT_LABELS` i `DUPLICATE_WARNING_LABELS` (dziś `const` modułu, `:103,111`), żeby spec
zgodności porównał je z frontem. Treść bez zmian.

**Contract**: dwa nazwane eksporty; nazwy bez zmian.

#### 4. Spec zgodności etykiet

**File**: `backend-subtracker/test/contract/alert-labels.contract.spec.ts`

**Intent**: Przypiąć, że mail mówi to samo co front: mapa limitów maila równa `BUDGET_ALERT_LABELS` frontu, mapa
duplikatów maila równa `DUPLICATE_WARNING_LABELS` frontu (klucze i teksty).

**Contract**: porównanie całych map (`toEqual`), komunikat wskazuje oba pliki.

### Success Criteria:

#### Automated Verification:

- Testy backendu przechodzą: `cd backend-subtracker && npm test`
- Lint backendu przechodzi: `cd backend-subtracker && npm run lint`
- Testy frontu przechodzą: `cd frontend-subtracker && npm test`
- Celowe zepsucie: zmiana jednego słowa w `BUDGET_ALERT_LABELS` frontu czerwieni `alert-labels.contract.spec.ts`; po cofnięciu zielono
- Spec helpera pokrywa nieznaleziony symbol (wyjątek z nazwą) i każdy obsługiwany kształt

#### Manual Verification:

- Komunikat błędu przy celowym zepsuciu jasno mówi, która para i który plik się rozjechały

**Implementation Note**: Po zielonej weryfikacji automatycznej zatrzymaj się na potwierdzenie ręczne przed fazą 2.

---

## Faza 2: Zgodność wartości kontraktu (K2a)

### Overview

Spec porównujący wartości unii/enumów i stałe kontraktu między aplikacjami oraz dwie brakujące stałe progów w BE.

### Changes Required:

#### 1. Spec zgodności wartości

**File**: `backend-subtracker/test/contract/contract-values.contract.spec.ts`

**Intent**: Wartości, które front wysyła albo rozpoznaje, muszą być dokładnie zbiorem wartości backendu — nowa wartość
po jednej stronie bez drugiej ma padać w CI, a nie dopiero w przeglądarce.

**Contract**: pary porównywane jako zbiory (kolejność bez znaczenia):
`SubscriptionStatus`, `BillingCycle`, `PaymentMethod`, `DuplicateWarning`, `BudgetAlert` (unie FE w
`subscriptions/subscription.types.ts` vs `Object.values` enumów BE) i `SUBSCRIPTION_SORTS` (FE `as const`) vs
`SubscriptionSort`. Stałe porównywane wartością: `SUBSCRIPTION_PAGE_SIZE`, `SUBSCRIPTION_PAGE_MAX`,
`SUBSCRIPTION_NAME_MAX_LENGTH`, `CATEGORY_NAME_MAX_LENGTH`, `AMOUNT_MAX` (FE `subscription.types.ts` vs BE
`subscription.types.ts`), `DUPLICATE_THRESHOLD_MIN/MAX` (FE `budget/budget.types.ts` vs BE `duplicate-warning.ts`),
`BUDGET_ALERT_PERCENT_MIN`, `BUDGET_ALERT_PERCENT_MAX`, `BUDGET_ALERT_PERCENT_FRACTION_DIGITS` (FE `budget.types.ts`
vs BE `budget-alert.ts`, MIN i FRACTION_DIGITS z punktu 2 tej fazy). Poza specem, z jednozdaniowym komentarzem: progi
domyślne `BUDGET_WARNING_PERCENT_DEFAULT`/`BUDGET_ALARM_PERCENT_DEFAULT` (front nie ma stałych, bo dostaje progi z
`GET /budget`) i `DEFAULT_DUPLICATE_THRESHOLD` (z tego samego powodu).

#### 2. Nazwane stałe progów procentowych w BE

**Files**: `backend-subtracker/src/subscriptions/budget-alert.ts`, `backend-subtracker/src/subscriptions/dtos/update-budget.dto.ts`

**Intent**: Dziś dolna granica 0 i dwa miejsca po przecinku progów alertu siedzą tylko w ogólnym `@IsAmount`
(`shared/validation/amount.ts`), więc front ma stałe, a backend nie ma czego z nimi porównać. Stałe mają być użyte przez
walidację, a nie tylko leżeć obok niej.

**Contract**: `export const BUDGET_ALERT_PERCENT_MIN = 0` i `export const BUDGET_ALERT_PERCENT_FRACTION_DIGITS = 2` obok
`BUDGET_ALERT_PERCENT_MAX` w `budget-alert.ts`. W `update-budget.dto.ts` pola `budgetWarningPercent` i
`budgetAlarmPercent` zamiast `@IsAmount(BUDGET_ALERT_PERCENT_MAX)` dostają lokalny dekorator złożony z tych samych
walidatorów (`IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: BUDGET_ALERT_PERCENT_FRACTION_DIGITS })`,
`Min(BUDGET_ALERT_PERCENT_MIN)`, `Max(BUDGET_ALERT_PERCENT_MAX)`), więc odpowiedzi 400, ich komunikaty i wpisy `Denials`
się nie zmieniają. `IsAmount` w `shared/` zostaje bez zmian (kwoty dalej go używają).

### Success Criteria:

#### Automated Verification:

- Testy backendu przechodzą: `cd backend-subtracker && npm test`
- Lint backendu przechodzi: `cd backend-subtracker && npm run lint`
- Celowe zepsucie: dodanie wartości do unii `PaymentMethod` we froncie czerwieni spec; zmiana `AMOUNT_MAX` we froncie też; po cofnięciu zielono
- Walidacja progów bez zmian: `cd backend-subtracker && npx vitest run src/subscriptions/dtos/update-budget.dto.spec.ts` i `npx vitest run --config ./vitest.config.e2e.ts test/subscriptions/budget.e2e-spec.ts`

#### Manual Verification:

- Lista par w specu zgadza się z listą w planie; każda pominięta para ma komentarz z powodem

**Implementation Note**: Po zielonej weryfikacji automatycznej zatrzymaj się na potwierdzenie ręczne przed fazą 3.

---

## Faza 3: Wspólne wektory kwoty miesięcznej (K3)

### Overview

Jeden zestaw przypadków granicznych reguły kwoty miesięcznej, czytany przez spec frontu i spec backendu.

### Changes Required:

#### 1. Plik wektorów

**File**: `frontend-subtracker/src/app/subscriptions/monthly-amount.vectors.ts`

**Intent**: Wyrocznia liczona ręcznie (test-plan §2, ryzyko #4: nie kopiować wzoru z kodu), wspólna dla obu stron.
Plik bez importów, używany tylko przez specy (nie trafia do bundla, bo nie importuje go kod produkcyjny).

**Contract**: `export const MONTHLY_AMOUNT_VECTORS = [{ amount: string, cycle: 'monthly' | 'yearly', monthly: string }, …]`
w formacie API („1233.87”). Przypadki co najmniej (8): cykl miesięczny bez zmian; roczny z dzieleniem bez reszty; roczny
z resztą poniżej pół grosza, w dół (`95.93` → 9593 / 12 = 799,42 → `7.99`); roczny z dokładnie pół grosza nad nieparzystą
liczbą groszy, w górę (`95.94` → 799,5 → `8.00`); roczny z dokładnie pół grosza nad parzystą liczbą groszy — też w górę
(`96.06` → 800,5 → `8.01`), bo reguła test-plan §2 to „pół grosza w górę”, a zaokrąglenie „do parzystej” albo `toFixed`
dałoby tu `8.00` (95.94 tego nie odróżnia: 800 jest parzyste); `1233.87` → `102.82`; najmniejsza kwota (`0.01` rocznie →
`0.00`); `AMOUNT_MAX` rocznie (9999999 / 12 = 833333,25 → `8333.33`). Wartości oczekiwane policzone ręcznie i opisane
komentarzem przy każdym wierszu.

#### 2. Spec frontu na wektorach

**File**: `frontend-subtracker/src/app/subscriptions/subscription-amounts.spec.ts`

**Intent**: `monthlyAmount` przechodzi każdy wektor (`it.each`); istniejące przypadki zostają.

#### 3. Spec backendu na tych samych wektorach

**File**: `backend-subtracker/test/contract/monthly-amount.contract.spec.ts`

**Intent**: Wektory czytane przez `recordArray('MONTHLY_AMOUNT_VECTORS')` z helpera; `fromGrosze(monthlyGrosze(toGrosze(amount), cycle))`
równe `monthly` dla każdego wektora. Spec sprawdza też, że wektorów jest co najmniej 8, tyle, ile przypadków wymienionych
wyżej (pusta tablica nie może dać zielonego).

### Success Criteria:

#### Automated Verification:

- Testy backendu przechodzą: `cd backend-subtracker && npm test`
- Testy frontu przechodzą (obie strefy czasowe, jak CI): `cd frontend-subtracker && npm run test:ci`
- Lint backendu przechodzi: `cd backend-subtracker && npm run lint`
- Celowe zepsucie: `Math.round` → `Math.floor` w BE `monthlyGrosze` czerwieni spec kontraktowy; to samo we froncie czerwieni spec FE; po cofnięciu zielono

#### Manual Verification:

- Każdy wektor ma komentarz z ręcznym wyliczeniem, zgodnym z test-plan §2

**Implementation Note**: Po zielonej weryfikacji automatycznej zatrzymaj się na potwierdzenie ręczne przed fazą 4.

---

## Faza 4: Domknięcie dokumentacji i pełne zestawy

### Overview

Komentarze i dokumenty mówią, że kopie są przypięte i przez który spec.

### Changes Required:

#### 1. Komentarze przy kopiach

**Files**: `backend-subtracker/src/subscriptions/alert-summary.ts:100-102,110`, `cost-totals.ts:30-31`,
`frontend-subtracker/src/app/subscriptions/subscription-labels.ts` (nad obiema mapami),
`subscription.types.ts:1-2`, `budget/budget.types.ts:1-2`, `subscription-amounts.ts`

**Intent**: „kept in step by hand” → komentarz po angielsku, jak cały kod, np. „pinned to the frontend copy by
`backend-subtracker/test/contract/<spec>`” (po stronie frontu: „pinned to the backend copy by …”); komentarz w
`alert-summary.spec.ts:248` bez zmiany sensu.

#### 2. Dokumenty

**Files**: `context/foundation/backend-patterns.md:238` (zdanie o ręcznej kopii), `context/foundation/test-plan.md`
§6.3 (krótki przepis: nowa ręczna kopia kontraktu BE↔FE → para w `test/contract/` przez `readFrontendSource`)

**Intent**: Następna osoba, która dopisze kopię, wie, gdzie ją przypiąć.

### Success Criteria:

#### Automated Verification:

- Pełne testy backendu: `cd backend-subtracker && npm test` i `npm run lint`
- Pełne testy frontu: `cd frontend-subtracker && npm run test:ci`
- `grep -rn "kept in step by hand" backend-subtracker/src frontend-subtracker/src` zwraca 0 trafień

#### Manual Verification:

- Wpis w `backend-patterns.md` i przepis w `test-plan.md` są zrozumiałe bez czytania tego planu

---

## Testing Strategy

### Unit Tests:

- Helper: każdy obsługiwany kształt (unia, tablica `as const`, liczba z `_`, obiekt z kluczami-identyfikatorami i
  stringami, tablica obiektów), nieznaleziony symbol, nieobsługiwany kształt (np. wywołanie funkcji jako wartość).
- Specy kontraktowe: same są testami charakteryzującymi — zielone na dzisiejszym kodzie.

### Integration Tests:

- Brak nowych e2e; job `browser-e2e` dalej łapie rozjazd w działaniu.

### Manual Testing Steps:

1. W każdej fazie zepsuć jedną kopię, uruchomić `npm test` w backendzie, przeczytać komunikat, cofnąć.
2. Po fazie 4 przeczytać `backend-patterns.md` i `test-plan.md` §6.3 jako nowa osoba.

## Performance Considerations

Parsowanie kilku plików `.ts` w testach jednostkowych — pomijalne (milisekundy).

## Migration Notes

Nie dotyczy (bez zmian bazy i kontraktu HTTP). Każda faza to osobny commit; cofnięcie fazy = revert jej commita.

## References

- Research: `context/archive/2026-12-02-refactor-opportunities/research.md` (ranking, pozycja #1; weryfikacja ast-grepem)
- Analiza przepływu: `context/archive/2026-12-02-subscription-budget-flow-analysis/research.md` (TD-1, TD-2, TD-3)
- Wzorzec czytania źródła drugiej aplikacji: `frontend-subtracker/e2e/support/accounts.ts:20-29`
- Decyzja o ręcznej kopii w mailu: `context/archive/2026-12-01-periodic-alert-summary-email/plan.md:61`, `backend-patterns.md:238`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Czytnik źródła frontu i zgodność etykiet alertów (K1)

#### Automated

- [x] 1.1 Testy backendu przechodzą: `cd backend-subtracker && npm test` — 71a1347
- [x] 1.2 Lint backendu przechodzi: `cd backend-subtracker && npm run lint` — 71a1347
- [x] 1.3 Testy frontu przechodzą: `cd frontend-subtracker && npm test` — 71a1347
- [x] 1.4 Celowe zepsucie: zmiana jednego słowa w `BUDGET_ALERT_LABELS` frontu czerwieni `alert-labels.contract.spec.ts`; po cofnięciu zielono — 71a1347
- [x] 1.5 Spec helpera pokrywa nieznaleziony symbol (wyjątek z nazwą) i każdy obsługiwany kształt — 71a1347

#### Manual

- [x] 1.6 Komunikat błędu przy celowym zepsuciu jasno mówi, która para i który plik się rozjechały — 71a1347

### Phase 2: Zgodność wartości kontraktu (K2a)

#### Automated

- [x] 2.1 Testy backendu przechodzą: `cd backend-subtracker && npm test` — 4650ff9
- [x] 2.2 Lint backendu przechodzi: `cd backend-subtracker && npm run lint` — 4650ff9
- [x] 2.3 Celowe zepsucie: dodanie wartości do unii `PaymentMethod` we froncie czerwieni spec; zmiana `AMOUNT_MAX` we froncie też; po cofnięciu zielono — 4650ff9
- [x] 2.4 Walidacja progów bez zmian: `cd backend-subtracker && npx vitest run src/subscriptions/dtos/update-budget.dto.spec.ts` i `npx vitest run --config ./vitest.config.e2e.ts test/subscriptions/budget.e2e-spec.ts` — 4650ff9

#### Manual

- [x] 2.5 Lista par w specu zgadza się z listą w planie; każda pominięta para ma komentarz z powodem — 4650ff9

### Phase 3: Wspólne wektory kwoty miesięcznej (K3)

#### Automated

- [x] 3.1 Testy backendu przechodzą: `cd backend-subtracker && npm test` — e2393a0
- [x] 3.2 Testy frontu przechodzą (obie strefy czasowe, jak CI): `cd frontend-subtracker && npm run test:ci` — e2393a0
- [x] 3.3 Lint backendu przechodzi: `cd backend-subtracker && npm run lint` — e2393a0
- [x] 3.4 Celowe zepsucie: `Math.round` → `Math.floor` w BE `monthlyGrosze` czerwieni spec kontraktowy; to samo we froncie czerwieni spec FE; po cofnięciu zielono — e2393a0

#### Manual

- [x] 3.5 Każdy wektor ma komentarz z ręcznym wyliczeniem, zgodnym z test-plan §2 — e2393a0

### Phase 4: Domknięcie dokumentacji i pełne zestawy

#### Automated

- [x] 4.1 Pełne testy backendu: `cd backend-subtracker && npm test` i `npm run lint` — b14b55a
- [x] 4.2 Pełne testy frontu: `cd frontend-subtracker && npm run test:ci` — b14b55a
- [x] 4.3 `grep -rn "kept in step by hand" backend-subtracker/src frontend-subtracker/src` zwraca 0 trafień — b14b55a

#### Manual

- [x] 4.4 Wpis w `backend-patterns.md` i przepis w `test-plan.md` są zrozumiałe bez czytania tego planu — b14b55a
