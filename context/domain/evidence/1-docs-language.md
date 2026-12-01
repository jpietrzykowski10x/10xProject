# Evidence: language in the documents

Agent: DOCS-LANGUAGE (`/10x-domain-distillation`), 2026-12-01, HEAD `1e5c6ef`. Źródło: wyłącznie dokumenty, bez kodu i bez `context/map/`. Każde `path:line` sprawdzone w tej sesji.

**Skróty ścieżek** (używane w cytowaniach):

| skrót | ścieżka |
|---|---|
| `prd` | `context/foundation/prd.md` |
| `shape` | `context/foundation/shape-notes.md` |
| `roadmap` | `context/foundation/roadmap.md` |
| `bp` | `context/foundation/backend-patterns.md` |
| `lessons` | `context/foundation/lessons.md` |
| `tp` | `context/foundation/test-plan.md` |
| `CLAUDE` | `CLAUDE.md` |
| `A/<folder>` | `context/archive/<folder>/plan-brief.md` |

**Przeczytane w całości:** `prd` (164 l.), `shape` (174 l.), `roadmap` (208 l.).
**Reference / engineering (czytane pod reguły):** `bp` — sekcje „Role” (26–37), „Sesja zamiast JWT” (39–63), „Maile” (76–103), „Dane domenowe” (144–181), „Cykl życia i zadania cykliczne” (183–236); pominięte CORS, ESM, logi (technika). `lessons` — tytuły i reguły (5–69). `tp` — tylko §2 Risk Map (30–49). `CLAUDE` — sekcja Architecture i Tripwires (wczytane w kontekście sesji, cytowane l. 18 i 34).
**Próbka narracyjna:** przeczytane w całości 14 `plan-brief.md` z rzeczownikami biznesowymi: `2026-11-03-magic-link-sign-in`, `2026-11-11-first-subscription-in-list`, `2026-11-15-edit-and-delete-subscription`, `2026-11-15-dashboard-cost-totals`, `2026-11-15-subscription-lifecycle`, `2026-11-16-trial-end-reminder`, `2026-11-17-category-duplicate-warning`, `2026-11-17-budget-limits-and-alerts`, `2026-11-20-account-deletion`, `2026-11-21-admin-account-management`, `2026-11-24-own-category-rename-and-delete`, `2026-11-25-subscription-list-sort-filter`, `2026-12-01-budget-forecast-before-add`, `2026-12-01-configurable-budget-alert-thresholds`. Tylko tytuły (z `change.md`): pozostałe 16 folderów archiwum (production-database-wiring, ui-foundation, csrf-protection, backend-e2e-account-isolation, frontend-component-tests, frontend-unit-tests, test-plan-refresh, agent-loop-hooks, browser-critical-paths, operator-liveness-alerts, independent-alert-channel, request-context-and-denial-reasons, failure-causes-and-audit-trail, log-format-version-and-access-log, client-and-ssr-error-visibility, observability-audit-fixes) oraz `context/changes/bootstrap-verification/`.
**Pominięte i dlaczego:** pełne `plan.md`, `research.md`, `reviews/` (briefy streszczają decyzje; budżet ~20 dokumentów); 2 raporty `context/audits/observability/*` (tylko tytuły — operator/obserwowalność, nie język produktu); `tech-stack.md`, `test-stack.md`, `infrastructure.md`, `context/deployment/deploy-plan.md`, `README.md`, `context/foundation/README.md` (stos i hosting, bez reguł domeny).

---

## Terms

Rodzaje: entity / value / role / state / operation / event / measure / policy / thesis.

### Subskrypcje i kategorie

