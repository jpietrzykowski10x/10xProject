<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Poprawki z powtórnego audytu obserwowalności (sekcja 6, punkty 1–7)

- **Plan**: context/changes/observability-audit-fixes/plan.md
- **Scope**: Phases 6–7 of 7, plus the review-fix commits after phase 5 (`git diff fb3a140..6dbeb31`: 37ab982, c6ab17a, c52b1b1, 3d29693, 52088a4, 702aafb, 6dbeb31)
- **Reviewed phases**: 6, 7
- **Date**: 2026-11-30
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 3 warnings, 7 observations

Fazy 6 i 7 są zgodne z planem w każdym punkcie (MATCH). Decyzje F1–F10 z `impl-review.md` zostały zrealizowane. Żadna granica „What We're NOT Doing” nie została przekroczona, a kontrakty faz 1–5 obowiązują, poza świadomymi zmianami rosnącej przerwy, o które prosił użytkownik.

Kryteria automatyczne:
- API: lint (12 starych ostrzeżeń), unit 980, e2e 273 (+2 pominięte), build;
- `ParseUUIDPipe` w kontrolerach: 0;
- front: `test:ci` 845 × 2, build, build:e2e, Playwright 24/24;
- każdy z 7 kodów jest w `backend-patterns.md`;
- deploy produkcyjny 059700b przeszedł.

Ręczne: 6.5, 6.6, 7.3 i 3.7 zrobione. Oczekuje 7.4 (po dobie `/health.jobs` same `ok`).

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | WARNING |
| Scope Discipline | PASS |
| Safety & Quality | WARNING |
| Architecture | PASS |
| Pattern Consistency | PASS |
| Success Criteria | PASS |

## Findings

### F1 — Przerywane awarie albo celowe serie omijają rosnącą przerwę alarmów ze ścieżki żądania

- **Severity**: ⚠️ WARNING
- **Impact**: 🔬 HIGH — architectural stakes; think carefully before deciding
- **Dimension**: Safety & Quality
- **Location**: backend-subtracker/src/shared/alerts/request-failure-monitor.ts:231-248 (reset), :291-293 (summary), :300-326 (budget window)
- **Detail**:
  - Przerwa klucza wraca do 15 min już po 15 min spokoju.
  - Podsumowanie po ciszy (1 do progu−1 zdarzeń) idzie osobnym mailem poza budżetem.
  - Okno budżetu rośnie tylko wtedy, gdy mail zbiorczy coś zgłosił; własne alarmy serii go nie wydłużają.
  - Cztery alarmowane klucze da się wywołać bez logowania: `session_unknown`, `link_unknown`, `csrf_origin` i `csrf_sec_fetch_site`.
  - Cykl co 30 min na klucz (20 żądań, potem 1 żądanie w ciszy, potem 15 min spokoju) daje 2 maile na 30 min. To 96 maili na dobę na klucz i około 384 na dobę przy około 4000 żądaniach.
  - To samo bez napastnika: trasa padająca seriami w nocy.
  - Wynik „~10 maili pierwszej doby” z testu dotyczy tylko awarii ciągłej.
- **Fix**: Twardy limit dobowy maili monitora (np. 24 na dobę; nadwyżka trafia do następnego maila zbiorczego). Do tego wolniejszy reset: przerwa klucza wraca do 15 min dopiero po spokoju co najmniej 2 × jego ciszy (minimum 1 h). Własne alarmy i podsumowania też wydłużają okno. Test 24 h dla wzorca przerywanego.
  - Strength: Ogranicza każdy wzorzec, ciągły i przerywany; liczba maili na dobę ma twardy sufit niezależny od sprytu napastnika.
  - Tradeoff: Przy prawdziwej burzy wielu problemów część dotrze dopiero w mailu zbiorczym.
  - Confidence: HIGH — mechanizm składania do maila zbiorczego już istnieje.
  - Blind spot: Dobór liczby 24 to wyczucie.
- **Decision**: FIXED: REQUEST_ALERT_DAILY_CAP = 24 maile monitora w dowolnych 24 h (ostatnie miejsce na mail zbiorczy), reset przerwy po spokoju ≥ 2 × cisza i ≥ 1 h, każdy mail monitora wydłuża okno; wzorzec celowych serii z przeglądu: 22 maile pierwszej doby, potem 4 (było 384)

