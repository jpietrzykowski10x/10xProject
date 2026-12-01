---
artifact: domain-distillation
created: 2026-12-01
repo_root: C:\Repositories\10xDevs\10xProject
code_scope: . (backend-subtracker/, frontend-subtracker/)
head: 1e5c6ef
dirty: context/map/, context/domain/ (nowe, niezacommitowane; bez kodu)
path_alias: be/ = backend-subtracker/src/, fe/ = frontend-subtracker/src/app/
documents: 2 requirements, 32 narrative (14 briefów przeczytanych w całości), 3 reference, 6 engineering
previous: none
evidence: context/domain/evidence/
glossary: context/domain/glossary.md
---

# Destylacja domeny: SubTracker

## Summary

SubTracker pomaga osobie prywatnej odzyskać kontrolę nad płatnościami cyklicznymi: rejestr subskrypcji z cyklem życia
(trial → active → cancelled_pending → cancelled), sumy kosztów sprowadzone do wspólnego mianownika, limity budżetu
z alertami i prognozą przed zapisem oraz ostrzeżenie o nakładających się subskrypcjach w kategorii. Core to dwie
poddomeny: **subskrypcje i ich cykl życia** oraz **koszty i budżet**. Kod nazywa prawie każde pojęcie Core
i Supporting: z 31 terminów w tabeli brakuje w kodzie tylko 4, wszystkie z zaplanowanych, niezbudowanych wymagań
(mail okresowy, logowanie hasłem, konto nieaktywne, zaufane urządzenie). Najsilniejszy rozjazd modelu z kodem to
słowo „aktywne”, które znaczy cztery różne rzeczy (status, „wliczane” statusy, konto niezablokowane, rola), oraz
fakt, że baza nie pilnuje żadnej reguły domeny poza unikalnością i kluczami obcymi — wszystko trzyma aplikacja.
Na **#1** wychodzi polityka usuwania danych: PRD obiecuje usunięcie w 30 dni, a kopie bazy trzymają dane 180 dni —
decyzja właściciela, której PRD nie odnotowuje.

Rozjazdy według strony naprawy: kod 1, dokumentacja 3, decyzja 1. Otwartych pytań: 6.

## Changes since the previous run

Pierwsze uruchomienie — brak poprzedniego raportu.

## Ubiquitous language

