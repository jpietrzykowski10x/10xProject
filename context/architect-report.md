# Raport architektoniczny — moduł 4 (10xArchitect)

> Stan na 2026-12-02. Sekcje 1–5 powstały z artefaktów, sekcja 6 to decyzje właściciela.

## 1. Opisany projekt

Wszystkie cztery artefakty dotyczą jednego repozytorium: **SubTracker** (`10xProject`), aplikacji do śledzenia
subskrypcji i ich kosztów. Stack: Angular 22 SSR, NestJS 12, TypeORM, PostgreSQL 16; dwie niezależne aplikacje.
Skala: jedna osoba z agentem, ok. 10 tygodni, 378 commitów bez merge'y, ok. 100 PR-ów.

| Artefakt | Plik |
| --- | --- |
| L2 mapa | `context/map/repo-map.md` |
| L3 research | `context/archive/2026-12-02-subscription-budget-flow-analysis/research.md` |
| L4 plan | `context/archive/2026-12-02-refactor-opportunities/plan.md` |
| L5 domena | `context/domain/` |

## 2. Mapa projektu (L2)

- **Strefa ryzyka 1: alarmy operatora.** Watchdog i ograniczanie alarmów były poprawiane kilka razy.
- **Strefa ryzyka 2: domena subskrypcji.** Lista, budżet i kategorie zmieniają się razem w jednym module
  (`subscriptions.module.ts`: zasięg przechodni 86 plików, współzmiana 0,76–0,78).
- **Częste zmiany to w dużej części proces, nie awarie.** 35% zmian to dokumentacja planów, a 34–35 z 51 commitów
  `fix` to poprawki po przeglądach. Kodu produktu nie cofnięto ani razu.
- **Od czego czytać:** `app.module.ts`, `subscriptions.service.ts`, `budget-alert.ts`, `cost-totals.ts`.
- **Niewiadome:** mapa nie widzi cronów, kaskad w bazie ani błędów produkcyjnych. W chwili mapowania zgodności
  typów backendu i frontu pilnowały tylko testy e2e.

## 3. Analiza ficzera (L3)

**Przepływ:** zapis subskrypcji lub budżetu → sumy i alerty → odświeżenie frontu. Wybrany ze strefy ryzyka 2,
bo ma największy zasięg w kodzie produktu.

**Feature overview.** Dane wchodzą z formularzy i są walidowane przez `ValidationPipe` z DTO. Stan zmieniają
`SubscriptionsService` i `BudgetService.write`. Sumy i alerty nie są zapisywane: `costTotals` liczy je przy każdym
`GET /subscriptions/totals`. Zapis zwraca tylko subskrypcję, więc front sam odświeża sumy.

**Technical debt:**
- **Etykiety alertów w dwóch ręcznych kopiach** (mail i front). Żaden test ich nie łączył, więc rozjazd
  przechodził przez CI.
- **Typy kopiowane ręcznie.** `subscription.types` w obu aplikacjach zmieniały się razem w 7 z 7 zmian.
- **Odświeżanie sum zależy od pamięci programisty.** Dwa brakujące wywołania znalazły dopiero przeglądy.

**Weryfikacja ast-grep** (zera potwierdzone grepem): potwierdzone 8 wywołań `refresh()` sum, z czego 7 po zapisie,
i `CostTotalsStore` w 8 plikach. Poprawione: etykiety mają 2 kopie, nie 3.

## 4. Plan refaktoryzacji (L4)

**Wybrana opcja: strażnik kontraktu między backendem i frontem.** Ręczne kopie zostają, ale testy w
`backend-subtracker/test/contract/` czytają kod frontu (AST) i oblewają CI, gdy kopie się rozjadą. Dalej w rankingu:
odświeżanie sum w warstwie danych i wspólny komparator kolejności kategorii.

**Czego świadomie nie robimy:** wspólnego pakietu typów (łamie decyzję „bez monorepo”), OpenAPI, etykiet w API,
strażnika pary 'mies.' / '/ mies.' (różne formaty).