### F2 — Alarm o porażce maila ponawia się co minutę, dopóki maile użytkowników padają

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: backend-subtracker/src/mail/services/mail.service.ts:35-38 (OPERATOR_ALERT_RETRY_MS), ~388, ~408
- **Detail**:
  - Nieudany alarm blokuje następny tylko na 60 s.
  - Przy dobowej awarii SMTP użytkowników albo zalewie żądań linku logowania do istniejącego konta każda kolejna porażka co minutę wyzwala nową próbę alarmu. To do 1440 wierszy FAILED i 1440 logowań do skrzynki alarmowej na typ maila na dobę; jeśli to jej logowanie zawodzi, grozi ban IP na MyDevil.
  - Wcześniejsze zapewnienie, że to „nie zapętla się samo”, było niepełne: pętlą jest tu ruch użytkowników. Rosnącą przerwę dostało tylko podsumowanie (c52b1b1).
- **Fix**: Nieudany alarm też używa rosnącej przerwy: `alertFailures` obok `summaryFailures` i `blockedUntil = now + summaryRetryDelay(alertFailures)`; wyzerowanie po przyjętym alarmie lub podsumowaniu. Pierwsza porażka po spokoju nadal alarmuje od razu.
  - Strength: Ten sam przetestowany helper (`doublingBackoff`); pierwszy alarm bez opóźnienia, około 8 prób na dobę zamiast 1440.
  - Tradeoff: Po naprawie skrzynki alarm może dojść do 6 h później (licznik porażek się nie gubi).
  - Confidence: HIGH.
  - Blind spot: Brak.
- **Decision**: FIXED: nieudany alarm o porażce maila z rosnącą przerwą (alertFailures, 15 min → 6 h), pierwszy alarm po spokoju od razu; ok. 8 prób na dobę na typ

### F3 — Podsumowanie przepada, gdy jego timer trafi na alarm w drodze

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: backend-subtracker/src/mail/services/mail.service.ts:335-339 (`sendFailureSummary`)
- **Detail**: `if (state.inFlight || state.skipped === 0) return;` przy `inFlight` niczego nie planuje. Jeśli ten alarm potem się nie uda, licznik czeka na kolejną porażkę maila, wbrew komentarzowi „nothing else would report it”.
- **Fix**: Przy `inFlight` zaplanować podsumowanie ponownie (to samo opóźnienie), zamiast wracać.
- **Decision**: FIXED: przy inFlight podsumowanie planowane ponownie

### F4 — Nowa, niezwiązana awaria może dotrzeć do 6 h później

- **Severity**: 💡 OBSERVATION
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: backend-subtracker/src/shared/alerts/request-failure-monitor.ts:275-335
- **Detail**:
  - Przy długiej awarii okno budżetu rośnie do 6 h. Nowy klucz (np. świeże `csrf_origin` po złym `CORS_ORIGINS`) jest wtedy tylko składany do maila zbiorczego na koniec okna.
  - Klucz z lekkim, stałym szumem (np. 20 `session_unknown` w 6 h) zostaje w 6-godzinnej ciszy na stałe, więc prawdziwa awaria na nim też dojdzie z opóźnieniem do 6 h.
  - Liczby się nie gubią: każda cisza ma timer.
- **Fix**: Klucz, który w tym procesie nie alarmował od 6 h (albo nigdy), dostaje własny mail nawet ponad budżet, w ramach limitu dobowego z F1. „Nadal trwa” liczone na godzinę ciszy, a nie na całą ciszę.
  - Strength: Nowe problemy wychodzą od razu; sufit z F1 pilnuje zalewu.
  - Tradeoff: Trochę więcej logiki w monitorze.
  - Confidence: MED.
  - Blind spot: Interakcja z regułą resetu z F1.
- **Decision**: FIXED: klucz bez własnego alarmu od 6 h dostaje własny mail ponad budżet (najwyżej 3 na okno, w limicie dobowym); „dalej pada” = co najmniej seria na godzinę ciszy

### F5 — Stan rosnącej przerwy i składane serie giną przy restarcie

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: backend-subtracker/src/shared/alerts/request-failure-monitor.ts:181-194
- **Detail**: `onApplicationShutdown` czyści timer maila zbiorczego, więc serie złożone bez własnego maila (`folded`, `later`) giną przy każdym deployu i restarcie. Nowy proces startuje od kroku 0 z pełnym budżetem.
- **Fix**: W `beforeApplicationShutdown` wysłać zaległy mail zbiorczy (`closeBudget()`) przed `alertsSent()`; reset przerwy po restarcie zaakceptować i opisać.
- **Decision**: FIXED: beforeApplicationShutdown wysyła zaległy mail zbiorczy; reset stanu po restarcie opisany

