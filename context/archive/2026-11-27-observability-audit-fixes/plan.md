# Poprawki z powtórnego audytu obserwowalności — plan implementacji

## Overview

Domykamy punkty 1–7 z sekcji 6 raportu `context/audits/observability/2026-11-25_sign-in-subscriptions-jobs-account-admin.md`. Po zmianie:

- awaria ścieżki żądania (trwałe 5xx, seria odmów linków, sesji albo CSRF) wysyła mail do operatora;
- alarm o jobie ma potwierdzenie, a zgubiony alarm podnosi watchdog;
- watchdog widzi pętlę restartów, nieudany zapis własnego stanu, a jego śmierć zauważa API;
- linie `Fatal`, 5xx i raporty frontu mają ramki, `cause` i `req=`, bez danych osobowych;
- „wylogowany” i odmowy domenowe zostawiają kod.

Punkt 8 raportu („Pozostałe”) trafia do backlogu w `roadmap.md`.

Zmiana nie jest pozycją roadmapy (M-2 jest zamknięty co do zakresu, M-3 jeszcze nie otwarty). Gałąź `change/observability-audit-fixes` stoi na `chore/observability-audit-2026-11-25` (commit raportu), więc PR zawiera też raport.

## Current State Analysis

- **Alarmy do operatora mają tylko dwa źródła.** `MailService.notifyOperator` (`mail/services/mail.service.ts:121-137`, zwraca `boolean`, nigdy nie rzuca) wołają `jobs/job-run.service.ts:130` i `mail.service.ts:278`.
- **Filtr kończy na linii logu.** `SafeLoggingExceptionFilter` (`shared/filters/safe-logging-exception.filter.ts`, `@Catch()`, zależy tylko od `ConfigService`, `:112`) loguje 5xx w `logFailure` (`:156-166`) i odmowy w `logDenial` (`:168-189`). Limiter odmów jest kluczowany samym kodem (`:176-179`, 10 na 60 s, `:25-26`). Filtr jest rejestrowany jako `APP_FILTER` w `app.module.ts:62`, a `AppModule` importuje `MailModule` (`:39`). Spec buduje filtr ręcznie: `new SafeLoggingExceptionFilter(configStub(...))` (`safe-logging-exception.filter.spec.ts:98`).
- **Token w `shared/` ma precedens:** `DEPLOYED_VERSION` (`shared/deploy/deploy-info.ts`, dostarczany w `app.module.ts:51`). `shared/` nie importuje modułów funkcji (`backend-patterns.md`, „Struktura i ESM”).
- **Deduplikacja nie domyka okna.** `OperatorAlertState { blockedUntil, skipped, inFlight }` per `MailType` (`mail.service.ts:33-42, 71, 257-292`) pokazuje pominięte dopiero przy następnej porażce. `FixedWindowLimiter.take(key, now)` (`shared/rate-limit/fixed-window-limiter.ts:42-63`) przenosi `suppressed` do następnego okna i zwraca go tylko przy kolejnym wywołaniu.
- **Joby.**
  - `JobRunService.track` odrzuca wynik alarmu: `cron` awaituje, `startup` w tle przez `pendingAlerts` (`job-run.service.ts:128-150`).
  - `recordFinish` zapisuje `finishedAt`, `outcome`, `counters`, `failure` (`:249-257`).
  - `JobRunReport = { counters, partial?, lost? }` (`job-run.types.ts`): `failed` powstaje tylko z wyjątku, a wyjątek gubi liczniki.
  - Przypomnienia ustawiają `partial = usersFailed > 0 || remindersLost > 0` (`subscriptions/trial-reminder.scheduler.ts:73-80`).
  - `latestFinished` zwraca `{ finishedAt, outcome }` bez triggera (`job-run.service.ts:187-199`).
  - `jobHealth` (`jobs/job-health.ts:10-36`): `partial` = `ok`, `stale` po 26 h od dowolnego przebiegu.
- **`/health`** (`health/health.controller.ts:19-28`): `{ status, db, version, jobs? }`, publiczne, bez dat (komentarz `:25-27`). `test/jobs/health.e2e-spec.ts:38-44, 60` porównuje całe body przez `toEqual`.
- **Watchdog.**
  - Podział: `deploy/mydevil/watchdog.sh` przygotowuje środowisko, `cli/watchdog.ts` robi I/O, a logika siedzi w `src/watchdog/run-watchdog.ts`, `watchdog-policy.ts` i `watchdog-mail.ts`. Czyta tylko HTTP (`run-watchdog.ts:142-145`).
  - Pomija `failed` (`:102-105`); `JOB_HEALTH_VALUES = ['ok','stale','failed']` (`:100`).
  - Stan to `$APPS/watchdog/state.json`, zapisywany atomowo (`cli/watchdog.ts:79-90`). Błąd odczytu daje `{}` (`:53-76`), błąd zapisu tylko linię (`run-watchdog.ts:216-219`). Przy trwałym błędzie licznik nigdy nie dochodzi do 3.
  - Świeża `.ops.lock` (< 30 min) kończy przebieg dla `api`/`frontend` (`watchdog.sh:32-40`). Locka używają `deploy.sh:46-53`, `rollback.sh:31`, `restore-db.sh:45` i `prune-backups.sh:42-50`.
  - Zmiany w `watchdog.sh` wgrywa się ręcznie (`scp`), a `cli/watchdog.js` wychodzi z deployem API.
- **Linia `Fatal`** (`shared/process/fatal-handlers.ts:6-21`) nie ma ramek; spec wymusza brak `\n` i ` at ` (`fatal-handlers.spec.ts:24-25`). `safeStack` (`shared/logging/log-format.ts:99-107`) przepisuje tylko nagłówek `QueryFailedError`, a regex ramek `STACK_FRAME` (`:93`) nie jest eksportowany. `cause` nie jest nigdzie wypisywane.
- **Front.**
  - `describeError` (`frontend-subtracker/src/app/shared/error-description.ts:59-68`) daje `HTTP <status> <path>` albo `Name: message`, bez `req=` i bez przyczyny „HTTP 0”. Specs przypinają dokładne napisy.
  - CORS już eksponuje `X-Request-Id` (`backend-subtracker/src/config/cors.ts:9`).
  - Na serwerze nie ma `ErrorHandler` (`app.config.server.ts:8-14`) ani `process.on` w `src/server.ts`. `renderErrorLines`/`fromFirstFrame` (`src/server-log.ts:138-165`) już bezpiecznie formatują ramki.
- **Sesja.**
  - `GET /auth/session` (`auth/controllers/auth.controller.ts:70-76`) woła `SessionService.authenticate` (`session.service.ts:120-123`), który gubi powód z `check()` (`:102-118`).
  - Odmowę pisze tylko prywatne `logDenial` filtra, więc trasa z 200 nie może użyć `withDenial`. Test `test/auth/denials.e2e-spec.ts:225-233` wymaga dziś braku linii `warn`.
- **Weryfikacja linku** (`frontend-subtracker/src/app/pages/verify-link/verify-link.ts`, 56 linii):
  - stany `'ready' | 'sending' | 'invalid' | 'blocked' | 'unavailable'` (`:10`);
  - brak `#token` daje `'invalid'` bez raportu (`:27`);
  - sukces nawiguje na `/subscriptions` (`:38`) bez sprawdzenia sesji.
- **Raport 401.** `ErrorReporter.report` pomija każde 401 (`shared/error-reporter.ts:16`), więc 401 z `/auth/session` w guardzie (`auth/auth.guard.ts:88-93`) znika.
- **Odmowy domenowe bez kodu:**
  - `BadRequestException('categoryId does not name a usable category')` (`subscriptions.service.ts:44, 296, 309`) i `BadRequestException('categories must name only usable categories')` (`budget.service.ts:22, 114, 123`);
  - `ConflictException` statusu (`subscriptions.service.ts:47, 275`), kategorii w użyciu (`categories.service.ts:27, 155, 164`) i stanu konta (`account-access.service.ts:80, 108, 135`);
  - `BadRequestException('The address does not match the account.')` (`account-deletion.service.ts:37`);
  - goły `ParseUUIDPipe` w 10 miejscach: `subscriptions.controller.ts:61, 71, 82, 91`, `categories.controller.ts:46, 57`, `admin-users.controller.ts:41, 52, 61, 70`;
  - `AccountBlockedException` bez `withDenial` w `auth.service.ts:102` (register) i `:138` (request-link), a ciche pominięcie maila o blokadzie w `:348, 354`.
