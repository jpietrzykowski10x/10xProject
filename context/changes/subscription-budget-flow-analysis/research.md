---
date: 2026-12-02T14:10:00+01:00
researcher: Claude (Opus 5.5) z Jakubem Pietrzykowskim
git_commit: 6bc930b
branch: chore/architect-artifacts
repository: 10xProject (SubTracker)
topic: "Zapis subskrypcji → sumy kosztów i alerty budżetu → odświeżenie sum na froncie"
tags: [research, deep-focus, m4l3, subscriptions, budget, cost-totals, frontend-store, verified]
status: complete
last_updated: 2026-12-02
last_updated_by: Claude (Opus 5.5)
last_updated_note: "Twierdzenia strukturalne zweryfikowane ast-grepem 0.51.3 (zera potwierdzone grepem) na commicie 0c894fc; korekty w miejscu ze śladem „(raport: …)”."
verified_at_commit: 0c894fc
---

# Research: zapis subskrypcji → sumy kosztów i alerty budżetu → odświeżenie sum na froncie

**Date**: 2026-12-02 14:10 (Europe/Warsaw)
**Git Commit**: 6bc930b (main = origin/main w chwili badania)
**Branch**: chore/architect-artifacts
**Repository**: 10xProject (SubTracker)

Ścieżki: `BE/` = `backend-subtracker/src/`, `FE/` = `frontend-subtracker/src/app/`.

## Research Question

Deep Focus (M4L3) na jednym przepływie ze strefy ryzyka nr 2 mapy (`context/map/repo-map.md`, „Domena
subskrypcji: lista, budżet i kategorie w jednym module”): jak zapis subskrypcji (POST/PUT, cancel/resume) i
zapis ustawień budżetu przechodzą do sum kosztów, ostrzeżeń o duplikatach i alertów limitu, i jak front
odświeża sumy. Trzy wymiary: śledzenie e2e, luki w testach, zasięg zmian (graf statyczny + współzmiana z gita).
Tylko stan obecny.

Dlaczego ten obszar: mapa daje mu najwyższy zasięg w kodzie produktu (`subscriptions.module.ts` Ce 17, zasięg
przechodni 86 plików), współzmianę 0,76–0,78 między listą, budżetem i kategoriami oraz dwa unknowns, które ten
raport rozstrzyga: brak wspólnego kontraktu typów BE/FE i globalny `CostTotalsStore` w logowaniu i layoucie.

## Summary

- **Sumy, ostrzeżenia i alerty nie są nigdzie zapisywane.** Backend liczy je przy każdym `GET /subscriptions/totals`
  czystą funkcją `costTotals` (`BE/subscriptions/cost-totals.ts:91`), na wierszach w `COUNTED_STATUSES`
  (`cost-totals.ts:24`: trial, active, cancelled_pending) i ustawieniach z dwóch tabel. Nowy stan alertu nie
  wymaga migracji; nowe pole albo status — tak.
- **Front nie ma mechanizmu unieważniania.** Odpowiedź zapisu nie niesie sum (`toSubscriptionResponse`,
  `BE/subscriptions/services/subscriptions.service.ts:90-106`), więc każda strona po udanym zapisie sama woła
  `CostTotalsStore.refresh()`: 8 wywołań na 2 stronach (`FE/pages/subscriptions/subscriptions.ts:414,428,437,467,540`,
  `FE/pages/budget/budget.ts:487,518,557`). Czyszczenie po końcu sesji: 4 wywołania `clear()` w 4 plikach spoza
  domeny (interceptor auth, app-shell, account, delete-account-dialog).
- **Kontrakt BE/FE jest kopiowany ręcznie.** Enumy stanów alertu, statusy, stałe progów, algorytm kwoty
  miesięcznej i polskie etykiety alertów istnieją w obu aplikacjach; etykiety także w mailu S-21
  (`BE/subscriptions/alert-summary.ts:100-114`, komentarz „kept in step by hand”). Żaden test nie łączy kopii.
- **Logika czysta jest pokryta bardzo dobrze** (wszystkie 5 stanów `budgetAlert` z granicami, zaokrąglenia,
  statusy liczone do sum, izolacja kont). **Luki** są na szwie: żaden test w przeglądarce nie sprawdza, że sumy
  w powłoce zmieniają się po zapisie na `/subscriptions`, a dodanie subskrypcji nie ma testu strony.

