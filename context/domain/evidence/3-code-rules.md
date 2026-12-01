# Evidence: rules guarded in the code

Zakres: cały kod `backend-subtracker/src/` i `frontend-subtracker/src/app/` (bez testów, poza tym, co wyklucza `0-sources.md`). Przeszukane warstwy: baza danych (migracje w `be/database/migrations/`, encje TypeORM), DTO (class-validator), serwisy i funkcje reguł obok nich, guardy Nest (`APP_GUARD`), schedulery (`@Cron`), CLI ról, a we frontendzie guardy tras, walidatory formularzy, wyłączone/ukryte przyciski i okna potwierdzeń. Wzorce wyszukiwania: `CHECK|TRIGGER|CREATE TYPE|ENUM|UNIQUE|ON DELETE|EXCLUDE|POLICY` w migracjach; `@Public|@Roles|APP_GUARD`; `@Cron|onApplicationBootstrap`; `transaction(`, `lock:`; we frontendzie `[disabled]`, `@if (...)` przy akcjach, `Validators.*`, `confirm`.
Nie objęte: `deploy/` (crontab watchdoga — wykluczone), skrypty `dev-local/`, testy (nie użyte jako dowód). Ścieżki skrócone: `be/` = `backend-subtracker/src/`, `fe/` = `frontend-subtracker/src/app/`, `mig/` = `be/database/migrations/`.

Ogólna obserwacja (evidence): przeszukanie `mig/*.ts` nie znalazło żadnego `CHECK`, triggera, typu `ENUM` ani polityki RLS. Statusy, cykle i metody płatności to `varchar` (`be/subscriptions/subscription.types.ts:4` „Codes of the closed lists, stored as varchar”; `mig/1794406389791-SubscriptionsSchema.ts:14`). Baza egzekwuje więc wyłącznie NOT NULL, PK, UNIQUE (także dwa indeksy częściowe/wyrażeniowe) i klucze obce; cała reszta reguł to *hard (app)* albo słabiej.

## Guarded rules

### Subskrypcja — cykl życia (statusy)

| rule (inference) | guarded at | paths covered | strictness | failure handling |
|---|---|---|---|---|
| Anulować można tylko subskrypcję w statusie `trial` lub `active`; wynik to `cancelled_pending` | service: `be/subscriptions/subscription-lifecycle.ts:9-13` (`CANCELLABLE_STATUSES`), `be/subscriptions/services/subscriptions.service.ts:286-292`, warunkowy UPDATE `:309-316` („the row changes only while it belongs to the account and is still in one of the allowed statuses”, `:300-301`) | `POST /subscriptions/:id/cancel` | soft — `PUT /subscriptions/:id` może ustawić dowolny status (patrz „Writers that work against a guard”) | named error: 409 `WRONG_STATUS_DENIAL` (`subscriptions.service.ts:320-324`, `be/subscriptions/subscription-denials.ts:15`) |
| | UI: `fe/pages/subscriptions/subscription-table/subscription-table.ts:97-99` (`status === 'active' \|\| status === 'trial'`), `subscription-table.html:114,223` | lista `/subscriptions` | client-only (powiela regułę) | przycisk ukryty |
| Anulowany trial kończy się z trialem: `next_billing_date := COALESCE(trial_end_date, next_billing_date)`, `trial_end_date := null` | service: `subscriptions.service.ts:284-291` | `POST …/cancel` | hard (app) na tej ścieżce | silently corrects (z założenia: przenosi datę) |
| Przywrócić można tylko `cancelled_pending`; wynik to `active` | service: `subscription-lifecycle.ts:17-20` (`RESUMABLE_STATUSES`; „a cancelled subscription comes back through an edit”), `subscriptions.service.ts:294-298` | `POST /subscriptions/:id/resume` | soft (PUT omija) | named error 409 `wrong_status` |
| | UI: `subscription-table.html:127,236` (`@else if (subscription.status === 'cancelled_pending')`) | lista | client-only | przycisk ukryty |
| Trial po dacie końca (dzień po `trial_end_date`) przechodzi w `active`, `trial_end_date := null` | job: `be/subscriptions/services/subscription-lifecycle.service.ts:43-52` | job `subscription-lifecycle` | hard (app) dla kont aktywnych | job_run + log |
| `cancelled_pending` po `next_billing_date` przechodzi w `cancelled` | job: `subscription-lifecycle.service.ts:54-65` | job | hard (app) | job_run |
| Aktywnej subskrypcji z przeszłą datą płatności data przesuwa się o pełne cykle (od zapisanej daty, z przycięciem końca miesiąca) | job: `subscription-lifecycle.service.ts:79-131`; reguła `be/subscriptions/subscription-lifecycle.ts:38-56` | job | hard (app) | per wiersz: logs and continues (`:118-128`), run `partial` |
| Joby nie ruszają subskrypcji zablokowanego konta | SQL: `be/subscriptions/active-owner.ts:5-6` (`OWNER_IS_ACTIVE`), użyty w `subscription-lifecycle.service.ts:50,63,94` i `be/subscriptions/services/trial-reminder.service.ts:72` | oba joby subskrypcji | hard (app) | wiersze czekają do odblokowania |