| term | warianty | kind | definicja (cytat) | źródło |
|---|---|---|---|---|
| subskrypcja | subskrypcje; „płatności cykliczne”, „cykliczne zobowiązania”; kod/enum: `subscription` | entity | „Użytkownik może dodać nową subskrypcję: nazwa, kategoria, kwota w PLN, cykl rozliczeniowy miesięczny/roczny, forma płatności (…), status, data końca okresu próbnego (dla subskrypcji w trialu) i data następnego rozliczenia.” | `prd:74`, `prd:22`, `prd:138` |
| kategoria | kategorie; „kategoria predefiniowana” / „kategoria domyślna” / „własna kategoria”; `category` | entity | „Użytkownik może wybrać kategorię subskrypcji z predefiniowanej listy lub dodać własną.” | `prd:85`, `prd:86`, `bp:151` |
| kategoria predefiniowana | „domyślne” (kategorie), `user_id NULL`, `isDefault` | value/entity | „kategorii predefiniowanych nie zmienia” (FR-025); lista: „Streaming, Gry, Oprogramowanie i narzędzia, Chmura i dane, Edukacja, Zdrowie i sport, Prasa i książki, Dom i usługi, Inne” | `prd:86`, `A/2026-11-11-first-subscription-in-list:23`, `bp:151` |
| własna kategoria | „Własne mają `user_id` z kaskadą” | entity | „Użytkownik może zmienić nazwę własnej kategorii albo ją usunąć (np. błędnie wpisaną)” | `prd:86`, `bp:151–152` |
| kwota | „kwota w PLN”, „kwota za cykl”, `amount` | value | „Kwota jest kwotą za cykl (`monthly` / `yearly`)”; zakres „0–99 999,99 zł, 2 miejsca” | `bp:148`, `A/2026-11-11-first-subscription-in-list:26`, `prd:157` |
| cykl rozliczeniowy | „cykl”, miesięczny/roczny, `BillingCycle`, `monthly`/`yearly` | value | „cykl rozliczeniowy miesięczny/roczny” | `prd:74`, `bp:150` |
| forma płatności | wcześniej „karta/bank”; `PaymentMethod` | value | „(z zamkniętej listy: karta kredytowa, karta debetowa, BLIK, przelew/zlecenie stałe, portfel elektroniczny, inne)” | `prd:74–75`, `bp:150` |
| status (subskrypcji) | `SubscriptionStatus`; etykiety UI „Trial, Aktywna, W trakcie anulowania, Anulowana” | state | „stany trial → active → cancelled_pending → cancelled” | `prd:104`, `A/2026-11-11-first-subscription-in-list:24` |
| trial | „okres próbny”, „subskrypcja w trialu” | state | „trial → active po dacie końca okresu próbnego” | `prd:104`, `prd:22` |
| active | „Aktywna” | state | zob. trial; „`active` z `next_billing_date < dziś` → data przesunięta” | `prd:104`, `bp:194` |
| cancelled_pending | „W trakcie anulowania”, „anulowane w trakcie okresu” | state | „cancelled_pending → cancelled po dacie następnego rozliczenia (koniec opłaconego okresu)” | `prd:104`, `A/2026-11-15-subscription-lifecycle:16` |
| cancelled | „Anulowana” | state | stan końcowy; „znika z sum, `COUNTED_STATUSES`” | `prd:104`, `bp:194` |
| data końca okresu próbnego | „koniec triala”, `trial_end_date` | value | „Daty (…) koniec trialu tylko i zawsze przy Trial; rozliczenie ≥ koniec trialu; przeszłość dozwolona” | `prd:74`, `A/2026-11-11-first-subscription-in-list:25` |
| data następnego rozliczenia | „rozliczenie”, `next_billing_date` | value | „Następne rozliczenie zawsze wymagane” | `prd:74`, `A/2026-11-11-first-subscription-in-list:25` |
| anulowanie (subskrypcji) | „Anuluj subskrypcję”, `cancel` | operation | „anulowanie (FR-013) dla realnej rezygnacji z usługi z zachowaniem historii” | `prd:79`, `A/2026-11-15-subscription-lifecycle:22`, `bp:188` |
| przywrócenie | „Przywróć”, `resume` | operation | „Akcja „Przywróć”, `POST …/resume`, bez dialogu — Jak w realnych usługach; naprawia pomyłkowe kliknięcie.” | `A/2026-11-15-subscription-lifecycle:23`, `bp:188` |
| usunięcie (subskrypcji) | „twarde usunięcie” | operation | „Użytkownik może usunąć błędnie dodaną subskrypcję (twarde usunięcie) — odrębne od anulowania” | `prd:78`, `A/2026-11-15-edit-and-delete-subscription:8` |
| edycja | „ręczna korekta”, `PUT` | operation | „`PUT /subscriptions/:id` zostaje pełną ręczną korektą (FR-005): dowolny status i daty” | `prd:76`, `bp:190` |
| przesunięcie daty rozliczenia | „przesuwanie”, `rolledBillingDate`, `roll_billing_dates` | operation | „zwraca datę po najmniejszej liczbie całych cykli (≥ 1 …), przy której wynik ≥ dziś” | `bp:195`, `A/2026-11-15-subscription-lifecycle:28` |
| „dziś” aplikacji | `APP_TIME_ZONE`, Europe/Warsaw | value | „dzień kalendarzowy w `APP_TIME_ZONE = 'Europe/Warsaw'`” | `bp:191`, `A/2026-11-15-subscription-lifecycle:26` |
| lista subskrypcji | „tabela”, kolejność, sortowanie, filtrowanie, strony | operation/measure | „Użytkownik może przeglądać listę wszystkich swoich subskrypcji w jednej tabeli ze szczegółami”; „Użytkownik może sortować i filtrować listę” | `prd:80`, `prd:84`, `A/2026-11-25-subscription-list-sort-filter:8` |
| kolejność listy (domyślna) | `status_then_date` | policy | „Aktywna i Trial → W trakcie anulowania → Anulowana; w grupie po najbliższej dacie, remis po nazwie” | `A/2026-11-11-first-subscription-in-list:27`, `bp:156` |

### Koszty, budżet, alerty

| term | warianty | kind | definicja (cytat) | źródło |
|---|---|---|---|---|
| wspólny mianownik | „suma miesięczna i roczna”, „sumy” | measure | „System przelicza koszt każdej subskrypcji do wspólnego mianownika i pokazuje na dashboardzie zarówno sumę miesięczną, jak i roczną, z podziałem na kategorie.” | `prd:82`, `prd:58` |
| suma miesięczna | „Miesięcznie”, `monthly` | measure | „miesięcznie = suma kwot miesięcznych zaokrąglonych per subskrypcja (roczna: grosze / 12, połówka w górę …), nigdy suma roczna podzielona przez 12” | `bp:160`, `A/2026-11-15-dashboard-cost-totals:22,25` |
| suma roczna | „Rocznie”, „realny wydatek” | measure | „rocznie = realny wydatek: miesięczne × 12 + roczne bez zmian” | `bp:161`, `A/2026-11-15-dashboard-cost-totals:24` |
| „aktywne” subskrypcje | `COUNTED_STATUSES`, „wliczane statusy” | policy | „„aktywne” subskrypcje to `COUNTED_STATUSES` (`trial`, `active`, `cancelled_pending` …). To lista włączeń, nie „≠ `cancelled`” (…) Ta sama definicja obowiązuje w S-07 (duplikaty) i S-08 (limity)” | `bp:159`, `A/2026-11-15-dashboard-cost-totals:23` |
| dashboard | „podsumowanie”, kolumna sum, `/dashboard` | thesis/UI | „podsumowanie na dashboardzie — czy użytkownik mieści się w ustalonych limitach” | `prd:138`, `A/2026-11-17-category-duplicate-warning:27` |
| duplikat | „duplikaty/nakładające się subskrypcje”, „wiele subskrypcji tego samego typu” | thesis/measure | „Wykrywanie duplikatów/nakładających się subskrypcji w tej samej kategorii.” | `prd:39`, `prd:136` |
| próg duplikatów | „próg liczby aktywnych subskrypcji”, `duplicate_threshold`, `default_duplicate_threshold`, „domyślny próg” | value/policy | „konfigurowalny próg liczby aktywnych subskrypcji w danej kategorii (domyślnie: 3; zmienione z 2 w S-07 …)” | `prd:91`, `bp:166`, `A/2026-11-17-category-duplicate-warning:8` |
| ostrzeżenie o duplikatach | „flaga”, `duplicateWarning`: `none`/`reached`/`exceeded` | state/event | „liczba aktywnych (`COUNTED_STATUSES`) > próg → `exceeded` (czerwony); liczba = próg i ≥ 1 → `reached` (pomarańczowy); inaczej `none`” | `bp:167`, `A/2026-11-17-category-duplicate-warning:23` |
| kategoria „szkodliwa” | próg 0 | value | „Próg 0 to kategoria „szkodliwa”: pusta bez flagi, pierwsza subskrypcja od razu `exceeded`.” | `bp:167`, `A/2026-11-17-category-duplicate-warning:8` |
| budżet | „ustawiony budżet (całościowy i per kategoria)”, `/budget`, `budget_settings`, `category_setting` | entity/thesis | „Kontrola budżetu: limity maksymalne na kategorię oraz limit całościowy.” | `prd:40`, `prd:138`, `bp:165` |
| limit całościowy | „miesięczny limit budżetowy całościowy”, `monthly_limit` (budget_settings) | value | „Użytkownik może ustawić miesięczny limit budżetowy całościowy oraz limity dla poszczególnych kategorii.” | `prd:95`, `bp:168` |
| limit kategorii | `monthly_limit` (category_setting) | value | j.w.; „`NULL` = brak limitu” | `prd:95`, `bp:168` |
| alert budżetowy | „alert przy przekroczeniu progów”, `budgetAlert`: `none`/`near`/`reached`/`alarm`/`exceeded` | state/event | „System oblicza sumę aktywnych subskrypcji vs limit i wyświetla alert przy przekroczeniu progów (np. 80%, 100%).” | `prd:97`, `bp:169` |
| progi alertu budżetowego | „próg ostrzeżenia” (W), „próg alarmowy” (A), `budget_warning_percent`, `budget_alarm_percent` | value/policy | „Od S-20 z progami konta W (ostrzeżenie) i A (alarm) (…) domyślnie 80 i 100 (…), wspólne dla limitu całościowego i każdego limitu kategorii.” | `prd:101`, `bp:169`, `A/2026-12-01-configurable-budget-alert-thresholds:7,21` |
| `alarm` (stan) | „Przekroczono próg alarmowy” | state | „`alarm`: ponad A%, ale w limicie, czerwony „Przekroczono próg alarmowy”” | `A/2026-12-01-configurable-budget-alert-thresholds:25`, `bp:169` |
| prognoza | „jeśli dodasz tę subskrypcję, przekroczysz budżet o X zł”, `forecast` | operation/measure | „System pokazuje prognozę („jeśli dodasz tę subskrypcję, przekroczysz budżet o X zł”) przed dodaniem nowej subskrypcji.” | `prd:99`, `roadmap:84`, `A/2026-12-01-budget-forecast-before-add:7` |
| okresowy e-mail podsumowujący | „mail okresowy”, „aktywny alert” | event (nie zbudowany) | „System wysyła okresowy e-mail podsumowujący, jeśli którekolwiek alerty są aktywne” | `prd:110`, `roadmap:110` |
| PLN / grosze | „wyłącznie w PLN” | value/policy | „MVP operuje wyłącznie w PLN; subskrypcje w innych walutach użytkownik wprowadza po własnym przeliczeniu.” | `prd:157`, `bp:162` |

