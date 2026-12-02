# Raport architektoniczny — moduł 4 (10xArchitect)

> Stan na 2026-12-02. Sekcje 1–5 są zbudowane z artefaktów, sekcja 6 to decyzje właściciela. Plan L4 przeszedł
> `/10x-plan-review` i został wykonany (sekcja 4, „Wykonanie”).

## 1. Opisany projekt

Wszystkie cztery artefakty powstały na jednym repozytorium: **SubTracker** (`10xProject`) — aplikacja do śledzenia
osobistych subskrypcji z cyklem życia, sumami kosztów, budżetem z alertami i panelem administratora. Stack: Angular 22
SSR + Angular Material, NestJS 12 + TypeORM + PostgreSQL 16, natywny ESM, dwie niezależne aplikacje bez monorepo,
wdrażane na MyDevil (FreeBSD). Skala: ok. 10 tygodni budowy przez jedną osobę z agentem, 378 commitów bez merge'y,
ok. 100 PR-ów, 11 możliwości produktu. Artefakty: L2 `context/map/repo-map.md`, L3
`context/archive/2026-12-02-subscription-budget-flow-analysis/research.md`, L4 `context/archive/2026-12-02-refactor-opportunities/
research.md` + `plan.md` (+ `reviews/plan-review.md`, `reviews/impl-review.md`), L5 `context/domain/` (`domain-distillation.md`, `glossary.md`,
`02-invariant-aggregate-refactor.md`, `03-anti-corruption-layer.md`).

## 2. Mapa projektu (L2)

- **Dwie strefy ryzyka.** (1) Alarmy operatora: watchdog i ograniczanie alarmów poprawiane kilka razy. (2) Domena
  subskrypcji: lista, budżet i kategorie zmieniają się razem w jednym module Nest (`subscriptions.module.ts` Ce 17,
  zasięg przechodni 86 plików, współzmiana 0,76–0,78).
- **„Gorąco” w dużej części to proces, nie niestabilność:** 35 % zmian to dokumentacja planów, 34–35 z 51 commitów
  `fix` to obowiązkowy krok poprawek po przeglądzie, 0 cofnięć kodu produktu.
- **Entry pointy:** `app.module.ts`, `subscriptions.module.ts` → `subscriptions.service.ts`, czyste funkcje
  `budget-alert.ts` i `cost-totals.ts`, jedyny klient HTTP domeny we froncie.
- **Unknowns:** brak wspólnego kontraktu typów BE/FE (pilnują go tylko e2e), graf nie widzi DI Nest po tokenie,
  cronów ani kaskad w bazie; błędy produkcyjne są poza zasięgiem mapy.

## 3. Analiza ficzera (L3)

**Przepływ:** zapis subskrypcji (POST/PUT, cancel/resume) i ustawień budżetu → sumy kosztów i alerty limitu → odświeżenie
sum we froncie. Wybrany ze strefy ryzyka nr 2, bo ma największy zasięg w kodzie produktu i dwa unknowns z mapy.

**Feature overview.** Dane wchodzą z formularza i dialogów przez jeden serwis HTTP; waliduje je globalny
`ValidationPipe` z DTO (jeden DTO dla POST i PUT). Stan zmienia się w `SubscriptionsService` (pojedyncze INSERT/UPDATE,
warunkowy UPDATE dla akcji cyklu życia) i w jednej transakcji `BudgetService.write`. **Sumy, ostrzeżenia i alerty nie
są zapisywane** — `costTotals` liczy je przy każdym `GET /subscriptions/totals`; zapis zwraca tylko subskrypcję, więc
front sam woła `CostTotalsStore.refresh()` (8 wywołań na 2 stronach).

**Technical debt (najważniejsze):**
- **Etykiety stanów alertu w dwóch ręcznych kopiach: BE (mail S-21) i FE** — connascence of meaning między aplikacjami, 0
  wspólnych zmian, żaden test nie łączy kopii; rozjazd przejdzie przez wszystkie bramki CI.
- **Kontrakt typów BE/FE kopiowany ręcznie** — `subscription.types` BE i FE zmieniały się razem w 7 z 7 change'y;
  `Record<>` chroni kompletność tylko względem własnej unii.
- **Unieważnianie sum jako konwencja** — 7 ręcznych `refresh()` po zapisie i 4 `clear()` w auth/layout/account; dwa
  brakujące wywołania znalazły dopiero przeglądy.
- **Luka testowa:** żaden test w przeglądarce nie sprawdza, że sumy w powłoce zmieniają się po zapisie.