## Feature overview (② Przegląd funkcjonalności)

**Skąd wchodzą dane.** Formularz subskrypcji (`FE/subscriptions/subscription-form/subscription-form.ts:360-402`)
waliduje pola, buduje żądanie (`FE/subscriptions/subscription-request.ts:26`) i woła `create` albo `update`
(`FE/subscriptions/subscriptions.service.ts:45-52`). Akcje cyklu życia idą z dialogu anulowania
(`cancel-subscription-dialog.ts:91-95`) albo wprost ze strony (`subscriptions.ts:499-525`). Ustawienia budżetu
(progi duplikatów, limity ogólny i per kategoria, progi alertu) wysyła `/budget` przez `FE/budget/budget.service.ts:15,21`.

**Kto waliduje.** Globalny `LoggingValidationPipe` (`BE/app.module.ts:57`) z `CreateSubscriptionDto`
(`BE/subscriptions/dtos/create-subscription.dto.ts:58-83`; ten sam DTO dla POST i PUT) i `UpdateBudgetDto`
(`BE/subscriptions/dtos/update-budget.dto.ts:79-119`: pary progów, ostrzeżenie < alarm, unikalne kategorie);
`uuidParam()` dla `:id`. Kategoria jest sprawdzana w serwisie (`usableCategory`, `subscriptions.service.ts:339-348`)
poza transakcją; wyścig z usunięciem kategorii łapie klucz obcy i `refuseDeletedCategory` zamienia go na 400
`unusable_category` (`:353-365`).

**Gdzie zmienia się stan.** Subskrypcja: `repo.save()` w `create` (`:232-248`), `repo.update({id,userId})` w
`update` (`:251-275`, 404 przy `affected = 0`), jeden warunkowy `UPDATE … WHERE status IN (…)` w `transition`
(`:302-337`, 409 `wrong_status` z `withDenial`). Budżet: jedna transakcja w `BudgetService.write`
(`BE/subscriptions/services/budget.service.ts:149-183`) — upsert `budget_settings` i `category_setting`.

**Co wraca.** Zapis subskrypcji zwraca sam `SubscriptionResponse`; zapis budżetu zwraca pełny `get()`
(`budget.service.ts:126-146`). Sumy przychodzą osobnym żądaniem: `GET /subscriptions/totals` (`no-store`),
`SubscriptionsService.totals` (`:173-193`) równolegle czyta liczone subskrypcje z kategorią i
`budget.budgetSettings(userId)` (`budget.service.ts:66-100`), a `costTotals` sumuje w groszach
(`monthlyGrosze`/`yearlyGrosze`, `cost-totals.ts:32-39`), sortuje kategorie, dokleja `duplicateWarning`
(`duplicate-warning.ts:32-43`) i `budgetAlert` (`budget-alert.ts:39-66`: none | near | alarm | reached | exceeded).

**Jak odświeża się front.** `CostTotalsStore` (`FE/subscriptions/cost-totals.store.ts:16-56`) to signal
`loading | ready | error`: `load()` zeruje i pobiera, `refresh()` pobiera, zostawiając stare dane, `clear()`
czyści, nowsze żądanie anuluje starsze (`:44`). `load()` woła `AppShell.ngOnInit` (`app-shell.ts:53`) i retry na
`/dashboard` (`dashboard.ts:71`). Sumy wyświetla `<app-cost-totals>` w powłoce (`app-shell.html:18,46`), ten sam
komponent u admina z wejściem `[totals]` mającym pierwszeństwo przed store (`FE/subscriptions/cost-totals/cost-totals.ts:35-45`).

**Inni konsumenci `totals()`** (3 wywołujących, `grep "\.totals("`): kontroler, widok konta u admina
(`BE/admin/services/admin-users.service.ts:154`) i miesięczne podsumowanie alertów S-21
(`BE/subscriptions/services/alert-summary.service.ts:163` → `alert-summary.ts` `activeAlerts()`). Prognoza w
formularzu (`budget-forecast.ts:67-99`) używa tych samych funkcji składowych.

