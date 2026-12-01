---
artifact: repo-map
generated: 2026-12-01
repo_root: .
history_window: 12 months ago..HEAD @ 1e5c6ef (effective 2026-09-21..2026-12-01, cała historia, ok. 10 tygodni)
evidence_sources: git + gh (jpietrzykowski10x/10xProject, token tylko do odczytu)
graph_coverage: "TypeScript frontend-subtracker: kompilator TS 6.0.3 z node_modules aplikacji, wysoka; TypeScript backend-subtracker: kompilator TS 6.0.3, wysoka; Shell i YAML (deploy, .github): brak grafu, unknown"
evidence: context/map/evidence/
---

# Mapa projektu SubTracker

## TL;DR

SubTracker to aplikacja do śledzenia własnych subskrypcji: lista z edycją, sortowaniem i filtrami, automatyczny cykl
życia (trial, anulowanie) z przypomnieniem mailem, kategorie z ostrzeżeniem o duplikatach oraz budżet z limitami,
progami alertu i prognozą przed zapisem. Wokół niej: logowanie magic linkiem, panel administratora, usunięcie konta
i rozbudowany monitoring operatora (health, joby, watchdog, alarmy mailowe). To dwie niezależne aplikacje
(Angular 22 SSR i NestJS 12) wdrażane na MyDevil, zbudowane w ok. 10 tygodni przez jedną osobę z pomocą agenta.
Najwięcej szumu w kodzie produktu jest w **domenie subskrypcji** (lista, budżet i kategorie zmieniają się razem
i żyją w jednym module Nest) oraz w **alarmach operatora** (watchdog i ograniczanie liczby alarmów poprawiane kilka
razy). Duża część pozornego „gorąca” (35% zmian w dokumentacji, większość commitów `fix`) to mechanika procesu:
każda zmiana niesie plan i krok poprawek po przeglądzie.

```mermaid
graph LR
  subscriptions -->|27| shared
  admin -->|23| shared
  sign-in -->|21| shared
  ops-monitoring -->|20| shared
  shared -->|16| ops-monitoring
  budget-alerts -->|14| shared
  admin -->|14| sign-in
  sign-in -->|11| ops-monitoring
  budget-alerts -->|11| subscriptions
  budget-alerts -->|11| categories-duplicates
  shared -->|10| sign-in
  categories-duplicates -->|10| shared
  lifecycle-reminders -->|10| subscriptions
  subscriptions -->|10| categories-duplicates
  subscriptions -->|9| budget-alerts
  lifecycle-reminders -->|9| shared
  platform -->|9| ops-monitoring
  categories-duplicates -->|8| subscriptions
  ops-monitoring -->|8| mail
  account -->|6| sign-in
  subscriptions -->|6| ops-monitoring
  subscriptions -->|6| lifecycle-reminders
  platform -->|5| shared
  lifecycle-reminders -->|5| ops-monitoring
  sign-in -->|5| mail
```

Diagram z dowodów struktury (`3-structure.md`): zależności runtime między możliwościami, co najmniej 5 krawędzi
plikowych; etykieta = liczba krawędzi.

## Teren

Buzz względem innych możliwości: **z** zmiany (aktywność, trend), **p** presja poprawek, **t** tarcie (drugie
podejścia, wycofania, uwagi przeglądu), **u** uwaga (plany, audyty), **r** zasięg (graf runtime). W = wysoki,
Ś = średni, N = niski; `mech` = sygnał mechaniczny, nie liczy się do ryzyka.