| id | term | kind | definition (quoted) | source | in code (path:line) or **missing in code** | other names in code |
|---|---|---|---|---|---|---|
| T-01 | subskrypcja | entity | „nazwa, kategoria, kwota w PLN, cykl rozliczeniowy miesięczny/roczny, forma płatności (…), status, data końca okresu próbnego (…) i data następnego rozliczenia” | `prd:74` | `be/subscriptions/entities/subscription.entity.ts:26` (tabela `subscription`) | `Subscription`, `SubscriptionResponse` |
| T-02 | status subskrypcji | state | „stany trial → active → cancelled_pending → cancelled” | `prd:104` | `be/subscriptions/subscription.types.ts:5-10` (`SubscriptionStatus`) | UI „Trial”, „Aktywna”, „W trakcie anulowania”, „Anulowana” |
| T-03 | trial (okres próbny) | state | „trial → active po dacie końca okresu próbnego” | `prd:104` | `subscription.types.ts:6` (`TRIAL`); `subscription.entity.ts:73` (`trial_end_date`) | UI „Trial”, „koniec triala”, „Koniec okresu próbnego”, „Okres próbny” |
| T-04 | anulowanie | operation | „anulowanie (FR-013) dla realnej rezygnacji z usługi z zachowaniem historii” | `A/2026-11-15-subscription-lifecycle:22` | `be/subscriptions/services/subscriptions.service.ts:286` (`cancel`) | `CANCELLABLE_STATUSES`, stała `CANCELLED_STATUS` = `CANCELLED_PENDING` |
| T-05 | przywrócenie | operation | „Akcja „Przywróć”, `POST …/resume`, bez dialogu” | `A/2026-11-15-subscription-lifecycle:23` | `subscriptions.service.ts:294` (`resume`) | `RESUMABLE_STATUSES`, `RESUMED_STATUS` |
| T-06 | usunięcie subskrypcji | operation | „twarde usunięcie — odrębne od anulowania” | `prd:78` | `subscriptions.service.ts:277` (`remove`) | — |
| T-07 | edycja (ręczna korekta) | operation | „pełną ręczną korektą (FR-005): dowolny status i daty” | `bp:190` | `subscriptions.service.ts:251` (`update`) | `PUT /subscriptions/:id` |
| T-08 | cykl rozliczeniowy | value | „cykl rozliczeniowy miesięczny/roczny” | `prd:74` | `subscription.types.ts:12-15` (`BillingCycle`) | „Miesiąc”/„Rok” |
| T-09 | data następnego rozliczenia | value | „Następne rozliczenie zawsze wymagane” | `A/2026-11-11-first-subscription-in-list:25` | `subscription.entity.ts:82` (`next_billing_date`) | „rozliczenie” |
| T-10 | przesunięcie daty rozliczenia | operation | „zwraca datę po najmniejszej liczbie całych cykli (≥ 1 …), przy której wynik ≥ dziś” | `bp:195` | `be/subscriptions/subscription-lifecycle.ts:38` (`rolledBillingDate`) | `rollBillingDates` |
| T-11 | forma płatności | value | „z zamkniętej listy: karta kredytowa, karta debetowa, BLIK, przelew/zlecenie stałe, portfel elektroniczny, inne” | `prd:74-75` | `subscription.types.ts:18-25` (`PaymentMethod`) | „metoda płatności” (komentarze) |
| T-12 | kwota | value | „Kwota jest kwotą za cykl (`monthly` / `yearly`)” | `bp:148` | `subscription.entity.ts:61-62` (`amount`); `AMOUNT_MAX` `subscription.types.ts:49` | grosze `be/shared/money/grosze.ts:6` |
| T-13 | „aktywne” subskrypcje (wliczane) | policy | „„aktywne” subskrypcje to `COUNTED_STATUSES` (`trial`, `active`, `cancelled_pending`)” | `bp:159` | `be/subscriptions/cost-totals.ts:24` (`COUNTED_STATUSES`) | „liczba aktywnych subskrypcji” (UI) |
| T-14 | suma miesięczna / roczna (wspólny mianownik) | measure | „miesięcznie = suma kwot miesięcznych zaokrąglonych per subskrypcja (…), nigdy suma roczna podzielona przez 12” | `bp:160` | `cost-totals.ts:32,37` (`monthlyGrosze`, `yearlyGrosze`) | `CostTotals*`, `totals`, „Dashboard” |
| T-15 | limit całościowy | value | „miesięczny limit budżetowy całościowy” | `prd:95` | `be/subscriptions/entities/budget-settings.entity.ts:43-50` (`monthly_limit`) | „Miesięczny limit całościowy”, „Kwotowy limit miesięczny”, `overall` |
| T-16 | limit kategorii | value | j.w.; „`NULL` = brak limitu” | `bp:168` | `be/subscriptions/entities/category-setting.entity.ts:48-55` (`monthly_limit`) | „Limit miesięczny” |
| T-17 | alert budżetowy | state | „System oblicza sumę aktywnych subskrypcji vs limit i wyświetla alert przy przekroczeniu progów” | `prd:97` | `be/subscriptions/budget-alert.ts:5-12` (`BudgetAlert`) | fe `AlertLevel` (poziom ikony) |
| T-18 | progi alertu (ostrzeżenie, alarm) | value | „Od S-20 z progami konta W (ostrzeżenie) i A (alarm) (…) domyślnie 80 i 100” | `bp:169` | `budget-settings.entity.ts:55,64` (`budget_warning_percent`, `budget_alarm_percent`) | „Próg ostrzeżenia (%)”, „Próg alarmowy (%)” |
| T-19 | prognoza | operation | „System pokazuje prognozę („jeśli dodasz tę subskrypcję, przekroczysz budżet o X zł”) przed dodaniem nowej subskrypcji.” | `prd:99` | `be/subscriptions/budget-forecast.ts:67` (`budgetForecast`) | `forecastNote`, „Po zapisie …” |
| T-20 | kategoria (predefiniowana / własna) | entity | „Użytkownik może wybrać kategorię subskrypcji z predefiniowanej listy lub dodać własną.” | `prd:85` | `be/subscriptions/entities/category.entity.ts:28` (tabela `category`, `user_id` NULL = domyślna) | `isDefault`, „usable category” |
| T-21 | próg duplikatów | value | „konfigurowalny próg liczby aktywnych subskrypcji w danej kategorii (domyślnie: 3 …)” | `prd:91` | `be/subscriptions/duplicate-warning.ts:4` (`DEFAULT_DUPLICATE_THRESHOLD = 3`); `category-setting.entity.ts:44` | „próg ilościowy”, „Próg aktywnych subskrypcji”, „Próg” |
| T-22 | ostrzeżenie o duplikatach | state | „liczba aktywnych (`COUNTED_STATUSES`) > próg → `exceeded` (czerwony); liczba = próg i ≥ 1 → `reached`” | `bp:167` | `duplicate-warning.ts:23-27` (`DuplicateWarning`) | „Osiągnięto próg”, „Przekroczono próg” |
| T-23 | przypomnienie o końcu triala | event | „System wysyła przypomnienie e-mail 7 dni przed końcem okresu próbnego.” | `prd:106` | `be/subscriptions/trial-reminder.ts:16` (`TRIAL_REMINDER_DAYS_BEFORE = 7`); `subscription.entity.ts:79` (`trial_reminder_sent_for`) | `TRIAL_REMINDER` (typ maila) |
| T-24 | konto (użytkownik) | entity | brak definicji wprost; „Izolacja kont — brak przecieku danych między kontami użytkowników.” | `prd:45` | `be/users/entities/user.entity.ts:13` (tabela `user`) | `User`, `Account*`, `owner` (SQL), UI „konto” |
| T-25 | blokada konta | state | „Zablokowane konto nie może się zalogować, a jego sesje i linki logowania przestają działać.” | `prd:149` | `user.entity.ts:22` (`is_active = false`); `be/auth/services/account-access.service.ts:71` (`block`) | `account_blocked`, „Zablokowane” |
| T-26 | administrator / superadministrator (ranga) | role | „nikt nie zarządza sobą, a aktor musi mieć rangę wyższą niż konto” | `bp:34` | `be/admin/admin-rank.ts:3,24` (`AdminRank`, `canManage`); `be/shared/types/role-code.ts:1-7` | „Administrator”, „Superadministrator” |
| T-27 | usunięcie konta | operation | „Dane osobowe/finansowe użytkownika są usuwane lub anonimizowane w ciągu 30 dni od żądania usunięcia konta.” | `prd:131` | `be/auth/services/account-deletion.service.ts:26` (`delete`) | `delete-account`, `ANONYMIZED_RECIPIENT` |
| T-28 | okresowy e-mail podsumowujący | event | „System wysyła okresowy e-mail podsumowujący, jeśli którekolwiek alerty są aktywne” | `prd:110` | **missing in code** (zaplanowane S-21) | — |
| T-29 | logowanie hasłem | operation | „Użytkownik może zalogować się przy użyciu e-maila i hasła” | `prd:69` | **missing in code** (zaplanowane S-22/S-23) | — |
| T-30 | konto nieaktywne (12 miesięcy) | state | „Konta nieaktywne (brak logowania) przez 12 miesięcy są zgłaszane użytkownikowi” | `prd:132` | **missing in code** (plan M-4) | — |
| T-31 | zaufane urządzenie / „to nie ja” | policy | „link „to nie ja” w tym mailu blokuje konto” | `prd:71` | **missing in code** (plan M-4) | — |

