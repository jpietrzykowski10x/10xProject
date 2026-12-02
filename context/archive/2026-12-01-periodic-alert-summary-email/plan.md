# Miesięczny e-mail z aktywnymi alertami (S-21) — plan implementacji

## Overview

Użytkownik, u którego są aktywne alerty (wszystko, co frontend pokazuje jako ostrzeżenie albo alarm limitu i duplikatów),
dostaje raz w miesiącu, 1. dnia, e-mail z ich podsumowaniem i linkiem do aplikacji (FR-015). Bez aktywnych alertów
mail nie wychodzi. Mail można wyłączyć przełącznikiem „Włącz powiadomienia mailowe” na `/account`; domyślnie jest
włączony dla nowych i istniejących kont.

## Current State Analysis

Na podstawie `context/changes/periodic-alert-summary-email/research.md`:

- Wzorzec joba z mailem: przypomnienie o trialu (`be/subscriptions/trial-reminder.scheduler.ts:17,39,59-80`,
  `be/subscriptions/services/trial-reminder.service.ts:56-74,149-246`, treść i raport `be/subscriptions/trial-reminder.ts:67-145`):
  cron z `APP_TIME_ZONE`, przebieg startowy w tle, flaga przeciw nakładaniu, `JobRunService.track`
  (`be/jobs/job-run.service.ts:95-194`), rezerwacja znacznika przed wysyłką i zwolnienie przy porażce, wyniki
  `sendToUser` (`be/mail/services/mail.service.ts:124-161`).
- Stany alertów liczy `SubscriptionsService.totals(userId)` (`be/subscriptions/services/subscriptions.service.ts:173-193`)
  → `costTotals` (`be/subscriptions/cost-totals.ts:91-142`): `budgetAlert` limitu całościowego i, dla każdej kategorii
  z wliczaną subskrypcją, `duplicateWarning` i `budgetAlert` (`be/subscriptions/subscription.types.ts:82-103`).
  `SubscriptionsModule` eksportuje `SubscriptionsService` (`be/subscriptions/subscriptions.module.ts:48`).
- `/health` oznacza job jako `stale` po 26 h bez przebiegu (`be/jobs/job-health.ts:6`), więc job musi biec codziennie.
- Preferencji konta nie ma: `user` ma tylko `email`, `is_active`, `email_verified_at`, `consents_accepted_at`,
  `privacy_policy_version`, `created_at` (`be/users/entities/user.entity.ts:19-34`); `budget_settings` wprost nie przyjmuje
  preferencji spoza budżetu (`be/subscriptions/entities/budget-settings.entity.ts:19`). Moduł `users` nie ma kontrolera.
- `/account` ma dziś adres i „Usuń konto” (`fe/pages/account/account.html`).
- Polskie teksty stanów są tylko we froncie (`fe/subscriptions/subscription-labels.ts:177-302`); backend ma `formatPln`
  (`be/shared/money/grosze.ts:18-21`), nie ma `polishPlural`.

Skróty: `be/` = `backend-subtracker/src/`, `fe/` = `frontend-subtracker/src/app/`.

## Desired End State

- `user` ma `alert_summary_emails boolean NOT NULL DEFAULT true` i `alert_summary_sent_for date NULL`.
- `GET /account/settings` → `{ alertSummaryEmails: boolean }`, `PUT /account/settings` z `{ alertSummaryEmails: boolean }`
  (tylko zalogowany, tylko własne konto).
- Job `alert-summary` biegnie codziennie o 09:00 Europe/Warsaw i przy starcie (w tle); w pierwszym przebiegu od 1. dnia
  miesiąca rozpatruje każde aktywne konto założone przed 1. dniem tego miesiąca i wysyła mail tym, które mają
  przełącznik włączony i co najmniej jeden aktywny alert. Pominięte dni nadrabia; nie wysyła drugi raz w tym samym
  miesiącu.
- Na `/account` jest sekcja „Powiadomienia” z przełącznikiem, który zapisuje się od razu.

Weryfikacja: testy jednostkowe i e2e obu aplikacji, test w przeglądarce przełącznika, ręczny podgląd maila.

### Key Discoveries:

- Wzorzec trial-reminder jest zapisany w archiwum jako wzór „dla FR-015” (`context/archive/2026-11-16-trial-end-reminder/plan.md:55,219`).
- Progi alertu z S-20 obowiązują też w mailu (`context/archive/2026-12-01-configurable-budget-alert-thresholds/plan.md:42`) —
  użycie `totals()` gwarantuje te same stany co dashboard.
- Pad procesu między rezerwacją a wysyłką gubi mail jednego użytkownika — świadomie przyjęte ryzyko wzorca (`bp:229`,
  potwierdzone przez właściciela 2026-12-01).

## What We're NOT Doing

- Nagłówek `List-Unsubscribe` i publiczny link rezygnacji bez logowania (decyzja: link do `/account`).
- Wysyłka częściej niż raz w miesiącu ani od razu po pojawieniu się alertu.
- Zapisywanie stanów alertów albo różnicy względem poprzedniego maila — mail pokazuje stan w chwili wysyłki.
- Mail do kont zablokowanych (nie są w kolejce; po odblokowaniu dostają podsumowanie przy najbliższym przebiegu).
- Konfiguracja DKIM/DMARC (krok właściciela, poza kodem; zapisany w `fyi/todo-next.txt`).
- Wspólny moduł tekstów front/back — teksty stanów w mailu są w backendzie, zgodne słowo w słowo z frontem i pilnowane testem.

## Implementation Approach

Reguła miesiąca (kalendarz Europe/Warsaw, `M` = pierwszy dzień bieżącego miesiąca):

- konto jest **w kolejce** za `M`, gdy `is_active = true`, `created_at < M` (w strefie aplikacji) i
  `alert_summary_sent_for IS DISTINCT FROM M`;
- przebieg rezerwuje konto warunkowym `UPDATE … SET alert_summary_sent_for = M … RETURNING` (jak przypomnienia),
  potem:
  - przełącznik wyłączony → nic, znacznik zostaje (konto rozpatrzone),
  - brak aktywnych alertów → nic, znacznik zostaje,
  - są alerty → mail; wynik `sendToUser` jak w przypomnieniach: `sent` / `recipient_typo` zostawiają znacznik,
    `no_account` / `blocked` zostawiają znacznik (konto i tak poza kolejką), `send_failed` / `lookup_failed` / wyjątek
    zwalniają znacznik (następny przebieg spróbuje ponownie).

Przykład: konto założone 10 listopada, alert od 15 grudnia. 1 grudnia: w kolejce, brak alertu → znacznik 2026-12-01,
bez maila. 15 grudnia: poza kolejką. 1 stycznia: w kolejce, alert → mail. Włączenie przełącznika 20 grudnia → mail
dopiero 1 stycznia. Konto założone 20 grudnia nie jest w kolejce za grudzień (`created_at` nie jest przed 2026-12-01);
pierwszy raz trafia do kolejki 1 stycznia (`created_at < 2027-01-01`).

**Aktywny alert** (decyzja właściciela): stan limitu całościowego albo limitu kategorii `near`, `alarm`, `reached`,
`exceeded` oraz ostrzeżenie o duplikatach `reached`, `exceeded` — wszystko poza `none`, czyli wszystko, co frontend
pokazuje kolorem.

## Critical Implementation Details

- **Strefa czasu:** `M` i porównanie z `created_at` liczy się w `APP_TIME_ZONE` (helpery `be/shared/date/`), nigdy
  w strefie procesu ani bazy (`bp:191`); serwis dostaje „dziś” w parametrze, jak `sendDue(today)`, żeby testy mogły
  podać dowolny dzień.
- **Start w tle:** przebieg startowy joba z mailem idzie w tle (`void this.run('startup')`), żeby SMTP nie opóźniał
  health-checku deployu; pomocnik e2e i test `/health` muszą czekać na `idle()` nowego schedulera
  (`test/support/e2e-app.ts:260-262`, `test/jobs/health.e2e-spec.ts`).

## Phase 1: Preferencja konta w API

### Overview

Kolumny preferencji i znacznika w `user` oraz odczyt i zapis przełącznika przez API.

### Changes Required:

#### 1. Kolumny w `user`

**File**: `be/users/entities/user.entity.ts`, nowa migracja w `be/database/migrations/`

**Intent**: Przełącznik i znacznik miesiąca przy koncie; brak osobnej tabeli, bo to jedna wartość na konto, a kaskadę
przy usunięciu konta daje sam wiersz `user`.