### Subskrypcja — dane wejściowe

| rule (inference) | guarded at | paths covered | strictness | failure handling |
|---|---|---|---|---|
| Trial wymaga `trialEndDate`; inny status go nie przyjmuje | DTO: `be/subscriptions/dtos/create-subscription.dto.ts:21-33` („Required for a trial, refused for every other status”); service dodatkowo zeruje: `subscriptions.service.ts:82-85` | `POST /subscriptions`, `PUT /subscriptions/:id` (ten sam DTO, `controllers/subscriptions.controller.ts:65,75`) | hard (app) — kolumna `trial_end_date` nullable bez CHECK (`entities/subscription.entity.ts:73-74`) | generic error 400 (walidacja) |
| | UI: `fe/subscriptions/subscription-form/subscription-form.ts:162-164,174-175,239-242` (pole wymagane i włączone tylko dla trialu) | formularz | client-only (powiela) | błąd pola |
| Dla trialu pierwsza płatność nie przed końcem trialu (`nextBillingDate >= trialEndDate`) | DTO: `create-subscription.dto.ts:35-55` („nextBillingDate must not be earlier than trialEndDate”) | POST, PUT | hard (app); job aktywujący trial zeruje `trial_end_date`, więc reguła dotyczy tylko zapisu | 400 |
| | UI: `subscription-form.ts:176-179` (`notBeforeDate`) | formularz | client-only (powiela) | błąd pola |
| Daty z przeszłości są dozwolone | DTO komentarz `create-subscription.dto.ts:57` („Dates in the past are allowed”) | POST, PUT | — (brak strażnika z założenia) | — |
| Kwota 0–99 999,99 PLN, max 2 miejsca po przecinku | DTO: `be/shared/validation/amount.ts:6-11`, `AMOUNT_MAX` `be/subscriptions/subscription.types.ts:48-49` („numeric(10,2) holds more; this is the product limit”) | POST, PUT, `GET …/forecast`, `PUT /budget` (limity) | hard (app); DB przyjmie więcej (numeric(10,2)) | 400 |
| | UI: `fe/subscriptions/subscription-validators.ts:7-14` | formularze | client-only (powiela) | błąd pola |
| Status, cykl, metoda płatności tylko z zamkniętych list | DTO: `create-subscription.dto.ts:68-75` (`IsEnum`) | POST, PUT | hard (app); DB `varchar` bez CHECK | 400 |

### Subskrypcja — własność i widoczność