### F6 — Heartbeat na początku przebiegu ukrywa watchdoga, który zawsze się zawiesza

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: backend-subtracker/src/watchdog/run-watchdog.ts:414-425
- **Detail**: Po poprawce F5 z pierwszego przeglądu heartbeat oznacza „przebieg ruszył”, a nie „skończył się”. Jeśli każdy przebieg jest zabijany przez timeout 240 s (np. SMTP zawsze zawiesza), plik jest świeży, a `watchdog-liveness` nie zgłosi, że watchdog nie może wysyłać maili.
- **Fix**: Zaakceptować i opisać (wcześniej wolny SMTP dawał fałszywy alarm o martwym watchdogu; obecny wariant to świadomy wybór). Alternatywa na później: osobny znacznik końca przebiegu.
- **Decision**: ACCEPTED: opisane w deploy/mydevil/README.md (PL i EN, sekcja watchdoga, akapit Heartbeat)

### F7 — Czyszczenie ciasteczka w `/auth/session`: wyścig z logowaniem w innej karcie i brak efektu przez SSR

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: backend-subtracker/src/auth/controllers/auth.controller.ts:74-90
- **Detail**:
  - Żądanie `/auth/session` ze starym ciasteczkiem, które wróci już po ustawieniu nowego w innej karcie, wyczyści nowe, ważne ciasteczko. Rzadkie: dwie karty w tej samej sekundzie.
  - Przy wywołaniu z SSR (`guestGuard`) `Set-Cookie` nie dociera do przeglądarki, więc czyści dopiero wywołanie z przeglądarki.
- **Fix**: Zaakceptować wyścig (skutek: jedno dodatkowe logowanie) i dopisać w komentarzu, że czyszczenie działa tylko przy wywołaniu z przeglądarki.
- **Decision**: ACCEPTED: komentarz w AuthController (czyszczenie tylko przy wywołaniu z przeglądarki, rzadki wyścig przyjęty)

### F8 — Watchdog z niezapisywalnym stanem zgłasza leżące API tylko o 0/6/12/18

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: backend-subtracker/src/watchdog/run-watchdog.ts (persist mail, 3d29693)
- **Detail**:
  - Bez zapisu stanu licznik porażek zaczyna od zera w każdym przebiegu, więc zwykłe alarmy „nie odpowiada” nigdy nie wyjdą. Jedynym sygnałem jest mail o stanie z listą leżących celów, a ten wychodzi najwyżej 4 razy na dobę.
  - Przy jednoczesnym zepsutym stanie i leżącym API to do 6 h opóźnienia. `watchdog-liveness` tego nie zauważy (heartbeat jest świeży).
- **Fix**: Zaakceptować (podwójna awaria; tak postanowiono przy ograniczaniu maili) i dopisać to ograniczenie w README watchdoga.
- **Decision**: ACCEPTED: opisane w deploy/mydevil/README.md (PL i EN, akapit o stanie, którego nie da się zapisać)

### F9 — Plan i raport przeglądu nie opisują zmian po fazie 5

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: context/changes/observability-audit-fixes/plan.md; reviews/impl-review.md (decyzja F7); deploy/mydevil/README.md (blok wdrożenia)
- **Detail**:
  - Commity c52b1b1, 3d29693 i 52088a4 (rosnące przerwy, mail o stanie 4 na dobę) są w opisach commitów, `backend-patterns.md` i CLAUDE.md, ale `plan.md` ani `change.md` ich nie odnotowują.
  - Decyzja F7 w `impl-review.md` wciąż mówi „co minutę”.
  - Blok wdrożenia w README każe zrobić `touch heartbeat` przed merge'em bez ostrzeżenia, że ponad godzina przerwy da jeden fałszywy alarm (tym razem obeszło się bez niego).
- **Fix**: Notatka o odstępstwach w `change.md` (Notes); dopisek przy decyzji F7 („zastąpione przez c52b1b1”); w README „touch tuż przed merge'em”.
- **Decision**: FIXED: odstępstwa w change.md (Notes), decyzja F7 w impl-review.md oznaczona jako zastąpiona, README: touch tuż przed merge

### F10 — Sprzątanie `deleted-category-trial.mjs` po wzorcu nazwy

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: dev-local/deleted-category-trial.mjs:151-160
- **Detail**: Skrypt usuwa każdą własną kategorię `LIKE 'Próba %'` bez subskrypcji. Usunąłby też kategorię, którą programista nazwał tak ręcznie. Dotyczy tylko lokalnej bazy dev; reszta zasad `dev-local` jest zachowana.
- **Fix**: Zapamiętać id utworzonych kategorii i usuwać tylko je.
- **Decision**: FIXED: sprzątanie tylko po id utworzonych kategorii (ANY(uuid[])); próba PASS