| Możliwość | Co robi | Krytyczność | z | p | t | u | r | Trend | Gdzie żyje |
|---|---|---|---|---|---|---|---|---|---|
| subscriptions | lista, dodawanie, edycja, usuwanie, sortowanie i filtry | wysoka (rdzeń, dane użytkownika) | W | N (mech) | Ś | Ś | W | stały po budowie (W46) | BE `src/subscriptions` (serwis, encja, DTO), FE `app/subscriptions`, `pages/subscriptions` |
| budget-alerts | sumy kosztów, dashboard, limity, progi alertu, prognoza | wysoka (rdzeń) | W | N (mech) | N | Ś | Ś | **rośnie** (12 commitów w 2 dni W49) | BE `budget-alert.ts`, `cost-totals.ts`, `budget-forecast.ts`, `budget.service.ts`; FE `pages/budget`, `pages/dashboard`, `cost-totals.store.ts` |
| ops-monitoring | /health, joby, watchdog, alarmy, logi i odmowy, błędy SSR | wysoka (ukrywa albo pokazuje awarię) | W | **W** | **W** | W (jedna kampania) | Ś | **rośnie** (W48) | BE `jobs`, `health`, `watchdog`, `shared/{alerts,logging}`; `deploy/mydevil/watchdog.sh`; FE `server.ts`, `shared/error-reporter.ts` |
| sign-in | rejestracja, magic link, sesje, CSRF, strażnicy | wysoka (tożsamość, publiczne wejście) | Ś | N (mech) | N | N | W | słabnie | BE `src/auth`, `src/users`; FE `app/auth`, strony logowania |
| platform | CI, deploy, konfiguracja, baza i migracje | wysoka (deploy uruchamia migracje) | W (mech) | Ś (mech) | Ś (mech) | N | W (korzeń kompozycji) | słabnie | `.github`, `deploy`, `src/config`, `src/database`, `app.module.ts` |
| admin | konta, blokady, role, audyt | wysoka (uprawnienia) | N | N | N | N | **W** (128 plików) | jedna kampania | BE `src/admin`, `cli/*admin*`, `account-access.service.ts`; FE `pages/admin`, `app/admin` |
| account | strona konta, usunięcie konta | wysoka (nieodwracalne usunięcie danych) | N | N | N | N | Ś | jedna kampania | `auth/services/account-deletion.service.ts`, `pages/account` |
| categories-duplicates | kategorie, zmiana nazwy i usuwanie, próg duplikatów | średnia | N | N (mech) | N | N | Ś | stały, niski | BE `categories.service.ts`, `duplicate-warning.ts`; dialogi na `/budget` |
| mail | SMTP, audyt maili, alarm o nieudanej wysyłce | średnia (logowanie od niej zależy) | N | W (mech, przeniesione) | N | N | W (zlew modułów) | sezonowa | BE `src/mail` (jeden plik: `mail.service.ts`) |
| lifecycle-reminders | trial→active, anulowania, przypomnienie o trialu | średnia | N | N | N | N | Ś | słabnie | `*lifecycle*`, `*trial-reminder*` w BE `src/subscriptions` |

Pozostałe koszyki: **shared** (wspólne biblioteki BE, motyw i layout FE, pomocnicze testów; 18,6% zmian kodu),
**platform** opisane wyżej, **docs-planning** (plany, archiwum, CLAUDE.md; 34% wszystkich zmian, 95% commitów —
proza, mechaniczne).

Pokrycie: 2588 policzonych zmian plików, 0% nieprzypisanych; shared + platform = 35% zmian kodu (poniżej progu 40%).
Znana luka przypisania: `frontend-subtracker/src/app/admin/` (4 pliki) trafia do shared zamiast do admin.

**Struktura folderów a możliwości:** jeden moduł Nest `backend-subtracker/src/subscriptions/` (i jeden katalog FE
`app/subscriptions/`) obsługuje cztery możliwości: subscriptions, budget-alerts, categories-duplicates
i lifecycle-reminders. Z drugiej strony usunięcie konta i dostęp administratora mieszkają w `src/auth/`, a logi
i alarmy operatora w `src/shared/{logging,alerts}`. Folder nie mówi więc, do jakiej możliwości należy plik.

## Realne powiązania