**Contract**: `alertSummaryEmails` (`alert_summary_emails boolean NOT NULL DEFAULT true`) i `alertSummarySentFor`
(`alert_summary_sent_for date NULL`, w TS `string | null` jak inne daty dnia). Migracja `AlertSummaryEmails` wygenerowana
względem `subtracker-db` i uruchomiona; istniejące konta dostają `true` z `DEFAULT`. Indeks: częściowy albo zwykły
tylko jeśli zapytanie kolejki go potrzebuje (`lessons.md`: indeks tylko pod zapytanie) — decyzja implementującego po
spojrzeniu na plan zapytania; bez indeksu, gdy tabela `user` jest skanowana raz dziennie.

#### 2. Endpoint ustawień konta

**File**: nowy kontroler i serwis w `be/users/` (np. `controllers/account-settings.controller.ts`, `services/account-settings.service.ts`), DTO, rejestracja w `be/users/users.module.ts`; `test/routes.e2e-spec.ts`

**Intent**: Zalogowany użytkownik czyta i zmienia swój przełącznik; trasa po angielsku (`lessons.md`).

**Contract**: `GET /account/settings` → `200 { alertSummaryEmails: boolean }` z nagłówkiem `Cache-Control: no-store`;
`PUT /account/settings` z `{ alertSummaryEmails: boolean }` (DTO: `IsBoolean`, pole wymagane; globalna walidacja odrzuca
nadmiarowe pola) → `200 { alertSummaryEmails }`. Oba wymagają sesji (bez `@Public()`), działają na `user.id` z sesji,
nigdy z ciała. Wpis obu tras w `test/routes.e2e-spec.ts` z dostępem `session`.

#### 3. Testy API

**File**: nowy `test/users/account-settings.e2e-spec.ts` (albo w `test/auth/`, wg konwencji katalogów), `test/auth/account-deletion.e2e-spec.ts` (bez zmian w liczeniu, kolumny są w `user`)

**Intent**: Kontrakt przez HTTP.

**Contract**: nowe konto → `alertSummaryEmails: true`; `PUT false` → zapisane i zwrócone, kolejny `GET` → `false`;
`PUT` z `"false"` (napis), bez pola albo z polem dodatkowym → 400 bez zmiany; bez sesji → 401; zmiana jednego konta
nie zmienia drugiego.

### Success Criteria:

#### Automated Verification:

- Migracja wygenerowana i zastosowana na `subtracker-db`: `npm run migration:show` pokazuje `AlertSummaryEmails` jako wykonaną (z `backend-subtracker/`)
- Testy jednostkowe backendu przechodzą: `npm test` (z `backend-subtracker/`)
- Testy e2e backendu przechodzą: `npm run test:e2e` (z `backend-subtracker/`)
- Lint i build backendu bez błędów: `npm run lint` i `npm run build` (z `backend-subtracker/`)

---

## Phase 2: Job miesięcznego podsumowania

### Overview

Codzienny job `alert-summary` z regułą miesiąca, rezerwacją znacznika, mailem i rejestracją w `/health`.

### Changes Required:

#### 1. Reguła miesiąca i lista alertów

**File**: nowy `be/subscriptions/alert-summary.ts` (+ spec)

**Intent**: Czyste funkcje: pierwszy dzień miesiąca dla „dziś”, wybór aktywnych alertów z odpowiedzi `totals()`
i treść maila — testowalne bez bazy.

**Contract**: `summaryMonth(today: string): string` (pierwszy dzień miesiąca `YYYY-MM-01`); `activeAlerts(totals:
CostTotalsResponse)` → lista pozycji: limit całościowy (gdy `budgetAlert ≠ none`) i kategorie z `budgetAlert ≠ none`
albo `duplicateWarning ≠ none`, w kolejności odpowiedzi `totals`; pusta lista = brak maila. `alertSummaryMail(...)` →
`MailContent { subject, text, html }`:
- temat „SubTracker: podsumowanie alertów”;
- dla limitu całościowego: napis stanu i „wydatki z limitu” (`formatPln`), np. „Limit całościowy: Przekroczono limit
  (130,00 zł z 120,00 zł)”;
- dla kategorii: nazwa, stan limitu (jak wyżej) i/lub ostrzeżenie o duplikatach „Osiągnięto próg: 3 z 3” /
  „Przekroczono próg: 4 z 3”;