### Przypomnienia

| term | warianty | kind | definicja (cytat) | źródło |
|---|---|---|---|---|
| przypomnienie o końcu triala | `TRIAL_REMINDER`, „mail zbiorczy” | event | „System wysyła przypomnienie e-mail 7 dni przed końcem okresu próbnego.” | `prd:106`, `A/2026-11-16-trial-end-reminder:7` |
| okno przypomnienia | `trialReminderWindow` | policy | „`dziś ≤ trial_end_date ≤ dziś + 7`, mail podaje faktyczną liczbę dni” | `A/2026-11-16-trial-end-reminder:21`, `bp:226` |
| znacznik przypomnienia | `trial_reminder_sent_for` | value | „trzyma datę końca triala, dla której przypomnienie wyszło (albo jest właśnie wysyłane)” | `bp:227`, `A/2026-11-16-trial-end-reminder:22` |

### Konto, dostęp, role

| term | warianty | kind | definicja (cytat) | źródło |
|---|---|---|---|---|
| użytkownik | „User”, „osoba fizyczna 18+”, „właściciel” (konta) | role | „**User** — widzi wyłącznie własne dane” | `prd:145`, `prd:28` |
| konto | „konto użytkownika”, `user` | entity | (brak definicji wprost); „Izolacja kont — brak przecieku danych między kontami użytkowników.” | `prd:45`, `bp:171` |
| rejestracja | „zgody”, „oświadczenie o pełnoletności”, „akceptacja polityki prywatności” | operation | „Nowa osoba rejestruje się adresem i dwiema zgodami” | `A/2026-11-03-magic-link-sign-in:15,22`, `bp:57`, `roadmap:187` |
| magic link | „link logowania”, „magic linku” | value/operation | „Magic link jest ważny tylko przez ograniczony czas i tylko do jednorazowego użycia”; „Link działa 15 minut (…), a nowy link unieważnia poprzednie.” | `prd:56`, `prd:65`, `bp:54` |
| sesja | „wyloguj wszędzie” | entity | „Sesja trwa stałe 30 dni od utworzenia (…). `expires_at` nie jest przedłużane.” | `bp:43`, `bp:41` |
| Admin / administrator | `ADMIN` | role | „**Admin** — pełny wgląd w dane użytkowników (…). Admin tylko przegląda dane (bez edycji), blokuje i odblokowuje konta zwykłych użytkowników oraz wylogowuje je ze wszystkich urządzeń („reset dostępu”)” | `prd:146`, `prd:67` |
| Superadmin | `SUPER_ADMIN` | role | „jedna osoba, nadawana i odbierana przez operatora tak jak Admin. Ma uprawnienia admina i dodatkowo może blokować, odblokowywać i wylogowywać adminów; superadminem nie zarządza nikt.” | `prd:147`, `bp:33` |
| ranga | „user 0, admin 1, superadmin 2”, `canManage` | policy | „nikt nie zarządza sobą, a aktor musi mieć rangę wyższą niż konto” | `bp:34`, `A/2026-11-21-admin-account-management:27` |
| operator | „operator systemu”, „właściciel” (aplikacji) | role | „**operator** — właściciel i jedyna osoba utrzymująca aplikację na produkcji. Nie korzysta z osobnego interfejsu: o awariach dowiaduje się z maili alarmowych” | `prd:30`, `prd:146` |
| blokada konta | „Zablokowane konto”, `is_active = false`, `account_blocked` | state/operation | „Zablokowane konto nie może się zalogować, a jego sesje i linki logowania przestają działać.” | `prd:149`, `bp:50`, `A/2026-11-21-admin-account-management:22` |
| odblokowanie | `UNBLOCK` | operation | „odblokowanie: `is_active = true` (do zalogowania potrzebny nowy link)” | `bp:50`, `prd:149` |
| reset dostępu | „wyloguj wszędzie”, `reset-sessions`, `RESET_SESSIONS` | operation | „Tylko „wyloguj wszędzie”, konto zostaje aktywne” | `prd:146`, `A/2026-11-21-admin-account-management:23`, `bp:50` |
| audyt (admina) | `admin_audit`, akcje `VIEW`, `BLOCK`, `UNBLOCK`, `RESET_SESSIONS`, `SEARCH`, `DENIED`, `ACCOUNT_DELETED`, `ROLE_GRANTED`/`ROLE_REVOKED` | event | „każda taka akcja i każde otwarcie danych konta trafia do audytu” | `prd:146`, `bp:171–176` |
| usunięcie konta | `delete-account`, „Konto zostało usunięte” | operation | „Dane osobowe/finansowe użytkownika są usuwane lub anonimizowane w ciągu 30 dni od żądania usunięcia konta.”; realizacja: „Natychmiast, bez karencji” | `prd:131`, `A/2026-11-20-account-deletion:22`, `bp:179` |
| anonimizacja (archiwum mail) | `ANONYMIZED_RECIPIENT`, `zanonimizowano@anonymized.invalid` | operation | „Wiersze `mail` (…) Zostają jako archiwum, ale z `recipient = 'zanonimizowano@anonymized.invalid'`” | `A/2026-11-20-account-deletion:24`, `bp:179`, `CLAUDE:34` |
| izolacja kont / prywatność danych finansowych | „Guardrails” | policy | „Prywatność danych finansowych — dane subskrypcyjne/finansowe użytkownika nie są publiczne ani widoczne dla innych userów.” | `prd:44–45`, `tp:42` |
| konto nieaktywne | „brak logowania przez 12 miesięcy” | state (nie zbudowany) | „Konta nieaktywne (brak logowania) przez 12 miesięcy są zgłaszane użytkownikowi do potwierdzenia dalszego przechowywania lub usunięcia danych.” | `prd:132`, `roadmap:169` |
| logowanie hasłem | FR-003, „blokada po nieudanych próbach”, „samoobsługowe odblokowanie” | operation (nie zbudowany) | „Użytkownik może zalogować się przy użyciu e-maila i hasła (alternatywa dla magic linku).” | `prd:69`, `roadmap:123,136` |
| zaufane urządzenie / „to nie ja” | FR-027 | policy (nie zbudowany) | „link „to nie ja” w tym mailu blokuje konto (mechanizm blokady z FR-002)” | `prd:71`, `roadmap:168` |

