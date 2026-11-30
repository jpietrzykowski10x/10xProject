<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Poprawki z powtórnego audytu obserwowalności (sekcja 6, punkty 1–7)

- **Plan**: context/changes/observability-audit-fixes/plan.md
- **Scope**: Phases 1–5 of 7 (zaimplementowane; fazy 6–7 jeszcze nie)
- **Reviewed phases**: 1, 2, 3, 4, 5
- **Date**: 2026-11-30
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 4 warnings, 6 observations

Kryteria sukcesu: wszystkie automatyczne przechodzą na HEAD (fb3a140):
- API: unit 940, e2e 272 (+2 pominięte), lint (12 starych ostrzeżeń), build;
- `migration:generate -- Check` → brak zmian;
- `shared/` bez importów modułów funkcji;
- `sh -n` i shellcheck skryptów deployu;
- front: `test:ci` 835 × 2 strefy, build, build:e2e, Playwright 24/24.

Ręczne: 1.5, 2.4, 2.5, 3.4–3.6, 4.5, 5.5 i 5.6 wykonane z dowodami w sesji. Oczekują: 3.7 (serwer, po merge'u) i 4.6 (część przeglądarkowa: `req=` w konsoli).

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | WARNING |
| Scope Discipline | PASS |
| Safety & Quality | WARNING |
| Architecture | PASS |
| Pattern Consistency | WARNING |
| Success Criteria | PASS |

## Findings

### F1 — Alarm z odmów `session_*` reaguje na zwykły stan użytkownika

- **Severity**: ⚠️ WARNING
- **Impact**: 🔬 HIGH — architectural stakes; think carefully before deciding
- **Dimension**: Safety & Quality
- **Location**: backend-subtracker/src/shared/alerts/request-failure-monitor.ts:27; backend-subtracker/src/auth/controllers/auth.controller.ts:73
- **Detail**:
  - `ALERTED_DENIAL_PREFIXES` obejmuje cały prefiks `session_`. Od fazy 5 `GET /auth/session` zapisuje odmowę przy każdym odrzuconym ciasteczku, ale tego ciasteczka nie czyści (`clearCookie` jest tylko przy wylogowaniu i usunięciu konta).
  - Jedna przeglądarka z wygasłą sesją albo zablokowanym kontem dodaje więc odmowę przy każdym wejściu na `/` (SSR `guestGuard`) i przy każdym sprawdzeniu w przeglądarce. Strażnik sesji dodaje kolejne na trasach chronionych, w tym `session_missing`.
  - 20 takich odmów w 10 min to mail do operatora o normalnym zachowaniu użytkowników.
  - Ktokolwiek może też wywołać alarm 20 żądaniami z losowym ciasteczkiem.
  - Plan (L-N2) chciał wykrywać regresję, która wylogowuje wszystkich, a nie stan pojedynczych kont.
- **Fix A ⭐ Recommended**: Alarmować tylko z `session_unknown` (sesje, które nagle przestają się rozpoznawać, wskazują na błąd systemu). `session_expired`, `session_revoked`, `session_inactive` i `session_missing` zostają tylko liniami w logu. Do tego `/auth/session` czyści odrzucone ciasteczko, więc ta sama przeglądarka nie powtarza odmowy.
  - Strength: Usuwa szum ze zwykłych stanów konta i powtórzeń; regresja hashowania lub odczytu tokenu nadal daje `session_unknown` u wszystkich.
  - Tradeoff: Masowe `session_expired` (np. błędna strefa czasu przy liczeniu wygaśnięcia) nie da już alarmu, tylko linie.
  - Confidence: MED — zależy od tego, jak wyglądałaby realna regresja; dziś `session_unknown` pokrywa najbardziej prawdopodobne (zmiana hashowania, sekretów, domeny ciasteczka z innym tokenem).
  - Blind spot: Nie sprawdzono, czy front po wyczyszczeniu ciasteczka w odpowiedzi 200 nie zmienia przepływu `guestGuard`.
- **Fix B**: Liczyć do progu tylko różne sesje lub ciasteczka (np. hash), a nie żądania.
  - Strength: Zachowuje wszystkie kody w alarmie; jedna przeglądarka liczy się raz.
  - Tradeoff: Więcej stanu w monitorze; losowe ciasteczka dalej wywołają alarm (każde jest inne).
  - Confidence: MED — nie zamyka nadużycia.
  - Blind spot: Pamięć na zestawy identyfikatorów w oknie.
- **Decision**: FIXED (Fix A): alarm tylko z session_unknown (ALERTED_DENIAL_CODES), /auth/session czyści odrzucone ciasteczko

### F2 — Brak `WATCHDOG_HEARTBEAT_FILE` w PROD cicho wyłącza `watchdog-liveness`

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Plan Adherence
- **Location**: backend-subtracker/src/config/env.ts (WATCHDOG_HEARTBEAT_FILE); backend-subtracker/src/health/watchdog-liveness.service.ts:32
- **Detail**:
  - Klucz jest opcjonalny w każdym trybie. Bez niego job kończy się `success` z `checked=0`, a `/health` pokazuje `ok`.
  - Jedna zapomniana linia w `shared/.env` wyłącza więc całe „kto pilnuje watchdoga” i nikt się o tym nie dowie. Inaczej jest z `NOTIFICATION_SMTP_*`, które w PROD są wymagane.
  - Plan (faza 3, punkt 6) wymagał też wpisu w `.env.example`, a go nie ma. Faza 7 to powtarza, ale commit p3 nie odnotował odłożenia.
- **Fix A ⭐ Recommended**: W PROD brak klucza daje przebieg `failed` z `heartbeat: not_configured` (alarm i `/health` = `failed`); w DEV zostaje `checked=0`. `.env.example` uzupełnić w fazie 7.
  - Strength: API startuje i deploy przechodzi nawet przed krokiem 3.7, a operator od razu dostaje sygnał, że czegoś brakuje.
  - Tradeoff: Pierwszy deploy przed dopisaniem klucza da jeden alarm (do 4 na dobę), dopóki klucza nie będzie.
  - Confidence: HIGH — ten sam mechanizm `JobRunReport.failed`, który jest już przetestowany.
  - Blind spot: Brak.
- **Fix B**: `validateEnv` wymaga klucza w PROD, jak przy `NOTIFICATION_SMTP_*`.
  - Strength: Najgłośniej: bez klucza API nie wystartuje.
  - Tradeoff: Deploy przed krokiem 3.7 kończy się health-checkiem z błędem i odtworzeniem bazy z dumpu.
  - Confidence: HIGH — wzorzec już istnieje w `env.ts`.
  - Blind spot: Kolejność kroków na serwerze musi być bezbłędna.
- **Decision**: FIXED (Fix A): w PROD bez klucza przebieg failed z heartbeat: not_configured

### F3 — Brak wspólnego limitu alarmów ze ścieżki żądania

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: backend-subtracker/src/shared/alerts/request-failure-monitor.ts
- **Detail**:
  - Klucze (`METHOD trasa` i kod odmowy) mają osobne okna, ale nic nie ogranicza alarmów łącznie.
  - Przy awarii bazy każda trasa z 5xx wysyła własny alarm serii, a po 15 min podsumowanie, do tego mail watchdoga „bez bazy danych”.
  - To może wyczerpać limit wysyłki skrzynki alarmowej na MyDevil i zagrzebać ważne maile.
- **Fix A ⭐ Recommended**: Globalny budżet, np. najwyżej 3 alarmy serii na 15 min; resztę zwija jedno podsumowanie „wiele tras/kodów zawodzi: …”.
  - Strength: Zamyka zarówno awarię bazy, jak i nadużycie; mało kodu w jednym miejscu.
  - Tradeoff: Część tras dowie się o problemie dopiero z podsumowania.
  - Confidence: MED — dobór liczby to wyczucie.
  - Blind spot: Nie znamy dokładnego limitu wysyłki skrzynki MyDevil.
- **Fix B**: Przenieść do backlogu (punkt 8 sekcji 6 audytu) i zostawić jak jest.
  - Strength: Zero ryzyka teraz.
  - Tradeoff: Ryzyko zalewu alarmów zostaje do czasu poprawki.
  - Confidence: MED.
  - Blind spot: Brak.
- **Decision**: FIXED (Fix A): globalny budżet 3 alarmów serii na 15 min (REQUEST_ALERT_BUDGET), reszta w jednym mailu zbiorczym

### F4 — Nowe nadawcy w tle nie czekają na alarmy przy zamykaniu aplikacji

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: backend-subtracker/src/shared/alerts/request-failure-monitor.ts:86; backend-subtracker/src/mail/services/mail.service.ts:153
- **Detail**:
  - `JobRunService` czeka na swoje alarmy w `beforeApplicationShutdown`.
  - `RequestFailureMonitor` i `MailService` tylko czyszczą timery w `onApplicationShutdown`.
  - Na wysyłane alarmy czeka jedynie pomocnik e2e, który ręcznie woła `alertsSent()`. `notifyOperator` zapisuje wiersz `mail`, więc każde inne zamknięcie aplikacji może trafić na zamknięty DataSource.
- **Fix**: Dodać `beforeApplicationShutdown() { await this.alertsSent(); }` w obu klasach, jak w `JobRunService`.
- **Decision**: FIXED: beforeApplicationShutdown czeka na alertsSent() w RequestFailureMonitor i MailService

### F5 — Wolny SMTP może przerwać przebieg watchdoga przed zapisem stanu i heartbeatu

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: backend-subtracker/src/watchdog/run-watchdog.ts (runWatchdog); deploy/mydevil/watchdog.sh (RUN_TIMEOUT_SECONDS=240)
- **Detail**:
  - Maile idą po kolei, a każdy może trwać do 3 × 30 s. Trzy wolne wysyłki przekraczają 240 s i `timeout` zabija przebieg.
  - Wtedy przepadają zapis stanu (wysłane maile wyjdą ponownie) i heartbeat.
  - Powtarzające się zabicia dałyby fałszywy alarm „watchdog nie działa”.
- **Fix**: Zapisywać heartbeat także na początku przebiegu (przed sprawdzeniami i mailami).
- **Decision**: FIXED: heartbeat także na początku przebiegu watchdoga

### F6 — `JobRunReport.failed` gubi `lost`

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: backend-subtracker/src/jobs/job-run.service.ts:88
- **Detail**: Przy `failed` pole `lost` jest pomijane. Przebieg przypomnień „wszyscy padli”, w którym część przypomnień przepadła (znacznik niezwolniony), wyśle alarm bez informacji, że część nie zostanie ponowiona.
- **Fix**: Czytać `lost` również przy `failed` (`lost = report.lost === true` przed rozgałęzieniem).
- **Decision**: FIXED: lost czytane także przy failed; mail failed mówi o przepadłej części pracy

### F7 — Nieudane podsumowanie porażek maili nie jest ponawiane

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: backend-subtracker/src/mail/services/mail.service.ts (sendFailureSummary)
- **Detail**: Gdy samo podsumowanie nie zostanie przyjęte, licznik pominiętych czeka na kolejną porażkę maila użytkownika, która może nie przyjść.
- **Fix**: Przy nieprzyjętym podsumowaniu zaplanować ponowienie po `OPERATOR_ALERT_RETRY_MS`.
- **Decision**: FIXED: nieprzyjęte podsumowanie ponawiane po OPERATOR_ALERT_RETRY_MS (co minutę) — ZASTĄPIONE przez c52b1b1: ponowienie po 15 min, dwa razy dłużej, najwyżej co 6 h

### F8 — `/health` robi 3 zapytania na job (12 na wywołanie, publicznie)

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: backend-subtracker/src/jobs/job-run.service.ts (latestFinished)
- **Detail**: Plan przyjął ten koszt świadomie („trzy joby, koszt pomijalny”). Jobów są teraz cztery, a endpoint jest publiczny i nie ma cache. Tabela jest mała i indeksowana po `(job, started_at)`.
- **Fix**: Zostawić (zgodne z planem) albo jedno zapytanie agregujące (`DISTINCT ON`) przy okazji.
- **Decision**: FIXED: latestFinished w 3 zapytaniach DISTINCT ON zamiast 3 na job

### F9 — Dokumentacja i komentarze nie nadążają za kodem (faza 7)

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**:
  - backend-subtracker/.env.example
  - context/foundation/backend-patterns.md („Logi błędów i odmów”)
  - CLAUDE.md
  - backend-subtracker/src/shared/alerts/request-failure-monitor.ts (komentarz nagłówka)
- **Detail**:
  - Brak `WATCHDOG_HEARTBEAT_FILE` w `.env.example`.
  - `backend-patterns.md` mówi, że `/auth/session` nie loguje odmów, a kody sesji pochodzą tylko z 401 strażnika. Nie zna też `signin_account_blocked`.
  - CLAUDE.md mówi „odmowę tylko przez `withDenial`”, a kontroler woła `DenialLog.record` (dozwolone planem).
  - Komentarz monitora twierdzi „nie loguje linii warn/error”, a w DEV bez adresu operatora `notifyOperator` loguje `warn`. Z tego samego powodu joby w DEV pokazują `unalerted`.
- **Fix**: Uwzględnić wszystko w fazie 7 (CLAUDE.md, backend-patterns.md, `.env.example`, README deployu) i poprawić komentarz monitora.
- **Decision**: PARTIAL: komentarz monitora FIXED; CLAUDE.md, backend-patterns.md, .env.example i README deployu w fazie 7

### F10 — Drobne luki: spec schedulera i ścieżka `ops-finished` w skryptach

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: backend-subtracker/src/health/watchdog-liveness.scheduler.ts; deploy/mydevil/deploy.sh, rollback.sh, restore-db.sh (mark_ops_finished)
- **Detail**:
  - Plan mówił „(nowe, ze spec)”, a `watchdog-liveness.scheduler.ts` nie ma własnego spec (inne schedulery też nie mają; pokrywa go e2e).
  - Skrypty deployu wpisują `$HOME/apps/subtracker/watchdog` na sztywno. Na serwerze to ta sama ścieżka; tylko lokalna próba z `SUBTRACKER_APPS` nie zobaczyłaby `ops-finished`.
- **Fix**: Zaakceptować (spójne z pozostałymi schedulerami i skryptami) albo dodać krótki spec `running`/`recordSkipped`.
- **Decision**: FIXED: watchdog-liveness.scheduler.spec.ts; ścieżki ops-finished w skryptach ACCEPTED (na serwerze poprawne)