**Weryfikacja ast-grepem** (0.51.3, zera potwierdzone grepem): potwierdzone 8× `refresh()` sum (7 po zapisie, jedno
to retry odczytu), 4× `clear()`, `CostTotalsStore` w 8 plikach, 3 wywołujących `totals()`, 2 kopie reguły
`Math.round(grosze / 12)`; doprecyzowane: etykiety alertów są w 2 kopiach w kodzie (nie 3), a „tylko budżet w
transakcji” dotyczy przepływu — moduł ma też 2 transakcje kategorii.

## 4. Plan refaktoryzacji (L4)

**Ranking z eksploracji** (`refactor-opportunities/research.md`, trzy podagenty: kształt, intencjonalność z gita,
wykonalność): (1) strażnik kontraktu BE↔FE w CI — specy zgodności etykiet, wartości enumów i wektorów kwot, bez zmian
w runtime (koszt S–M); (2) unieważnianie sum w warstwie danych i jeden sygnał końca sesji (M, po trzech testach
charakteryzujących); (3) nazwany komparator kolejności kategorii (S). Odrzucone: wspólny pakiet typów (łamie decyzję
„bez monorepo” i nie przeżyje deployu na FreeBSD), generacja z OpenAPI (L), ujednolicenie `toGrosze` (różnica celowa),
K5 „dwie drogi zmiany statusu” (to przeprojektowanie pojęć biznesowych → plan 02 z L5).

**Wybrana opcja** (`refactor-opportunities/plan.md`): #1, **strażnik kontraktu BE↔FE** w zakresie K1 + K2a + K3.
Docelowy kształt: ręczne kopie zostają (świadome decyzje), ale specy w `backend-subtracker/test/contract/` czytają źródła
frontu przez AST TypeScriptu (`subscription-labels.ts` importuje `@angular/common`, więc import wprost odpada) i czerwienią
job `backend`, gdy para się rozjedzie.

**Czego świadomie NIE robimy:** wspólnego pakietu typów ani OpenAPI, etykiet w odpowiedzi API, kształtu interfejsów (tylko
wartości), pary 'mies.' vs '/ mies.' (różne formaty), formatu zdania wokół etykiety (`: N z M`, kwoty w nawiasie — pilnują
go specy każdej strony), ujednolicenia `toGrosze`, K4–K6.

**Fazy** (każda osobny commit, specy wchodzą zielone — opisują dzisiejszy stan — a skuteczność dowodzi celowe zepsucie):
1. Czytnik źródła frontu z własnym specem + zgodność etykiet alertów (mail vs front) — auto: `npm test`, lint, testy FE,
   celowe zepsucie słowa; ręcznie: czytelność komunikatu błędu.
2. Zgodność wartości sześciu unii/enumów i dziesięciu stałych kontraktu; backend dostaje brakujące stałe progów
   procentowych (`BUDGET_ALERT_PERCENT_MIN`, `_FRACTION_DIGITS`), użyte przez walidację DTO bez zmiany odpowiedzi 400 —
   auto: testy, lint, spec DTO i e2e budżetu, zepsucie unii i `AMOUNT_MAX`; ręcznie: lista par zgodna z planem.
3. Wspólne wektory kwoty miesięcznej (8, liczone ręcznie, w tym pół grosza nad parzystą liczbą groszy: `96.06` → `8.01`,
   którego zaokrąglenie „do parzystej” nie przejdzie) w specu FE i BE — auto: testy obu stron, `Math.round` →
   `Math.floor` czerwieni oba specy; ręcznie: wyliczenie przy każdym wektorze.
4. Domknięcie: komentarze „kept in step by hand” → wskazanie specu, `backend-patterns.md`, `test-plan.md` §6.3 — auto:
   pełne zestawy, grep = 0; ręcznie: dokumenty zrozumiałe bez planu.

**Przegląd i wykonanie.** `/10x-plan-review`: SOUND, 5 ustaleń, wszystkie naniesione na plan przed implementacją
(`reviews/plan-review.md`). Wykonanie przez `/10x-implement` (podagent na fazę, bramki i celowe zepsucie w głównej
sesji): commity `71a1347`, `4650ff9`, `e2393a0`, `b14b55a` + epilog, PR #104. W każdej fazie celowe zepsucie jednej kopii
zaczerwieniło właściwy spec z komunikatem wskazującym parę i oba pliki. `/10x-impl-review` całego planu: APPROVED, 0
ostrzeżeń, 5 obserwacji, z których 4 poprawiono (`54884ee`, m.in. nieznany kod alertu nie daje już „undefined” w UI,
powtórzona wartość unii we froncie czerwieni spec), jedna zostawiona zgodnie z planem (`reviews/impl-review.md`).
Zachowanie aplikacji bez zmian: backend 1144 testy, front 912 testów w dwóch strefach czasowych.