```mermaid
sequenceDiagram
  participant Form as SubscriptionForm/Dialog
  participant Page as Strona /subscriptions
  participant FS as FE SubscriptionsService
  participant Store as CostTotalsStore
  participant Ctl as SubscriptionsController
  participant Svc as BE SubscriptionsService
  participant Bud as BudgetService
  participant DB as PostgreSQL
  Form->>FS: create/update | cancel/resume
  FS->>Ctl: POST/PUT /subscriptions[/:id[/cancel|resume]]
  Ctl->>Ctl: ValidationPipe(CreateSubscriptionDto), uuidParam
  Ctl->>Svc: create / update / transition
  Svc->>DB: usableCategory (bez transakcji)
  Svc->>DB: INSERT / UPDATE (warunkowy dla cyklu życia)
  Svc-->>Form: SubscriptionResponse (bez sum)
  Form-->>Page: saved.emit / wynik dialogu
  Page->>Page: load(true) listy
  Page->>Store: refresh()
  Store->>FS: totals()
  FS->>Ctl: GET /subscriptions/totals
  Ctl->>Svc: totals(userId)
  par
    Svc->>DB: SELECT liczone subskrypcje JOIN category
  and
    Svc->>Bud: budgetSettings(userId)
    Bud->>DB: budget_settings + category_setting
  end
  Svc->>Svc: costTotals() → duplicateWarning, budgetAlert
  Svc-->>Store: CostTotalsResponse
  Store-->>Page: signal state → app-cost-totals (powłoka), /dashboard
```

## Technical debt (③ Dług techniczny)

Każda pozycja: rodzaj ryzyka, dowód, czy łapie to CI (dług „tani”) czy nie (dług „prawdziwy”).