| Powiązanie | Skąd wiadomo | Mechaniczne? |
|---|---|---|
| subscriptions ↔ budget-alerts | runtime 9/11 krawędzi w obie strony; współzmiana 22 commity, pewność 0,76; BE `subscriptions.service.ts` woła `budget.service`, `cost-totals`, `budget-forecast` | nie |
| subscriptions ↔ categories-duplicates | runtime 10/8; współzmiana 14, pewność 0,78 | nie |
| budget-alerts ↔ categories-duplicates | runtime 11/1 (`categories.service.ts` czyta `budget-settings.entity.ts`); współzmiana 0,56 | nie |
| subscriptions ↔ lifecycle-reminders | runtime 6/10 (wiązanie w module i typy domeny) | częściowo (rejestracja w `subscriptions.module.ts`) |
| wszystkie → `users/entities/user.entity.ts` | runtime, Ca 20 plików z 6 możliwości (każda encja ma do niego FK) | nie |
| wszystkie FE → `shared/error-reporter.ts` | runtime, Ca 21 plików z 8 możliwości | nie |
| BE → `config/env.ts` | runtime, Ca 17 plików z 7 możliwości | nie |
| FE → `subscriptions/subscriptions.service.ts` | runtime, jedyny klient HTTP dla list, sum, prognozy, anulowania i kategorii | nie |
| FE `auth/session-expired.interceptor.ts`, `layout/app-shell`, `pages/account` → `cost-totals.store.ts` | runtime; stan budżetu wstrzyknięty do warstwy logowania i layoutu | nie (naruszenie warstw — inference) |
| 7 możliwości → `mail` (moduł-zlew) | runtime i współzmiana: `mail.service.ts` 15 zmian z 6–7 partnerami | nie |
| `app.module.ts`, `app.routes.ts`, `app.routes.server.ts` ↔ nowe moduły i strony | runtime z konfiguracji jako kod (60 z 362 krawędzi); `render-modes.e2e-spec.ts` pilnuje listy tras | **tak** |
| docs-planning ↔ wszystko | współzmiana 0,67–0,95 (plan i roadmapa w każdej zmianie) | **tak** |
| typy żądań i odpowiedzi: BE DTO ↔ FE `*.types.ts` | brak wspólnego kontraktu ani generowanego klienta; wychwytują je tylko testy e2e | **unknown** |
| konto ↔ wszystkie tabele | `ON DELETE CASCADE` w bazie, poza grafem importów | **unknown** |
| skrypty `deploy/mydevil/*.sh` ↔ API i serwer | proces, HTTP (`/health`), pliki; wgrywane ręcznie, kopia na serwerze poza gitem | **unknown** |

## Strefy ryzyka

### 1. Alarmy operatora: watchdog i ograniczanie alarmów (ops-monitoring)

Dlaczego: to jedyny obszar, w którym poprawki opisują zachowanie w działaniu, a nie wyniki przeglądu, i ten sam
plik był poprawiany w kolejnych zmianach. Gdy alarmy zawiodą, awaria produkcji jest niewidoczna.

- Krytyczność: wysoka — może ukryć awarię; integracja zewnętrzna (mail operatora); Ca 10 możliwości.
- Tarcie (`2-discussion.md`, Friction): `deploy/mydevil/watchdog.sh` w 5 commitach przez 8 dni, w trzech różnych
  zmianach; PR #62 z 27 uwagami automatycznego przeglądu i 7 rundami raportu.
- Presja poprawek (`1-history.md`, Fix pressure): 5 poprawek poza przeglądem — blokada i limit czasu watchdoga,
  alarm startowy w tle, pętla podsumowań porażek maili, limit maili watchdoga.
- Zasięg (`3-structure.md`): kontrakty `shared/error-reporter.ts` (8 możliwości) i `shared/logging/denial.ts`
  (6 możliwości). Liczba planów, audytów i przeglądów to jedna przyczyna (7 zmian w jednym tygodniu) — liczona raz.
- Pliki: `deploy/mydevil/watchdog.sh`, `backend-subtracker/src/watchdog/run-watchdog.ts`,
  `backend-subtracker/src/shared/alerts/request-failure-monitor.ts`, `backend-subtracker/src/jobs/job-run.service.ts`,
  `backend-subtracker/src/mail/services/mail.service.ts`, `frontend-subtracker/src/app/shared/error-reporter.ts`.

### 2. Domena subskrypcji: lista, budżet i kategorie w jednym module (subscriptions + budget-alerts + categories-duplicates)

Dlaczego: trzy możliwości z rdzenia produktu zmieniają się razem i są splecione w obie strony w jednym module Nest;
zmiana w jednej z nich ma największy zasięg w kodzie produktu, a budżet właśnie przyspiesza.

- Krytyczność: wysoka — rdzeń produktu, dane użytkownika tworzone, zmieniane i usuwane.
- Zmiany (`1-history.md`): subscriptions ma najwięcej zmian produktu (274) i najczęściej zmieniany plik
  (`pages/subscriptions/subscriptions.ts`, 18); budget-alerts rośnie (12 commitów w 2 dni W49).