### Operator i niezawodność (subdomena wspierająca)

| term | warianty | kind | definicja (cytat) | źródło |
|---|---|---|---|---|
| alarm (operatora) | „mail alarmowy”, „kanał alarmowy” | event | „Operator dostaje e-mail, gdy API przestaje odpowiadać albo pada w pętli restartów (…) oraz gdy zadanie cykliczne zakończy się błędem albo nie zakończy się w ciągu 26 godzin” | `prd:114`, `prd:116` |
| zadanie cykliczne | „job”, przebieg, `job_run`, wynik `success`/`partial`/`failed`/`skipped` | entity/event | „każdy przebieg zadania zostawia trwały ślad (start, koniec, wynik, liczniki)” | `prd:114`, `bp:206–210` |
| wynik wysyłki maila | `MailOutcome`: `sent`/`no_account`/`blocked`/`lookup_failed`/`send_failed`/`recipient_typo` | state | „Zadania cykliczne i wysyłka maili rozróżniają przyczyny porażki (brak konta, konto zablokowane, błąd bazy, błąd SMTP)” | `prd:124`, `bp:91–97` |
| literówka w adresie | `recipient_typo` | value | „odrzucenie adresata przez serwer pocztowy (np. relay, limit wysyłki) jest odróżnione od literówki w adresie” | `prd:116`, `bp:97` |
| odmowa | „kod przyczyny”, `Denials` | event | „wybrane odmowy 4xx (…) zostawiają linię z kodem przyczyny i nazwami pól” | `prd:118` |

---

## Lifecycles

### Subskrypcja (`trial → active → cancelled_pending → cancelled`)

Źródło główne: „Subskrypcja przechodzi przez stany trial → active → cancelled_pending → cancelled z logiką przejść między nimi” (`prd:104`).

| przejście | kto / co | warunek (cytat) | źródło |
|---|---|---|---|
| (dodanie) → dowolny z 4 | użytkownik | „Wszystkie 4 (Trial, Aktywna, W trakcie anulowania, Anulowana), domyślnie Aktywna” | `A/2026-11-11-first-subscription-in-list:24` |
| trial → active | job cyklu życia | „`trial` z `trial_end_date < dziś` → `active`, `trial_end_date := null`” | `bp:194`, `prd:104` |
| cancelled_pending → cancelled | job cyklu życia | „`cancelled_pending` z `next_billing_date < dziś` → `cancelled`” | `bp:194`, `prd:104` |
| active → active (data przesunięta) | job cyklu życia | „`active` z `next_billing_date < dziś` → data przesunięta” | `bp:194–195` |
| trial / active → cancelled_pending | użytkownik (akcja „Anuluj”) | „`CANCELLABLE_STATUSES` (`trial`, `active`) → `cancelled_pending`”; „anulowany trial kończy się z końcem triala, bez płatności (…) `next_billing_date = COALESCE(trial_end_date, next_billing_date)` i `trial_end_date = NULL`” | `bp:188`, `A/2026-11-15-subscription-lifecycle:25` |
| cancelled_pending → active | użytkownik (akcja „Przywróć”) | „`RESUMABLE_STATUSES` (`cancelled_pending`) → `active`” | `bp:188` |
| cancelled → cokolwiek | tylko edycja | „Wznowienie `cancelled` idzie tylko przez edycję.” | `bp:190` |
| dowolny → dowolny | użytkownik (edycja) | „dowolny status i daty według reguł z S-02, bez list akcji i bez przestawiania dat” | `bp:190`, `A/2026-11-15-edit-and-delete-subscription:24` |
| (dowolny) → usunięta | użytkownik | „twarde usunięcie”, „Cofnięcie usunięcia i miękkie usuwanie” poza zakresem | `prd:78`, `A/2026-11-15-edit-and-delete-subscription:45` |