- napisy stanów słowo w słowo jak `BUDGET_ALERT_LABELS` we froncie: „Zbliżasz się do limitu”, „Przekroczono próg
  alarmowy”, „Wykorzystano limit”, „Przekroczono limit”;
- link do `${FRONTEND_URL}/dashboard` i stopka „Wyłącz te maile w ustawieniach konta: ${FRONTEND_URL}/account”;
- każda wartość w HTML przez `escapeHtml` (`be/mail/escape-html.ts`), także nazwy kategorii i adresy.
Raport joba wzorem `trialReminderReport`: `partial`, gdy któryś użytkownik nie dostał maila z powodu porażki;
`failed`, gdy porażki są, a żaden mail nie wyszedł.

#### 2. Serwis i scheduler

**File**: nowy `be/subscriptions/services/alert-summary.service.ts`, `be/subscriptions/alert-summary.scheduler.ts`, `be/subscriptions/subscriptions.module.ts`; `be/mail/mail.types.ts`

**Intent**: Job według wzorca przypomnień, z regułą miesiąca z „Implementation Approach”.

**Contract**: `AlertSummaryService.sendDue(today: string)` — kolejka i rezerwacja dzielą jedną funkcję warunków;
per użytkownik: rezerwacja, przełącznik, `SubscriptionsService.totals(userId)`, `activeAlerts`, wysyłka
`sendToUser(MailType.ALERT_SUMMARY, …)`, obsługa wyników jak w „Implementation Approach”; błąd jednego konta nie
zatrzymuje reszty; logi z UUID i kodem, bez adresów. Liczniki m.in. `usersQueued`, `usersMailed`, `usersWithoutAlerts`,
`usersOptedOut`, `usersFailed`. `MailType.ALERT_SUMMARY = 'ALERT_SUMMARY'` (≤ 30 znaków), poza `ACCOUNT_ACCESS_MAIL_TYPES`.
Scheduler: cron `'0 9 * * *'` z `APP_TIME_ZONE`, przebieg startowy w tle, flaga `running` + `recordSkipped`,
`JobRunService.track('alert-summary', …)`, `idle()`. `JOB_NAMES` + `'alert-summary'` (`be/jobs/job-run.types.ts:2`).

#### 3. Testy

**File**: `be/subscriptions/alert-summary.spec.ts`, nowy `test/subscriptions/alert-summary.e2e-spec.ts`; listy jobów w `be/health/health.controller.spec.ts`, `be/jobs/job-health.spec.ts`, `be/watchdog/run-watchdog.spec.ts`, `test/jobs/health.e2e-spec.ts`; `test/support/e2e-app.ts` (`idle()`)

**Intent**: Reguła miesiąca, treść maila i job przez bazę i fałszywy transport (wzór `test/subscriptions/trial-reminder.e2e-spec.ts`).

**Contract**: unit: `summaryMonth` dla 1. i ostatniego dnia miesiąca; `activeAlerts` dla wszystkich stanów (`none`
pomijany, każdy inny w liście) i dla konta bez alertów; treść maila zawiera napisy stanów, kwoty, link do `/dashboard`
i `/account`, nazwa kategorii z `<` jest escapowana. e2e (serwis wołany z „dziś”): konto z alertem → jeden mail;
drugi przebieg tego samego dnia i przebieg 15. dnia → bez maila; konto bez alertów → bez maila, ale rozpatrzone
(alert dodany później nie daje maila w tym miesiącu); przełącznik wyłączony → bez maila; konto założone w bieżącym
miesiącu → poza kolejką; konto zablokowane → poza kolejką; `failMailTo` → znacznik zwolniony, kolejny przebieg wysyła;
następny miesiąc → znowu mail; stany progów z S-20 (np. W=60, A=90) dają `alarm` w mailu.

#### 4. Dokumentacja

**File**: `CLAUDE.md` (Architecture: scheduled jobs, `/account/settings`), `context/foundation/backend-patterns.md` (sekcja „Cykl życia i zadania cykliczne”), `deploy/mydevil/README.md:240,528` („cztery joby” → pięć)

**Intent**: Opisy zgodne z nowym jobem i trasą.

