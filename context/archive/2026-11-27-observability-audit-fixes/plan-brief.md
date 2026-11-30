# Poprawki z powtórnego audytu obserwowalności — Plan Brief

> Full plan: `context/changes/observability-audit-fixes/plan.md`

## What & Why

Powtórny audyt z 2026-11-25 (`context/audits/observability/2026-11-25_sign-in-subscriptions-jobs-account-admin.md`) pokazał, że operator dostaje maile tylko o jobach i nieudanych mailach. Regresja, która blokuje logowanie wszystkim, zostawia pełny ślad w `err.log`, ale nikt się o niej nie dowie, bo logów nikt na bieżąco nie czyta. Zamykamy punkty 1–7 z sekcji 6 raportu: 7 ustaleń high i większość medium.

## Starting Point

Mamy już access log, `X-Request-Id`, linie 5xx i odmów (`withDenial`, limiter 10/min), rejestr `job_run` z alarmami, `/health.jobs`, watchdog z crona i osobną skrzynkę alarmów. Luki:

- alarm nie wie, czy doszedł;
- watchdog liczy tylko kolejne porażki i nie pilnuje siebie;
- linie błędów nie mają ramek i `cause`;
- „wylogowany” i odmowy domenowe nie zostawiają kodu.

## Desired End State

- Seria 5xx na trasie albo seria odmów linku, sesji lub CSRF daje mail.
- Zgubiony alarm joba podnosi watchdog.
- Pętla restartów, nieudany zapis stanu watchdoga i jego śmierć dają mail.
- `Fatal` ma ramki, 5xx ma `caused by:`, a raporty frontu mają `req=`.
- Niezapisane ciasteczko po kliknięciu linku ma własny komunikat i raport.
- Usunięta w innej karcie kategoria daje błąd pola zamiast „sprawdź pola”.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) |
| --- | --- | --- |
| Zakres | Punkty 1–7 sekcji 6, punkt 8 do backlogu | Decyzja użytkownika; reszta to medium/low bez wpływu na wykrycie awarii logowania. |
| Progi alarmu | 5×5xx na trasę / 20 odmów `link_*`, `csrf_*`, `session_*` na kod w 10 min, cisza 15 min | Przy kilku użytkownikach pojedyncza 500 nie alarmuje, a awaria wszystkim tak. |
| Kontrakt alarmu w `shared/` | Token `OPERATOR_ALERTS` + interfejs, dostarcza `MailModule` | `shared/` zostaje liściem; wzór `DEPLOYED_VERSION`. |
| Potwierdzenie alarmu jobów | Kolumna `job_run.alert_sent` + wartość `unalerted` w `/health.jobs` | Bez podwójnych maili, a zgubiony alarm dochodzi przez watchdoga. |
| „Wszyscy padli” | `JobRunReport.failed` z kodem, liczniki zostają | Dziś `failed` powstaje tylko z wyjątku, który gubi liczniki. |
| Restarty | Losowy `bootId` w publicznym `/health`; ≥ 3 zmiany w godzinę poza deployem | Nie ujawnia czasu działania ani pid. |
| Życie watchdoga | Heartbeat + job API `watchdog-liveness` (start i co 6 h, próg 60 min) | Dwa procesy pilnują się nawzajem; maksymalnie 4 maile na dobę przy martwym watchdogu. |
| Odmowa w `/auth/session` | Wspólny serwis `DenialLog` z wyjątkiem dla odpowiedzi 200 | Ten sam format, limit i licznik alarmu co guard sesji. |
| PR-y | Jedna zmiana, jeden PR | Jeden przegląd, jedna migracja, jedno archiwum. |

## Scope

**In scope:**

- X1, X5, J-N1, J-N2, J-N7, X2, J-N3, J-N8;
- P-N2, P13, X4, P-N3;
- L-N2, L-N3, L-N9, L-N10, L-N11;
- S-N1, S-N5, S-N6, A-N2, A-N7;
- dokumentacja i wpis backlogu.