Granica dnia: „przejście w dniu **po** dacie: `data < dziś`; data równa dziś nic nie zmienia” (`bp:193`). Konto zablokowane: „konta zablokowane są pomijane (…); ich zaległe przejścia nadrabia pierwszy przebieg po odblokowaniu” (`bp:197`).
Brakujące w dokumentach (unknown): przejście użytkownika `active → trial` akcją nie jest opisane (tylko edycja); `bp:227` wspomina „`trial → active → trial` z tą samą datą” jako możliwy ciąg, bez podania drogi.
Wyłączone: „status „zawieszona”; wznawianie `cancelled` akcją; historia przejść” (`A/2026-11-15-subscription-lifecycle:38`).

### Konto użytkownika

| przejście | kto | warunek / skutek (cytat) | źródło |
|---|---|---|---|
| (brak) → zarejestrowane, niepotwierdzone | gość | „`POST /auth/register` wymaga `confirmedAdult` i `acceptedPrivacyPolicy` równych `true`”; „`email_verified_at`: `NULL` do pierwszego udanego `POST /auth/verify`” | `bp:57`, `bp:56` |
| niepotwierdzone → potwierdzone | właściciel (użycie linku) | „użycie linku potwierdza zgody” | `bp:56`, `A/2026-11-03-magic-link-sign-in:23` |
| aktywne → zablokowane | admin / superadmin (wg rangi) | „blokada: `is_active = false`, usunięcie niezużytych linków i `revoked_at` wszystkich sesji konta” | `bp:50`, `prd:146` |
| zablokowane → aktywne | admin / superadmin | „odblokowanie: `is_active = true` (do zalogowania potrzebny nowy link)”; „Odblokowanie na MVP: kontakt z administratorem.” | `bp:50`, `prd:149` |
| aktywne → aktywne (sesje zakończone) | admin („reset dostępu”) | „linki i sesje jak przy blokadzie, konto zostaje aktywne” | `bp:50` |
| dowolne → usunięte | właściciel | „natychmiastowe i twarde, bez karencji”; potwierdzenie „Wpisanie własnego adresu” | `bp:179`, `A/2026-11-20-account-deletion:23` |
| aktywne → nieaktywne (12 mies.) | — | planowane, nie zbudowane | `prd:132`, `roadmap:169` |
| aktywne → zablokowane (hasło) | system | planowane (S-23, „proposed”) | `roadmap:136` |

Stan niedozwolony: „Stan, który nie pozwala na akcję, daje 409, nieznane id 404” (`bp:50`).

### Magic link i sesja (częściowe)

Magic link: wydany → użyty / wygasły / unieważniony. „Jednorazowość zapewnia atomowy `UPDATE … SET used_at = now() WHERE used_at IS NULL AND expires_at > now()`. Link działa 15 minut (…), a nowy link unieważnia poprzednie.” (`bp:54`). Sesja: utworzona → wygasła (30 dni) / unieważniona (wylogowanie, blokada, reset) → usunięta po 7 dniach (`bp:43`, `bp:49`, `bp:224`).

### Przypomnienie o trialu (na wierszu subskrypcji)

niewysłane → zarezerwowane → wysłane, albo zarezerwowane → zwolnione (porażka) → ponowione; zmiana daty końca „uzbraja przypomnienie ponownie” (`bp:227–228`, `A/2026-11-16-trial-end-reminder:23`).

### Własna kategoria

utworzona → przemianowana → usunięta (tylko pusta). „Usunąć można tylko kategorię bez subskrypcji” (`prd:86`, `prd:161`); predefiniowana nie ma przejść (`prd:86`).

### Przebieg zadania cyklicznego (operator)

start (wiersz bez `outcome`) → `success` | `partial` | `failed` | `skipped`; „proces zabity w trakcie zostawia wiersz bez `finished_at` i `outcome`” (`bp:208`, `bp:210`).

---

## Rules