**Contract**: job `alert-summary` (09:00, start w tle, reguła miesiąca, znacznik `alert_summary_sent_for`, przyjęte
ryzyko pada procesu), trasa `/account/settings`; edycja poza blokiem `10x-cli` w `CLAUDE.md`.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe backendu przechodzą: `npm test` (z `backend-subtracker/`)
- Testy e2e backendu przechodzą: `npm run test:e2e` (z `backend-subtracker/`)
- Lint i build backendu bez błędów: `npm run lint` i `npm run build` (z `backend-subtracker/`)

#### Manual Verification:

- Podgląd maila (tekst i HTML) wygenerowanego dla konta z alertem limitu całościowego, alertem kategorii i ostrzeżeniem o duplikatach jest czytelny, a linki prowadzą do `/dashboard` i `/account`

---

## Phase 3: Przełącznik na `/account`

### Overview

Sekcja „Powiadomienia” na stronie konta z przełącznikiem zapisywanym od razu.

### Changes Required:

#### 1. Serwis i typy

**File**: nowy `fe/account/account-settings.service.ts` (+ typy), spec

**Intent**: Klient `GET`/`PUT /account/settings`.

**Contract**: `get(): Observable<AccountSettings>`, `update(settings): Observable<AccountSettings>`; `AccountSettings
{ alertSummaryEmails: boolean }`.

#### 2. Sekcja „Powiadomienia”

**File**: `fe/pages/account/account.ts`, `account.html`, `account.scss` (+ spec)

**Intent**: Przełącznik Materiala nad sekcją „Usuń konto”.

**Contract**: nagłówek „Powiadomienia”, `mat-slide-toggle` „Włącz powiadomienia mailowe”, opis pod nim: „Raz w miesiącu,
1. dnia, wyślemy podsumowanie Twoich alertów limitów i duplikatów — tylko gdy jakieś są.”. Stan z `GET` po wejściu;
w trakcie wczytywania przełącznik wyłączony; zmiana wysyła `PUT` od razu, w trakcie zapisu przełącznik wyłączony;
sukces → komunikat w regionie `role="status"` „Zapisano.”; błąd → przywrócenie poprzedniej wartości i komunikat
„Nie udało się zapisać ustawienia. Spróbuj ponownie.” (`role="alert"`); błąd odczytu → komunikat z przyciskiem
„Spróbuj ponownie”. Nieoczekiwane błędy zgłaszane przez `ErrorReporter` (CLAUDE.md, S-15). Wygląd z tokenów motywu
(`lessons.md`), trzy szerokości bez przewijania w poziomie.

#### 2a. Nazwa „Podsumowanie” zamiast „Dashboard” (dopisek, decyzja właściciela 2026-12-02)

**File**: `fe/layout/app-shell/app-shell.ts` (+ `app-shell.spec.ts`), `fe/pages/dashboard/dashboard.html` (+ spec, jeśli sprawdza nagłówek)

**Intent**: Polska nazwa strony w menu i nagłówku, zgodna z linkiem w mailu („Otwórz podsumowanie w SubTrackerze”, zmienione w fazie 2).

**Contract**: etykieta menu i nagłówek strony „Podsumowanie”; ścieżka `/dashboard`, nazwy komponentów i klasy CSS bez zmian; testy szukające „Dashboard” jako tekstu w UI poprawione.

#### 3. Test w przeglądarce

**File**: nowy `frontend-subtracker/e2e/browser/account-settings.e2e-spec.ts`

**Intent**: Przełącznik działa na prawdziwym API.

**Contract**: nowe konto → przełącznik włączony; wyłączenie → po przeładowaniu strony wyłączony; włączenie → po
przeładowaniu włączony; zrzuty `/account` w 390, 900 i 1400 px bez przewijania w poziomie.

### Success Criteria:

#### Automated Verification:

- Testy frontendu przechodzą w obu strefach czasowych: `npm run test:ci` (z `frontend-subtracker/`)
- Build frontendu bez błędów: `npm run build` (z `frontend-subtracker/`)
- Testy w przeglądarce przechodzą: `npm run build:e2e` i `npm run e2e` (z `frontend-subtracker/`, port 3000 wolny)

#### Manual Verification:

- Sekcja „Powiadomienia” na `/account` wygląda spójnie z resztą strony w trzech szerokościach, a przełącznik zapisuje się od razu

---

## Testing Strategy