- **Formularz subskrypcji** zamienia każde 400 w „Sprawdź pola formularza” (`subscription-form.ts:288-300`, `subscription-form.html:153`). `loadCategories()` istnieje (`:196`).

## Desired End State

- **Alarm ze ścieżki żądania.** 5 odpowiedzi 5xx na jedną trasę (metoda + szablon) w 10 minut albo 20 odmów jednego kodu z grup `link_*`, `csrf_*`, `session_*` w 10 minut wysyła w tle jeden mail do operatora. Kolejny alarm tego samego klucza wychodzi najwcześniej po 15 min, z liczbą pominiętych. Gdy okno się kończy, a coś pominięto, wychodzi podsumowanie. Podsumowanie dostają też okna alarmów o mailach. Limiter linii odmów liczy po kodzie i trasie i sam dopisuje linię „suppressed N” na końcu okna.
- **Potwierdzenie alarmu jobów.** `job_run.alert_sent` mówi, czy alarm został przyjęty. `/health.jobs` ma wartość `unalerted`, gdy ostatni przebieg `failed` albo `partial` nie ma przyjętego alarmu; watchdog wtedy alarmuje sam. Przebieg przypomnień, w którym nikt nie dostał maila, a ktoś miał dostać, jest `failed` z licznikami. `stale` dotyczy też braku przebiegu z crona przez 26 h.
- **Watchdog.**
  - `/health` ma `bootId`, losowy UUID na start procesu. Watchdog alarmuje, gdy w godzinę widzi co najmniej 3 zmiany `bootId` niewyjaśnione deployem, rollbackiem ani odtworzeniem bazy.
  - Gdy stanu nie da się odczytać albo zapisać, watchdog mailuje od razu (najwyżej raz na godzinę) z listą leżących celów.
  - Po każdym przebiegu zapisuje heartbeat. Job API `watchdog-liveness` (start i co 6 h) alarmuje, gdy heartbeat jest starszy niż 60 min albo go nie ma.
- **Diagnoza.**
  - Linia `Fatal` ma ramki stosu, a pierwsza linia zostaje jak dziś.
  - Linia 5xx ma łańcuch `caused by:` (do 3 poziomów, `QueryFailedError` tylko z kodem).
  - Raporty frontu mają `req=<X-Request-Id>`, gdy odpowiedź go niesie, a „HTTP 0” ma nazwę albo kod przyczyny.
  - SSR ma serwerowy `ErrorHandler` przez `ServerErrorReporter` oraz handlery procesu w formacie `serverLine`.
- **Sesja i logowanie.**
  - `GET /auth/session` z ciasteczkiem, które nie daje sesji, zostawia odmowę `session_*` przez wspólny `DenialLog`; ta odmowa liczy się też do alarmu.
  - Po weryfikacji linku front sprawdza sesję. Bez niej pokazuje nowy stan „przeglądarka nie zapisała ciasteczka” i raportuje to.
  - Brak tokenu w linku i 401 z `/auth/session` w guardzie są raportowane.
  - Zablokowane konto na `register` i `request-link` daje odmowę `signin_account_blocked`, a pominięty mail o blokadzie zostawia linię.
- **Odmowy domenowe.** Kody `unusable_category` (z `code` w body; formularz wczytuje kategorie od nowa i pokazuje błąd pola), `wrong_status`, `category_in_use`, `admin_state_conflict`, `invalid_id` (wspólna fabryka pipe) i `delete_email_mismatch`.
- **Dokumentacja.** `backend-patterns.md`, CLAUDE.md, `deploy/mydevil/README.md` i `.env.example` opisują nowy stan. `roadmap.md` ma wpis backlogu z punktem 8.

Weryfikacja: `npm run lint && npm test && npm run test:e2e && npm run build` w `backend-subtracker/`, `npm run test:ci && npm run build` w `frontend-subtracker/`, `npx shellcheck --shell=sh -S warning deploy/mydevil/*.sh` i ręczna lista na końcu każdej fazy.

### Key Discoveries:

- Filtr może dostać zależności z `AppModule` (`app.module.ts:39, 62`), ale `shared/` nie może importować `mail/`, więc kontrakt alarmu to token z interfejsem w `shared/`, wzorem `DEPLOYED_VERSION`.
- `MailContent` żyje w `mail/mail.types.ts`. Interfejs w `shared/` potrzebuje własnego typu treści (`{ subject, text }`).
- Alarm ze ścieżki żądania nie może czekać na SMTP (do 3 × 30 s, `job-run.service.ts:142-144`). Idzie w tle i jest awaitowany przy zamknięciu, jak `JobRunService.alertsSent()`.
- Testy liczą wywołania `warn`/`error` (`backend-patterns.md`, access log; `toHaveBeenCalledTimes` w specach filtra, maila i rejestru). Alarmowanie nie może dodawać linii `warn`/`error` na ścieżce żądania; ewentualne linie alarmu są poziomu `log`.
- Fake timers: specs używają `vi.useFakeTimers({ toFake: ['Date'] })`, co nie odpala `setTimeout`. Testy timerów potrzebują pełnych fake timers (`mail.service.spec.ts:280` już tak robi).
- Nowa wartość w `/health.jobs` (`unalerted`) zostanie odczytana przez stary watchdog jako `unreadable`. To bezpieczny alarm, a nowy `cli/watchdog.js` przychodzi razem z API w tym samym deployu.
- `test/support/e2e-app.ts:256` awaituje `alertsSent()`. Nowe alarmy w tle też muszą mieć punkt oczekiwania, żeby e2e nie zostawiały otwartych timerów ani obietnic.
- `verify-link.spec.ts` woła `HttpTestingController.verify()`, więc testy udanej weryfikacji muszą też obsłużyć dodatkowe `GET /auth/session`.

## What We're NOT Doing