| # | reguła (cytat) | wiąże terminy | zakres | źródło |
|---|---|---|---|---|
| R1 | „User — widzi wyłącznie własne dane; informacje o subskrypcjach i finansach nie są publiczne ani widoczne dla innych userów.” | użytkownik, subskrypcja, konto | policy | `prd:145`, `prd:44–45` |
| R2 | „Cudze i nieistniejące → to samo 404” (subskrypcja); „cudza kategoria daje ten sam 400 co nieistniejąca” | subskrypcja, kategoria | policy | `A/2026-11-15-edit-and-delete-subscription:23`, `bp:151` |
| R3 | „Magic link jest ważny tylko przez ograniczony czas i tylko do jednorazowego użycia” | magic link | entity | `prd:56` |
| R4 | „nowy link unieważnia poprzednie” / „Działa tylko najnowszy” | magic link | entity | `bp:54`, `A/2026-11-03-magic-link-sign-in:27` |
| R5 | „`POST /auth/register` i `POST /auth/request-link` odpowiadają tak samo (202), niezależnie od tego, czy adres ma konto.” Wyjątek: „ujawnia się tylko to, że adres jest zablokowany, a adres aktywny i nieznany dostają tę samą odpowiedź” | konto, blokada | policy | `bp:58`, `prd:149` |
| R6 | „Zablokowane konto nie może się zalogować, a jego sesje i linki logowania przestają działać.” | blokada, sesja, magic link | entity (konto) | `prd:149` |
| R7 | „Joby i maile pomijają zablokowane konta (poza mailami o samej blokadzie, odblokowaniu i resecie).” | blokada, zadanie cykliczne, przypomnienie | policy | `prd:149`, `bp:91`, `bp:197` |
| R8 | „mail o blokadzie (najwyżej raz na godzinę, żeby powtarzane próby nie zalewały skrzynki)” | blokada, mail | policy | `prd:149`, `bp:58` |
| R9 | „Nikt nie zarządza własnym kontem.”; „superadminem nie zarządza nikt” | admin, superadmin, ranga | policy | `prd:146–147`, `bp:34` |
| R10 | „`SUPER_ADMIN` ma co najwyżej jedno konto” | superadmin | policy | `bp:33`, `prd:147` |
| R11 | „Rolę admina nadaje ręcznie operator systemu poza aplikacją — nie ma samorejestracji jako administrator.”; „Nie ma API do nadawania ani odbierania ról.” | admin, operator | policy | `prd:146`, `bp:33` |
| R12 | „Admin tylko przegląda dane (bez edycji)”; „każda taka akcja i każde otwarcie danych konta trafia do audytu” | admin, audyt | policy | `prd:146` |
| R13 | „API nie pokazuje innym, kto jest superadminem.” | superadmin | policy | `prd:147`, `bp:34` |
| R14 | Subskrypcja wymaga pól: „nazwa, kategoria, kwota w PLN, cykl (…), forma płatności (…), status, data końca okresu próbnego (dla subskrypcji w trialu) i data następnego rozliczenia” | subskrypcja | entity | `prd:74` |
| R15 | „Następne rozliczenie zawsze wymagane; koniec trialu tylko i zawsze przy Trial; rozliczenie ≥ koniec trialu; przeszłość dozwolona” | data końca triala, data rozliczenia, trial | entity | `A/2026-11-11-first-subscription-in-list:25`, `bp:149` |
| R16 | Kwota „0–99 999,99 zł, 2 miejsca” | kwota | value | `A/2026-11-11-first-subscription-in-list:26`, `bp:168` |
| R17 | „Obsługa wielu walut” poza zakresem: „MVP operuje wyłącznie w PLN” | kwota | policy | `prd:157` |
| R18 | Usunięcie subskrypcji „odrębne od anulowania subskrypcji przez cykl życia” | usunięcie, anulowanie | entity | `prd:78` |
| R19 | „trial → active po dacie końca okresu próbnego; cancelled_pending → cancelled po dacie następnego rozliczenia” | statusy | entity | `prd:104` |
| R20 | „przejście w dniu **po** dacie: `data < dziś`” | „dziś”, statusy | entity | `bp:193` |
| R21 | „Daty rozliczeń aktywnych subskrypcji nigdy nie zostają w przeszłości dłużej niż do najbliższego przebiegu joba.” | data rozliczenia, active | entity | `A/2026-11-15-subscription-lifecycle:68` |
| R22 | „„Dziś” aplikacji: dzień kalendarzowy w `APP_TIME_ZONE = 'Europe/Warsaw'` (…) Nigdy ze strefy procesu ani sesji bazy” | „dziś” | policy | `bp:191` |
| R23 | Kategorie predefiniowane się nie zmieniają; „Usunąć można tylko kategorię bez subskrypcji; próba usunięcia niepustej kończy się czytelnym komunikatem (nie błędem serwera) i nie rusza jej subskrypcji” | kategoria | entity | `prd:86`, `prd:161` |
| R24 | „unikalność nazw, progi duplikatów (FR-009) i limity budżetu (FR-010) pozostają spójne” — „próg duplikatów i limit budżetu usuwanej kategorii nie zostają osierocone” | kategoria, próg, limit | entity | `prd:86`, `roadmap:204` |
| R25 | Unikalność nazwy kategorii „bez wielkości liter”, w obrębie „domyślne + własne użytkownika”; „nazwa używana przez inne konto jest wolna” | kategoria | entity | `bp:154`, `bp:152` |
| R26 | „Sumy miesięczne i roczne na dashboardzie są zgodne z ręcznym wyliczeniem dla 100% wprowadzonych subskrypcji.” | suma, wspólny mianownik | policy | `prd:36`, `tp:45` |
| R27 | „„aktywne” subskrypcje to `COUNTED_STATUSES` (`trial`, `active`, `cancelled_pending`) (…) Ta sama definicja obowiązuje w S-07 (duplikaty) i S-08 (limity)” | aktywne, suma, duplikat, limit | policy | `bp:159` |
| R28 | „miesięcznie = suma kwot miesięcznych zaokrąglonych per subskrypcja (…) nigdy suma roczna podzielona przez 12” | suma miesięczna | policy | `bp:160` |
| R29 | „Limit jest miesięczny i porównywany z tą samą sumą `monthly`, którą pokazuje `/subscriptions/totals` (…), więc alert nie rozjedzie się z kwotą.” | limit, suma, alert | policy | `bp:168` |
| R30 | Prognoza musi liczyć jak alert: „reguła musi liczyć tak samo jak alert z S-08 (…), inaczej prognoza i alert po zapisie powiedzą co innego”; „Przed zapisem widać, czy i o ile limit zostanie przekroczony, a po zapisie alerty mówią to samo.” | prognoza, alert | policy | `roadmap:92`, `A/2026-12-01-budget-forecast-before-add:67` |
| R31 | „zmiana danych wymusza ponowne przeliczenie budżetu i analizy duplikatów”; realizacja: „Liczone przy odczycie (…), więc FR-005 działa bez zapisanego stanu flagi” | edycja, alert, duplikat | policy | `prd:76`, `bp:167` |
| R32 | Progi alertu: „0–100%, do 2 miejsc po przecinku, ostrzeżenie < alarm”; „Konto bez ustawionych progów działa dokładnie jak dziś” (80/100) | progi alertu | entity (budżet) | `A/2026-12-01-configurable-budget-alert-thresholds:23,15`, `bp:169` |
| R33 | „Suma limitów kategorii może przekraczać limit całościowy: API tego nie blokuje” | limit | entity (budżet) | `bp:168`, `A/2026-11-17-budget-limits-and-alerts:26` |
| R34 | „Wydatki 0 zł — zawsze brak alertu, także przy limicie 0”; „Limit 0 jest dozwolony: pierwszy wydany grosz to `exceeded`” | limit, alert | entity | `A/2026-11-17-budget-limits-and-alerts:24`, `bp:169` |
| R35 | „Próg 0 i brak subskrypcji — brak flagi; pierwsza subskrypcja → od razu czerwony”; zakres progu „0–99” | próg duplikatów | entity | `A/2026-11-17-category-duplicate-warning:24–25` |
| R36 | `PUT /budget` „jest atomowy (…) Jedna nieznana lub cudza kategoria daje 400 dla całej prośby, bez zapisu” | budżet, kategoria | entity | `bp:170` |
| R37 | Przypomnienie „dokładnie raz na datę końca triala”; „Drugi przebieg ani restart nie wysyła ponownie. Przesunięcie daty końca w edycji uzbraja przypomnienie od nowa.” | przypomnienie, data końca triala | entity | `A/2026-11-16-trial-end-reminder:7,15`, `roadmap:194` |
| R38 | „Joby mają być idempotentne i przetwarzać wszystko, co zaległe (…) Nie zakładamy, że poprzednie uruchomienie się odbyło.” | zadanie cykliczne | policy | `lessons:27` |
| R39 | „Mail tylko na adres istniejącego konta”: `sendToUser` „przed wysyłką sprawdza, czy w `user` jest wiersz z adresem `to`, od S-09 z `is_active = true`” | mail, konto | policy | `bp:91`, `CLAUDE:34` |
| R40 | Usunięcie konta: „po usunięciu jego dane i adres nie istnieją w żadnej tabeli aplikacji (archiwum `mail` ma znacznik)”; „Na adres usuniętego konta nie wychodzi żaden mail.” | usunięcie konta, anonimizacja | policy | `A/2026-11-20-account-deletion:75–76`, `bp:171` |
| R41 | „każda tabela z `user_id` ma `ON DELETE CASCADE`”; wyjątek `admin_audit` „trzyma same id (…) przeżywa usunięcie obu kont” | konto, audyt | policy | `bp:171` |
| R42 | Mail alarmowy operatora: „nie zawiera danych użytkowników — tylko zadanie, dzień, wynik i liczniki” | alarm, operator | policy | `prd:115`, `bp:212` |
| R43 | Odmowy w logu „bez wartości, adresów e-mail, tokenów i parametrów zapytania — z limitem” | odmowa | policy | `prd:118` |
| R44 | „MVP zakłada pojedynczego użytkownika na konto.” | konto | policy | `prd:154` |