Brak w kodzie T-28–T-31 potwierdzony wyszukiwaniem `password|hasł|periodic|okresow|inactive|last_login`
w `backend-subtracker/src` i `frontend-subtracker/src` (bez testów): jedyne trafienia to hasło SMTP
(`be/mail/mail.transport.ts:20`) i metoda harmonogramu watchdoga — nie pojęcia domeny.

Ewidencja: dokumenty ok. 75 terminów (`1-docs-language.md`), w tabeli 31 (wszystkie Core i Supporting).
Generic i peryferyjne jako liczby: logowanie linkiem i sesja (6 terminów), operator i niezawodność (5).
Missing in code według rodzaju: zdarzenia 1 (T-28), operacje 1 (T-29), stany 1 (T-30), polityki 1 (T-31) —
wszystkie to wymagania zaplanowane, nie pominięte.

**Code-only** (pojęcia kodu bez terminu w dokumentach):
- `AlertLevel` — poziom ikony (`none|reached|exceeded`) we froncie, mapujący stany alertu na kolor (`fe/subscriptions/budget-alert.ts:9-19`) — *searched in docs* (brak).
- data referencyjna („koniec triala dla triala, inaczej następne rozliczenie”) liczona w dwóch miejscach (`fe/subscriptions/subscription-labels.ts:88`, `be/subscriptions/subscription-order.ts:34`) — *searched in docs*: dokumenty mówią tylko „w grupie po najbliższej dacie” (`A/2026-11-11-first-subscription-in-list:27`).
- kod odmowy (`wrong_status`, `category_in_use`, `unusable_category`, `admin_*`) — dokumenty mają pojęcie ogólne (`prd:118`), nie listę.
- `name_key` — klucz nazwy kategorii składany do małych liter (`be/shared/text/name-key.ts:5-6`) — *not in the docs sample* (bp opisuje regułę, nie nazwę).

## Multiple meanings and context boundaries