| # | Ryzyko | Rodzaj | Dowód | Łapie CI? |
|---|---|---|---|---|
| TD-1 | **Etykiety stanów alertu w dwóch kopiach w kodzie (raport: trzech; dashboard woła funkcję FE, trzecie miejsce to testy)**: mail S-21 i FE | connascence of meaning, między aplikacjami | `BE/subscriptions/alert-summary.ts:100-114` („kept in step by hand”), `FE/subscriptions/subscription-labels.ts:175-182,215-224`; współzmiana po change-id: 0 wspólnych zmian | **Nie** — test przypina tylko kopię BE; rozjazd = mail mówi co innego niż `/dashboard` |
| TD-2 | **Typy kontraktu zduplikowane ręcznie** (enum `BudgetAlert`/`DuplicateWarning` BE vs unia FE, stałe progów, `CostTotalsResponse`) | connascence of name/type | BE `subscription.types.ts`, `budget-alert.ts:5-20`, `duplicate-warning.ts:4-6`; FE `subscription.types.ts:13,21,41-47,157`, `budget/budget.types.ts:7-15`; `subscription.types` BE i FE zmieniały się razem w 7 z 7 change'y | **Częściowo** — `Record<BudgetAlert,…>` na FE wymusza kompletność tylko względem unii FE; brak wpisu po stronie BE wyłapią testy e2e, nie kompilator |
| TD-3 | **Algorytm kwoty miesięcznej i groszy w dwóch kopiach** | connascence of algorithm | `BE/subscriptions/cost-totals.ts:30-32` („the same rule as the frontend's monthlyAmount”), `FE/subscriptions/subscription-amounts.ts:7`; `toGrosze` FE zwraca `null`, BE rzuca (`FE/shared/grosze.ts:6`, `BE/shared/money/grosze.ts:6`); udział w limicie liczony też na FE (`FE/subscriptions/budget-alert.ts:68`) | **Nie** — obie strony mają własne testy na własnej kopii |
| TD-4 | **Unieważnianie sum jako konwencja**: 8 ręcznych `refresh()` na 2 stronach, 4 `clear()` w modułach przekrojowych (auth, layout, account) | kruche sprzężenie FE; domena wstrzyknięta do warstwy auth | lista w Summary; `session-expired.interceptor.ts:25`, `app-shell.ts:61`, `account.ts:133`, `delete-account-dialog.ts:125` | **Częściowo** — testy komponentów sprawdzają GET totals dla edycji, usunięcia, cancel, resume i `/budget`; nie dla dodania (TG-2) |
| TD-5 | **Sumy nieaktualne poza bieżącą kartą** (inna karta, job 00:05) — brak odpytywania i nasłuchu focus | inference z braku mechanizmu | brak wywołań poza listą w Summary (grep `totals.(load|refresh)`) | Nie dotyczy — zachowanie, nie regresja |
| TD-6 | **Dwie drogi zmiany statusu**: `PUT` jako wolna korekta (ten sam DTO co POST) i warunkowe akcje cyklu życia | rozproszony niezmiennik | kontroler (POST/PUT na `CreateSubscriptionDto`), `transition()` `:302-337`; szczegóły i plan: `context/domain/02-invariant-aggregate-refactor.md` | Tak dla dzisiejszych reguł (e2e 409/400), nie dla nowych ścieżek zapisu |
| TD-7 | **Kolejność kategorii jako niejawny kontrakt** („monthly desc, then Polish name order”), z którego korzystają mail, admin i FE | connascence of position | `BE/subscriptions/cost-totals.ts` (sortowanie w `costTotals`), komentarz w FE `subscription.types.ts:155` | Tak — BE `cost-totals.spec.ts:196,220` (raport: 308,332; poprawione 2026-12-02 w `refactor-opportunities`) |

**Luki w testach** (szczegóły: tabela niżej):

- **TG-1** — brak testu w przeglądarce, że sumy w powłoce zmieniają się po dodaniu / edycji / anulowaniu /
  usunięciu na `/subscriptions` (grep `app-cost-totals|zł|totals` w `subscriptions-flow`, `subscription-cancel`,
  `subscription-edit-delete` = 0). `budget-thresholds.e2e-spec.ts` otwiera `/dashboard` przez `goto`, czyli
  świeży `load()`, a nie `refresh()`.
- **TG-2** — dodanie subskrypcji (POST → `onSaved` → `refresh`) nie ma testu strony; POST jest tylko w
  `subscription-form.spec.ts:192,418`, który nie sięga do store'a.
- **TG-3** — `onMissing` (PUT 404, `subscriptions.ts:432-438`) i resume 404 bez testu strony.
- **TG-4** — `/dashboard` bez testu stanu błędu i „Spróbuj ponownie” (`dashboard.ts:71`).
- **TG-5** — gałęzie wyścigu w `update` (`subscriptions.service.ts:268-270`) i `transition` (`:332-335`) bez testu.

**Blast radius** — zmiana kształtu `CostTotalsResponse` dotyka 4 konsumentów (FE store i widoki, admin BE+FE,
mail S-21, prognoza). Nowy stan `BudgetAlert` wymaga ręcznej zmiany w 5 miejscach: enum BE, unia FE,
`BUDGET_LEVEL` FE (`FE/subscriptions/budget-alert.ts:13-19`), `BUDGET_ALERT_LABELS` FE i `BUDGET_ALERT_LABELS`
w mailu — plus testy: 9 specs BE, ~8 plików e2e API, 11 specs FE, 2 testy Playwright (lista w Detailed Findings).

**Dług tani vs prawdziwy:** TD-6 i TD-7 są dziś pilnowane przez CI. TD-1 i TD-3 są prawdziwym długiem: rozjazd
przejdzie przez wszystkie bramki. TD-2 i TD-4 leżą pośrodku.

## Detailed Findings

### Pokrycie testami (wymiar 2)

| Jednostka | Pokryte przez | Bez pokrycia |
|---|---|---|
| BE `budget-alert.ts:39` `budgetAlert` | `budget-alert.spec.ts:19-111` (5 stanów, granice 79,99/80/99,99/100/100,01 %, limit 0, progi 60/90); API `budget.e2e-spec.ts:496,855`, `cost-totals.e2e-spec.ts:172` | ułamkowy próg ostrzeżenia, alarm 0 % |
| BE `cost-totals.ts` `monthlyGrosze`/`yearlyGrosze` | `cost-totals.spec.ts:168-224` (11+ przypadków), API `cost-totals.e2e-spec.ts:40` | — |
| BE `COUNTED_STATUSES` | `cost-totals.spec.ts:159`; API `cost-totals.e2e-spec.ts:40-167`, `subscription-actions.e2e-spec.ts:140`, `budget.e2e-spec.ts:308` | API: `resume` a sumy |
| BE `duplicateWarning`/`thresholdOf` | `duplicate-warning.spec.ts`, `cost-totals.spec.ts:350,405`; API `budget.e2e-spec.ts:148,199,249` | — |
| BE `create`/`update` | API `subscriptions.e2e-spec.ts:42-139,234-358`, `account-isolation.e2e-spec.ts:148,234`, wyścig FK `categories.e2e-spec.ts:333-490` | `affected === 0` po udanym odczycie (TG-5) |
| BE `cancel`/`resume`/`transition` | API `subscription-actions.e2e-spec.ts:44-176` (sukcesy, 409 dla 5 par, 404/400, obce konto) | `findOne === null` po UPDATE (TG-5) |
| BE `BudgetService.update/write` | API `budget.e2e-spec.ts` (400 bez zapisu, częściowe zapisy, null usuwa limit), `update-budget.dto.spec.ts` | `rethrow` innego błędu niż FK (trywialne) |
| FE `CostTotalsStore` | `cost-totals.store.spec.ts:55-106` (cichy refresh, błąd przy sumach + `ErrorReporter`, anulowanie, `clear`) | — |
| FE strona `/subscriptions` | `subscriptions.spec.ts:176,321,348,386,433,470,510,535` | dodanie (TG-2), `onMissing`, resume 404 (TG-3) |
| FE strona `/budget` | `budget.spec.ts:307,389,596,688,721,789,821,837,935` | — |
| FE `/dashboard` | `dashboard.spec.ts` (13 testów na gotowych sumach) | stan błędu, retry (TG-4) |
| Browser e2e | `budget-thresholds.e2e-spec.ts:38`, `budget-forecast.e2e-spec.ts` | odświeżenie sum w powłoce (TG-1) |

### Zasięg zmian (wymiar 3)

**Graf statyczny** (importujący spoza testów): BE `subscriptions.module.ts` 2 (`app.module`, `admin.module`);
BE `subscriptions.service.ts` 4; BE `cost-totals.ts` 3; BE `budget-alert.ts` 7 (w tym encja `budget-settings`
i `update-budget.dto`); FE `subscriptions.service.ts` 8; FE `cost-totals.store.ts` 8 (w tym interceptor auth i
app-shell). FE `subscription.types.ts`: 39 importujących ze specami (raport: 46; grep `subscription.types'` w `FE/`,
2026-12-02), 40 razem z `budget.types.ts`. Zgodne z `context/map/evidence/3-structure.md`.

**Współzmiana** (378 commitów bez merge'y, bez `context/` i `*.md`):

| Plik (commity) | Najczęstsi partnerzy |
|---|---|
| BE `subscriptions.service.ts` (13) | `account-isolation.e2e` 7, `subscriptions.controller` 7, helper e2e 6, `routes.e2e` 6, BE `subscription.types` 5, `categories.service` 5 |
| BE `subscription.types.ts` (9) | `cost-totals.ts` 5, `cost-totals.spec` 5, `cost-totals.e2e` 5, `account-isolation.e2e` 5, `budget.service` 4, `update-budget.dto` 4 |
| BE `cost-totals.ts` (5) | `subscription.types` 5, `cost-totals.e2e` 5, `budget.service` 4, `budget-settings.entity` 3 |
| FE `subscription.types.ts` (8) | `subscription-labels` 6, `subscriptions.spec` 5, `subscriptions.service` 4 |

Między aplikacjami współzmiana po commitach jest bliska zeru, bo fazy planów commitują BE i FE osobno; po
change-id z tematu commita: `subscription.types` BE i FE 7 z 7, BE `budget-alert.ts` z FE `subscription-labels`
i FE `budget-alert.ts` 2 z 2, `update-budget.dto` z FE `budget.types` 3, `alert-summary.ts` z FE
`subscription-labels` 0.

**Migracje, które szły z tym przepływem**: `SubscriptionsSchema`, `SeedDefaultCategories`, `CategoryNameKey`,
`LifecycleJobIndexes`, `TrialReminderSentFor`, `CategorySetting`, `BudgetSettings`,
`BackfillOwnCategorySettings`, `BudgetLimits`, `BudgetAlertThresholds`, `AlertSummaryEmails`
(`BE/database/migrations/`).

## Code References

- `BE/subscriptions/services/subscriptions.service.ts:90-106` — `toSubscriptionResponse` (bez sum)
- `BE/subscriptions/services/subscriptions.service.ts:173-193` — `totals()`, 3 wywołujących
- `BE/subscriptions/services/subscriptions.service.ts:302-337` — warunkowy `transition()`
- `BE/subscriptions/cost-totals.ts:24,32,91` — `COUNTED_STATUSES`, `monthlyGrosze`, `costTotals`
- `BE/subscriptions/budget-alert.ts:5-20,39-66` — enum, domyślne progi, reguła
- `BE/subscriptions/alert-summary.ts:100-114` — ręczna kopia etykiet w mailu
- `BE/subscriptions/services/budget.service.ts:66-100,126-183` — ustawienia z dwóch tabel, zapis w transakcji
- `FE/subscriptions/cost-totals.store.ts:16-56` — store sum
- `FE/pages/subscriptions/subscriptions.ts:414-540` — 5 wywołań `refresh()`
- `FE/subscriptions/subscription-labels.ts:175-224` — etykiety FE
- `FE/subscriptions/subscription-amounts.ts:7` — kopia algorytmu kwoty miesięcznej

## Evidence / Inference / Unknowns

**Evidence** (otwarte pliki, grep): wszystkie liczby wywołań w Summary i TD-4 (grep `totals\.(refresh|load|clear)`
na `FE/`, 14 trafień poza specami); `COUNTED_STATUSES` zdefiniowane tylko w `BE/subscriptions/cost-totals.ts:24`
i używane w `budget-forecast.ts` i `subscriptions.service.ts`; komentarze o ręcznej kopii w
`alert-summary.ts:101` i `cost-totals.ts:31`; 3 wywołujących `totals()`.

**Inference**: TD-5 (nieaktualne sumy w innej karcie) wynika z braku mechanizmu, nie z obserwacji; ryzyko
rozjazdu zaokrągleń w TD-3 jest potencjalne — dziś obie kopie mają ten sam algorytm. `countBudgetAlerts` i
`alarmUsageHundredths` (FE) są najpewniej pokryte pośrednio przez spec etykiet.

**Unknowns**: procent pokrycia linii/gałęzi (nie uruchamiano `test:cov`); czy `/budget` czyta sumy ze store'a do
wyświetlania; zachowanie komponentu sum po `refresh` na telefonie; brak kontroli kontraktu w CI — czy testy
Playwright obejmują każdy stan alertu (widać 2 specy budżetowe).

## Weryfikacja twierdzeń strukturalnych

Krok 3 M4L3 (prompt `.claude/prompts/m4l3-2-ast-grep-verification.md`), 2026-12-02, ast-grep 0.51.3 przez
`npx -p @ast-grep/cli@0.51.3 ast-grep`, na commicie 0c894fc. Pliki `*.spec.ts` odfiltrowane. Każde zero sprawdzone
grepem.

| Twierdzenie | Werdykt | Dowód | Metoda |
|---|---|---|---|
| 8 wywołań `refresh()` sum na 2 stronach | **potwierdzone** | `subscriptions.ts:414,428,437,467,540`, `budget.ts:487,518,557` | `$S.totals.refresh()` |
| 7 z 8 `refresh()` następuje po zapisie | **doprecyzowane** | `subscriptions.ts:414` to `retry()` po błędzie odczytu (`:410-415`), pozostałe 7 po zapisie | odczyt kontekstu trafienia |
| 2 wywołania `load()` | **potwierdzone** | `app-shell.ts:53`, `dashboard.ts:71` | `$S.totals.load()` |
| 4 wywołania `clear()` w 4 plikach spoza domeny | **potwierdzone** | `app-shell.ts:61`, `account.ts:133`, `delete-account-dialog.ts:125` (`$S.totals.clear()`), `session-expired.interceptor.ts:25` (`totals.clear()` bez `this`) | dwa wzorce |
| `CostTotalsStore` wstrzykiwany w 8 plikach, w tym auth i layout | **potwierdzone** | `session-expired.interceptor.ts:17`, `app-shell.ts:33`, `cost-totals.ts:41`, `dashboard.ts:34`, `subscriptions.ts:120`, `delete-account-dialog.ts:83`, `budget.ts:299`, `account.ts:44` | `inject(CostTotalsStore)` |
| `SubscriptionsService.totals()` ma 3 wywołujących | **potwierdzone** | `subscriptions.controller.ts:47`, `admin-users.service.ts:154`, `alert-summary.service.ts:163` | `$S.totals($$$A)` |
| `COUNTED_STATUSES` zdefiniowane w 1 miejscu, używane w 2 plikach | **potwierdzone** | def. `cost-totals.ts:24`; użycia `subscriptions.service.ts:180,212`, `budget-forecast.ts:72` | `COUNTED_STATUSES` |
| Jeden DTO dla POST i PUT | **potwierdzone** | `subscriptions.controller.ts:65,75` | pierwszy wzorzec `@Body() $B: CreateSubscriptionDto` dał 0 (parametr z dekoratorem); grep: 2; wzorzec klasy z `--selector required_parameter`: 2 |
| Tylko zapis budżetu w transakcji, zapisy subskrypcji bez | **doprecyzowane** | `transaction(` w `subscriptions.service.ts`: 0; w module: `budget.service.ts:154` oraz `categories.service.ts:89,157` (tworzenie i usuwanie kategorii, poza tym przepływem) | `$X.transaction($$$A)` + grep -c |
| Etykiety alertów w kopiach BE i FE | **doprecyzowane** | 2 definicje w kodzie: `alert-summary.ts:103` (BE, bez eksportu), `subscription-labels.ts:215` (FE) | pierwszy wzorzec `const … = $V` dał 0 (pominął typowaną deklarację); grep: 2; wzorzec `const BUDGET_ALERT_LABELS: $T = $V`: BE 1 |
| Reguła kwoty miesięcznej w 2 kopiach | **potwierdzone** | `cost-totals.ts:33`, `subscription-amounts.ts:12` | `Math.round($X / 12)` |
| 39 plików FE importuje `subscription.types` (raport: 46) | **potwierdzone po korekcie** | 39 plików | `import $$$I from '$P'` z filtrem ścieżki |

## Architecture Insights

- Reguły budżetu są czystymi funkcjami liczonymi przy odczycie (`budget-alert.ts:3-4`) — dzięki temu nowy stan
  alertu nie wymaga migracji, a test jednostkowy z wyrocznią ręczną pokrywa granice.
- Granica BE/FE nie ma kontraktu typów ani generowania; zgodność pilnują testy e2e i dyscyplina autora.
- `CostTotalsStore` jest globalnym stanem domeny, a moduły przekrojowe (auth, layout, account) znają go po to,
  żeby go wyczyścić — brak zdarzenia „sesja zakończona”.

## Historical Context (from prior changes)

- `context/archive/*budget-limits-and-alerts*` — wprowadzenie limitów i `budgetAlert` liczonych przy odczycie.
- `context/archive/2026-12-01-budget-forecast-before-add/` — prognoza na tych samych funkcjach składowych;
  przy okazji jeden zestaw kolorów alertów w całej aplikacji.
- `context/archive/2026-12-01-configurable-budget-alert-thresholds/` — stan `alarm` i progi konta; zmienił naraz
  BE `budget-alert.ts`, FE `subscription-labels.ts` i FE `budget-alert.ts` (współzmiana 2 z 2).
- `context/archive/*periodic-alert-summary-email*` — trzeci konsument `totals()` i trzecia kopia etykiet.

## Related Research

- `context/map/repo-map.md` (strefa ryzyka nr 2) i `context/map/evidence/`.
- `context/domain/domain-distillation.md`, `context/domain/02-invariant-aggregate-refactor.md` (niezmiennik
  stanu cyklu życia), `context/domain/03-anti-corruption-layer.md` (TypeORM).

## Open Questions

- Czy kontrakt typów BE/FE ma być wspólny (pakiet, generowanie), czy pilnowany testem kontraktowym? — decyzja
  właściciela, wejście do `refactor-opportunities` (M4L4).
- Czy sumy mają się odświeżać przy powrocie do karty (focus) — decyzja produktowa, poza tym badaniem.