| rule (inference) | guarded at | paths covered | strictness | failure handling |
|---|---|---|---|---|
| Użytkownik widzi i zmienia tylko swoje subskrypcje; cudze id = 404 jak nieistniejące | service: `subscriptions.service.ts:108` („Every query is scoped to the current user; userId never comes from the request body”), `:163` (lista), `:178` (sumy), `:210` (prognoza), `:256,266` (PUT), `:278` (DELETE), `:314` (akcje); `NOT_FOUND_MESSAGE` `:48-49` | wszystkie trasy `/subscriptions` | hard (app) | named error 404 |
| Subskrypcja może wskazywać tylko kategorię domyślną albo własną konta | service: `subscriptions.service.ts:339-348` → `be/subscriptions/services/categories.service.ts:219-227` (`findUsable`); wyścig z usunięciem: FK `mig/1794406389791-SubscriptionsSchema.ts:29` łapany w `subscriptions.service.ts:351-365` | POST, PUT | hard (app) dla „cudzej” kategorii — FK sprawdza tylko istnienie, nie właściciela; hard (data) dla istnienia | named error 400 `unusable_category` (`subscription-denials.ts:11,43-51`) |
| Usunięcie konta usuwa jego subskrypcje | DB: `mig/1794406389791-SubscriptionsSchema.ts:26` (`ON DELETE CASCADE`), `entities/subscription.entity.ts:42-43` | usunięcie `user` | hard (data) | — |
| Dane innych kont czyta tylko administrator | `be/admin/controllers/admin-users.controller.ts:20-23` („The only routes that read another account's data”), `@Roles([ADMIN, SUPER_ADMIN])` | `/admin/users*` | hard (app) | 403 `role_missing` (`be/shared/guards/roles.guard.ts:32-38`) |

### Kategorie

| rule (inference) | guarded at | paths covered | strictness | failure handling |
|---|---|---|---|---|
| Nazwa kategorii unikalna w obrębie właściciela bez względu na wielkość liter (kategorie domyślne liczą się jako jeden właściciel) | DB: unikalny indeks wyrażeniowy `be/subscriptions/entities/category.entity.ts:19-25` / `mig/1794424078141-CategoryNameKey.ts:26` na `(COALESCE(user_id, '000…'), name_key)`; klucz liczony w aplikacji `be/shared/text/name-key.ts:5-6` (`toLocaleLowerCase('pl')`) | create, rename | hard (data) w obrębie właściciela — pod warunkiem, że każdy zapis liczy `name_key` przez `toNameKey` (hard (app)) | 409 (`categories.service.ts:107-109,139-141`) |
| Własna kategoria nie może powtórzyć nazwy kategorii domyślnej | service: `categories.service.ts:77-83,180-196` („The index only covers names within one owner, so the lookup alone guards against a default”) | create, rename | hard (app) — indeks tego nie obejmuje; dodanie nowej kategorii domyślnej migracją może zderzyć się z istniejącą własną (inference, nie sprawdzono) | 409 (bez kodu denial) |
| Zmienić nazwę / usunąć można tylko własną kategorię; domyślna, cudza i nieznana = 404 | service: `categories.service.ts:120-127` (rename), `:157-163` (remove, `where: { id, userId }` pod blokadą) | `PATCH/DELETE /categories/:id` | hard (app) | named error 404 |
| | UI: `fe/pages/budget/budget.html:145` (`@if (!item.category.isDefault)`) | `/budget` | client-only (powiela) | ikony ukryte |
| Nie można usunąć kategorii, która ma subskrypcje | service: `categories.service.ts:164-166` pod `pessimistic_write` `:157-160`; DB: FK `subscription.category_id` NO ACTION `mig/1794406389791-SubscriptionsSchema.ts:29`, łapany `categories.service.ts:172-176` | `DELETE /categories/:id` | hard (data) | named error 409 `category_in_use` (`subscription-denials.ts:17-18`, `categories.service.ts:33-37`) |
| | UI: `fe/pages/budget/delete-category-dialog/delete-category-dialog.ts:69-70,79,97-98` — przycisk „Usuń” wyłącza się dopiero po odpowiedzi 409 | `/budget` | brak wstępnego sprawdzenia w UI (patrz Unknowns/drift) | komunikat w oknie |
| Zmiana nazwy zachowuje próg i limit (to samo id) | service komentarz `categories.service.ts:114` („Only the name and its key change; the category keeps its id”) | rename | hard (app) | — |
| Usunięcie kategorii usuwa jej ustawienia (próg, limit) | service: `categories.service.ts:167-170` w tej samej transakcji | DELETE | hard (app); FK `category_setting.category_id` NO ACTION (`mig/1794927874576-CategorySetting.ts:17`) wymusza tę kolejność | — |
| Nowa własna kategoria dostaje kopię bieżącego domyślnego progu duplikatów | service: `categories.service.ts:85-104` (transakcja) | `POST /categories` | hard (app) | — |
| Ustawienia budżetu (`category_setting`) tylko dla kategorii domyślnej lub własnej | service: `be/subscriptions/services/budget.service.ts:121-132` (`firstUnusable`, wszystko albo nic) + FK `:134-144` | `PUT /budget` | hard (app) dla właściciela; hard (data) dla istnienia | named error 400 `unusable_category` |

### Budżet: progi duplikatów, limity, progi alertów

| rule (inference) | guarded at | paths covered | strictness | failure handling |
|---|---|---|---|---|
| Próg duplikatów: liczba całkowita 0–99; domyślnie 3 | DTO: `be/subscriptions/dtos/update-budget.dto.ts:35-42,81-87`; stałe `be/subscriptions/duplicate-warning.ts:4-6`; DB default `entities/budget-settings.entity.ts:35-40` | `PUT /budget` | hard (app); DB `smallint` bez CHECK | 400 |
| | UI: `fe/pages/budget/budget.ts:83-86` | `/budget` | client-only (powiela) | błąd pola |
| Ostrzeżenie o duplikatach: `exceeded` gdy liczba > próg, `reached` gdy = próg i ≥ 1; liczone tylko na odczycie, nic nie blokuje | `duplicate-warning.ts:29-43`; liczone w `be/subscriptions/cost-totals.ts:117-129` | `GET /subscriptions/totals` | — (reguła doradcza; brak strażnika zapisu — `subscriptions.service.ts:232-248` nie sprawdza progu) | — |
| „Aktywne” = `trial`, `active`, `cancelled_pending` (wliczane do sum, duplikatów i limitów) | `cost-totals.ts:20-28` („names the statuses it includes rather than excluding `cancelled`”) | totals, forecast (`subscriptions.service.ts:179-181,211-213`) | hard (app) | — |
| Kwota miesięczna: roczna / 12 zaokrąglona do grosza per subskrypcja; suma miesięczna to suma zaokrągleń | `cost-totals.ts:30-34,84-90` | totals, forecast | hard (app) | — |
| Limit miesięczny (ogólny i per kategoria) 0–99 999,99 lub `null` = brak | DTO: `update-budget.dto.ts:44-47,89-92` | `PUT /budget` | hard (app) | 400 |
| Progi alertu: para 0–100 %, ostrzeżenie ściśle niższe niż alarm; obie wartości razem | DTO: `update-budget.dto.ts:50-75,94-102` („The warning threshold strictly below the alarm one”); zapis tylko parą `budget.service.ts:162-167`; DB numeric(5,2) default 80/100 `mig/1796152686193-BudgetAlertThresholds.ts:8,11` | `PUT /budget` | hard (app) — brak CHECK; komentarz encji `entities/budget-settings.entity.ts:52-53` „UpdateBudgetDto keeps warning < alarm” | 400 |
| | UI: `budget.ts:129-138,321-324` (`warningBelowAlarm`) | `/budget` | client-only (powiela) | błąd grupy |
| Stan limitu: `exceeded` > limit; `alarm` > próg alarmu; `reached` = limit; `near` ≥ próg ostrzeżenia; nic nie wydane lub brak limitu = `none` | `be/subscriptions/budget-alert.ts:36-66` | totals, forecast | — (doradcze, nic nie blokuje; zapis subskrypcji nie sprawdza limitu `subscriptions.service.ts:232-248`) | — |

### Konto, rejestracja, logowanie linkiem

| rule (inference) | guarded at | paths covered | strictness | failure handling |
|---|---|---|---|---|
| Rejestracja wymaga potwierdzenia pełnoletności i akceptacji polityki prywatności | DTO: `be/auth/dtos/register.dto.ts:8-12` (`@Equals(true)`); DB przechowuje tylko `consents_accepted_at` NOT NULL i `privacy_policy_version` (`users/entities/user.entity.ts:28-32`) | `POST /auth/register` | hard (app) | 400 |
| | UI: `fe/pages/register/register.ts:40-41` (`Validators.requiredTrue`) | formularz | client-only (powiela) | błąd pola |
| Jeden adres = jedno konto; adres zapisywany po przycięciu i małymi literami | DB: `UNIQUE("email")` `mig/1793732263880-AuthAndMailSchema.ts:14`; aplikacja: `be/users/normalize-email.ts:1-3`, `be/auth/dtos/request-link.dto.ts:11-19`, `auth.service.ts:92-95,254-273` (`orIgnore`) | register, request-link | hard (data) dla dokładnego tekstu; składanie wielkości liter hard (app) | ciche — odpowiedź jak dla nowego konta (`auth.service.ts:65-68`) |
| Odpowiedź nie zdradza, czy adres ma konto (poza zablokowanym) | `auth.service.ts:65-68`, `controllers/auth.controller.ts:34-50` | register, request-link | hard (app) | 202 bez treści |
| Do potwierdzenia adresu zgody nadpisuje ostatni formularz; potwierdzone konto zachowuje swoje | `auth.service.ts:107-117` | register | hard (app) | silently corrects (z założenia) |
| Nowe konto dostaje rolę `USER` | `auth.service.ts:278-286` | register | hard (app) | generic error, gdy roli brak w bazie |
| Link logowania: jednorazowy, ważny 15 min wg zegara bazy, działa tylko najnowszy | `be/auth/auth.constants.ts:4`; wydanie `auth.service.ts:302-317` (usuwa niewykorzystane tokeny); zużycie warunkowym UPDATE `:189-203`; DB `UNIQUE(token_hash)` `mig/1793732263880-AuthAndMailSchema.ts:17` | request-link, register, verify | hard (app) z blokadą wiersza użytkownika (`auth.service.ts:289-300`) | named error 401 z kodem `LinkDenial` (`:222-252`) |
| Sesja: 30 dni od utworzenia, nigdy nie przedłużana; odrzucona, gdy odwołana, wygasła albo konto nieaktywne (w tej kolejności) | `auth.constants.ts:5`; `be/auth/services/session.service.ts:39-52,72-87`; guard globalny `be/auth/guards/session-auth.guard.ts:13-44`, rejestracja `be/auth/auth.module.ts:33` | każda trasa bez `@Public()` | hard (app) | named error 401 z kodem odmowy |
| Każda trasa wymaga sesji, chyba że ma `@Public()` | `session-auth.guard.ts:13,21-28`; `@Public()` tylko na `auth.controller.ts:36,45,54,72,117`, `be/app.controller.ts:9`, `be/health/health.controller.ts:49` | całe API | hard (app) | 401 |
| | UI: `fe/auth/auth.guard.ts:61-100` (`authGuard`), `fe/app.routes.ts:34-49` | trasy frontu | client-only (powiela) | przekierowanie `/sign-in` |
| Usunięcie konta wymaga podania własnego adresu konta | service: `be/auth/services/account-deletion.service.ts:38-43`; DTO `be/auth/dtos/delete-account.dto.ts:6-15` | `POST /auth/delete-account` | hard (app) | named error 400 `DELETE_EMAIL_MISMATCH_DENIAL` |
| | UI: `fe/pages/account/delete-account-dialog/delete-account-dialog.ts:98,110` | `/account` | client-only (powiela) | przycisk wyłączony |
| Usunięcie konta kasuje wszystko, co należy do konta; archiwum maili zostaje zanonimizowane | DB kaskady: `mig/1795197462436-AccountDeletionSchema.ts:20,23,26` (user_role, magic_link_token, session), `mig/1794406389791-SubscriptionsSchema.ts:23,26`, `mig/1794927874576-CategorySetting.ts:14`, `mig/1794948865741-BudgetSettings.ts:14`; anonimizacja `account-deletion.service.ts:45-51`; `mail` i `admin_audit` bez FK (`be/mail/entities/mail.entity.ts:12-14`, `be/admin/entities/admin-audit.entity.ts:10-13`) | delete-account | hard (data) dla kaskady; anonimizacja hard (app) + ponowne sprawdzenie przy zapisie audytu maila (`be/mail/services/mail.service.ts:263-299`) | — |
| Mail do użytkownika idzie tylko do istniejącego, aktywnego konta; zablokowane dostaje tylko maile o dostępie | `mail.service.ts:124-160`; `be/mail/mail.types.ts:22-27` (`ACCOUNT_ACCESS_MAIL_TYPES`) | wszystkie maile użytkownika | hard (app) | `no_account`/`blocked`: logs and continues |

### Blokada konta i administracja

| rule (inference) | guarded at | paths covered | strictness | failure handling |
|---|---|---|---|---|
| Zablokowane konto nie może się zalogować ani zarejestrować ponownie | `auth.service.ts:100-106` (register), `:133-145` (request-link), `:182-187` (verify — token zostaje niewykorzystany) | register, request-link, verify | hard (app), pod blokadą wiersza użytkownika | named error 403 `account_blocked` + adres kontaktowy |
| Zablokowane konto traci sesje i niewykorzystane linki; sesja i tak jest odrzucana dla nieaktywnego konta | `be/auth/services/account-access.service.ts:78-86,169-184`; `session.service.ts:48-50` | block | hard (app), dwie niezależne bariery | — |
| Zablokować można tylko aktywne, odblokować tylko zablokowane, „wyloguj wszędzie” tylko aktywne | `account-access.service.ts:79-81,107-109,134-136` | `POST /admin/users/:id/block|unblock|reset-sessions` | hard (app) | named error 409 `admin_state_conflict` (`be/admin/services/admin-users.service.ts:222-227`) |
| | UI: `fe/pages/admin/admin-user/admin-user.html:70-79` | strona konta | client-only (powiela) | przyciski ukryte |
| Nikt nie zarządza sobą; admin zarządza tylko zwykłymi użytkownikami; superadmin także adminami; superadminem nikt | `be/admin/admin-rank.ts:22-29` (`canManage`); sprawdzane w transakcji pod blokadą `admin-users.service.ts:199-213` | block, unblock, reset-sessions | hard (app) | named error 403 `admin_cannot_manage` + wiersz `DENIED` po wycofaniu (`:233-254`) |
| | UI: `admin-user.html:68` (`@if (user.canManage)`) | strona konta | client-only (wartość liczy API) | akcje ukryte |
| Strony i API administracji tylko dla ról `ADMIN`/`SUPER_ADMIN` (aktywnych) | `admin-users.controller.ts:23`; `roles.guard.ts:22-39`; tylko aktywne role liczą się `session.service.ts:25-33` | `/admin/users*` | hard (app) | 403 `role_missing` |
| | UI: `fe/auth/auth.guard.ts:102-104`, `fe/auth/roles.ts:4-9` | `/admin/*` | client-only (powiela) | przekierowanie |
| Każde otwarcie danych konta przez admina jest zapisane przed odczytem; brak wiersza = brak odczytu | `be/admin/services/admin-audit.service.ts:43-54`; `admin-users.service.ts:141-146` | `GET /admin/users/:id` | hard (app) | 404 dla nieznanego id; błąd zapisu → generic 500 |
| Wyszukiwanie: fragment adresu 3–254 znaków, wymagany, chyba że `status=blocked` | DTO `be/admin/dtos/search-users.dto.ts:16-30` | `GET /admin/users` | hard (app) | 400 |
| Rola `SUPER_ADMIN` u co najwyżej jednego konta | DB: częściowy unikalny indeks `be/users/entities/user-role.entity.ts:15-22`, `mig/1795264062710-AdminRolesAndAudit.ts:17`; app `be/users/role-grants.ts:63-70,92-96` | CLI `superadmin:grant` i każdy INSERT | hard (data) | named error (komunikat `SUPER_ADMIN_EXISTS_MESSAGE`, exit 1) |
| Role nadaje i odbiera tylko CLI; nieaktywnej roli nie nadaje się | `role-grants.ts:46-61,100-124`; `be/cli/role-script.ts:22-27`; brak tras API zmieniających role (przeszukane `be/**/controllers/*.ts`) | CLI | hard (app) | Error → exit 1 |

## Soft and client-only rules

- **Przejścia statusów przez akcje (cancel/resume) — soft.** Ścieżka omijająca: `PUT /subscriptions/:id` (`subscriptions.controller.ts:71-78`) z tym samym `CreateSubscriptionDto` przyjmuje dowolny `status` z enuma (`create-subscription.dto.ts:74-75`) i zapisuje go wprost (`subscriptions.service.ts:250-275`). Kod nazywa to świadomie: „An edit (PUT) stays a free manual correction of the status and dates and does not go through these lists” (`subscription-lifecycle.ts:4-5`). UI udostępnia wszystkie 4 statusy w formularzu edycji (`fe/subscriptions/subscription-form/subscription-form.html:113-118`, `subscription-form.ts:234`).
- **Właściciel kategorii w subskrypcji i w `category_setting` — hard (app), nie data.** FK sprawdza tylko istnienie kategorii; zapis z kategorią innego konta przyjęłaby baza. Wszystkie znalezione ścieżki zapisu idą przez `findUsable`/`firstUnusable`.
- **Usunięcie kategorii z subskrypcjami — w UI brak wstępnego sprawdzenia.** Komentarz backendu mówi: „the UI offers the delete only for an empty category, so a jump means it shows a stale list” (`categories.service.ts:31-32`), ale przycisk usuwania jest aktywny dla każdej własnej kategorii, wyłączany tylko przy niezapisanych zmianach (`budget.html:160-168`, `[disabled]="unsaved"`), a okno dowiaduje się o subskrypcjach z odpowiedzi 409 (`delete-category-dialog.ts:69-70,97-98`). Inference: każda taka próba zostawi linię `category_in_use` w logu odmów jako „nieświeżą listę”, choć to zwykła ścieżka UI.
- **Client-only bez odpowiednika w API: brak** — każda reguła UI znaleziona w tym przeglądzie ma odpowiednik w API (wyjątek: okna potwierdzeń anulowania/usunięcia subskrypcji, `fe/pages/subscriptions/subscriptions.ts:440-445,471-476`, które są tylko UX; „Przywróć” celowo bez potwierdzenia `:497`).

## Writers that work against a guard

- `PUT /subscriptions/:id` (`subscriptions.service.ts:250-275`) — omija `CANCELLABLE_STATUSES`/`RESUMABLE_STATUSES`, może np. przywrócić `cancelled` do `active` albo ustawić `cancelled_pending` bez przeniesienia daty końca trialu (reguła COALESCE z `:284-291` działa tylko w akcji). Nie rusza `trial_reminder_sent_for`; znacznik porównuje się z `trial_end_date`, więc zmiana daty uzbraja przypomnienie ponownie (`entities/subscription.entity.ts:76-80`).
- Job cyklu życia zmienia status bez udziału użytkownika (`subscription-lifecycle.service.ts:43-65`); konflikt z akcją rozstrzyga warunkowy UPDATE po obu stronach (`subscriptions.service.ts:300-316`; `subscription-lifecycle.service.ts:111-115`).
- `CategoriesSeeder` (tylko przy auto-synchronizacji dev) wstawia kategorie domyślne z `orIgnore` (`be/subscriptions/services/categories-seeder.ts:28-44`) — poza produkcją.
- `revokeRole` może odebrać dowolną rolę podanego kodu (`role-grants.ts:103-124`); skrypty CLI ograniczają się do ADMIN/SUPER_ADMIN (`be/cli/role-script.ts`, kody podawane przez pliki `cli/*-grant.ts|*-revoke.ts`, nie odczytane linia po linii — unknown dla dokładnych kodów).

## Failure handling

- *Logs and continues*: `AdminAuditService.recordOutside` — wiersz audytu wyszukiwania i odmowy (`DENIED`) może się nie zapisać, odpowiedź idzie dalej (`admin-audit.service.ts:26-41`). Finding: ślad wyszukiwań i odmów rangi nie jest gwarantowany.
- *Logs and continues*: przesunięcie daty płatności pojedynczego wiersza (`subscription-lifecycle.service.ts:118-128`); run oznaczony `partial`, ponowienie przy następnym runie.
- *Logs and continues / utrata*: nieudane zwolnienie rezerwacji przypomnienia → przypomnienie dla tych dat stracone (`trial-reminder.service.ts:224-246`); awaria procesu między rezerwacją a wysyłką też gubi przypomnienie (`:79-80`).
- *Swallowed (z logiem warn)*: odmowa adresu jako nieistniejącego — rezerwacja zostaje, przypomnienie nie wróci (`trial-reminder.service.ts:199-204`).
- *Logs and continues*: maile wysyłane „fire and forget” po commicie (`auth.service.ts:325-343,407-413`; `account-access.service.ts:186-208`); mail blokady wysyłany co najwyżej raz na godzinę, bramka w pamięci procesu (`auth.service.ts:345-381`, `auth.constants.ts:16`).
- *Silently corrects*: normalizacja adresu (trim + lower) przed walidacją (`request-link.dto.ts:7-19`); obcięcie `user_agent` do 500 znaków (`session.service.ts:84`); w anulowaniu trialu przeniesienie daty (`subscriptions.service.ts:284-291`) — zamierzone.
- *Named error*: domenowe kody odmów `unusable_category`, `wrong_status`, `category_in_use`, `admin_cannot_manage`, `admin_state_conflict`, `role_missing`, `account_blocked`, `LinkDenial.*`, `session_*`.

## Atomicity

| operacja | transakcja? | dowód |
|---|---|---|
| Rejestracja (użytkownik + rola USER + zgody + token) | tak, jedna; mail po commicie | `auth.service.ts:92-121` |
| Prośba o link (blokada wiersza, usunięcie starych tokenów, nowy token) | tak | `auth.service.ts:125-147,302-323` |
| Weryfikacja linku (zużycie tokenu, `email_verified_at`, sesja) | tak, odmowa wycofuje wszystko | `auth.service.ts:149-220` |
| Blokada / odblokowanie / reset sesji (+ wiersz `admin_audit`) | tak, pod blokadą wiersza; mail po commicie; wiersz `DENIED` osobno po rollbacku | `account-access.service.ts:149-167`; `admin-users.service.ts:192-231` |
| Usunięcie konta (anonimizacja maili, audyt, DELETE z kaskadą) | tak | `account-deletion.service.ts:26-59` |
| Nowa kategoria + `category_setting` z kopią progu | tak; sprawdzenie nazwy przed transakcją, wyścig łapie indeks | `categories.service.ts:79-112` |
| Usunięcie kategorii + jej ustawienia | tak, z `pessimistic_write` | `categories.service.ts:154-178` |
| Zmiana nazwy kategorii | jedno UPDATE; sprawdzenia przed nim poza transakcją, wyścig łapie indeks/`affected` | `categories.service.ts:120-148` |
| `PUT /budget` (ustawienia konta + wiele wierszy kategorii) | zapis w jednej transakcji; walidacja kategorii przed nią, wyścig łapie FK | `budget.service.ts:121-183` |
| Utworzenie / edycja subskrypcji | pojedynczy zapis; sprawdzenie kategorii poza transakcją, wyścig łapie FK | `subscriptions.service.ts:232-275,351-365` |
| Anulowanie / przywrócenie | jedno warunkowe UPDATE; odczyt odpowiedzi osobno | `subscriptions.service.ts:302-337` |
| Job cyklu życia (3 kroki) | **brak wspólnej transakcji**: trzy osobne UPDATE + UPDATE per wiersz; częściowy run naprawia następny (idempotentne warunki) | `subscription-lifecycle.service.ts:42-74,99-129` |
| Przypomnienie o trialu (rezerwacja → mail → ewentualne zwolnienie) | brak transakcji z założenia; awaria pomiędzy = utracone przypomnienie | `trial-reminder.service.ts:76-80,145-213` |
| Nadanie / odebranie roli (+ audyt) | tak | `role-grants.ts:51-98,103-124` |
| Wiersz audytu wyszukiwania admina | osobno po odczycie, może się nie zapisać | `admin-users.service.ts:130-135` |

## Scheduled and asynchronous work

| reguła | trigger | handler | uwagi |
|---|---|---|---|
| Przejścia statusów i przesuwanie dat płatności | `@Cron('5 0 * * *', { timeZone: APP_TIME_ZONE })` + start aplikacji (await) `be/subscriptions/subscription-lifecycle.scheduler.ts:27-34`; provider `be/subscriptions/subscriptions.module.ts:43`; `ScheduleModule.forRoot()` `be/app.module.ts:36` | `SubscriptionLifecycleService.advance` | trigger dociera do handlera (evidence). Ochrona przed nakładaniem: flaga w pamięci (`:38-44`) — jeden proces; warunkowe UPDATE czynią run idempotentnym |
| Przypomnienie o końcu trialu (okno dziś…+7 dni, raz na datę końca) | `@Cron('0 2 * * *')` + start bez await `be/subscriptions/trial-reminder.scheduler.ts:17,38-51`; provider `subscriptions.module.ts:45` | `TrialReminderService.sendDue` | znacznik `trial_reminder_sent_for` (`trial-reminder.service.ts:52-74,149-164`); okno `be/subscriptions/trial-reminder.ts:13-24` |
| Sprzątanie tokenów i sesji po 7 dniach od wygaśnięcia/odwołania | `@Cron('5 0 * * *')` + start `be/auth/auth-cleanup.scheduler.ts:27-34`; provider `be/auth/auth.module.ts:31` | `AuthCleanupService.purge` (`be/auth/services/auth-cleanup.service.ts:26-43`) | tokeny kasowane wg `expires_at` (także zużyte) |
| Żywotność watchdoga (heartbeat) | `@Cron('20 */6 * * *')` + start `be/health/watchdog-liveness.scheduler.ts:26-30`; provider `be/health/health.module.ts:10` | `WatchdogLivenessService` | operacyjne, nie domenowe |
| Retencja `job_run` 90 dni | przy starcie każdego runu | `be/jobs/job-run.service.ts:265-297` | brak osobnego triggera — kasowanie tylko, gdy job się uruchamia (inference) |
| Wygaśnięcie linku (15 min) i sesji (30 dni) | brak timera — sprawdzane przy użyciu | `auth.service.ts:161,194`; `session.service.ts:45` | właściwe miejsce (evidence) |

Nie znaleziono handlera bez triggera ani triggera bez handlera w przeszukanym zakresie (`@Cron`, `onApplicationBootstrap`, `setTimeout` w `be/`). Watchdog CLI (`be/cli/watchdog.ts`) jest uruchamiany z crontaba serwera spoza zakresu (`deploy/` wykluczone) — unknown.

## Unknowns

- Czy jakaś migracja danych (np. dodająca kategorię domyślną) mogłaby zderzyć się z istniejącą własną nazwą — indeks jej nie złapie; nie sprawdzano treści migracji seedujących poza grep.
- Dokładne kody ról w `be/cli/admin-*.ts`, `be/cli/superadmin-*.ts` — nie czytane linia po linii.
- Czy brak wstępnego sprawdzenia subskrypcji przy usuwaniu kategorii w UI to zamiar (komentarz backendu mówi co innego) — do potwierdzenia z właścicielem.
- Czy superadmin może usunąć własne konto (pozostawiając system bez superadmina) — w `account-deletion.service.ts` nie znaleziono żadnego sprawdzenia roli; konsekwencja nieustalona.
- Wiele procesów API: ochrona jobów przed nakładaniem i bramka maila blokady są w pamięci procesu (`auth.service.ts:349` „One API process (MyDevil) makes this enough”) — przy kilku procesach słabsze.

## Commands run

- `find … -name "*.ts" ! -name "*.spec.ts"` (lista plików obu aplikacji)
- `grep -n -iE "CHECK|TRIGGER|CREATE TYPE|ENUM|UNIQUE|ON DELETE|EXCLUDE|POLICY" mig/*.ts`
- `grep -rn "Public()|@Roles|APP_GUARD"`, `grep -rn "Cron|Interval|Timeout|onApplicationBootstrap"`, `grep -rn "Scheduler" --include=*.module.ts`
- `grep -rn -E "[disabled]|@if (…)|Validators.*|confirm" fe/`
- `cat -n` / `awk` na encjach, DTO, serwisach, schedulerach, guardach i komponentach cytowanych wyżej