| id | word | meaning A (context, source) | meaning B (context, source) | suggested names |
|---|---|---|---|---|
| B-01 | „aktywna / aktywne / active” | status subskrypcji `active` (Subskrypcje, `subscription.types.ts:7`) | „wliczane” statusy trial+active+cancelled_pending (Koszty i budżet, `cost-totals.ts:24`, `bp:159`); dalej: konto niezablokowane `user.is_active` (Konto, `user.entity.ts:22`), rola aktywna `role.is_active` (`role.entity.ts:16`), „aktywny alert” (mail okresowy, `roadmap:78`) | status „aktywna”; „wliczana subskrypcja”; „konto niezablokowane” |
| B-02 | „próg” | próg duplikatów — liczba subskrypcji w kategorii (Kategorie, `prd:91`) | próg ostrzeżenia / alarmowy — procent limitu (Budżet, `bp:169`) | „próg ilościowy”; „próg ostrzeżenia”, „próg alarmowy” |
| B-03 | „alert” / „alarm” | alert użytkownika o budżecie i duplikatach (Budżet, `prd:97`) | alarm operatora — mail o awarii (Operator, `prd:114`); do tego stan `alarm` alertu budżetowego (`budget-alert.ts:9`) | „alert”; „alarm operatora”; stan „próg alarmowy przekroczony” |
| B-04 | `reached` / `exceeded` | stan domeny: ostrzeżenie o duplikatach (liczba) i alert budżetowy (grosze) (`duplicate-warning.ts:25-26`, `budget-alert.ts:10-11`) | poziom ikony/koloru we froncie, gdzie `near→reached`, `alarm→exceeded` (`fe/subscriptions/budget-alert.ts:13-19`) | stan domeny vs „poziom ostrzeżenia (kolor)” |
| B-05 | `status` | cykl życia subskrypcji (`subscription.entity.ts:70`) | wynik maila `SENT/FAILED` (`be/mail/mail.types.ts:14`), filtr admina `active/blocked` (`be/admin/admin-user.types.ts:15`) | `status`; `mailStatus`; `accountFilter` |
| B-06 | „anulowanie” / `CANCELLED_STATUS` | akcja i stan przejściowy „W trakcie anulowania” = `cancelled_pending` (`subscription-lifecycle.ts:13`) | stan końcowy „Anulowana” = `cancelled` (`subscription.types.ts:9`) | „anulowanie (w trakcie)” vs „anulowana” |
| B-07 | `AdminAction` | 9 kodów audytu w backendzie (`be/admin/admin-audit.types.ts:5-20`) | 3 akcje dialogu we froncie (`fe/admin/admin-action-dialog/admin-action-dialog.ts:18`) | „wpis audytu” vs „akcja administratora” |

## Subdomains

| subdomain | class | concepts | why (goal quote, or description and usage) |
|---|---|---|---|
| Subskrypcje i cykl życia | Core | T-01–T-12, T-23 | „nie zauważają końca okresów próbnych, płacą za nakładające się usługi” (`prd:22`); Primary: „pierwszej subskrypcji widocznej na liście (…) w mniej niż 3 minuty” (`prd:35`) |
| Koszty i budżet | Core | T-13–T-19 | „nie wiedzą, ile realnie wydają miesięcznie” (`prd:22`); Primary: „Sumy miesięczne i roczne (…) zgodne z ręcznym wyliczeniem dla 100%” (`prd:36`); Secondary: „limity maksymalne na kategorię oraz limit całościowy” (`prd:40`) |
| Kategorie i duplikaty | Supporting | T-20–T-22 | Secondary: „Wykrywanie duplikatów/nakładających się subskrypcji w tej samej kategorii” (`prd:39`) — potrzebne i specyficzne, ale nie sedno |
| Konto, prywatność i administracja | Supporting | T-24–T-27 | Guardrails: „Prywatność danych finansowych”, „Izolacja kont” (`prd:44-45`); rangi i audyt są specyficzne dla tego produktu |
| Logowanie linkiem i sesja | Generic | magic link, sesja, rejestracja ze zgodami | rozwiązywane wszędzie tak samo (biblioteka lub dostawca by wystarczył) |
| Poczta i niezawodność operatora | Generic | mail, wynik wysyłki, alarm, przebieg zadania | Secondary v2: „operator dowiaduje się z alarmu” (`prd:41`) — ważne, ale niespecyficzne dla domeny subskrypcji |

## Invariants and policies

### Subskrypcja (agregat)