- Zasięg (`3-structure.md`): `subscriptions.module.ts` Ce 17, zasięg przechodni subscriptions 86 plików; pętle
  runtime subscriptions ↔ budget-alerts i ↔ categories-duplicates; FE `subscriptions.service.ts` to jeden klient HTTP
  dla czterech możliwości, a `cost-totals.store.ts` to globalny stan importowany przez logowanie i layout.
- Współzmiana (`1-history.md`): pewność 0,76–0,78 między trzema możliwościami. To ta sama przyczyna co pętle runtime
  (wspólny moduł), więc liczona jako jeden sygnał z zasięgiem.
- Tarcie (`2-discussion.md`): 3 z 6 przeglądów subscriptions z werdyktem NEEDS ATTENTION, 3 rundy poprawek przy
  pierwszej liście.
- Pliki: `backend-subtracker/src/subscriptions/subscriptions.module.ts`,
  `backend-subtracker/src/subscriptions/services/subscriptions.service.ts`,
  `backend-subtracker/src/subscriptions/cost-totals.ts`, `backend-subtracker/src/subscriptions/budget-alert.ts`,
  `backend-subtracker/src/subscriptions/services/categories.service.ts`,
  `frontend-subtracker/src/app/subscriptions/subscriptions.service.ts`,
  `frontend-subtracker/src/app/subscriptions/cost-totals.store.ts`,
  `frontend-subtracker/src/app/pages/budget/budget.ts`.

### Do obserwacji

- **sign-in**: wysoka krytyczność i wysoki zasięg (`user.entity.ts` Ca 20, `auth.service.ts` Ce 17), ale zmiany
  słabną, a poprawki to prawie wyłącznie wyniki przeglądu — jedna niezależna rodzina sygnałów.
- **mail**: wszystkie maile przez jeden plik `mail.service.ts` (15 zmian, 6–7 partnerów), moduł-zlew dla 7 możliwości;
  wysoki udział poprawek jest jednak przeniesiony z innych zmian.

### Wygląda gorąco, ale nie jest

- docs-planning: 34% zmian i 95% commitów — każda zmiana niesie plan, roadmapę i archiwum.
- Udział poprawek: 34–35 z 51 commitów `fix` to obowiązkowy krok poprawek po przeglądzie implementacji.
- mail 45% poprawek: 6 z 9 to commity przekrojowe z innych zmian.
- platform: poprawki deployu i CI metodą prób (linia `PORT=`, shellcheck, wynik rollbacku) i cofnięta archiwizacja.
- Dwa reverty: jeden cofa celowe zepsucie testu, drugi przeniesienie do archiwum; 0 cofnięć kodu produktu.
- Tydzień W46 (106 commitów): równoległa budowa kilku możliwości, nie niestabilność.
- Pętla wszystkich 11 możliwości na poziomie grafu: skutek drobnego podziału możliwości i korzeni kompozycji;
  na poziomie plików jest jeden cykl, celowy (`user.entity.ts` ↔ `user-role.entity.ts`, relacja TypeORM).
- 93% commitów ze współautorem Claude: pomoc agenta przy commitach jednej osoby.

## Kogo zapytać

Zespół to jedna osoba: wszystkie możliwości kodu zmieniał tylko **Jakub Pietrzykowski** (357 commitów; druga
tożsamość ma jeden commit startowy z README). Koncentracja jest tu stanem wyjściowym, nie ryzykiem.

| Strefa | Kogo | Gdzie jest wiedza poza głową autora |
|---|---|---|
| Alarmy operatora | Jakub Pietrzykowski | `context/archive/*operator-liveness-alerts*`, `*independent-alert-channel*`, `*observability-audit-fixes*`, `context/audits/observability/`, `deploy/mydevil/README.md` |
| Domena subskrypcji | Jakub Pietrzykowski | `context/archive/*first-subscription-in-list*`, `*budget-limits-and-alerts*`, `*budget-forecast-before-add*`, `*configurable-budget-alert-thresholds*`, `context/foundation/backend-patterns.md` („Dane domenowe”) |

## Pierwszy dzień

1. `backend-subtracker/src/app.module.ts` — korzeń kompozycji API: które moduły istnieją i jak są spięte.
2. `backend-subtracker/src/subscriptions/subscriptions.module.ts`, potem
   `backend-subtracker/src/subscriptions/services/subscriptions.service.ts` — rdzeń domeny i miejsce, gdzie spotykają
   się lista, budżet, kategorie i cykl życia.