## 5. Domena wg DDD (L5)

- **Ubiquitous language:** subskrypcja i jej **status** (trial → active → cancelled_pending → cancelled), **„wliczane”
  subskrypcje** (`COUNTED_STATUSES`), **suma miesięczna** (zaokrąglana per subskrypcja, nigdy rok/12), **alert
  budżetowy** z progami ostrzeżenia i alarmu, **próg duplikatów**. Z 31 terminów 4 nie mają kodu — wszystkie z
  niezbudowanych wymagań.
- **Najważniejsze rozjazdy model-vs-kod:** słowo „aktywne” znaczy cztery rzeczy (status, wliczane statusy, konto
  niezablokowane, rola); PRD obiecuje usunięcie danych w 30 dni, a kopie bazy trzymają je 180 dni (decyzja właściciela,
  której PRD nie odnotowywał); PRD sugeruje trwały stan alertu kategorii, a kod liczy go przy odczycie.
- **Niezmiennik #1: spójność stanu cyklu życia subskrypcji** (`trial` ma datę końca triala i rozliczenie nie wcześniej;
  inne statusy jej nie mają; stan zmienia się tylko dozwolonym przejściem albo korektą dającą stan spójny). Rdzeń 5/5
  (FR-013), rozsmarowany w ok. 14 miejscach w 4 warstwach, **naruszalny od środka** — strażnik stoi tylko na brzegu HTTP,
  akcje i job piszą stan surowym SQL, baza nie ma CHECK. **Agregat:** `Subscription` jako jedyny strażnik (fabryka
  `lifecycleFrom`, metody `cancel`/`resume`/`advance`/`correct`, nazwane błędy domenowe, zapis warunkowy w repozytorium).
- **Anti-Corruption Layer:** przecieka **TypeORM** — zna go 70 plików produkcyjnych backendu w 10 warstwach (encje,
  18 serwisów, moduły, kontroler `/health`, CLI, migracje, `shared/{database,logging,filters,process}`); kształt
  `QueryFailedError` odtwarzany ręcznie w 7 miejscach, `EntityManager` przechodzi przez granice modułów. Kryterium
  sukcesu: grep po pakiecie poza katalogami ACL zwraca dziś 48 plików, po refaktorze 0.

## 6. Decyzje, które należą do mnie

AI zmapowało kod, wskazało miejsca niezgodne z dokumentacją i zaproponowało kolejność napraw, ale o tym, jak ma działać produkt, decydowałem ja, ewentualne rozjazdy z PRD lub innymi fragmentami dokumentacji wychodziły na różnych etapach rozwoju aplikacji. Zaakceptowałem ryzyko, że przypomnienie o końcu triala przepadnie, jeśli serwer padnie tuż przed wysyłką, bo taka awaria jest rzadka - lepszy jeden zgubiony mail, niż duplikaty. Celowo zostawiłem wbrew sugestii przycisk „Usuń” przy każdej własnej kategorii, także takiej z subskrypcjami: backend i tak musi sprawdzić to przy usuwaniu, bo stan mógł się zmienić od otwarcia strony, a użytkownik dostaje jasny komunikat, dlaczego się nie udało. Zdecydowałem by kopie bazy trzymały dane usuniętego konta do 180 dni, choć PRD mówiło o 30, bo po awarii muszę mieć z czego odtworzyć bazę; ten okres zostanie opisany w polityce prywatności. Z rankingu refaktoryzacji wybrałem strażnika kontraktu, a nie przebudowę odświeżania sum - ten dług przechodził dziś przez wszystkie bramki CI; parę 'mies.' i '/ mies.' zostawiłem poza nim, bo to dwa różne formaty, a nie kopia jednego tekstu. Przy przeglądzie planu agent proponował zostawić poza strażnikiem progi procentowe, dla których backend nie miał nazwanych stałych; zdecydowałem, że backend je dostanie i użyje w walidacji, bo inaczej front miałby granice, których nikt nie pilnuje. Zażądałem też przypadku pół grosza „w dół”: przy regule „pół grosza w górę” taki nie istnieje, więc do wektorów trafił przypadek, w którym w dół poszłoby tylko błędne zaokrąglenie do parzystej.
