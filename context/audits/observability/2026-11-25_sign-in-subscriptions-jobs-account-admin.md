---
type: observability-audit
date: 2026-11-25 23:39
mode: audit
commit: 80b9526
branch: main
dirty_tree: false
areas: [sign-in, subscriptions-budget, jobs-mail, account-admin]
area_source: user
runtime_proof: not-run
error_tracker: none (logi procesu przez forever, maile do operatora osobną skrzynką, watchdog z crona)
previous_report: context/audits/observability/2026-11-22_sign-in-subscriptions-jobs-account-admin.md
findings: { critical: 0, high: 7, medium: 15, low: 16 }
---

# Audyt obserwowalności — logowanie, subskrypcje i budżet, joby i maile, konto i admin (2026-11-25)

Powtórny audyt tych samych obszarów po M-2 (S-11…S-18). Z 62 ustaleń z 2026-11-22: **35 naprawionych, 17 zmienionych (częściowo naprawionych), 10 nadal otwartych**. Wszystkie cztery krytyczne (**P1, J1, J2, L1**) są zamknięte; resztka P1 (pętla restartów, której watchdog nie widzi) jest nowym ustaleniem X2.

## 1. TL;DR

- **Do operatora trafiają tylko joby i maile.** `notifyOperator` wołają wyłącznie `JobRunService` i `MailService`; każda inna awaria (trwałe 500 na jednej trasie, seria odmów linków, CSRF po zmianie `CORS_ORIGINS`) ma dziś dokładną linię w logu, ale nikt jej nie czyta, a watchdog widzi zielone `/health`.
- **Kanał alarmowy nie wie, czy alarm doszedł.** Wynik wysyłki alarmu o nieudanym jobie jest odrzucany, a watchdog celowo pomija `failed`, „bo API wysłało mail”. Jeden zgubiony alarm (restart, chwilowy SMTP) = awaria nigdy nie zgłoszona.
- **Watchdog liczy tylko kolejne porażki.** Pętla restartów co kilka minut, nieudany zapis pliku stanu i sam nieżyjący watchdog nie dochodzą do progu 3 porażek.
- **Ochrona danych przez wycinanie diagnozy.** Linia `Fatal` nie ma ramek stosu, raporty frontu nie mają stosu ani `X-Request-Id`, `cause` nie jest nigdzie wypisywane — choć `safeStack` już umie bezpiecznie czyścić.
- **„Wylogowany” i „pusto” to stany normalne.** `/auth/session` z nieważnym ciasteczkiem, ciasteczko odrzucone przez przeglądarkę, brak tokenu w linku i kategoria usunięta w innej karcie nie zostawiają odmowy ani raportu.
- Najważniejsza konsekwencja: **regresja, która blokuje logowanie wszystkim (500 albo masowe 401/„link nieprawidłowy”), daje pełny ślad w `err.log`, ale operator dowie się o niej od użytkowników.**

## 2. Capture model