3. `backend-subtracker/src/subscriptions/budget-alert.ts` i `backend-subtracker/src/subscriptions/cost-totals.ts` —
   reguły budżetu jako czyste funkcje (tu zaczyna się każda zmiana alertów).
4. `frontend-subtracker/src/app/subscriptions/subscriptions.service.ts` i
   `frontend-subtracker/src/app/pages/subscriptions/subscriptions.ts` — jedyny klient HTTP domeny i najczęściej
   zmieniana strona.
5. `backend-subtracker/src/auth/services/auth.service.ts` i `backend-subtracker/src/users/entities/user.entity.ts` —
   logowanie i encja, od której zależy cała baza.
6. `backend-subtracker/src/jobs/job-run.service.ts`, `backend-subtracker/src/health/health.controller.ts`
   i `deploy/mydevil/watchdog.sh` — jak operator dowiaduje się o awarii.
7. `backend-subtracker/src/mail/services/mail.service.ts` — jedna ścieżka każdego maila i alarmu.
8. `frontend-subtracker/src/app/app.routes.ts` — mapa stron frontendu i leniwie ładowane trasy.

## Ograniczenia

- **Okno**: cała historia to ok. 10 tygodni budowy od zera. „Rośnie” i „słabnie” odzwierciedlają kolejność roadmapy,
  nie dojrzałość; możliwości z małą liczbą zmian (account, lifecycle-reminders, admin) nie są sprawdzone czasem.
- **Źródła**: git i GitHub (tylko odczyt): 99 PR-ów, 0 zgłoszeń, brak przeglądu przez ludzi (tylko automatyczny).
  Błędy z produkcji są w logach serwera i mailach operatora, poza zasięgiem tej mapy — nieznane, a nie zerowe.
- **Graf**: TypeScript obu aplikacji z kompilatora (wysoka pewność importów, średnia dla podziału typ/runtime, 50
  importów sklasyfikowanych heurystyką). Brak grafu dla skryptów powłoki i YAML. Graf nie widzi: wstrzykiwania
  zależności Nest po tokenie (`MAIL_TRANSPORT`, `OPERATOR_ALERTS`), globalnego `ObservabilityModule`, globalnych
  strażników, filtrów i potoków, 5 harmonogramów cron, kaskad w bazie, szablonów Angulara i SCSS.
- **Pokrycie możliwości**: 0% nieprzypisanych zmian; shared + platform = 35% zmian kodu;
  `frontend-subtracker/src/app/admin/` przypisany do shared zamiast do admin (zawyża shared, zaniża admin o 4 pliki).
- **Agenci**: wszyscy czterej skończyli pełnie; klasyfikacja poprawek „po przeglądzie” to wyrażenie regularne na
  tematach commitów, przypisanie zmian do możliwości po nazwach — pewność średnia.
- **Czego mapa nie mówi**: nic o jakości kodu wewnątrz plików ani o złożoności; nic o tym, czy produkcja widziała
  zalew alarmów (poprawki przyszły z audytu, nie ze zgłoszenia).
- **Pytania warte osobnego zbadania**:
  - Czy typy żądań i odpowiedzi BE i FE są zgodne? Nie ma wspólnego kontraktu, pilnują tego tylko testy e2e.
  - Czy kopie skryptów `deploy/mydevil/*.sh` na serwerze są zgodne z repo (wgrywane ręcznie)? Czy serwerowy `.env`
    zgadza się z `env.ts` i `.env.example`?
  - Czy encje zgadzają się z migracjami poza krokiem `migration:generate` (brak kontroli w CI)?
  - Usunięcie konta polega na `ON DELETE CASCADE` — tylko test integracyjny na Postgresie to potwierdza.
  - Admin ma zasięg 128 plików (przez `subscriptions.module`), a prawie się o nim nie dyskutuje: czy to zamierzone?
  - Czy trzy otwarte follow-upy (`failure-causes-and-audit-trail`, `own-category-rename-and-delete`,
    `client-and-ssr-error-visibility`) zostały zamknięte?
  - Dlaczego tylko 2 z 99 PR-ów mają etykietę `impl-review`? (mogła być zdejmowana po merge'u).
  - Narzędzia warte instalacji: `dependency-cruiser` (reguły warstw w CI, np. `auth/` nie importuje stanu budżetu),
    narzędzie churn × złożoność (np. `code-maat`).