| id | candidate | invariant (quoted) | source | status | guarded at | gap |
|---|---|---|---|---|---|---|
| R-01 | Subskrypcja | „koniec trialu tylko i zawsze przy Trial; rozliczenie ≥ koniec trialu” | `A/2026-11-11-first-subscription-in-list:25` | enforced | DTO `be/subscriptions/dtos/create-subscription.dto.ts:21-55` (POST i PUT); UI powiela | brak strażnika w bazie (`trial_end_date` nullable bez CHECK) |
| R-02 | Subskrypcja | „Subskrypcja przechodzi przez stany trial → active → cancelled_pending → cancelled z logiką przejść” | `prd:104` | enforced | akcje: warunkowy UPDATE `subscriptions.service.ts:302-316`; job `be/subscriptions/services/subscription-lifecycle.service.ts:43-65` | `PUT` celowo dowolny (`bp:190`); w bazie `status` to varchar bez CHECK |
| R-03 | Subskrypcja | „Daty rozliczeń aktywnych subskrypcji nigdy nie zostają w przeszłości dłużej niż do najbliższego przebiegu joba.” | `A/2026-11-15-subscription-lifecycle:68` | enforced | job `subscription-lifecycle.service.ts:79-131` | 3 osobne UPDATE bez wspólnej transakcji (idempotentne, run `partial` naprawia następny) |
| R-04 | Subskrypcja | kwota „0–99 999,99 zł, 2 miejsca”; zamknięte listy statusu, cyklu, formy płatności | `A/2026-11-11-first-subscription-in-list:26`, `prd:74-75` | enforced | DTO `be/shared/validation/amount.ts:6-11`, `create-subscription.dto.ts:68-75` | baza przyjmie więcej (numeric(10,2), varchar) |
| R-05 | Przypomnienie o trialu | „dokładnie raz na datę końca triala” | `A/2026-11-16-trial-end-reminder:7` | declared | znacznik `trial_reminder_sent_for` i warunkowy UPDATE `be/subscriptions/services/trial-reminder.service.ts:76-80` | awaria między rezerwacją a wysyłką gubi przypomnienie („a crash between the claim and the send loses only that user's reminders”, `trial-reminder.service.ts:79-80`) — najwyżej raz, nie dokładnie raz |

### Budżet konta (agregat)

| id | candidate | invariant (quoted) | source | status | guarded at | gap |
|---|---|---|---|---|---|---|
| R-06 | Budżet konta | progi alertu „0–100%, do 2 miejsc po przecinku, ostrzeżenie < alarm” | `A/2026-12-01-configurable-budget-alert-thresholds:23` | enforced | DTO `be/subscriptions/dtos/update-budget.dto.ts:50-75,94-102`; UI `fe/pages/budget/budget.ts:129-138` | brak CHECK w bazie (`budget_settings`) |
| R-07 | Budżet konta | „Limit jest miesięczny i porównywany z tą samą sumą `monthly` (…), więc alert nie rozjedzie się z kwotą.” | `bp:168` | enforced | `cost-totals.ts:66-77` (`alertOf`), ta sama funkcja w prognozie (`budget-forecast.ts:67`) | — |
| R-08 | Budżet konta | prognoza i alert po zapisie „powiedzą to samo” | `A/2026-12-01-budget-forecast-before-add:67` | enforced | wspólne `alertOf`/`COUNTED_STATUSES` (`cost-totals.ts:24,66`) | — |
| R-09 | Budżet konta | „Suma limitów kategorii może przekraczać limit całościowy: API tego nie blokuje” | `bp:168` | enforced | tylko podpowiedź UI `fe/pages/budget/budget.ts:212-215` (zgodnie z regułą) | — |
| R-10 | Budżet konta | `PUT /budget` „jest atomowy (…) Jedna nieznana lub cudza kategoria daje 400 dla całej prośby, bez zapisu” | `bp:170` | enforced | `be/subscriptions/services/budget.service.ts:121-183` (transakcja + `firstUnusable`) | — |

### Kategoria (agregat)

| id | candidate | invariant (quoted) | source | status | guarded at | gap |
|---|---|---|---|---|---|---|
| R-11 | Kategoria | „Usunąć można tylko kategorię bez subskrypcji; próba usunięcia niepustej kończy się czytelnym komunikatem” | `prd:86` | enforced | FK NO ACTION + sprawdzenie pod blokadą `be/subscriptions/services/categories.service.ts:157-176` | UI pokazuje „Usuń” dla każdej własnej kategorii, a komentarz backendu twierdzi inaczej — D-04 |
| R-12 | Kategoria | unikalność nazwy „bez wielkości liter”, w obrębie „domyślne + własne użytkownika” | `bp:154` | enforced | indeks `category.entity.ts:19-25` + `categories.service.ts:180-196` | kolizja własnej z domyślną pilnowana tylko w serwisie (indeks jej nie obejmuje) |
| R-13 | Kategoria | „cudza kategoria daje ten sam 400 co nieistniejąca” | `bp:151` | enforced | `categories.service.ts:219-227` (`findUsable`) | FK sprawdza istnienie, nie właściciela — strażnik tylko w aplikacji |

### Konto i dostęp (agregat i polityki)

| id | candidate | invariant (quoted) | source | status | guarded at | gap |
|---|---|---|---|---|---|---|
| R-14 | Prywatność i izolacja kont (polityka) | „User — widzi wyłącznie własne dane” | `prd:145` | enforced | zapytania zawężone do konta `subscriptions.service.ts:108`; globalny strażnik sesji `be/auth/guards/session-auth.guard.ts:13-44` | brak RLS w bazie (izolacja tylko w aplikacji) |
| R-15 | Konto | „Zablokowane konto nie może się zalogować, a jego sesje i linki logowania przestają działać.” | `prd:149` | enforced | `be/auth/services/auth.service.ts:100-106,133-145,182-187`; `account-access.service.ts:78-86`; `be/auth/services/session.service.ts:48-50` | — |
| R-16 | Konto | „Nikt nie zarządza własnym kontem.”; „superadminem nie zarządza nikt” | `prd:146-147` | enforced | `admin-rank.ts:22-29`, `be/admin/services/admin-users.service.ts:199-213` | — |
| R-17 | Konto | „`SUPER_ADMIN` ma co najwyżej jedno konto” | `bp:33` | enforced | indeks częściowy `be/users/entities/user-role.entity.ts:15-22` | usunięcie konta superadmina zostawia zero superadminów — Q-02 |
| R-18 | Mail o blokadzie (polityka) | „mail o blokadzie (najwyżej raz na godzinę …)” | `prd:149` | declared | bramka w pamięci procesu `auth.service.ts:345-381` | „One API process (MyDevil) makes this enough” (`auth.service.ts:349`) — przy kilku procesach nie działa |
| R-19 | Usunięcie danych (polityka) | „Dane osobowe/finansowe użytkownika są usuwane lub anonimizowane w ciągu 30 dni od żądania usunięcia konta.” | `prd:131` | contradicted | usunięcie natychmiastowe (`account-deletion.service.ts:26-59`), ale kopie bazy trzymają dane 180 dni (`A/2026-11-20-account-deletion:66`) | D-01 |
| R-20 | Audyt administratora (polityka) | „każda taka akcja i każde otwarcie danych konta trafia do audytu” | `prd:146` | enforced | otwarcie przed odczytem `be/admin/services/admin-audit.service.ts:43-54`; akcje w transakcji | wiersze `SEARCH` i `DENIED` best-effort (`admin-audit.service.ts:26-41`) — zgodnie z `bp:173-174` |

**Code-only rules** (reguły pilnowane w kodzie, bez zapisu w dokumentach):
- nowa własna kategoria dostaje kopię bieżącego domyślnego progu duplikatów (`categories.service.ts:85-104`);
- zgody przy rejestracji nadpisuje ostatni formularz aż do potwierdzenia adresu (`auth.service.ts:107-117`);
- retencja `job_run` 90 dni liczona tylko przy starcie przebiegu (`be/jobs/job-run.service.ts:265-297`);
- adres odrzucony jako nieistniejący zatrzymuje rezerwację przypomnienia na stałe (`trial-reminder.service.ts:199-204`).

## Model vs code drift

| id | the documents say (newest) | the code does | evidence (path:line) | consequence | fix: code / docs / decision |
|---|---|---|---|---|---|
| D-01 | „usuwane lub anonimizowane w ciągu 30 dni od żądania usunięcia konta” (`prd:131`) | dane usuniętego konta zostają w kopiach bazy do 180 dni | `A/2026-11-20-account-deletion:66` („decyzja właściciela”) | obietnica prywatności w PRD jest nieprawdziwa dla kopii; przywrócenie kopii przywraca usunięte konta | docs — późniejsza decyzja w `A/2026-11-20-account-deletion:66` |
| D-02 | FR-009: flaga „po przekroczeniu” progu (`prd:91`) | dwa stany: `reached` (= próg) i `exceeded` (> próg) | `be/subscriptions/duplicate-warning.ts:23-43`; decyzja `A/2026-11-17-category-duplicate-warning:23,74` | czytelnik PRD nie wie o pomarańczowym „osiągnięto” | docs — decyzja w `A/2026-11-17-category-duplicate-warning:74` („PRD zostaje bez zmian”) |
| D-03 | „Wynikiem jest zmiana statusu poszczególnych kategorii subskrypcji” (`prd:138`) | stan kategorii nie jest zapisywany, liczony przy odczycie | `be/subscriptions/budget-alert.ts:3-4`; decyzja `bp:167` („Liczone przy odczycie”) | PRD sugeruje stan trwały, którego nie ma (np. dla przyszłego maila S-21) | docs — decyzja w `bp:167` |
| D-04 | „próba usunięcia niepustej kończy się czytelnym komunikatem” (`prd:86`, `prd:161`) — próba jest zwykłą ścieżką | komentarz backendu zakłada, że UI pozwala usunąć tylko pustą kategorię, a odmowa oznacza nieaktualną listę; UI pokazuje „Usuń” dla każdej własnej kategorii | `be/subscriptions/services/categories.service.ts:31-32`; `fe/pages/budget/budget.html:160-168` | każda zwykła próba zostawia odmowę `category_in_use` w logu jako „nieaktualną listę” | code — komentarz i znaczenie odmowy rozchodzą się z PRD i UI |
| D-05 | przypomnienie „dokładnie raz na datę końca triala” (`A/2026-11-16-trial-end-reminder:7`) | najwyżej raz: awaria między rezerwacją a wysyłką gubi przypomnienie | `be/subscriptions/services/trial-reminder.service.ts:79-80` | użytkownik może nie dostać przypomnienia (rdzeń obietnicy produktu) | decision — Q-01 |

## Stale documents

- `roadmap:195` — S-07 „(domyślnie 2)”; nowsze: domyślnie 3 (`prd:91`, `bp:166`).
- `prd:98` — „progi zostają stałe (80%/100%) w MVP”; nowsze: progi konfigurowalne od S-20 (`bp:169`).
- `roadmap:71` — „progi alertu budżetowego 80/100% stałe w kodzie”; nowsze: S-20 (`bp:169`, `roadmap:50`).
- `A/2026-11-17-budget-limits-and-alerts:22` — „≥ 100% czerwony”; nowsze: równo 100% pomarańczowe, czerwone ponad progiem alarmowym (`A/2026-12-01-budget-forecast-before-add:15`, `bp:169`).
- `A/2026-11-11-first-subscription-in-list:16,30` — dodawanie na telefonie pod `/subscriptions/new`; nowsze: stan „dodawanie” na `/subscriptions` (`CLAUDE:18`).
- Wraz z wierszami *docs*: `prd:131` (D-01), `prd:91` (D-02), `prd:138` (D-03).

## Ranking

| # | candidate | kind | subdomain | status | related IDs | reason | done when |
|---|---|---|---|---|---|---|---|
| 1 | Usunięcie danych w 30 dni | policy | Supporting (prywatność) | contradicted | R-19, D-01 | obietnica prywatności wobec użytkownika rozjeżdża się z retencją kopii | PRD (NFR) podaje ten sam okres przechowywania danych usuniętego konta co faktyczna retencja kopii bazy |
| 2 | Przypomnienie o końcu triala | aggregate | Core | declared | R-05, D-05, Q-01 | rdzeń obietnicy „nie przegap końca triala”; awaria procesu gubi mail | test: przerwanie przebiegu po rezerwacji, a przed wysyłką, kończy się mailem w kolejnym przebiegu — albo dokument wprost akceptuje „najwyżej raz” |
| 3 | Kategoria — usuwanie niepustej | aggregate | Supporting | declared (rozjazd UI ↔ odmowa) | R-11, D-04, Q-03 | zwykła ścieżka UI zapisywana jako odmowa „nieaktualnej listy” | próba usunięcia niepustej kategorii z UI albo nie jest dostępna, albo nie jest opisana w kodzie jako nieaktualna lista |
| 4 | Mail o blokadzie raz na godzinę | policy | Generic | declared | R-18, Q-05 | bramka działa tylko w jednym procesie | dwie równoległe próby logowania zablokowanego konta w dwóch procesach dają najwyżej jeden mail na godzinę — albo dokument stwierdza jeden proces jako założenie |
| 5 | Subskrypcja (statusy, daty, kwota) | aggregate | Core | enforced | R-01–R-04 | reguły trzyma tylko aplikacja; baza przyjmie każdy status i każdą datę | zapis wiersza `subscription` z nieznanym statusem albo trialem bez daty końca jest odrzucany także bezpośrednio w bazie — albo brak strażnika w bazie jest zapisaną decyzją |
| 6 | Budżet konta | aggregate | Core | enforced | R-06–R-10 | jak wyżej dla progów | wiersz `budget_settings` z ostrzeżeniem ≥ alarm nie da się zapisać w bazie — albo brak strażnika jest zapisaną decyzją |
| 7 | Prywatność i izolacja kont | policy | Supporting | enforced | R-14 | izolacja wyłącznie w aplikacji | każde zapytanie o dane subskrypcji, budżetu i kategorii zawiera warunek konta (test izolacji kont przechodzi dla każdej trasy) |
| 8 | Kategoria — nazwy i własność | aggregate | Supporting | enforced | R-12, R-13 | kolizja z nazwą domyślną tylko w serwisie | dodanie kategorii domyślnej migracją, której nazwa jest już nazwą czyjejś własnej kategorii, jest wykrywane przed wdrożeniem |
| 9 | Konto i rangi | aggregate | Supporting | enforced | R-15–R-17, R-20, Q-02 | — | usunięcie konta jedynego superadmina jest albo odrzucane, albo opisane jako dozwolone |

**#1:** Podniesione z rangi Supporting, bo dotyczy obietnicy prywatności złożonej użytkownikowi (Guardrails, `prd:44`).
PRD mówi „30 dni”, a kopie bazy trzymają dane 180 dni z decyzji właściciela, której PRD nie odnotowuje (`A/2026-11-20-account-deletion:66`).
To rozjazd typu *docs* — kod i operacje są spójne z decyzją, dokument nie.

## Questions

| id | question | who can answer | unblocks |
|---|---|---|---|
| Q-01 | Czy utrata przypomnienia o trialu przy awarii procesu między rezerwacją a wysyłką jest akceptowana („najwyżej raz”), czy obietnica to „dokładnie raz”? | właściciel produktu | D-05, R-05, ranking #2 |
| Q-02 | Czy jedyny superadmin może usunąć własne konto i zostawić aplikację bez superadmina? | właściciel produktu / operator | R-17, ranking #9 |
| Q-03 | Czy „Usuń” ma być dostępne dla niepustej kategorii (i wtedy odmowa nie jest „nieaktualną listą”), czy ukryte? | właściciel produktu | D-04, ranking #3 |
| Q-04 | Co jest „aktywnym alertem” dla maila okresowego (S-21): stan duplikatów, stan budżetu, które poziomy? | właściciel produktu | T-28, B-01 |
| Q-05 | Czy API na produkcji zawsze działa jako jeden proces? | operator | R-18, ranking #4 |
| Q-06 | Czy wgląd administratora w kwoty subskrypcji zostaje, czy ma być zawężony w v2 (`prd:146`)? | właściciel produktu | R-14, R-20 |

## Rozstrzygnięcia po raporcie (2026-12-01)

- **Q-02 — odpowiedź właściciela:** każde konto, także superadmina, może zostać usunięte; role nadaje operator
  ręcznie (skrypty CLI), więc po usunięciu można nadać rolę superadmina innemu kontu. R-17 zostaje *enforced*
  bez luki; pozycja #9 rankingu zamknięta (warunek „opisane jako dozwolone” spełniony w `prd:147`).
- **D-01, D-02, D-03 — poprawione w PRD** (strona *docs*): `prd:131` podaje usunięcie od razu i wyjątek kopii
  do 180 dni; `prd:91` opisuje dwa stany ostrzeżenia o duplikatach; `prd:138` mówi o stanie liczonym przy odczycie.
  R-19 przechodzi z *contradicted* na *enforced*; pozycja #1 rankingu zamknięta.
- **Q-03 — odpowiedź właściciela:** „Usuń” jest dostępne dla każdej własnej kategorii, a niepustej nie da się
  usunąć (409 z komunikatem) — tak jak zakłada `prd:86`, `prd:161`. Reguła R-11 była spełniona; rozjazd D-04
  dotyczył tylko komentarza w `be/subscriptions/services/categories.service.ts:31-32`, który opisywał odmowę jako
  „nieaktualną listę”. Komentarz poprawiony (strona *code*); D-04 i pozycja #3 rankingu zamknięte. Odmowa
  `category_in_use` nie należy do kodów, które wywołują alarm, więc skutkiem była tylko myląca linia `warn` w logu.
- **Q-01 — odpowiedź właściciela:** utrata przypomnienia jednego użytkownika przy padzie procesu między rezerwacją
  a wysyłką jest akceptowana. Ryzyko było już zapisane jako „świadomie przyjęte” w `bp:229` (fragment pominięty przez
  agenta dokumentów), więc D-05 nie był rozjazdem: obowiązuje „najwyżej raz”, a „dokładnie raz” z briefu S-06 to
  uproszczenie. R-05 przechodzi z *declared* na *enforced* (z przyjętym ryzykiem); D-05 i pozycja #2 rankingu zamknięte.
- **Q-05 — odpowiedź operatora:** API na produkcji działa zawsze jako jeden proces (bez kilku instancji).
  Bramka „mail o blokadzie najwyżej raz na godzinę” w pamięci procesu wystarcza; R-18 przechodzi z *declared*
  na *enforced* przy założeniu jednego procesu, pozycja #4 rankingu zamknięta.
- Z listy *Stale documents* poprawione w PRD także `prd:98` i `prd:101` (FR-017 zrealizowane w S-20).
  Wpisy w `roadmap.md` (`:71`, `:195`) i w archiwalnych briefach zostają bez zmian — archiwum jest tylko do odczytu,
  a roadmapa opisuje stan z chwili zamknięcia pozycji.

## Unknowns and limitations

- Dokumenty: PRD i roadmapa przeczytane w całości; z 30 zmian w archiwum 14 briefów w całości, reszta tylko z tytułów;
  pełne `plan.md`, `research.md`, przeglądy i audyty nieprzeczytane — definicje terminów operatora mogą być tam dokładniejsze.
- Słowo „konto” nie ma w dokumentach definicji wprost; termin T-24 opiera się na użyciu.
- Kod: nie zebrano słownictwa `be/watchdog`, `be/shared/alerts`, `be/observability` (techniczne); treści maili i szablony
  HTML próbkowane grepem; DTO edycji subskrypcji to ten sam `CreateSubscriptionDto` (sprawdzone przez agenta reguł).
- Poza repozytorium: crontab serwera (wyzwalacz watchdoga), retencja kopii MyDevil, liczba procesów API — Q-05 obejmuje
  tylko ostatnie; pozostałe zostają nieznane.
- Przejście `active → trial` jest możliwe tylko przez edycję (`bp:190`); dokumenty nie opisują, czy to zamierzone.
- Migracja dodająca nową kategorię domyślną mogłaby zderzyć się z istniejącą własną nazwą — nie sprawdzono treści migracji seedujących.