| Faza | Weryfikacja automatyczna | Weryfikacja ręczna |
| --- | --- | --- |
| 1. Czytnik kodu frontu i zgodność etykiet | testy, lint, celowe zepsucie słowa | czytelność błędu |
| 2. Zgodność 6 unii i 10 stałych | testy, e2e budżetu, zepsucie unii i stałej | lista par zgodna z planem |
| 3. 8 wspólnych przykładów kwot | `Math.round` → `Math.floor` oblewa testy obu stron | wyliczenie każdej kwoty |
| 4. Komentarze i dokumenty | pełne zestawy testów, grep = 0 | zrozumiałe bez planu |

**Wykonanie:** plan przeszedł `/10x-plan-review` (SOUND, 5 uwag naniesionych) i został wdrożony w PR #104.
`/10x-impl-review`: APPROVED, 5 obserwacji, 4 poprawione. W każdej fazie testy wykryły celowe zepsucie.

## 5. Domena wg DDD (L5)

- **Język domeny:** status subskrypcji (trial → active → cancelled_pending → cancelled), subskrypcje „wliczane”,
  suma miesięczna (zaokrąglana dla każdej subskrypcji), alert budżetowy, próg duplikatów.
- **Rozjazdy:** „aktywne” znaczy cztery różne rzeczy. PRD obiecywało usunięcie danych w 30 dni, a kopie bazy
  trzymają je 180 dni.
- **Niezmiennik #1: spójny cykl życia subskrypcji.** `trial` ma datę końca, inne statusy jej nie mają, a status
  zmienia się dozwolonym przejściem albo korektą dającą spójny stan. Reguła jest w ok. 14 miejscach w 4 warstwach,
  a baza jej nie pilnuje. **Agregat:** `Subscription` jako jedyny strażnik tej reguły.
- **Anti-Corruption Layer:** przecieka **TypeORM**: zna go 70 plików produkcyjnych w 10 warstwach. Cel: poza
  katalogami ACL grep po pakiecie ma zwracać 0 plików zamiast 48.

## 6. Decyzje, które należą do mnie

AI zmapowało kod, wskazało miejsca niezgodne z dokumentacją i zaproponowało kolejność napraw, ale o tym, jak ma działać produkt, decydowałem ja, ewentualne rozjazdy z PRD lub innymi fragmentami dokumentacji wychodziły na różnych etapach rozwoju aplikacji. Zaakceptowałem ryzyko, że przypomnienie o końcu triala przepadnie, jeśli serwer padnie tuż przed wysyłką, bo taka awaria jest rzadka - lepszy jeden zgubiony mail, niż duplikaty. Celowo zostawiłem wbrew sugestii przycisk „Usuń” przy każdej własnej kategorii, także takiej z subskrypcjami: backend i tak musi sprawdzić to przy usuwaniu, bo stan mógł się zmienić od otwarcia strony, a użytkownik dostaje jasny komunikat, dlaczego się nie udało. Zdecydowałem by kopie bazy trzymały dane usuniętego konta do 180 dni, choć PRD mówiło o 30, bo po awarii muszę mieć z czego odtworzyć bazę; ten okres zostanie opisany w polityce prywatności. Z rankingu refaktoryzacji wybrałem strażnika kontraktu, a nie przebudowę odświeżania sum - ten dług przechodził dziś przez wszystkie bramki CI; parę 'mies.' i '/ mies.' zostawiłem poza nim, bo to dwa różne formaty, a nie kopia jednego tekstu. Przy przeglądzie planu agent proponował zostawić poza strażnikiem progi procentowe, dla których backend nie miał nazwanych stałych; zdecydowałem, że backend je dostanie i użyje w walidacji, bo inaczej front miałby granice, których nikt nie pilnuje. Zażądałem też przypadku pół grosza „w dół”: przy regule „pół grosza w górę” taki nie istnieje, więc do wektorów trafił przypadek, w którym w dół poszłoby tylko błędne zaokrąglenie do parzystej.