- **Środowisko:** dwa procesy Node 24 pod `forever` na MyDevil (API NestJS 12, SSR Angular 22 + Express). Logi do `~/apps/subtracker/<app>/logs/{out,err}.log` (`deploy/mydevil/start-app.sh`).
- **Tracker błędów:** brak. „Przechwycone” = użyteczna linia w logu albo mail do operatora.
- **Format i kontekst (API):** `AppLogger` (`backend-subtracker/src/shared/logging/app-logger.ts`, `log-format.ts`) `[<app>] <pid> - <ISO Warszawa> <LEVEL> [<Context>] <msg>`; `assignRequestId` → `accessLog` → CORS/CSRF (`config/http-security.ts:13-22`); linia `Access` na żądanie (`shared/logging/access-log.ts`), `X-Request-Id` w odpowiedzi.
- **Granica API:** `SafeLoggingExceptionFilter` (`shared/filters/safe-logging-exception.filter.ts`, `APP_FILTER`): 5xx (także `HttpException` ≥ 500, `:127`) → linia z metodą, szablonem trasy, użytkownikiem i `req=` (`:156-166`) + `safeStack`; odmowy `withDenial` i CSRF → `warn [Denials]` z kodem, ≤ 10 na kod na minutę (`fixed-window-limiter.ts:42-63`); walidacja DTO → nazwy pól (`shared/validation/validation-pipe.ts`). Domenowe 400/404/409 z serwisów: tylko status w `Access`.
- **Proces:** `installFatalHandlers` (`shared/process/fatal-handlers.ts`, `main.ts:47-51`) — jedna linia `Fatal` (nazwa i komunikat, bez stosu) i wyjście 1; `forever --minUptime 5000 --spinSleepTime 10000`. Linia startowa i `/health` z wersją (`deploy-info.ts`).
- **Joby:** `JobRunService.track` (`jobs/job-run.service.ts`): wiersz `job_run`, linia podsumowania, mail przy `failed|partial` (`:128-150`, alarm przebiegu startowego w tle); `/health.jobs` `ok|stale|failed` (`jobs/job-health.ts`, `partial` = `ok`, `stale` po 26 h od ostatniego zakończonego przebiegu dowolnego triggera).
- **Alarmy:** `MailService.notifyOperator` (`mail/services/mail.service.ts:121`) osobną skrzynką (`NOTIFICATION_SMTP_*`, w PROD wymagana z innym loginem, `config/env.ts:170-192`); awaria maila do użytkownika → alarm raz na typ na 15 min od przyjęcia (`:257-292`). Watchdog: `deploy/mydevil/watchdog.sh` (cron 5 min) → `cli/watchdog.ts` → `watchdog/run-watchdog.ts` (API, front, `/health.jobs` na localhost; mail po 3 kolejnych porażkach, co 12 h, raz po powrocie; ten sam transport operatora).
- **SSR:** access log i middleware błędów (`frontend-subtracker/src/server.ts:71-128`, `ERROR [Render]`, `res.destroy()` po nagłówkach), błąd nawigacji → 500 + `/unavailable` + `ERROR [Navigation]` (`src/app/navigation-error-handler.ts`), `ServerErrorReporter` (`src/app/server-error-reporter.ts`). Brak serwerowego `ErrorHandler` i `process.on` w `server.ts`.
- **Przeglądarka:** `ErrorReporter.report` w gałęziach „nieznany błąd” (`src/app/shared/error-reporter.ts`, `describeError` w `shared/error-description.ts`: status i ścieżka) → `console.error`; przeładowanie po nieaktualnym chunku (`shared/chunk-reload.ts`). Błędy klienta nie trafiają do API (PRD OQ #2).

**Założenia (poza repo, nie ustalenia):**
- Linia watchdoga jest w crontabie MyDevil, a `forever` zapisuje stdout/stderr do `out.log`/`err.log` — niepotwierdzone w tym przebiegu (potwierdzone przy S-11).
- Nikt nie czyta logów na bieżąco; operator czyta tylko maile — potwierdzone przez użytkownika (2026-11-22).
- Rotacja logów `forever` — niesprawdzona.

## 3. What reaches the logs and the operator (statycznie, bez sond)

| Kształt awarii | Odpowiedź | Logi | Operator | Werdykt |
|---|---|---|---|---|
| Wyjątek w handlerze API | 500 | `ERROR` z trasą, użytkownikiem, `req=`, stosem | nic | poor (tylko log) |
| Trwałe 500 na jednej trasie | 500 | linia na każde żądanie | nic (watchdog: `/health` zielone) | poor |
| Odmowa linku / sesji / CSRF / rangi | 4xx | `warn [Denials]` z kodem, ≤ 10/min | nic | poor przy serii |
| Domenowe 400/404/409 (kategoria, status) | 4xx | tylko `Access` ze statusem | nic | missed (przyczyna) |
| Nieudany job | — | `job_run failed`, linia `error` | mail (bez potwierdzenia, bez ponowienia) | good, kruche |
| Przypomnienia: wszyscy użytkownicy padli | — | `partial` | mail; `/health` = `ok` | poor |
| Cron nie rusza, restarty codziennie | — | przebiegi `startup` | nic (`stale` nie wychodzi) | missed |
| API leży (nie słucha) | 502 | `Fatal`/brak | watchdog po ~15 min | good |
| Pętla restartów co kilka minut | sporadyczne 502 | linie `Fatal` bez stosu | nic | missed |
| Błąd komponentu w SSR | 200 | surowy `console.error` bez ścieżki | nic | poor |
| Błąd w przeglądarce | stan UI | konsola gościa | nic | missed (OQ #2, przyjęte) |
| Watchdog nie może zapisać stanu / nie działa | — | linia w logu crona | nic | missed |

## 4. Systemic root causes

1. **Alarm tylko z jobów i maili.** `notifyOperator` ma dwóch wywołujących: `jobs/job-run.service.ts:130` i `mail/services/mail.service.ts:278`. Filtr wyjątków (`safe-logging-exception.filter.ts:156-166`) i odmowy (`:168-189`) kończą się na linii logu. Rozsądne lokalnie (S-11 objął joby i proces), ale model „nikt nie czyta logów” robi z tego ślepotę na awarie ścieżki żądania. → X1, L-N5, A-N1.
2. **Kanał alarmowy bez potwierdzenia i bez drugiej drogi.** Wynik `notifyOperator` przy nieudanym jobie jest odrzucany (`job-run.service.ts:141-146`), watchdog pomija `failed` (`watchdog/run-watchdog.ts:102-105`), `partial` liczy się jako `ok` (`jobs/job-health.ts:10-15`), a host skrzynki alarmowej może być ten sam co dla użytkowników (`config/env.ts:170-192`). → J-N1, J-N2, J-N4.
3. **Watchdog liczy tylko kolejne porażki i nie pilnuje siebie.** Polityka 3 kolejnych porażek (`watchdog/watchdog-policy.ts`), stan w pliku z cichym startem od zera (`cli/watchdog.ts:53-76`), brak czasu startu procesu w `/health` (`health/health.controller.ts:19-28`) i brak sygnału życia watchdoga (`deploy/mydevil/watchdog.sh`). → X2, J-N3, J-N7, J-N8.
4. **Prywatność przez wycinanie diagnozy.** `fatalLine` celowo bez stosu (`shared/process/fatal-handlers.ts:6-10`), `describeError` frontu bez stosu, `error.error` i `X-Request-Id` (`frontend-subtracker/src/app/shared/error-description.ts:34-43`), `cause` nigdzie nie wypisywane — choć `safeStack` (`log-format.ts:99-107`) już czyści bezpiecznie. → P-N2, X4, P13.
5. **„Wylogowany” i „pusto” jako stany normalne.** `/auth/session` zwraca `{user:null}` bez odmowy (`auth/controllers/auth.controller.ts:74-76`, `session.service.ts:117-120`), weryfikacja nie sprawdza, czy ciasteczko zostało zapisane (`pages/verify-link/verify-link.ts:178`), domenowe 400/409 bez `withDenial` (`subscriptions.service.ts:290-312`, `account-access.service.ts:80,108,135`). → L-N2, L-N3, L-N9, S-N1, S-N6, A-N2.
6. **Deduplikacja w pamięci bez opróżniania.** Okno 15 min alarmów maili (`mail.service.ts:266-292`) i limiter odmów (`fixed-window-limiter.ts:42-63`) pokazują liczbę pominiętych dopiero przy następnym zdarzeniu tego samego rodzaju — po serii, która się skończyła, nigdy. → X5.

## 5. Findings by area

Nowe ID mają prefiks obszaru i `N`; ustalenia połączone z kilku obszarów mają prefiks `X`.

### Przekrojowe (połączone)

| # | Location | Category | Severity | What happens in production | Fix direction |
|---|---|---|---|---|---|
| X1 ✓ | `safe-logging-exception.filter.ts:156-166, 168-189`; `notifyOperator` tylko w `job-run.service.ts:130`, `mail.service.ts:278` | logged-not-captured | high | Trwałe 500 na `/auth/register|request-link|verify` (np. brak roli `USER` po migracji), seria `link_expired`/`link_unknown`, `csrf_origin` na każdym POST po zmianie `CORS_ORIGINS`: nikt się nie loguje, UI mówi „niedostępny”/„link nieprawidłowy”, skrzynka operatora pusta. | Licznik 5xx i wybranych kodów odmów na trasę w oknie; powyżej progu `notifyOperator` z istniejącym oknem na typ. |
| X2 ✓ | `run-watchdog.ts:138-160`; `health.controller.ts:19-28`; `fatal-handlers.ts:20-24` (resztka P1) | coverage-gap | high | API padające co kilka minut (każde nieobsłużone odrzucenie kończy proces) odpowiada na większość sond co 5 min; w `err.log` przybywa linii `Fatal`, mail nie wychodzi; każdy restart przerywa przebieg przypomnień i gubi alarmy startowe. | `startedAt`/pid w `/health`; watchdog zapisuje go i alarmuje przy > N zmianach na godzinę poza `.ops.lock`. |
| X4 | `frontend error-description.ts:34-43`; `server-error-reporter.ts:13-16`; `backend config/cors.ts:5-9` | missing-context | medium | Linia SSR `ERROR [guestGuard] HTTP 500 /auth/session` nie łączy się z linią 5xx API (brak `req=`), „HTTP 0” nie mówi: odmowa, timeout czy DNS; strony „niedostępne” nie dają użytkownikowi numeru do zgłoszenia. | Dopisywać `req=<X-Request-Id>`, gdy jest; na serwerze ramki i `error.error?.name/code`. |
| X5 | `mail.service.ts:266-292`; `fixed-window-limiter.ts:42-63`, filtr `:176-188` | noise | medium | 50 nieudanych linków w 10 min = jeden alarm „pominięte: 0”; pozostałe 49 wychodzą przy innej awarii, może po tygodniach. Seria odmów, która ustała, nigdy nie pokazuje liczby pominiętych; jeden kod `validation` dla wszystkich tras. | Timer na koniec okna, który wysyła podsumowanie przy `skipped > 0`; limiter po `kod + trasa`. |

### Logowanie (magic link)

| # | Location | Category | Severity | What happens in production | Fix direction |
|---|---|---|---|---|---|
| L-N2 | `auth.controller.ts:74-76`; `session.service.ts:117-120`; front `auth.guard.ts:80-83` | flattened-response | high | Regresja, która wylogowuje wszystkich (zmiana hasha, błąd sprzątania), daje tylko `GET /auth/session 200 user=-` i przekierowania na `/sign-in`; odmowy guarda pojawiają się tylko, gdy sesja kończy się przy otwartej stronie. | W `session()` przy obecnym ciasteczku logować odmowę (`check()`), już z limitem. |
| L-N3 | `verify-link.ts:178` → `auth.guard.ts:81-82`; `config/env.ts:118-132` | coverage-gap | high | Gdy przeglądarka odrzuci `Set-Cookie` (`SESSION_COOKIE_DOMAIN` nie obejmuje hosta API, blokada ciasteczek), weryfikacja daje 200 i zużywa token, a użytkownik ląduje na pustym `/sign-in`; każdy kolejny link „działa” tak samo, nigdzie nie ma śladu. | Po weryfikacji `session()`; przy `null` raport `VerifyLink` „session cookie not stored” i osobny stan. |
| L-N4 | `auth.service.ts:302`; `auth-denials.ts:2-3` | flattened-response | medium | Link zastąpiony nowszym i token zniekształcony przez klienta poczty mają ten sam kod `link_unknown`; nie da się odróżnić zwykłego UX od zepsutego szablonu linku. | Znacznik `replaced_at` i kod `link_replaced`. |
| L-N5 | `mail.service.ts:113-117, 196-197` | logged-not-captured | medium | Gdy relay zaczyna odpowiadać 5.1.1 na każdy adres (błąd konfiguracji Postfixa), wszystkie linki giną jako „literówki”, użytkownicy widzą 202 „sprawdź skrzynkę”, alarmu nie ma. | Alarm, gdy literówek danego typu jest > N w oknie albo ich udział przekracza próg. |
| L-N7 | `mail.service.ts:91-92, 104, 199`; `auth.service.ts:326-336, 127-128` | missing-context | medium | Linie maili po odpowiedzi nie mają `req=` ani id konta; `POST /auth/request-link 202 user=-` wygląda tak samo, gdy link wydano, gdy nie ma konta i gdy wysyłka padła. „Nie dostałem linku” = szukanie wierszy `mail` po adresie. | Przekazać request id i uuid konta do `sendToUser`; linia `link_request outcome=none|issued` bez adresu. |
| L-N8 | `access-log.ts:23-29`; `auth.controller.ts:476-490` | identity-lost | low | Udane logowanie ma `user=-` (trasa `@Public`); kto i kiedy się zalogował, wie tylko wiersz `session`, usuwany 7 dni po wygaśnięciu. | Ustawić użytkownika w kontekście żądania po udanej weryfikacji. |
| L-N9 | `verify-link.ts:161-167` | coverage-gap | low | Bez `#token` w adresie strona mówi „link nieprawidłowy” bez wywołania API i bez raportu; fragment ucięty przez klienta poczty jest niewidoczny. | `reporter.report('VerifyLink', …)`. |
| L-N10 | `error-reporter.ts` (pomija 401) w `auth.guard.ts:88-90` | swallowed | low | `/auth/session` z kontraktu nie zwraca 401; regresja zdejmująca `@Public` wysłałaby każdą nawigację na `/unavailable` bez linii w konsoli. | W guardach raportować 401 z `/auth/session` jako nieoczekiwane. |
| L-N11 | `auth.service.ts:101-103, 136-138, 348-354` | missing-context | low | Zablokowane konto na `request-link`/`register` dostaje 403 bez `withDenial`; pominięcie maila o blokadzie nie zostawia linii. | `withDenial` `signin_account_blocked` i linia przy pominięciu maila. |

### Subskrypcje i budżet

| # | Location | Category | Severity | What happens in production | Fix direction |
|---|---|---|---|---|---|
| S-N1 | `subscriptions.service.ts:290-299, 304-312`; `budget.service.ts:113-124`; front `subscription-form.ts:294-297` | flattened-response | medium | Od S-17 kategorię da się usunąć w innej karcie: zapis kończy się 400 z serwisu, użytkownik widzi „Sprawdź pola formularza” przy poprawnych polach, ponowienie daje to samo; w logu tylko `POST /subscriptions 400`. | `withDenial` `unusable_category` z id kategorii; front przy tym 400 czyta kategorie od nowa i pokazuje błąd pola. |
| S-N2 | `pages/subscriptions/subscriptions.ts:554` (`open()` czyści `refreshFailed`) | swallowed | low | Od 1200 px otwarcie panelu chowa „Nie udało się odświeżyć listy”, a stara lista (np. sprzed zmiany filtra) wygląda na aktualną. | Czyścić flagę tylko po udanym wczytaniu. |
| S-N3 | `subscriptions.ts:150-157, 345-356` | missing-context | low | Nieudany odczyt kategorii nie daje komunikatu ani ponowienia; nieznane id z adresu pokazuje „Wszystkie”, choć zapytanie dalej filtruje — wygląda jak „brak wyników dla wszystkich”. | Komunikat z ponowieniem; nieznana kategoria widoczna jako filtr. |
| S-N4 | front `subscription-list-query.ts:45-60`, `subscription.types.ts:38`, `subscriptions.html:118-122` | missing-throw | low | Paginator liczy strony ze stałej 25 frontu; zmiana domyślnego `pageSize` w API cicho psuje numerację i pomija wiersze. | Paginator z `pageSize` odpowiedzi albo jawne wysyłanie; raport przy niezgodności. |
| S-N5 | `ParseUUIDPipe` w `subscriptions.controller.ts:151-181`, `categories.controller.ts:75, 86` | coverage-gap | low | 400 za złe id nie przechodzi przez pipe walidacji (brak odmowy), a front mapuje 400 przy edycji na „Sprawdź pola”. | `exceptionFactory` z odmową `invalid_id`. |
| S-N6 | `subscriptions.service.ts:272-276`; `categories.service.ts:155, 164` | flattened-response | low | Skok 409 na `cancel` po zmianie joba cyklu życia jest nie do odróżnienia od wyścigu dwóch kart. | `withDenial` `wrong_status` / `category_in_use` (same uuid). |

### Joby i maile w tle

| # | Location | Category | Severity | What happens in production | Fix direction |
|---|---|---|---|---|---|
| J-N1 ✓ | `run-watchdog.ts:102-105`; `job-run.service.ts:128-150` | logged-not-captured | high | Alarm o nieudanym przebiegu zgubiony przez restart/deploy (przebieg startowy) albo jeden nieudany SMTP: `/health` mówi `failed`, nikt tego nie czyta, watchdog celowo milczy; jednorazowa awaria nie zostaje zgłoszona nigdy. | Zapisać `alert_sent` w `job_run`; watchdog alarmuje przy `failed` bez wysłanego alarmu (albo zawsze, z własnym przypomnieniem). |
| J-N2 ✓ | `trial-reminder.scheduler.ts:76-80`; `job-health.ts:10-15` | flattened-response | high | Całkowita awaria SMTP użytkowników (`usersNotified=0, usersFailed=N`) = `partial` jak jeden zły adres, w `/health` `ok`; jeden alarm kanałem, który może padać razem. | `failed`, gdy `usersFailed > 0 && usersNotified === 0` (albo próg udziału). |
| J-N3 ✓ | `cli/watchdog.ts:53-90`; `run-watchdog.ts:175-216` | swallowed | high | Przy pełnym dysku albo złych uprawnieniach odczyt stanu daje `{}`, a zapis tylko linię w logu: każdy przebieg liczy 1 porażkę, nigdy 3 — watchdog milczy dokładnie wtedy, gdy API może padać z tego samego powodu. | Gdy stanu nie da się zapisać, mail od razu o każdym leżącym celu i mail „watchdog cannot persist state”. |
| J-N4 | `config/env.ts:170-192`; `mail/mail.transport.ts:76-93` | config | medium | W PROD musi się różnić tylko login; na MyDevil nieudane logowania SMTP banują IP serwera, więc zła rotacja `SMTP_PASSWORD` może odciąć też skrzynkę alarmową na tym samym hoście, razem z mailami watchdoga. | W PROD ostrzeżenie albo odmowa przy tym samym hoście; opisać skrzynkę alarmową poza hostem. |
| J-N6 | `job-run.entity.ts:4-7`; `job-run.service.ts:186-199`; `trial-reminder.service.ts:76-80, 149-189` | coverage-gap | medium | Proces zabity w trakcie zostawia niedokończony wiersz, którego nic nie czyta; subskrypcje zarezerwowane, a niewysłane, mają znacznik na zawsze. | Na starcie `track` oznaczać starsze niedokończone wiersze jako `failed: interrupted` z alarmem; opcjonalnie uzgadniać znaczniki bez wiersza `mail`. |
| J-N7 | `job-health.ts:15-36` (`latestFinished` bez triggera) | coverage-gap | medium | Każdy restart w ciągu 26 h odświeża „ostatni przebieg”; przy zepsutej rejestracji `@Cron` i codziennych deployach (albo X2) `/health` jest `ok`, a o 00:05 i 02:00 nic się nie dzieje. | Osobna nieaktualność dla `trigger='cron'` z progiem 26 h. |
| J-N8 | `deploy/mydevil/watchdog.sh:294-360` | coverage-gap | medium | Brak `.env`/`PORT`, wyjście 1 z `validateEnv`, timeout albo zepsuty `cli/watchdog.js` w wydaniu, które przeszło health-check: tylko linia w logu crona; nikt nie zauważa, że watchdog nie działa. | Sygnał życia (`last_run`) sprawdzany przez `/health` albo job; albo cotygodniowy mail „watchdog działa”. |
| J-N9 | `job-run.service.ts:85-96`; `subscription-lifecycle.service.ts:43-67`; `trial-reminder.service.ts:97-105` | missing-context | medium | Gdy padnie późniejszy krok, przebieg ma `counters=null` — przejścia już zapisane nie są w wierszu ani w mailu; zapytanie o użytkowników do przypomnienia daje `unknown: <code>`. | Liczniki krok po kroku przekazywane w `JobStepError`; `inStep('read_due_users')`. |
| J-N11 | `deploy/mydevil/prune-backups.sh:41-49, 77-80` | swallowed | medium | Stara `.ops.lock` = codzienne `exit 0` („trwa deploy”) bez kontroli wieku; nieudany `pg_dump` kończy się w logu crona — kopie do odtworzenia po cichu starzeją się ponad 30 dni. | Reguła wieku blokady jak w watchdogu; przy błędzie mail przez kod w stylu `operator-test-mail`. |

### Usuwanie konta i panel admina

| # | Location | Category | Severity | What happens in production | Fix direction |
|---|---|---|---|---|---|
| A-N1 | `admin/services/admin-audit.service.ts:29-41` (z `admin-users.service.ts:125, 234`) | logged-not-captured | medium | Gdy wiersza SEARCH/DENIED nie da się zapisać, admin i tak dostaje do 20 adresów; ślad to linia `ERROR` bez maila. Niespójne z `detail()`, który bez wiersza VIEW niczego nie pokazuje — dziura w śladzie dostępu do danych osobowych. | Alarm do operatora z istniejącym limitem albo wyszukiwanie „fail closed” jak `detail()`. |
| A-N2 | `auth/services/account-access.service.ts:80, 108, 135` | coverage-gap | low | 409 przy block/unblock/reset-sessions nie ma odmowy ani wiersza DENIED; wyścigu dwóch adminów nie da się odtworzyć. | `withDenial` `admin_state_conflict` (actor, target, action). |
| A-N3 | `account-access.service.ts:188-208` | coverage-gap | low | Mail o blokadzie po commicie bez śladu, gdy proces stanie przed `sendToUser`; dialog obiecał e-mail. | Linia „mail queued for admin audit <id>” przed wysyłką albo wiersz PENDING (outbox). |
| A-N4 | `account-access.service.ts:203-207` | missing-context | low | Linia nieudanej wysyłki ma tylko kod, bez typu maila i id audytu. | Dopisać `type` i `auditId`. |
| A-N5 | `auth/services/account-deletion.service.ts:50-54` | missing-context | low | Usunięcie konta admina albo jedynego superadmina wygląda w śladzie jak zwykłe usunięcie; kaskada zdejmuje `user_role` bez ROLE_REVOKED. | `details: { roles }` w ACCOUNT_DELETED. |
| A-N6 | `shared/guards/roles.guard.ts:34-37`; limiter odmów | coverage-gap | low | Próby zwykłego użytkownika na `/admin/*` nie mają wiersza audytu; po 10 liniach na minutę zostaje „suppressed N” bez aktorów. | Wiersz DENIED `why=role` dla tras `/admin` albo licznik pominiętych na aktora. |
| A-N7 | `account-deletion.service.ts:36-40`; `ParseUUIDPipe` w `admin-users.controller.ts:41-70` | coverage-gap | low | 400 za niezgodny adres przy usuwaniu konta i 400 za id spoza UUID na trasach admina nie mają odmowy; zostają tylko linie `Access`. | `withDenial` `delete_email_mismatch` / `validation` z `fields=id`. |

### Platforma / kod przekrojowy

| # | Location | Category | Severity | What happens in production | Fix direction |
|---|---|---|---|---|---|
| P-N2 ✓ | `shared/process/fatal-handlers.ts:6-21` | identity-lost | medium | Crash daje nazwę i komunikat bez jednej ramki; przy pętli restartów (X2) nie da się wskazać miejsca. | Dopisać ramki z `safeStack` (już bezpieczne dla `QueryFailedError`), pierwsza linia zostaje jedną linią. |
| P-N3 | `frontend app.config.server.ts:8-14`; `server.ts` (brak `process.on`) | config | medium | Błąd komponentu przy renderze SSR (`/` i strony gościa) daje surowy `ERROR` bez czasu i ścieżki (zrzut `HttpErrorResponse` może mieć query), a strona wychodzi z 200; crash SSR = domyślny stos Node. | Serwerowy `ErrorHandler` przez `ServerErrorReporter`; handlery procesu w `server.ts` w formacie `serverLine`. |
| P-N7 | `job-run.service.ts:146` (`void alert.finally`); `trial-reminder.scheduler.ts:38` (`void this.run`) | coverage-gap | low | Kontrakt „nigdy nie odrzuca” trzyma tylko komentarz; jego złamanie = `unhandledRejection` i wyjście procesu. | `.catch(log)` zamiast `void`. |

## 6. Recommended fix order

1. **Alarm z licznika błędów ścieżki żądania** — 5xx na trasę i wybrane kody odmów (`link_*`, `csrf_*`, `session_*`) w oknie → `notifyOperator` z oknem na typ. Zamyka X1, większość L-N5, opcjonalnie A-N1. Ograniczenie: tylko kody i trasy, bez adresów; okno na typ, żeby seria nie zalała skrzynki.
2. **Potwierdzenie alarmu jobów** — `alert_sent` w `job_run`, watchdog alarmuje przy `failed` bez wysłanego alarmu; przebieg przypomnień „wszyscy padli” = `failed`. Zamyka J-N1, J-N2.
3. **Watchdog odporny na siebie** — `startedAt` w `/health` i licznik restartów, mail natychmiast przy nieudanym zapisie stanu, sygnał życia; nieaktualność per trigger `cron`. Zamyka X2, J-N3, J-N7, J-N8.
4. **Diagnoza bez danych osobowych** — ramki `safeStack` w linii `Fatal`, `req=` i ramki serwerowe w raportach frontu, serwerowy `ErrorHandler` i handlery procesu w SSR, `cause` w filtrze. Zamyka P-N2, X4, P-N3, resztę P13.
5. **„Wylogowany” jako sygnał** — odmowa w `/auth/session` przy obecnym ciasteczku, sprawdzenie zapisanego ciasteczka po weryfikacji, raport braku tokenu. Zamyka L-N2, L-N3, L-N9.
6. **Domenowe odmowy z kodem** — `withDenial` dla `unusable_category`, `wrong_status`, `category_in_use`, `admin_state_conflict`, `invalid_id`, `delete_email_mismatch`; lista w `backend-patterns.md`, które odmowy muszą mieć kod. Zamyka S-N1, S-N5, S-N6, A-N2, A-N7, L-N11.
7. **Opróżnianie deduplikacji** — podsumowanie na koniec okna alarmów i limitera. Zamyka X5.
8. Pozostałe (kolejność dowolna): J-N4, J-N6, J-N9, J-N11, L-N4, L-N7, A-N3…A-N6, S-N2…S-N4, P-N7 i otwarte z poprzedniego audytu (L9, L11, J12, S9, S13, P9, P10).

## 7. Changes since last audit

| Previous id | Status | Evidence |
|---|---|---|
| **L1** (critical) | **fixed** | Każda odmowa weryfikacji ma kod (`auth.service.ts:158-160, 170-197, 218-246`, `auth-denials.ts:4-17`); `expiresAt` z zegara bazy (`:310`). Tylko linia `warn` — alarm to X1. |
| L2 | changed | Klasyfikacja po statusie rozszerzonym (`mail/smtp-error.ts:30-51`); literówki bez progu i alarmu → L-N5. |
| L3 | fixed | Skrzynka alarmowa wymagana w PROD (`config/env.ts:171-182`); okno od przyjęcia alarmu, licznik pominiętych (`mail.service.ts:266-291`). |
| L4 | changed | `auth.guard.ts:88-93` raportuje do konsoli przeglądarki (OQ #2, przyjęte). |
| L5 | fixed | `auth.guard.ts:53-56` + `ServerErrorReporter` (`app.config.server.ts:12`). |
| L6 | fixed | Nieoczekiwane statusy raportowane (`sign-in.ts:58-63`, `register.ts:131-136`, `verify-link.ts:187-192`); 400 z DTO logowane w API. |
| L7 | changed | Guard loguje przyczynę (`session-auth.guard.ts:30-38`); `/auth/session` ją gubi → L-N2. |
| L8 | fixed | Nieudany odczyt konta = FAILED + alarm (`mail.service.ts:87-99`). |
| L9 | still open | Wysyłka dalej fire-and-forget (`auth.service.ts:322-337`), brak shutdown hooks i wiersza PENDING. |
| L10 | changed | Log ma kod i status rozszerzony (`mail.service.ts:195`); alarm nadal bez nich (`:274-281`). |
| L11 | still open | Brak `transporter.verify()` (`mail.transport.ts`); jest tylko ręczne `operator:test-mail`. |
| S1 | changed | API loguje pola 400 z DTO (`validation-pipe.ts:66-77`); front bez raportu, 400 z serwisu nielogowane → S-N1. |
| S2 | changed | API jak S1; front bez zmian (`budget.ts:472-475`). |
| S3 | fixed | Linia 5xx z trasą, użytkownikiem i `req=`; access log. |
| S4 | changed | 4xx widać w `Access`, bez liczenia i kodów przyczyny domenowej. |
| S5 | still open | Odłożone świadomie (S-15 follow-up); ten sam wzorzec w `rename-category-dialog.ts:117-131`. |
| S6 | still open | Odłożone; błąd raportowany do konsoli (`cost-totals.store.ts:48-53`), stare sumy bez znaku. |
| S7 | fixed | `reporter.report` w każdej gałęzi „nieznany błąd” (formularz, lista, dialogi). |
| S8 | changed | 404 w `Access` z trasą, bez id; komunikat ten sam dla „cudze” i „usunięte”. |
| S9 | still open | `/health` bez sprawdzenia kolacji ICU (`health.controller.ts:49`); od S-18 zależy od niej cała lista. |
| S10 | changed | Linia 500 ma użytkownika i trasę, nadal bez id wiersza (`cost-totals.ts:73`). |
| S11 | still open | `shared/grosze.ts:6-9` i nieznany `budgetAlert` degradują się po cichu (`budget-alert.ts:26-47`). |
| S12 | fixed | Fallback zostaje, błąd raportowany (`subscription-form.ts:230-233`). |
| S13 | still open | `localeCompare(…, 'pl')` bez sprawdzenia ICU Node przy starcie. |
| **J1** (critical) | **fixed** | Cykl życia i sprzątanie auth przez `JobRunService.track` (`subscription-lifecycle.scheduler.ts:46-54`, `auth-cleanup.scheduler.ts:46-52`), mail przy `failed` (`job-run.service.ts:128-150`, `job-run-alert.ts`). Kruchość kanału → J-N1. |
| **J2** (critical) | **fixed** | Każdy przebieg w `job_run` (`job-run.service.ts:203-264`), podsumowanie także bez pracy (`:112-126`), `stale` po 26 h (`job-health.ts`), martwy proces przez watchdoga. Luki → J-N6, J-N7. |
| J3 | changed | Przebieg startowy zapisany i zgłaszany, `/health.jobs` `failed`; kod 200 i deploy bez bramki — celowo (`health.controller.ts:62-71`). |
| J4 | fixed | `partial` przy `usersFailed > 0` z mailem; przypadek „wszyscy” → J-N2. |
| J5 | changed | Nieudane zwolnienie = linia, `remindersLost`, alarm (`trial-reminder.service.ts:227-246`); crash między rezerwacją a wysyłką → J-N6. |
| J6 | fixed | Skrzynka alarmowa wymagana w PROD z innym loginem; ten sam host → J-N4. |
| J7 | fixed | Uuid użytkownika, krok i kod (`trial-reminder.service.ts:216-222`). |
| J8 | changed | Kroki `inStep`, `failure` = `<krok>: <kod>`; zapytanie o użytkowników bez kroku → J-N9. |
| J9 | changed | `catch` per wiersz z id i licznikiem (`subscription-lifecycle.service.ts:99-129`); liczniki przy nieudanym przebiegu giną → J-N9. |
| J10 | fixed | Okno na typ, licznik pominiętych, od przyjęcia alarmu (`mail.service.ts:257-292`); brak opróżniania → X5. |
| J11 | fixed | `lookup_failed` jako osobny wynik (`mail.service.ts:87-100`). |
| J12 | still open | Brak `messageId`, `MailStatus` tylko SENT/FAILED. |
| J13 | fixed | Częściowe i pominięte przebiegi na poziomie `error` (`job-run.service.ts:121-123`). |
| J14 | fixed | Literówka zostawia znacznik i `warn` z uuid (`trial-reminder.service.ts:199-204`). |
| J15 | fixed | Pominięci liczeni osobno (`usersSkipped`). |
| A1 | fixed | `admin_cannot_manage` z `why` (`admin-users.service.ts:199-207`) i wiersz DENIED poza transakcją (`:215-243`); `role_missing` (`roles.guard.ts:34-37`). |
| A2 | changed | API loguje CSRF z Origin (`filter:81-94`); dialog admina dalej pokazuje każde 403 jako „Brak uprawnień” bez raportu (`admin-action-dialog.ts:63-67, 130-133`). |
| A3 | fixed | Wiersz ACCOUNT_DELETED w transakcji i linia `Account <uuid> deleted` (`account-deletion.service.ts:50-57`). |
| A4 | fixed | Linia 5xx z trasą, użytkownikiem i `req=`; brak uuid celu akcji (szablon `:id`). |
| A5 | fixed | `lookup_failed` = FAILED + alarm; wynik maila logowany per akcja (`account-access.service.ts:198-201`). |
| A6 | fixed | „already granted / was not granted”, odmowa ról nieaktywnych, wiersze ROLE_* z aktorem `null` (`role-script.ts:30-35`, `role-grants.ts:59-121`). |
| A7 | fixed | Wiersz SEARCH ze statusem, `qLength` i liczbą wyników (`admin-users.service.ts:125-130`). |
| A8 | fixed | Linia `<type> mail for admin audit <id>: <outcome>` (`account-access.service.ts:198-201`). |
| A9 | changed | Dialogi raportują nieznane błędy; mapowania 400 („za krótkie”, „niezgodny adres”) zostały. |
| A10 | fixed | Kod bazy albo przyczyny w CLI (`role-script.ts:76-81`). |
| **P1** (critical) | **fixed** | Handlery `uncaughtException`/`unhandledRejection` przed bootstrapem (`fatal-handlers.ts:26-40`, `main.ts:47-51`), `QueryFailedError` tylko z kodem; watchdog co 5 min (API, front, joby) z alarmem po 3 porażkach (`watchdog.sh`, `run-watchdog.ts:138-160`); pętla „baza leży przy starcie” nie słucha, więc alarm po ~15 min. Resztka (pętla restartów, gdy API między sondami działa; brak stosu) → X2, P-N2. |
| P2 | fixed | `filter:156-166`, `request-context.ts:14-23`. |
| P3 | fixed | `access-log.ts:12-36`, `server.ts:71-91`. |
| P4 | fixed | `AppLogger`, ISO z offsetem, kolory tylko na TTY; `warn` nadal w `out.log`. |
| P5 | fixed | Odmowa CSRF w `Denials`; `CurrentUser` bez użytkownika = 500 (`current-user.decorator.ts:7-13`). |
| P6 | fixed | Wersja w linii startowej obu procesów i w `/health` (`deploy-info.ts:17-26`). |
| P7 | fixed | Błąd nawigacji SSR = 500 + `/unavailable` + `ERROR [Navigation]`; middleware błędów (`server.ts:96-128`). |
| P8 | changed | Przeładowanie po nieaktualnym chunku działa (`navigation-error-handler.ts:33-47`); raporty klienta do API — OQ #2. |
| P9 | still open | `/health` bez kontroli migracji (`health.controller.ts:43-72`). |
| P10 | still open | `database.options.ts` bez `logging`, `poolErrorHandler`, `maxQueryExecutionTime` — błędy puli pg znikają. |
| P11 | fixed | `fatalLine` i `AppLogger` nie wypisują parametrów zapytań. |
| P12 | fixed | `HttpException` ≥ 500 logowane (`filter:127-129`). |
| P13 | changed | `role-grants.ts:94` z `cause`; filtr i `fatalLine` nie wypisują `cause`. |

Podsumowanie: 35 fixed, 17 changed, 10 still open, 0 not re-checked (62).

## 8. Method and limits

- Pięciu audytorów tylko do odczytu, równolegle: cztery obszary (te same co 2026-11-22, wybór użytkownika) i kod przekrojowy, każdy ze statusem poprzednich ustaleń swojego obszaru.
- Sprawdzone ręcznie (✓ przy ID): jedyni wywołujący `notifyOperator` (`job-run.service.ts:130`, `mail.service.ts:278`); watchdog pomija `failed` (`run-watchdog.ts:102-105`); `partial` przy `usersFailed > 0` bez rozróżnienia „wszyscy” i `partial` = `ok` w `job-health.ts`; odczyt stanu watchdoga z cichym `{}` i zapis bez alarmu (`cli/watchdog.ts:53-90`); `fatalLine` bez stosu (`fatal-handlers.ts:6-21`). Wszystkie się potwierdziły; nic nie zostało obniżone.
- Połączone: logowanie N1 + kod przekrojowy N6 → X1; joby N5 + kod przekrojowy N1 → X2; logowanie N6 + kod przekrojowy N4 → X4; joby N10 + kod przekrojowy N5 → X5.
- Sondy na żywo: nie uruchomione (wybór użytkownika). Wszystkie ustalenia są statyczne.
- Przegląd repo (bez testów): `catch` bez wiązania — backend 6, front 5 (świadome fallbacki); `.catch(() => default)` — 0; surowe `console.*` — backend 5 (CLI i fatal), front 8; `new Error(` bez `cause` — backend 40 (głównie walidacja i konfiguracja), front 1.
- Nieweryfikowalne z repo: obecność linii watchdoga w crontabie, rotacja logów `forever`, czy zapis do potoku na FreeBSD tuż przed `process.exit` może uciąć ostatnią linię.