---

## Multiple meanings

| słowo | znaczenie 1 | znaczenie 2 (i dalsze) | uwaga |
|---|---|---|---|
| **„aktywna / aktywne”** | status `active` subskrypcji, etykieta „Aktywna” (`A/2026-11-11-first-subscription-in-list:24`) | „aktywne” subskrypcje = `COUNTED_STATUSES` (`trial`, `active`, `cancelled_pending`) (`bp:159`; „próg liczby aktywnych subskrypcji” `prd:91`, „suma aktywnych subskrypcji” `prd:97`) | (3) konto aktywne = `is_active` (`bp:50`, „każdy aktywny użytkownik” `A/2026-11-16-trial-end-reminder:15`); (4) „aktywny alert” (`roadmap:110`, definicja otwarta `roadmap:78`); (5) „Konta nieaktywne (brak logowania)” (`prd:132`) — inne niż zablokowane. Najsilniejsza kolizja języka w dokumentach. |
| **„próg”** | próg duplikatów: liczba subskrypcji w kategorii (`prd:91`, `bp:167`) | próg alertu budżetowego: procent limitu, W/A (`prd:101`, `bp:169`) | Oba w tym samym widoku `/budget` i tym samym `budget_settings` (`bp:165`, `bp:169`). |
| **„alert” / „alarm”** | alert użytkownika (budżet, duplikaty) widoczny na dashboardzie (`prd:97`, `prd:136`) | alarm operatora — mail o awarii (`prd:41`, `prd:114`) | (3) `alarm` jako stan alertu budżetowego, „Przekroczono próg alarmowy” (`A/2026-12-01-configurable-budget-alert-thresholds:25`). Granica kontekstów produkt ↔ operator. |
| **`reached` / `exceeded`** | stany ostrzeżenia o duplikatach: liczba = próg / > próg (`bp:167`) | stany alertu budżetowego: wydatki = limit / > limit (`bp:169`) | Te same nazwy, różne miary (liczba vs grosze). |
| **„blokada / zablokowane”** | blokada konta przez admina, `is_active = false` (`prd:149`) | planowana blokada po nieudanych hasłach (S-23) tym samym mechanizmem (`roadmap:144`) | Dokumenty używają też „blokady” technicznie (blokada wiersza `pessimistic_write` `bp:49`, „blokada powtórzeń” alarmów `prd:116`) — nie-domenowe. |
| **„reset dostępu”** | PRD: „odblokowanie, reset dostępu, gdy zawiodą standardowe opcje odzyskiwania” (`prd:146`, `prd:67`) | zawężone w S-09 do „Tylko „wyloguj wszędzie”, konto zostaje aktywne” (`A/2026-11-21-admin-account-management:23`) | PRD l. 146 w wersji v2 już mówi „wylogowuje je ze wszystkich urządzeń („reset dostępu”)”. |
| **„operator” / „właściciel”** | operator = persona utrzymująca aplikację (`prd:30`) i ten, kto nadaje role (`prd:146`) | „właściciel” = właściciel konta/skrzynki (`prd:149`, `bp:57`) | `prd:30` używa „właściciel” także dla operatora („właściciel i jedyna osoba utrzymująca aplikację”). |
| **„domyślne / domyślny”** | kategorie domyślne = predefiniowane (`bp:151`) | domyślny próg duplikatów konta (`bp:166`) i domyślne progi alertu 80/100 (`bp:169`) | — |
| **„anulowanie”** | akcja użytkownika → `cancelled_pending` (`bp:188`) | status końcowy „Anulowana” = `cancelled` (`A/2026-11-11-first-subscription-in-list:24`) | „W trakcie anulowania” vs „Anulowana”. |
| **„dashboard”** | kolumna sum w powłoce (każda strona zalogowanego) (`A/2026-11-15-dashboard-cost-totals:27`) | osobna strona `/dashboard` od S-07 (`A/2026-11-17-category-duplicate-warning:27`) | PRD (`prd:82`, `prd:91`) mówi „na dashboardzie” bez rozróżnienia. |

---

## Conflicting statements