- Punkt 8 raportu: J-N4, J-N6, J-N9, J-N11, L-N4, L-N5, L-N7, L-N8, A-N1, A-N3…A-N6, S-N2…S-N4, P-N7 oraz otwarte z poprzedniego audytu L9, L11, J12, S5, S6, S9, S11, S13, P9, P10. Wszystkie trafiają do `## Backlog Handoff` w `roadmap.md` (faza 7).
- Wysyłanie błędów przeglądarki do API (PRD OQ #2 zostaje otwarte).
- Numer zgłoszenia (`X-Request-Id`) na stronie `/unavailable` dla użytkownika. Dziś raport ma `req=` tylko w konsoli i w logu SSR.
- `pid` i `startedAt` w `/health` (zamiast nich `bootId`).
- Wiersz `DENIED` w `admin_audit` dla `admin_state_conflict` (tylko linia odmowy).
- Ponawianie alarmu jobu przez API. Zgubiony alarm podnosi watchdog, nie pętla w API.
- Zmiana kodu HTTP `/health`. Dalej zależy wyłącznie od bazy, bo patrzy na niego `deploy.sh`.
- Alarm z liczby literówek adresów (L-N5) i z nieudanego zapisu audytu admina (A-N1).

## Implementation Approach

Kolejność idzie od infrastruktury alarmu (faza 1), bo fazy 5 i 6 dodają kody, które ten mechanizm liczy, a faza 5 korzysta z wydzielonego `DenialLog`. Fazy 2 i 3 zmieniają kontrakt `/health` i watchdoga razem z API, w jednym deployu. Fazy 4–6 są niezależne od siebie. Faza 7 domyka dokumentację; zmiany dokumentów wynikające wprost z kodu fazy idą jednak w commicie tej fazy, a faza 7 zbiera resztę i backlog.

Na serwerze po merge'u, poza deployem z CI:

1. Dopisać `WATCHDOG_HEARTBEAT_FILE` do `~/apps/subtracker/api/shared/.env`.
2. Wgrać ręcznie (`scp` i kontrola sha256 jak w README) `watchdog.sh`, `deploy.sh`, `rollback.sh` i `restore-db.sh`.

## Critical Implementation Details

- **Timing & lifecycle.**
  - Timery okien (monitor, `DenialLog`, `MailService`) są `unref()`. Zamknięcie aplikacji je czyści (`OnApplicationShutdown`) i najpierw czeka na alarmy w drodze, więc e2e nie wiszą.
  - `alert_sent` dla przebiegu `startup` ustawia się w callbacku alarmu w tle. Między końcem przebiegu a przyjęciem alarmu `/health` chwilowo pokazuje `unalerted`. Nie daje to fałszywego alarmu, bo watchdog alarmuje po 3 kolejnych sondach (≥ 10 min), a SMTP trwa najwyżej ok. 90 s.
- **State sequencing.**
  - Stare wiersze `job_run` sprzed migracji mają `alert_sent = NULL` i liczą się jako „alarm niepotrzebny albo przyjęty”, żeby deploy nie dał `unalerted` dla historii.
  - Nowy wiersz dostaje `false` w `recordFinish` przy `failed`/`partial` i `true` dopiero po `notifyOperator === true`.
  - `stale` z braku crona: punkt odniesienia to ostatni przebieg `cron`, a bez niego najstarszy zakończony przebieg joba. Nowy job (`watchdog-liveness`) i e2e (bez crona) nie są więc `stale` przez pierwsze 26 h.
- **Restart a deploy.** Deploy restartuje API, a krótki deploy może zmieścić się między sondami watchdoga. `deploy.sh`, `rollback.sh` i `restore-db.sh` przy zwolnieniu `.ops.lock` dotykają pliku `$APPS/watchdog/ops-finished`. Watchdog nie liczy zmiany `bootId`, gdy `ops-finished` jest nowszy niż jego poprzednia sonda.
- **Watchdog bez działającego stanu.** Gdy stan się nie zapisuje, nie ma czym dławić maili. Mail „cannot persist state” wychodzi więc tylko w przebiegu, którego minuta w `APP_TIME_ZONE` jest < 5, czyli przy pierwszym przebiegu crona `*/5` w każdej godzinie. To deterministyczne i bez stanu.

## Phase 1: Alarm ze ścieżki żądania i opróżnianie deduplikacji (X1, X5)

### Overview

Filtr wyjątków zaczyna liczyć 5xx na trasę i wybrane odmowy, a po przekroczeniu progu alarmuje operatora przez kontrakt z `shared/`. Logowanie odmów przechodzi do wspólnego serwisu `DenialLog`, który domyka okno limitera. `MailService` wysyła podsumowanie pominiętych alarmów na końcu okna.

### Changes Required:

#### 1. Kontrakt alarmu w `shared/`

**File**: `backend-subtracker/src/shared/alerts/operator-alerts.ts` (nowy)

**Intent**: Pozwolić kodowi w `shared/` wysłać alarm operatorowi bez importu `mail/`.

**Contract**: `export const OPERATOR_ALERTS = Symbol('OPERATOR_ALERTS')`; `interface OperatorAlerts { notify(alert: OperatorAlert): Promise<boolean> }`; `interface OperatorAlert { subject: string; text: string }`. `notify` nigdy nie odrzuca (kontrakt jak `notifyOperator`). `MailModule` dostarcza i eksportuje token fabryką opakowującą `MailService.notifyOperator` (`mail/mail.module.ts`).

#### 2. Okno z progiem

**File**: `backend-subtracker/src/shared/rate-limit/threshold-window.ts` (nowy, ze spec obok)

**Intent**: Czysty licznik zdarzeń po kluczu: zgłasza przekroczenie progu, potem okres ciszy z licznikiem pominiętych.

**Contract**: `new ThresholdWindow({ threshold, windowMs, cooldownMs })`, `hit(key, now): { alert: false } | { alert: true; count: number; skipped: number }` i `drain(key, now): number`, który zwraca pominięte po końcu ciszy i je zeruje. Klucze tylko z zamkniętego zbioru (szablon trasy, kod odmowy), jak w `FixedWindowLimiter`. Czas przekazuje wywołujący.

#### 3. Monitor błędów ścieżki żądania

**File**: `backend-subtracker/src/shared/alerts/request-failure-monitor.ts` (nowy, ze spec obok)

**Intent**: Zamienia serię 5xx na trasie albo serię odmów `link_*`/`csrf_*`/`session_*` w alarm do operatora. Alarm idzie w tle, a po zakończeniu ciszy, gdy coś pominięto, wychodzi podsumowanie (X5).

**Contract**:
- Injectable z `@Inject(OPERATOR_ALERTS)`.
- `serverError(method, routeTemplate)` i `denial(code)`: synchroniczne, nie rzucają, nie logują `warn`/`error`.
- Progi: 5xx 5 w 10 min na `METODA szablon`, odmowy 20 w 10 min na kod; cisza 15 min na klucz.
- Kody liczone: prefiksy `link_`, `csrf_`, `session_` (stała `ALERTED_DENIAL_PREFIXES`).
- Treść maila: rodzaj (5xx/odmowa), klucz, liczba w oknie, pominięte od poprzedniego alarmu, wersja (`DEPLOYED_VERSION`). Bez użytkowników, id żądań i adresów.
- Timer na koniec ciszy (`unref`) wysyła podsumowanie „w ciągu 15 min po alarmie: jeszcze N” tylko przy `N > 0`.
- `alertsSent(): Promise<void>` czeka na alarmy w drodze. `onApplicationShutdown` czyści timery.
- Provider w `AppModule`.

#### 4. Wspólny `DenialLog`

**File**: `backend-subtracker/src/shared/logging/denial-log.ts` (nowy, ze spec obok); `shared/filters/safe-logging-exception.filter.ts`

**Intent**: Wyjąć z filtra formatowanie i limitowanie linii odmów, żeby faza 5 mogła zapisać odmowę z odpowiedzi 200. Przy okazji limiter liczy po `kod + trasa` i domyka okno.

**Contract**:
- `DenialLog.record(denial: Denial, request, status: number): void` pisze tę samą linię `warn [Denials]` co dziś (`formatDenial`).
- Limiter z kluczem `<code> <METODA> <szablon>`, 10 linii na minutę.
- Timer końca okna pisze `warn [Denials] <code> <METODA> <szablon> suppressed N in the last window` tylko przy `N > 0`. Dotychczasowy dopisek „(suppressed N in the previous window)” znika.
- Każde `record` woła też `RequestFailureMonitor.denial(code)`.
- Filtr dostaje w konstruktorze `ConfigService`, `DenialLog` i `RequestFailureMonitor`. `logFailure` woła `monitor.serverError(...)` z częściami żądania z `requestParts` (`shared/logging/request-context.ts`), a odmowy CSRF też idą przez `DenialLog`.
- Spec filtra buduje go z atrapami obu serwisów.

#### 5. Domknięcie okna alarmów maili

**File**: `backend-subtracker/src/mail/services/mail.service.ts`

**Intent**: Porażki z okna 15 min po przyjętym alarmie trafiają do operatora po zakończeniu okna, a nie dopiero przy następnej porażce (X5).

**Contract**:
- Po przyjętym alarmie typu `T` timer na `blockedUntil`: gdy `skipped > 0` i nic nie jest w drodze, wysyła podsumowanie tego typu tym samym torem co zwykły alarm, czyli z rezerwacją, `inFlight` i nowym oknem.
- `onApplicationShutdown` czyści timery. `alertsSent()` (nowe, publiczne) czeka na alarmy w drodze.
- Treść podsumowania: typ, liczba porażek od poprzedniego alarmu, „szczegóły w wierszach `mail` i `err.log`”.

#### 6. Oczekiwanie w e2e i przy zamknięciu

**File**: `backend-subtracker/test/support/e2e-app.ts`

**Intent**: Pomocnik e2e czeka na alarmy w tle z monitora i `MailService`, tak jak dziś na `JobRunService.alertsSent()`.

**Contract**: `start()`/`close()` awaitują `RequestFailureMonitor.alertsSent()` i `MailService.alertsSent()`.

#### 7. Testy

**File**: specs obok nowych plików; `test/alerts/request-failure-alerts.e2e-spec.ts` (nowy); `test/denials.e2e-spec.ts`

**Intent**: Pokryć progi, ciszę, podsumowanie i brak danych osobowych. e2e pokazuje, że 5 wymuszonych 500 na jednej trasie daje jeden alarm, a 21 nieznanych linków daje jeden alarm `link_unknown`.

**Contract**:
- Unit: `ThresholdWindow` (próg, granica okna, cisza, `drain`); monitor z pełnymi fake timers (jeden alarm na serię, podsumowanie przy `N > 0`, brak przy 0, treść bez `@` i uuid użytkownika); `DenialLog` (klucz kod+trasa, linia końca okna); `MailService` (podsumowanie po oknie).
- e2e:
  - spy na `notifyOperator`;
  - wymuszone 500 wzorem `test/auth/unexpected-errors.e2e-spec.ts`;
  - istniejące asercje dokładnych list linii `Denials` zostają zielone (zmienia się tylko test dopisku „suppressed”).

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe API przechodzą: `cd backend-subtracker && npm test`
- Testy e2e API przechodzą, w tym nowy `test/alerts/request-failure-alerts.e2e-spec.ts`: `npm run test:e2e`
- Lint i build API przechodzą: `npm run lint && npm run build`
- `shared/` nie importuje modułów funkcji: `grep -rE "from '\.\./\.\./(mail|auth|jobs|subscriptions|admin|users)/" src/shared` nic nie zwraca

#### Manual Verification:

- Lokalnie (`MODE=DEV`, mail operatora na konsolę): 5 × 500 na jednej trasie (np. przez zatrzymaną bazę albo trasę e2e) daje w konsoli jeden alarm z trasą, bez adresów i uuid użytkownika, a po 15 min podsumowanie tylko wtedy, gdy były kolejne błędy

**Implementation Note**: Po zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przed kolejną fazą.

---

## Phase 2: Potwierdzony alarm jobów (J-N1, J-N2, J-N7)

### Overview

Rejestr przebiegów zapisuje, czy alarm przyjęto. `/health` pokazuje alarm, który nie doszedł, a watchdog go podnosi. Przebieg „wszyscy padli” jest `failed`, a `stale` obejmuje brak crona.

### Changes Required:

#### 1. Kolumna i migracja

**File**: `backend-subtracker/src/jobs/entities/job-run.entity.ts`; `src/database/migrations/<ts>-JobRunAlertSent.ts` (z `npm run migration:generate -- JobRunAlertSent`)

**Intent**: Trwały ślad, czy alarm o przebiegu dotarł do serwera poczty.

**Contract**:
- `alert_sent boolean NULL`: `NULL` = alarm niepotrzebny albo wiersz sprzed migracji, `false` = potrzebny i jeszcze nieprzyjęty, `true` = przyjęty.
- Bez nowego indeksu. Odczyt idzie po istniejącym `(job, started_at)`.
- Migracja przejrzana, `npm run migration:run` na `subtracker-db`.

#### 2. `JobRunService` i typy

**File**: `backend-subtracker/src/jobs/job-run.service.ts`, `job-run.types.ts`

**Intent**: Zapisać wynik alarmu, dać jobom sposób na `failed` z licznikami i oddać zdrowiu dane o cronie.

**Contract**:
- `JobRunReport` dostaje `failed?: string`, czyli kod porażki w kształcie `<krok>: <kod>`. Przy nim wynik to `failed`, `job_run.failure` = ten kod, a liczniki zostają.
- `recordFinish` ustawia `alert_sent = false` przy `failed`/`partial`. Po `notifyOperator === true` osobny `UPDATE … SET alert_sent = true WHERE id` (dla `startup` w callbacku alarmu w tle). Błąd tego zapisu daje tylko linię `error` z kodem, jak inne zapisy rejestru.
- `latestFinished()` zwraca per job `{ finishedAt, outcome, alertSent, lastCronFinishedAt, firstFinishedAt }`. To dwa dodatkowe zapytania na job; trzy joby, publiczny endpoint bez cache, koszt pomijalny.

#### 3. Zdrowie jobów

**File**: `backend-subtracker/src/jobs/job-health.ts`

**Intent**: Rozróżnić alarm przyjęty od zgubionego i wykryć brak crona.

**Contract**:
- Wartości `'ok' | 'stale' | 'failed' | 'unalerted'`.
- `unalerted`, gdy ostatni zakończony przebieg jest `failed` albo `partial` i `alertSent === false`.
- `failed` jak dziś, przy przyjętym alarmie albo `NULL`.
- `stale` także wtedy, gdy `lastCronFinishedAt ?? firstFinishedAt` jest starsze niż 26 h.
- Kolejność: `stale` > `unalerted` > `failed` > `ok`.

#### 4. Przypomnienia „wszyscy padli”

**File**: `backend-subtracker/src/subscriptions/trial-reminder.scheduler.ts`

**Intent**: Całkowita awaria SMTP użytkowników to `failed`, nie `partial`.

**Contract**: `usersFailed > 0 && usersNotified === 0` daje `failed: 'send: all_users_failed'` z pełnymi licznikami. W pozostałych przypadkach reguła `partial` zostaje.

#### 5. Watchdog czyta `unalerted`

**File**: `backend-subtracker/src/watchdog/run-watchdog.ts`, `watchdog-mail.ts`

**Intent**: Watchdog alarmuje o jobie, którego alarm z API nie doszedł. `failed` z przyjętym alarmem dalej pomija.

**Contract**:
- `JOB_HEALTH_VALUES` dostaje `'unalerted'`, a `JobsProblem` rodzaj `{ kind: 'unalerted', jobs }`.
- Kolejność wyboru problemu: `unreadable` > `stale` > `unalerted`.
- Treść maila: „przebieg <job> się nie udał, a alarm z API nie dotarł; szczegóły w `job_run` i `err.log`”.

#### 6. Testy

**File**: `job-run.service.spec.ts`, `job-health.spec.ts`, `trial-reminder.spec.ts`, `run-watchdog.spec.ts`, `watchdog-mail.spec.ts`, `test/jobs/job-run.e2e-spec.ts`, `test/jobs/health.e2e-spec.ts`

**Intent**: Pokryć `alert_sent` w obu triggerach, `unalerted`, `stale` z braku crona (z wyjątkiem nowego joba), `failed` przy wszystkich porażkach i reakcję watchdoga.

**Contract**: e2e: `notifyOperator` zwraca `false`, więc `/health.jobs[job] = 'unalerted'`; zwraca `true`, więc `'failed'`. Unit zdrowia: wiersz `NULL`, granica 26 h dla crona i dla `firstFinishedAt`.

### Success Criteria:

#### Automated Verification:

- Migracja wygenerowana i zastosowana na `subtracker-db`: `npm run migration:run` kończy się bez błędu, a `npm run migration:generate -- Check` potem kończy się „No changes in database schema were found”
- Testy jednostkowe i e2e API przechodzą: `npm test && npm run test:e2e`
- Lint i build API przechodzą: `npm run lint && npm run build`

#### Manual Verification:

- Przegląd pliku migracji: tylko `ADD COLUMN "alert_sent" boolean`, bez innych zmian
- Lokalnie: przebieg joba z wymuszoną porażką i bez `NOTIFICATION_ADMINISTRATOR_MAIL` daje `/health.jobs` = `unalerted`, a `dev-local/watchdog-trial.mjs` pokazuje mail watchdoga o zgubionym alarmie

**Implementation Note**: Po zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przed kolejną fazą.

---

## Phase 3: Watchdog odporny na siebie (X2, J-N3, J-N8)

### Overview

Watchdog liczy restarty po `bootId`, alarmuje, gdy nie może zapisać stanu, i zostawia heartbeat. Nowy job API sprawdza ten heartbeat.

### Changes Required:

#### 1. `bootId` w `/health`

**File**: `backend-subtracker/src/shared/process/boot-id.ts` (nowy); `src/health/health.controller.ts`; `app.module.ts`

**Intent**: Watchdog widzi restart procesu, a z internetu nie da się odczytać czasu działania ani pid.

**Contract**: Token `BOOT_ID` z `randomUUID()` liczonym raz przy ładowaniu. `HealthStatus` dostaje `bootId: string` w 200 i w 503. Komentarz w kontrolerze wyjaśnia, dlaczego UUID, a nie czas.

#### 2. Liczenie restartów

**File**: `backend-subtracker/src/watchdog/run-watchdog.ts`, `watchdog-policy.ts`, `watchdog-mail.ts`; `src/cli/watchdog.ts`

**Intent**: Pętla restartów, w której API między sondami odpowiada, daje alarm.

**Contract**:
- Stan dostaje cel `restarts` z polami `lastBootId`, `changes: string[]` (ISO, z ostatniej godziny) i `lastProbeAt`.
- Zmiana `bootId` dopisuje czas, chyba że `ops-finished` (mtime czytany w `cli/watchdog.ts` i podawany do `runWatchdog` jako `deps.opsFinishedAt()`) jest nowszy niż `lastProbeAt`.
- Cel jest „niezdrowy”, gdy `changes.length >= 3`. Dla tego celu `decide()` dostaje próg 1, więc alarm wychodzi od razu; przypomnienie co 12 h i powrót, gdy zmian w godzinie jest < 3.
- Treść: liczba restartów w godzinie, wersja, „szczegóły w `err.log` (linie `Fatal`)”.

#### 3. Stan, którego nie da się zapisać

**File**: `backend-subtracker/src/cli/watchdog.ts`; `src/watchdog/run-watchdog.ts`

**Intent**: Błąd odczytu albo zapisu stanu nie wycisza watchdoga (J-N3).

**Contract**:
- `readState()` zwraca `{ state, ok: boolean }`, gdzie `ok = false` przy błędzie innym niż `ENOENT` albo przy złym JSON.
- Najpierw próbny zapis (`writeState(state)` przed decyzjami). Jeśli odczyt albo próbny zapis się nie udał, a `deps.now()` w `APP_TIME_ZONE` ma minutę < 5, wychodzi mail „watchdog cannot persist state” z listą celów, które w tym przebiegu leżą, i rodzajem błędu (kod `errno`, bez ścieżek domowych).
- Zwykłe decyzje i maile działają dalej jak dziś.

#### 4. Heartbeat watchdoga

**File**: `backend-subtracker/src/cli/watchdog.ts`; `deploy/mydevil/watchdog.sh`

**Intent**: Po każdym zakończonym przebiegu ślad, który sprawdzi API (J-N8).

**Contract**:
- Na końcu każdego przebiegu, także bezczynnego, plik `$STATE_DIR/heartbeat` (0600, zapis atomowy jak stan) z czasem ISO.
- `watchdog.sh` dotyka heartbeat także wtedy, gdy kończy przebieg z powodu świeżej `.ops.lock`. Inaczej długi deploy dałby fałszywy alarm.
- Ścieżkę podaje `WATCHDOG_HEARTBEAT_FILE` z `.env`, a bez niej `$STATE_DIR/heartbeat`.

#### 5. Znacznik operacji w skryptach deployu

**File**: `deploy/mydevil/deploy.sh`, `rollback.sh`, `restore-db.sh`

**Intent**: Restart po deployu, rollbacku i odtworzeniu bazy nie liczy się jako pętla restartów.

**Contract**: W pułapce zwalniającej `.ops.lock`, gdy katalog `$APPS/watchdog` istnieje, `touch "$APPS/watchdog/ops-finished"`. Tylko POSIX `sh`, przechodzi `shellcheck --shell=sh -S warning`.

#### 6. Job `watchdog-liveness`

**File**: `backend-subtracker/src/health/watchdog-liveness.service.ts`, `watchdog-liveness.scheduler.ts` (nowe, ze spec); `src/health/health.module.ts`; `src/jobs/job-run.types.ts` (`JOB_NAMES`); `src/config/env.ts`; `.env.example`

**Intent**: API alarmuje, gdy watchdog przestał działać (brak `.env`, zły `cli/watchdog.js`, wypadnięcie z crona).

**Contract**:
- Opcjonalne `WATCHDOG_HEARTBEAT_FILE` w `validateEnv`. Bez niego job kończy się `success` z licznikiem `checked=0`, co jest normalne w DEV i e2e.
- `WatchdogLivenessService.check(now)`:
  - brak pliku: `failed` z `failure: 'heartbeat: missing'`;
  - mtime starszy niż 60 min (`WATCHDOG_HEARTBEAT_MAX_AGE_MIN`): `failed` z `failure: 'heartbeat: stale'` i licznikiem `ageMinutes`;
  - inny błąd odczytu: `failed` z kodem `errno`.
- Porażki zgłasza przez `JobRunReport.failed` (faza 2).
- Scheduler wzorem pozostałych: `onApplicationBootstrap` (`startup`, awaitowany, bo to tylko `stat`) i `@Cron('20 */6 * * *', { timeZone: APP_TIME_ZONE })`. Leżący watchdog daje najwyżej 4 maile na dobę.
- `/health.jobs` dostaje klucz `watchdog-liveness`.

#### 7. Testy

**File**: `run-watchdog.spec.ts`, `watchdog-policy.spec.ts`, `watchdog-mail.spec.ts`, nowy `src/cli/watchdog.spec.ts` (odczyt i zapis stanu, heartbeat na katalogu tymczasowym testu), `watchdog-liveness.service.spec.ts`, `health.controller.spec.ts`, `test/jobs/health.e2e-spec.ts`

**Intent**: Pokryć restarty z i bez `ops-finished`, okno godziny, próg 3, mail o stanie tylko w minucie < 5, heartbeat i każdy wynik joba.

**Contract**: Testy e2e `/health` dopasowują `bootId` przez `expect.any(String)` i nowy klucz w `jobs`.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe i e2e API przechodzą: `npm test && npm run test:e2e`
- Lint i build API przechodzą: `npm run lint && npm run build`
- Skrypty deployu przechodzą kontrolę: `sh -n deploy/mydevil/*.sh && npx shellcheck --shell=sh -S warning deploy/mydevil/*.sh`

#### Manual Verification:

- Lokalnie przez `dev-local/watchdog-trial.mjs`: trzy restarty API w godzinę dają mail o restartach; restart po dotknięciu `ops-finished` się nie liczy
- Lokalnie: katalog stanu bez prawa zapisu daje mail „cannot persist state” tylko w przebiegu z minutą < 5
- Lokalnie: `WATCHDOG_HEARTBEAT_FILE` wskazujący stary plik daje przy starcie API przebieg `watchdog-liveness` `failed` i mail
- Po merge'u na serwerze (Ty): klucz w `shared/.env`, `scp` czterech skryptów, `/health` z `bootId`, po 5 min świeży heartbeat

**Implementation Note**: Po zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przed kolejną fazą.

---

## Phase 4: Diagnoza bez danych osobowych (P-N2, P13, X4, P-N3)

### Overview

Linie błędów dostają miejsce i przyczynę: ramki w `Fatal`, łańcuch `cause` w 5xx, `req=` i przyczynę „HTTP 0” w raportach frontu, serwerowy `ErrorHandler` i handlery procesu w SSR.

### Changes Required:

#### 1. Ramki w linii `Fatal`

**File**: `backend-subtracker/src/shared/logging/log-format.ts`; `src/shared/process/fatal-handlers.ts`

**Intent**: Crash wskazuje miejsce w kodzie (P-N2).

**Contract**:
- `stackFrames(stack?: string, max = 10): string[]` w `log-format.ts` zwraca tylko linie pasujące do `STACK_FRAME`, bez nagłówka.
- Linia `Fatal` zostaje pierwszą linią bez zmian, a kolejne linie to ramki z wcięciem. Działa niezależnie od `LOG_ERROR_STACKS`, bo handler startuje przed walidacją env, a ramki to tylko ścieżki.
- `fatal-handlers.spec.ts`: pierwsza linia jak dziś, ramki obecne, bez komunikatu `QueryFailedError`.

#### 2. `cause` w linii 5xx

**File**: `backend-subtracker/src/shared/filters/safe-logging-exception.filter.ts`

**Intent**: Opakowany błąd nie gubi przyczyny (P13).

**Contract**: Po komunikacie dopisek ` caused by: <opis>` dla każdego poziomu `cause`, najwyżej 3, z tymi samymi regułami opisu (`QueryFailedError` tylko z kodem, nie-`Error` z typem). Stos przyczyny nie jest wypisywany.

#### 3. `req=` i przyczyna „HTTP 0” na froncie

**File**: `frontend-subtracker/src/app/shared/error-description.ts` (i spec)

**Intent**: Raport frontu łączy się z linią API, a „HTTP 0” mówi, co się stało (X4).

**Contract**:
- Dla `HttpErrorResponse` z nagłówkiem `X-Request-Id` dopisek ` req=<id>`, tylko gdy id pasuje do UUID.
- Dla statusu 0 dopisek ` (<name|code>)` z `error.error`, tylko w kształcie identyfikatora (`^[A-Za-z][A-Za-z0-9_]{0,39}$`), np. `HTTP 0 /auth/session (ECONNREFUSED)`.
- Specs aktualizowane na nowe napisy.

#### 4. Serwerowy `ErrorHandler` i handlery procesu w SSR

**File**: `frontend-subtracker/src/app/server-error-handler.ts` (nowy, ze spec); `src/app/app.config.server.ts`; `src/app/server-error-reporter.ts`; `src/server.ts`

**Intent**: Błąd komponentu przy renderze SSR i crash procesu SSR dają linię w formacie `serverLine`, bez query (P-N3).

**Contract**:
- `ServerErrorHandler implements ErrorHandler` woła `ServerErrorReporter.report('Render', error)`. Dostarczany w `app.config.server.ts`.
- `ServerErrorReporter` dla zwykłego `Error` dopisuje ramki przez istniejące `renderErrorLines`/`fromFirstFrame`.
- `server.ts`, tylko gdy jest modułem głównym (istniejący warunek startu): `process.on('uncaughtException' | 'unhandledRejection')` pisze `serverLine('FATAL', 'Process', …)` z ramkami i robi `process.exit(1)`, jak API.
- `server-log.ts` zostaje czysty (bez `node:*`).

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe API przechodzą: `cd backend-subtracker && npm test`
- Lint i build API przechodzą: `npm run lint && npm run build`
- Testy frontu w obu strefach przechodzą: `cd frontend-subtracker && npm run test:ci`
- Build frontu i e2e przechodzą: `npm run build && npm run build:e2e && npm run e2e`

#### Manual Verification:

- Lokalnie: rzucony w API `TypeError` poza żądaniem daje w `err.log`/konsoli linię `Fatal` z ramkami
- Lokalnie z zatrzymanym API: SSR `/` daje linię `ERROR [guestGuard] … HTTP 0 /auth/session (ECONNREFUSED)`, a błąd z API w przeglądarce ma w konsoli `req=`

**Implementation Note**: Po zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przed kolejną fazą.

---

## Phase 5: „Wylogowany” jako sygnał (L-N2, L-N3, L-N9, L-N10, L-N11)

### Overview

Odrzucone ciasteczko w `/auth/session`, niezapisane ciasteczko po weryfikacji, link bez tokenu, 401 z `/auth/session` i zablokowane konto na stronach logowania zostawiają ślad.

### Changes Required:

#### 1. Odmowa w `/auth/session`

**File**: `backend-subtracker/src/auth/services/session.service.ts`; `src/auth/controllers/auth.controller.ts`

**Intent**: Regresja wylogowująca wszystkich daje linie odmów i (od 20 w 10 min) alarm (L-N2).

**Contract**:
- `SessionService.resolve(request): { user } | { rejection: SessionRejection; sessionId? }`, gdzie `authenticate` używa `resolve` i zachowuje kontrakt.
- `session()`: gdy ciasteczko było, a wynik to odrzucenie, wywołuje `DenialLog.record({ code, ids: { session } }, request, 200)`. Kody `session_unknown|revoked|expired|inactive`; bez ciasteczka nic (`session_missing` nie jest logowany).
- Odpowiedź bez zmian (`{ user: null }`).
- `test/auth/denials.e2e-spec.ts:225-233` zmienia się na „200 i linia `session_unknown`”. Test wylogowania zostaje.

#### 2. Konto zablokowane na stronach logowania

**File**: `backend-subtracker/src/auth/auth-denials.ts`; `src/auth/auth.service.ts`

**Intent**: 403 `account_blocked` na `register`/`request-link` ma kod odmowy, a pominięty mail o blokadzie zostawia linię (L-N11).

**Contract**:
- Stała `SIGNIN_ACCOUNT_BLOCKED_DENIAL = 'signin_account_blocked'` z `ids: { account }`, dodawana przez `withDenial` w `:102` i `:138`.
- `sendBlockedMailOnce` przy pominięciu (w drodze albo niedawno wysłany) pisze linię `log` `Blocked-account mail for <uuid> skipped: in_flight|recent`.

#### 3. Weryfikacja linku sprawdza sesję

**File**: `frontend-subtracker/src/app/pages/verify-link/verify-link.ts`, `verify-link.html` (i spec)

**Intent**: Gdy przeglądarka odrzuci `Set-Cookie`, użytkownik dostaje wyjaśnienie, a raport zostaje (L-N3). Link bez tokenu też jest raportowany (L-N9).

**Contract**:
- Po udanym `verify` wywołanie `auth.session()`. Użytkownik → nawigacja na `/subscriptions` (sygnał `user` wypełniony). `null` → stan `'cookieRejected'` i `reporter.report('VerifyLink', new Error('session cookie not stored'))`. Błąd sieci → nawigacja jak dziś (guard obsłuży).
- Tekst stanu: „Nie udało się zalogować: przeglądarka nie zapisała ciasteczka sesji. Sprawdź, czy ciasteczka dla tej strony nie są blokowane, i poproś o nowy link.” z linkiem do `/sign-in`.
- Brak `#token`: oprócz stanu `'invalid'` raport `reporter.report('VerifyLink', new Error('link without token'))`.

#### 4. 401 z `/auth/session` w guardzie

**File**: `frontend-subtracker/src/app/shared/error-reporter.ts` (i `server-error-reporter.ts`); `src/app/auth/auth.guard.ts`

**Intent**: 401 z trasy, która z kontraktu nigdy go nie zwraca, jest raportowane (L-N10).

**Contract**: `report(context, error, options?: { unexpected401?: boolean })`. Guardy przekazują `{ unexpected401: true }` dla błędu `session()`. Domyślne pomijanie 401 zostaje (test `error-reporter.spec.ts:22` zielony).

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe i e2e API przechodzą: `cd backend-subtracker && npm test && npm run test:e2e`
- Lint i build API przechodzą: `npm run lint && npm run build`
- Testy frontu przechodzą: `cd frontend-subtracker && npm run test:ci`
- Build i e2e przeglądarki przechodzą: `npm run build && npm run build:e2e && npm run e2e`

#### Manual Verification:

- Lokalnie: ręcznie podmienione ciasteczko `subtracker_session` i odświeżenie `/` dają w logu API linię `session_unknown` bez wartości ciasteczka
- Lokalnie: przeglądarka z zablokowanymi ciasteczkami dla localhost:3000 po kliknięciu linku pokazuje nowy komunikat, a w konsoli jest `[VerifyLink]`

**Implementation Note**: Po zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przed kolejną fazą.

---

## Phase 6: Domenowe odmowy z kodem (S-N1, S-N5, S-N6, A-N2, A-N7)

### Overview

Odmowy domenowe, których skok mówi o usterce (usunięta kategoria, zmiana joba cyklu życia, wyścig adminów, zły id, niezgodny adres), dostają kody. Formularz subskrypcji rozpoznaje usuniętą kategorię.

### Changes Required:

#### 1. Kody subskrypcji i kategorii

**File**: `backend-subtracker/src/subscriptions/subscription-denials.ts` (nowy); `services/subscriptions.service.ts`, `services/budget.service.ts`, `services/categories.service.ts`

**Intent**: S-N1 i S-N6.

**Contract**:
- `UNUSABLE_CATEGORY_DENIAL = 'unusable_category'` (`ids: { category }`, tylko gdy to uuid). Body 400 dostaje `code: 'unusable_category'` (wzór `AccountBlockedException`), a komunikat zostaje. Dotyczy obu miejsc w subskrypcjach i obu w budżecie.
- `WRONG_STATUS_DENIAL = 'wrong_status'` (`ids: { subscription, action: cancel|resume }`) przy 409 akcji.
- `CATEGORY_IN_USE_DENIAL = 'category_in_use'` (`ids: { category }`) przy 409 usuwania.

#### 2. Wspólny pipe id

**File**: `backend-subtracker/src/shared/validation/uuid-param.ts` (nowy, ze spec); 10 miejsc z `ParseUUIDPipe`

**Intent**: Zły id w adresie zostawia odmowę z polem (S-N5, część A-N7).

**Contract**: `uuidParam(): ParseUUIDPipe` z `exceptionFactory`, która rzuca `withDenial(new BadRequestException('Validation failed (uuid is expected)'), { code: INVALID_ID_DENIAL, fields: ['id'] })`. `INVALID_ID_DENIAL = 'invalid_id'` w `shared/` (kod przekrojowy). Body bez zmian. Kontrolery: `@Param('id', uuidParam())`.

#### 3. Admin i usuwanie konta

**File**: `backend-subtracker/src/admin/services/admin-users.service.ts`; `src/auth/services/account-deletion.service.ts`; `src/auth/auth-denials.ts`

**Intent**: A-N2 i reszta A-N7.

**Contract**:
- W `change()` (`.catch`, obok `recordRankRefusal`) `ConflictException` z `AccountAccessService` idzie dalej jako `withDenial(..., { code: 'admin_state_conflict', ids: { actor, target, action } })` (stała obok `CANNOT_MANAGE_DENIAL`).
- `DELETE_EMAIL_MISMATCH_DENIAL = 'delete_email_mismatch'` (`ids: { account }`) przy 400 w `account-deletion.service.ts:37`.

#### 4. Front: usunięta kategoria

**File**: `frontend-subtracker/src/app/subscriptions/subscription-form/subscription-form.ts`, `.html` (i spec); `src/app/pages/budget/budget.ts` (i spec)

**Intent**: Zapis z kategorią usuniętą w innej karcie mówi prawdę i daje się naprawić (S-N1).

**Contract**:
- Formularz: 400 z `error.error?.code === 'unusable_category'` daje `loadCategories()`, błąd pola kategorii „Ta kategoria została usunięta. Wybierz inną.” i wyczyszczoną wartość. Inne 400 jak dziś.
- Budżet: ten sam kod daje ponowne wczytanie ustawień i komunikat „Jedna z kategorii została w międzyczasie usunięta. Sprawdź limity i zapisz ponownie.”
- Bez raportu, bo to rozpoznana odpowiedź.

#### 5. Testy

**File**: e2e w `test/subscriptions/`, `test/categories.e2e-spec.ts` (lub istniejący odpowiednik), `test/admin/admin-users.e2e-spec.ts`, `test/auth/` (usuwanie konta); unit `uuid-param.spec.ts`; specs frontu

**Intent**: Każdy nowy kod ma e2e ze spy na `Logger.prototype.warn`: jest kod, nie ma adresu, tokenu, ciasteczka ani query (`backend-patterns.md`, „Test każdej nowej odmowy”).

**Contract**: Istniejące testy `not-a-uuid → 400` (`admin-users.e2e-spec.ts:517, 594`, `categories.e2e-spec.ts:198, 297`, `subscription-actions.e2e-spec.ts:116`) dostają asercję linii `invalid_id`. Dokładne listy linii w `test/admin/admin-users.e2e-spec.ts:194-209` sprawdzić pod kątem nowych 409.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe i e2e API przechodzą: `cd backend-subtracker && npm test && npm run test:e2e`
- Lint i build API przechodzą: `npm run lint && npm run build`
- Żaden kontroler nie używa gołego pipe: `grep -rn "ParseUUIDPipe" src --include=*.controller.ts` nic nie zwraca
- Testy, build i e2e frontu przechodzą: `cd frontend-subtracker && npm run test:ci && npm run build && npm run build:e2e && npm run e2e`

#### Manual Verification:

- Lokalnie: kategoria usunięta w drugiej karcie, potem zapis subskrypcji z nią w pierwszej; widać błąd pola i odświeżoną listę kategorii, a w logu API `unusable_category`
- Widok formularza z błędem pola sprawdzony na telefonie (< 840 px) i na desktopie

**Implementation Note**: Po zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przed kolejną fazą.

---

## Phase 7: Dokumentacja i backlog

### Overview

Dokumenty opisują nowe zachowanie, a punkt 8 audytu zostaje zapisany w backlogu.

### Changes Required:

#### 1. Wzorce backendu

**File**: `context/foundation/backend-patterns.md`

**Intent**: Reguły odpowiadają kodowi.

**Contract**:
- „Logi błędów i odmów”:
  - `DenialLog` i wyjątek dla odpowiedzi 200 (`/auth/session`);
  - limiter po kodzie i trasie z linią końca okna;
  - nowe kody: `signin_account_blocked`, `unusable_category`, `wrong_status`, `category_in_use`, `admin_state_conflict`, `invalid_id`, `delete_email_mismatch`;
  - lista „Czego nie logujemy” przepisana: 404 zostaje, a 409 i 400 z serwisów tylko z wymienionymi kodami;
  - `caused by:` w linii 5xx i ramki w `Fatal`.
- „Maile”: podsumowanie na końcu okna. Nowy punkt „Alarm ze ścieżki żądania” z progami, kluczami, ciszą i `OPERATOR_ALERTS`.
- „Cykl życia i zadania cykliczne”:
  - `alert_sent`, `JobRunReport.failed` i reguła „wszyscy padli”;
  - `/health.jobs` z `unalerted` i `stale` z crona;
  - `bootId`;
  - job `watchdog-liveness`;
  - watchdog z restartami, stanem i heartbeatem.

#### 2. CLAUDE.md, README deployu, `.env.example`

**File**: `CLAUDE.md` (sekcja „Repository notes”, poza blokiem 10x-cli); `deploy/mydevil/README.md`; `backend-subtracker/.env.example`

**Intent**: Krótkie wpisy o tym, co zmieniło kontrakt.

**Contract**:
- CLAUDE.md, w opisie backendu:
  - `/health` z `bootId` i `unalerted`;
  - alarm ze ścieżki żądania;
  - `DenialLog` (zdanie „never log it yourself” z wyjątkiem dla 200);
  - job `watchdog-liveness`.
- README, sekcja watchdoga:
  - restarty i `ops-finished`;
  - mail o stanie;
  - heartbeat i `WATCHDOG_HEARTBEAT_FILE`;
  - lista skryptów do `scp` po tej zmianie.
- `.env.example`: `WATCHDOG_HEARTBEAT_FILE` z opisem.

#### 3. Backlog

**File**: `context/foundation/roadmap.md` (`## Backlog Handoff`)

**Intent**: Punkt 8 audytu nie ginie.

**Contract**: Jeden wpis „Obserwowalność — reszta audytu z 2026-11-25” z listą ID (jak w „What We're NOT Doing”) i odnośnikiem do raportu. `updated:` w frontmatterze.

### Success Criteria:

#### Automated Verification:

- Pełna weryfikacja przechodzi: `cd backend-subtracker && npm run lint && npm test && npm run test:e2e && npm run build`, `cd frontend-subtracker && npm run test:ci && npm run build`
- Każdy nowy kod odmowy jest opisany: każdy z siedmiu kodów występuje w `context/foundation/backend-patterns.md` (`grep -c`)

#### Manual Verification:

- Przegląd tekstów: CLAUDE.md i `backend-patterns.md` nie przeczą sobie w sprawie odmów z odpowiedzi 200
- Ty po merge'u: deploy API i frontu z CI, kroki serwerowe z README, a po dobie `/health.jobs` same `ok`

**Implementation Note**: Po tej fazie: lokalny `/10x-impl-review observability-audit-fixes`, PR bez etykiety `impl-review`, `/10x-archive`.

---

## Testing Strategy

### Unit Tests:

- `ThresholdWindow`, `RequestFailureMonitor` (pełne fake timers), `DenialLog`, okno alarmów `MailService`.
- `jobHealth` (wszystkie wartości i granice 26 h), `JobRunService` (`alert_sent`, `failed` z raportu).
- Watchdog: policy z progiem 1, restarty, stan nie do zapisania, heartbeat. Nowy spec `cli/watchdog.ts` na katalogu tymczasowym.
- `stackFrames`, linia `Fatal`, `caused by:` w filtrze, `uuidParam`.
- Front: `describeError` (`req=`, przyczyna HTTP 0), `ServerErrorHandler`, `verify-link` (nowy stan i raporty), guard z `unexpected401`, formularz i budżet z `unusable_category`.

### Integration Tests:

- e2e API:
  - seria 500 i seria `link_unknown` dają po jednym alarmie;
  - `alert_sent` i `unalerted` w `/health`;
  - `bootId` w `/health`;
  - odmowa w `/auth/session`;
  - każdy nowy kod odmowy z kontrolą braku danych osobowych.
- e2e przeglądarki (istniejący zestaw `npm run e2e`) jako regresja logowania i listy.

### Manual Testing Steps:

1. Fazy 1–3 lokalnie z mailem operatora na konsoli i `dev-local/watchdog-trial.mjs`.
2. Faza 5 z zablokowanymi ciasteczkami w przeglądarce.
3. Faza 6 w dwóch kartach (usunięcie kategorii i zapis subskrypcji).
4. Po deployu: `/health` na produkcji (`bootId`, klucz `watchdog-liveness: ok`), heartbeat świeży, brak nowych alarmów przez dobę.

## Performance Considerations

- Monitor i limiter trzymają w pamięci po jednym wpisie na klucz z zamkniętego zbioru (szablony tras, kody), więc pamięć się nie rozrasta.
- `/health` robi dwa dodatkowe proste zapytania na job po indeksie `(job, started_at)`.
- Timery są `unref()` i nie trzymają procesu.

## Migration Notes

- Jedna migracja: `ADD COLUMN "alert_sent" boolean`, nullable, bez danych. Na produkcji wchodzi w `deploy.sh` po `pg_dump`. Wycofanie to `restore-db.sh`, nigdy `migration:revert`.
- Kolejność wdrożenia: deploy API niesie nowy `cli/watchdog.js`. Do czasu `scp` nowego `watchdog.sh` stary skrypt działa z nowym CLI, tylko bez heartbeatu przy świeżej blokadzie i bez `ops-finished`. Klucz `WATCHDOG_HEARTBEAT_FILE` dopisać przed albo zaraz po deployu; bez niego job jest bezczynny (`checked=0`), a nie czerwony.

## References

- Raport: `context/audits/observability/2026-11-25_sign-in-subscriptions-jobs-account-admin.md` (sekcje 4–6)
- Poprzedni raport: `context/audits/observability/2026-11-22_sign-in-subscriptions-jobs-account-admin.md`
- Wzorce: `context/foundation/backend-patterns.md` („Logi błędów i odmów”, „Maile”, „Cykl życia i zadania cykliczne”), `context/foundation/lessons.md`
- Wcześniejsze zmiany: `context/archive/*operator-liveness-alerts*` (S-11), `*independent-alert-channel*` (S-12), `*failure-causes-and-audit-trail*` (S-16), `2026-11-25-client-and-ssr-error-visibility` (S-15)
- Wzorzec tokenu: `backend-subtracker/src/shared/deploy/deploy-info.ts`; alarm w tle: `src/jobs/job-run.service.ts:128-160`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Alarm ze ścieżki żądania i opróżnianie deduplikacji

#### Automated

- [x] 1.1 Testy jednostkowe API przechodzą — 920919c
- [x] 1.2 Testy e2e API przechodzą, w tym nowy test alarmów ścieżki żądania — 920919c
- [x] 1.3 Lint i build API przechodzą — 920919c
- [x] 1.4 shared/ nie importuje modułów funkcji — 920919c

#### Manual

- [x] 1.5 Lokalnie seria 500 daje jeden alarm bez danych osobowych i podsumowanie tylko przy kolejnych błędach — 920919c

### Phase 2: Potwierdzony alarm jobów

#### Automated

- [x] 2.1 Migracja wygenerowana i zastosowana na subtracker-db, bez dalszych różnic — c9423d9
- [x] 2.2 Testy jednostkowe i e2e API przechodzą — c9423d9
- [x] 2.3 Lint i build API przechodzą — c9423d9

#### Manual

- [x] 2.4 Przegląd pliku migracji — c9423d9
- [x] 2.5 Lokalnie zgubiony alarm daje unalerted i mail watchdoga — c9423d9

### Phase 3: Watchdog odporny na siebie

#### Automated

- [x] 3.1 Testy jednostkowe i e2e API przechodzą — 5f1d7ff
- [x] 3.2 Lint i build API przechodzą — 5f1d7ff
- [x] 3.3 Skrypty deployu przechodzą sh -n i shellcheck — 5f1d7ff

#### Manual

- [x] 3.4 Lokalnie trzy restarty w godzinę dają alarm, restart po ops-finished się nie liczy — 5f1d7ff
- [x] 3.5 Lokalnie stan bez prawa zapisu daje mail tylko w minucie < 5 — 5f1d7ff
- [x] 3.6 Lokalnie stary heartbeat daje przebieg watchdog-liveness failed i mail — 5f1d7ff
- [x] 3.7 Na serwerze klucz w shared/.env, scp skryptów, bootId w /health i świeży heartbeat

### Phase 4: Diagnoza bez danych osobowych

#### Automated

- [x] 4.1 Testy jednostkowe API przechodzą — fd5232a
- [x] 4.2 Lint i build API przechodzą — fd5232a
- [x] 4.3 Testy frontu w obu strefach przechodzą — fd5232a
- [x] 4.4 Build frontu i e2e przechodzą — fd5232a

#### Manual

- [x] 4.5 Lokalnie linia Fatal z ramkami — fd5232a
- [x] 4.6 Lokalnie SSR z przyczyną HTTP 0 i req= w konsoli przeglądarki — fd5232a

### Phase 5: „Wylogowany” jako sygnał

#### Automated

- [x] 5.1 Testy jednostkowe i e2e API przechodzą — fb3a140
- [x] 5.2 Lint i build API przechodzą — fb3a140
- [x] 5.3 Testy frontu przechodzą — fb3a140
- [x] 5.4 Build i e2e przeglądarki przechodzą — fb3a140

#### Manual

- [x] 5.5 Lokalnie podmienione ciasteczko daje linię session_unknown bez wartości ciasteczka — fb3a140
- [x] 5.6 Lokalnie zablokowane ciasteczka dają nowy komunikat i raport VerifyLink — fb3a140

### Phase 6: Domenowe odmowy z kodem

#### Automated

- [x] 6.1 Testy jednostkowe i e2e API przechodzą — c6ab17a
- [x] 6.2 Lint i build API przechodzą — c6ab17a
- [x] 6.3 Żaden kontroler nie używa gołego ParseUUIDPipe — c6ab17a
- [x] 6.4 Testy, build i e2e frontu przechodzą — c6ab17a

#### Manual

- [x] 6.5 Lokalnie usunięta kategoria daje błąd pola, odświeżone kategorie i linię unusable_category — c6ab17a
- [x] 6.6 Błąd pola kategorii sprawdzony na telefonie i desktopie — c6ab17a

### Phase 7: Dokumentacja i backlog

#### Automated

- [x] 7.1 Pełna weryfikacja obu aplikacji przechodzi — 702aafb
- [x] 7.2 Każdy nowy kod odmowy jest opisany w backend-patterns.md — 702aafb

#### Manual

- [x] 7.3 CLAUDE.md i backend-patterns.md nie przeczą sobie w sprawie odmów z odpowiedzi 200 — 702aafb
- [ ] 7.4 Po merge'u deploy, kroki serwerowe i po dobie /health.jobs same ok