**Out of scope:**

- punkt 8 raportu i otwarte stare ustalenia (backlog);
- wysyłanie błędów przeglądarki do API (OQ #2);
- numer zgłoszenia na `/unavailable`;
- pid i `startedAt` w `/health`;
- ponawianie alarmów przez API;
- zmiana kodu HTTP `/health`.

## Architecture / Approach

Filtr wyjątków przekazuje 5xx i odmowy do `RequestFailureMonitor` (okno z progiem, alarm w tle, podsumowanie na końcu ciszy). Linie odmów pisze wspólny `DenialLog`, z którego korzysta też `/auth/session`. Rejestr jobów zapisuje `alert_sent`, a `/health` z `bootId` i `unalerted` jest jedynym źródłem dla watchdoga (tylko HTTP). Watchdog zapisuje heartbeat, który sprawdza job API. Deploy, rollback i odtworzenie bazy oznaczają `ops-finished`, żeby restart po nich nie liczył się jako pętla.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Alarm ze ścieżki żądania | Mail przy serii 5xx/odmów, podsumowania okien, `DenialLog` | Timery i alarmy w tle w e2e; testy liczące linie `warn` |
| 2. Potwierdzony alarm jobów | `alert_sent`, `unalerted`, „wszyscy padli” = `failed`, `stale` z crona | Migracja; nowa wartość `/health` czytana przez watchdog |
| 3. Watchdog odporny na siebie | Restarty po `bootId`, mail o stanie, heartbeat, job `watchdog-liveness` | Ręczne `scp` skryptów i nowy klucz env na serwerze |
| 4. Diagnoza | Ramki w `Fatal`, `caused by:`, `req=` i przyczyna HTTP 0, `ErrorHandler` SSR | Zmiana przypiętych napisów w specach |
| 5. „Wylogowany” jako sygnał | Odmowa w `/auth/session`, stan `cookieRejected`, raporty linku i 401 | Wyjątek od reguły „nie loguj odmowy sam” |
| 6. Domenowe odmowy | 7 nowych kodów, `uuidParam()`, błąd pola usuniętej kategorii | Dokładne listy linii odmów w istniejących e2e |
| 7. Dokumentacja i backlog | `backend-patterns.md`, CLAUDE.md, README, `.env.example`, backlog | Rozjazd dokumentów |

**Prerequisites:** lokalna PostgreSQL z obiema bazami, `backend-subtracker/.env` z `MODE=DEV`, Node 24. Po merge'u Ty: klucz `WATCHDOG_HEARTBEAT_FILE` w `shared/.env` i `scp` czterech skryptów.
**Estimated effort:** ok. 2–3 sesje (fazy 1–3 to rdzeń, ok. 1,5 sesji; 4–7 ok. 1 sesja).

## Open Risks & Assumptions

- Trzy deploye w godzinę są wyjaśnione przez `ops-finished`, ale ręczny restart przez `forever` już nie. Trzy takie restarty w godzinę dadzą alarm, co jest akceptowalne.
- Próg 20 odmów `session_*` zakłada, że stare ciasteczka po wygaśnięciu sesji przeglądarka usuwa sama. Wysoki ruch stale wygasłych ciasteczek dałby fałszywe alarmy, a wtedy próg idzie w górę.
- Mail „cannot persist state” w minucie < 5 zakłada cron `*/5`; inny harmonogram może go nigdy nie trafić. Zapisane w README.

## Success Criteria (Summary)

- Wymuszona seria 500 albo nieudanych linków lokalnie daje dokładnie jeden mail do operatora, bez danych osobowych.
- Zgubiony alarm joba, pętla restartów i martwy watchdog dają mail w ciągu godziny.
- Pełna weryfikacja obu aplikacji i shellcheck są zielone, a po deployu `/health.jobs` przez dobę zostaje `ok`.