### Unit Tests:

- `alert-summary.spec.ts`: miesiąc dla dat granicznych, wybór aktywnych alertów dla każdego stanu, treść maila (napisy, kwoty, linki, escapowanie).
- Frontend: serwis ustawień, komponent `/account` (wczytanie, zapis, błąd zapisu z przywróceniem, błąd odczytu).

### Integration Tests:

- API: `/account/settings` (domyślnie `true`, zapis, odmowy, izolacja kont, 401).
- Job: pełna reguła miesiąca na bazie z fałszywym transportem (lista w Phase 2 #3).
- Przeglądarka: przełącznik z przeładowaniem strony.

### Manual Testing Steps:

1. Lokalnie (`start:dev` z pustym `SMTP_HOST`, mail w konsoli): konto z limitem przekroczonym i kategorią z duplikatami, wywołanie joba (restart API) → w konsoli mail z obiema pozycjami.
2. Wyłączenie przełącznika na `/account`, zmiana znacznika w bazie na poprzedni miesiąc, restart → brak maila.
3. Na produkcji po deployu 1. dnia miesiąca: mail na własne konto (o ile ma alerty), sprawdzenie nagłówków dostarczalności (po DKIM/DMARC).

## Performance Considerations

Raz w miesiącu job rozpatruje każde aktywne konto: jedno zapytanie kolejki, jedna rezerwacja na konto i 3 zapytania
`totals()` tylko dla kont z włączonym przełącznikiem. W pozostałe dni kolejka jest pusta (jedno zapytanie). Maile idą
po kolei, jak przypomnienia; limitu SMTP nie ma w repo (`roadmap.md:176`).

## Migration Notes

Dwie kolumny w `user` z `DEFAULT`; istniejące konta mają przełącznik włączony i pusty znacznik, więc pierwszy przebieg
po deployu rozpatrzy je za bieżący miesiąc (konta założone przed jego 1. dniem). Deploy w środku miesiąca oznacza więc
jeden mail od razu dla kont z alertami — zamierzone nadrobienie miesiąca. Wycofanie przez `restore-db.sh`.

## References

- Research: `context/changes/periodic-alert-summary-email/research.md`
- Wzorzec: `be/subscriptions/trial-reminder.scheduler.ts`, `be/subscriptions/services/trial-reminder.service.ts`, `test/subscriptions/trial-reminder.e2e-spec.ts`
- Roadmapa S-21, PRD FR-015; destylacja domeny Q-04 (definicja aktywnego alertu — rozstrzygnięta tutaj)

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Preferencja konta w API

#### Automated

- [x] 1.1 Migracja wygenerowana i zastosowana na `subtracker-db`: `npm run migration:show` pokazuje `AlertSummaryEmails` jako wykonaną — 6722f5b
- [x] 1.2 Testy jednostkowe backendu przechodzą: `npm test` — 6722f5b
- [x] 1.3 Testy e2e backendu przechodzą: `npm run test:e2e` — 6722f5b
- [x] 1.4 Lint i build backendu bez błędów: `npm run lint` i `npm run build` — 6722f5b

### Phase 2: Job miesięcznego podsumowania

#### Automated

- [x] 2.1 Testy jednostkowe backendu przechodzą: `npm test` — 267492f
- [x] 2.2 Testy e2e backendu przechodzą: `npm run test:e2e` — 267492f
- [x] 2.3 Lint i build backendu bez błędów: `npm run lint` i `npm run build` — 267492f

#### Manual

- [x] 2.4 Podgląd maila (tekst i HTML) dla konta z alertem limitu całościowego, alertem kategorii i ostrzeżeniem o duplikatach jest czytelny, a linki prowadzą do `/dashboard` i `/account` — 267492f

### Phase 3: Przełącznik na `/account`

#### Automated

- [x] 3.1 Testy frontendu przechodzą w obu strefach czasowych: `npm run test:ci` — a8b633c
- [x] 3.2 Build frontendu bez błędów: `npm run build` — a8b633c
- [x] 3.3 Testy w przeglądarce przechodzą: `npm run build:e2e` i `npm run e2e` — a8b633c

#### Manual

- [x] 3.4 Sekcja „Powiadomienia” na `/account` wygląda spójnie z resztą strony w trzech szerokościach, a przełącznik zapisuje się od razu — a8b633c