| temat | starsze | nowsze | uwaga |
|---|---|---|---|
| Domyślny próg duplikatów | „domyślnie: 2” (`shape:127`, 2026-09-25); „domyślnie 2” (`A/2026-11-17-category-duplicate-warning:8,29`); Done S-07 „(domyślnie 2)” (`roadmap:195`) | „domyślnie: 3; zmienione z 2 w S-07” (`prd:91`, PRD v2); „bez wiersza 3” (`bp:166`); „PRD FR-009 wyrównany do kodu: 3” (`A/2026-11-24-own-category-rename-and-delete:30`) | **Newest: 3.** `roadmap:195` (wpis Done) nadal mówi 2. |
| Kolor/znaczenie „równo 100% limitu” | „≥ 100% czerwony (= 100% „wykorzystano”, > 100% „przekroczono”)” (`A/2026-11-17-budget-limits-and-alerts:22`, S-08) | „W całej aplikacji równo 100% jest pomarańczowe, czerwone jest tylko przekroczenie” (`A/2026-12-01-budget-forecast-before-add:15,24`, S-19, 2026-12-01); S-20 dodaje czerwony `alarm` ponad A% (`A/2026-12-01-configurable-budget-alert-thresholds:25`) | **Newest: S-20** (`bp:169`: `reached` „osiągalne tylko przy A = 100”). |
| Progi alertu budżetowego stałe vs konfigurowalne | „progi zostają stałe (80%/100%) w MVP” (`prd:98`); baseline „progi alertu budżetowego 80/100% stałe w kodzie” (`roadmap:71`, stan 2026-11-30) | S-20 done: „użytkownik ustawia własne progi” (`roadmap:50,97,208`), `bp:169` | **Newest: konfigurowalne (S-20)**; `roadmap:71` (Baseline) i `prd:98` (komentarz Socrates) są nieaktualne. |
| Liczba stanów ostrzeżenia o duplikatach | FR-009: flaga „po przekroczeniu” progu (`prd:91`) | dwa stany: „liczba = próg (≥ 1) → pomarańczowy „osiągnięto”; liczba > próg → czerwony „przekroczono”” (`A/2026-11-17-category-duplicate-warning:23`); brief sam stwierdza: „PRD zostaje bez zmian” (`:74`) | **Newest: dwa stany** (`bp:167`). |
| „Status kategorii” w regule biznesowej | „Wynikiem jest zmiana statusu poszczególnych kategorii subskrypcji” (`prd:138`) | „Liczone przy odczycie (…), więc FR-005 działa bez zapisanego stanu flagi” (`bp:167`) | Inference: PRD sugeruje stan zapisywany, nowsze dokumenty — wyliczany. Nie sprzeczność wprost. |
| Termin usunięcia danych | NFR: „usuwane lub anonimizowane w ciągu 30 dni od żądania” (`prd:131`) | usunięcie natychmiastowe, ale „Kopie bazy trzymają dane usuniętego konta do 180 dni, czyli dłużej niż NFR „30 dni” (decyzja właściciela…)” (`A/2026-11-20-account-deletion:66`) | Dokument sam nazywa rozjazd; świadoma decyzja. |
| Dodawanie subskrypcji na telefonie | „na telefonie dodawanie na `/subscriptions/new`” (`A/2026-11-11-first-subscription-in-list:16,30`) | „Adding a subscription has no route of its own: it is one "adding" state on `/subscriptions`” (`CLAUDE:18`) | **Newest: CLAUDE.md** (UI, niska waga domenowa). |
| Odblokowanie konta | „Odblokowanie na MVP: kontakt z administratorem.” (`prd:149`) | S-23 (proposed): „właściciel odblokowuje je sam, bez administratora” (`roadmap:136`) | Plan, nie zbudowane; S-23 zakłada, że link nie obejmie blokady admina „(raczej nie)” (`roadmap:143`). |
| Komunikat dla zablokowanego vs jednakowa odpowiedź | S-01: „Neutralne komunikaty (…) aplikacja nie ujawnia, czy adres ma konto” (`A/2026-11-03-magic-link-sign-in:15,25`) | „To świadomy wyjątek od zasady jednakowej odpowiedzi dla każdego adresu” (`prd:149`, S-09) | Wyjątek dodany świadomie; nowsze obowiązuje. |
| Wgląd admina w finanse | MVP: „pełny wgląd” (`prd:146`) | „zawężenie widoczności admina (…) rozważane jako możliwe ograniczenie w v2” (`prd:146`) | Otwarte, nie rozstrzygnięte w przeczytanych dokumentach. |

---

## Unknowns

- **Definicja „aktywnego alertu”** dla maila okresowego (FR-015 / S-21) — dokumenty mówią, że powstanie w S-21: „definicja „aktywnego alertu” dla maila okresowego w S-21” (`roadmap:78`); częstotliwość i rezygnacja otwarte (`roadmap:117`).
- **Logowanie hasłem** (FR-003, S-22/S-23): minimalne wymagania hasła, wylogowanie innych sesji, liczba prób przed blokadą — otwarte (`roadmap:130`, `roadmap:143`).
- **Błędy z przeglądarki do API** — PRD Open Question #2, owner: user (`prd:162`).
- **Termin „konto”** nie ma w dokumentach definicji wprost (szukane w `prd`, `shape`, `bp` „Role”/„Sesja”/„Dane domenowe”); jest używany jako oczywisty.
- **Przejście `active → trial`**: wspomniane jako możliwe (`bp:227`), droga (edycja?) nieopisana — inference: przez `PUT` (`bp:190` „dowolny status”).
- **`cancelled_pending` w sumach i limitach**: świadoma decyzja, ale dokumenty same zgłaszają ryzyko niezrozumienia: „`cancelled_pending` wlicza się do sumy rocznej jako pełen rok” (`A/2026-11-15-dashboard-cost-totals:68`), „Użytkownik może się tego nie spodziewać” (`A/2026-11-17-category-duplicate-warning:73`).
- **Prognoza przy anulowaniu/wznowieniu** — poza zakresem S-19 (`A/2026-12-01-budget-forecast-before-add:41`); czy reguła ma obowiązywać — nie ustalono.
- Nie przeczytano pełnych `plan.md`/`research.md`/`reviews/` ani raportów audytu — terminy operatora (np. kody odmów) mogą mieć tam dokładniejsze definicje.

## Commands run

- `cat` 0-sources.md, 0-documents.md, skill brief (`Read`)
- `cat -n` prd.md, shape-notes.md, roadmap.md
- `grep -n "^#"` + `awk` zakresy linii w backend-patterns.md (26–104, 144–236)
- `ls` / `grep` tytułów `change.md` w `context/archive/*`, `wc -l` briefów i planów
- `cat -n` / `awk` 14 plików `plan-brief.md`
- `grep -n` lessons.md (reguły), test-plan.md (nagłówki, §2 l. 30–49), CLAUDE.md, roadmap.md („aktywn”), briefy („Aktywna”)
