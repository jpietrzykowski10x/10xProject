---
project: SubTracker
version: 3
status: draft
created: 2026-10-16
updated: 2026-12-04
prd_version: 2
main_goal: quality
top_blocker: time
milestone_id: budget-foresight-and-password-sign-in
milestone_seq: 3
milestone_status: open
---

# Roadmap: SubTracker

> Derived from `context/foundation/prd.md` (v2) — następna transza: wymagania nice-to-have z v1, których M-1 i M-2 nie pokryły — + baseline po M-2.
> Edit-in-place; the next milestone continues this file. Archive only when an independent roadmap replaces it.
> Slices below are listed in dependency order. The "At a glance" table is the index. Pozycje M-1 i M-2 są w `## Done` i `## Milestone History`; numeracja M-3 zaczyna się od S-19, żeby ID się nie powtarzały.

## Milestone

**M-3: Budżet z wyprzedzeniem i logowanie hasłem** — Status: open

- **Intent:** Użytkownik widzi skutek nowej subskrypcji dla budżetu, zanim ją zapisze, sam ustawia progi alertów i dostaje okresowe przypomnienie o aktywnych alertach bez logowania; dodatkowo może logować się e-mailem i hasłem obok magic linku, a konto jest chronione przed zgadywaniem hasła.
- **Source materials:** `context/foundation/prd.md` (v2), wymagania nice-to-have z v1 (kolejność realizacji wg notatki v2 nad „Functional Requirements”: po FR-016 kolejno FR-012, FR-017, FR-015, FR-003).
- **Done when:** każde S-NN poniżej ma status `done`.
- **Scope anchors:** FR-012, FR-017, FR-015, FR-003.
- **Sposób dostarczania (nie slice'y):**
  - S-19 (gwiazda przewodnia) przez `/10x-tdd`: prognoza to czysta funkcja na istniejących limitach, test przed kodem.
  - S-20 przez `/goal` + `/10x-goal-implement` w osobnej sesji Claude Code (może iść równolegle z S-19); każdy commit fazy S-20 ma trailer `Run: /goal + /10x-goal-implement`, żeby przebieg bez nadzoru był widoczny w historii gita. Zielony przebieg nie zamyka slice'u: przegląd commitów i ręczna checklista przed merge'em.
  - Pozostałe slice'y przez `/10x-implement` (podagent na fazę). Przed każdym `/10x-archive` lokalny `/10x-impl-review`.
  - Poza roadmapą, przed terminem PRD: `/10x-repo-map` i `/10x-domain-distillation` (dokumenty `context/map/` i `context/domain/`), po S-19 i S-20, a przed S-21.
- **Termin:** `hard_deadline` z PRD to 2026-12-06 (praca po godzinach). Przy ryzyku `time` kolejność stawia budżet przed hasłem; S-21–S-23 najpewniej przejdą za termin, co jest dopuszczone (M-3 jest ograniczony rezultatem, nie datą).
- **Kolejny kamień milowy (plan, nie zobowiązanie):** M-4 — FR-026, FR-027, NFR o kontach nieaktywnych 12 miesięcy i (nice-to-have na koniec) wielowybór w filtrach listy subskrypcji. Szczegóły w `## Parked`.

## Vision recap

Osoby korzystające z wielu subskrypcji i wielu kart tracą kontrolę nad cyklicznymi zobowiązaniami: przegapiają koniec okresów próbnych, płacą za nakładające się usługi i nie wiedzą, ile realnie wydają miesięcznie. SubTracker zbiera te zobowiązania w jednym miejscu, przelicza je do wspólnego mianownika (miesiąc/rok) i sam pilnuje duplikatów, budżetu i końców triali. Po M-1 i M-2 to działa na produkcji i jest pilnowane alarmami; M-3 przesuwa kontrolę budżetu z chwili „po dodaniu” na chwilę decyzji i dodaje drugi sposób logowania.

## North star

**S-19: Użytkownik widzi przed dodaniem subskrypcji, czy i o ile przekroczy budżet** — gwiazda przewodnia (najmniejszy przepływ end-to-end, którego działanie dowodzi, że kamień milowy spełnia swoją obietnicę) stoi pierwsza: to reguła biznesowa PRD (alert o zbliżaniu się do limitu i jego przekroczeniu) użyta w chwili decyzji, na limitach już istniejących od S-08, bez żadnych wymagań wstępnych; przy celu `quality` idzie test-first.

## At a glance

| ID   | Change ID                            | Outcome (user can …)                                                                                   | Prerequisites | PRD refs | Status   |
| ---- | ------------------------------------ | ------------------------------------------------------------------------------------------------------ | ------------- | -------- | -------- |
| S-19 | budget-forecast-before-add           | zobaczyć przed zapisem nowej subskrypcji, czy przekroczy limit całościowy albo kategorii, i o ile      | —             | FR-012   | done |
| S-20 | configurable-budget-alert-thresholds | ustawić własne progi alertu budżetowego zamiast stałych 80% i 100%                                     | —             | FR-017   | done |
| S-21 | periodic-alert-summary-email         | dostawać okresowy e-mail, gdy któryś alert (duplikaty w kategorii, budżet) jest aktywny                | S-20          | FR-015   | done |
| S-22 | password-sign-in                     | założyć konto z hasłem albo ustawić hasło i logować się e-mailem i hasłem obok magic linku            | —             | FR-003   | done |
| S-23 | password-lockout-and-self-unlock     | po 3 nieudanych próbach hasła blokuje się logowanie hasłem, a właściciel odblokowuje je linkiem z maila | S-22          | FR-003   | done |

## Streams

Navigation aid — groups items that share a Prerequisites chain. Canonical ordering still lives in the dependency graph below; this table is the proposed reading order across parallel tracks.

| Stream | Theme              | Chain                      | Note                                                                                                  |
| ------ | ------------------ | -------------------------- | ----------------------------------------------------------------------------------------------------- |
| A      | Budżet i alerty    | `S-19`, `S-20` → `S-21`    | Gwiazda przewodnia; `S-19` (TDD) i `S-20` (`/goal`) mogą iść równolegle, `S-21` korzysta z progów z `S-20`. |
| B      | Logowanie hasłem   | `S-22` → `S-23`            | Niezależny od A, najbardziej wrażliwy na bezpieczeństwo; przy ryzyku `time` po A i po dokumentach C5. |

## Baseline

What's already in place in the codebase as of `2026-11-30` (po M-2; z `tech-stack.md`, `CLAUDE.md` i stanu zweryfikowanego przy zamykaniu M-2, potwierdzone przez użytkownika).
Slices below assume these are present and do NOT re-scaffold them.

- **Frontend:** present — Angular 22 z SSR, Angular Material, app-shell; widoki `/subscriptions` (dodawanie w panelu), `/dashboard`, `/budget`, `/account`, `/admin/users`.
- **Backend / API:** present — NestJS 12, moduły `auth/`, `users/`, `mail/`, `subscriptions/`, `admin/`, `jobs/`, `health/`, `observability/`; joby cykliczne z rejestrem przebiegów.
- **Data:** present — PostgreSQL przez TypeORM, migracje w deployu; limity budżetu i progi duplikatów w `budget_settings` i `category_setting`, progi alertu budżetowego 80/100% stałe w kodzie.
- **Auth:** present — magic link, sesje w ciasteczku, role ADMIN i SUPER_ADMIN, blokada konta (`is_active`); hasła nie ma.
- **Deploy / infra:** present — GitHub Actions, skrypty `deploy/mydevil/`, rollback, watchdog z heartbeatem.
- **Observability:** present — watchdog, rejestr i alarmy jobów, alarm ze ścieżki żądania z limitem dobowym, wspólny format logów, id żądania, przyczyny odmów (M-2 i `observability-audit-fixes`).

## Foundations

Brak w M-3. Każda warstwa jest `present`; przechowywanie haseł wchodzi w pierwszym slice'ie, który go potrzebuje (S-22), a definicja „aktywnego alertu” dla maila okresowego w S-21.

## Slices

### S-19: Prognoza przekroczenia budżetu przed dodaniem

- **Outcome:** użytkownik wypełniający formularz nowej subskrypcji widzi, zanim ją zapisze, czy po jej dodaniu przekroczy miesięczny limit całościowy albo limit jej kategorii, i o ile złotych („jeśli dodasz tę subskrypcję, przekroczysz budżet o X zł”).
- **Change ID:** budget-forecast-before-add
- **PRD refs:** FR-012
- **Prerequisites:** —
- **Parallel with:** S-20, S-21, S-22, S-23
- **Blockers:** —
- **Unknowns:**
  - Czy prognoza dotyczy też edycji istniejącej subskrypcji (zmiana kwoty), czy tylko dodawania jak w FR-012? — Owner: user (przy `/10x-plan`). Block: no.
- **Risk:** Stoi pierwsza jako gwiazda przewodnia i pierwsze użycie `/10x-tdd`: reguła musi liczyć tak samo jak alert z S-08 (te same subskrypcje „aktywne”, kwota miesięczna rocznych, grosze), inaczej prognoza i alert po zapisie powiedzą co innego.
- **Status:** done

### S-20: Własne progi alertów budżetowych

- **Outcome:** użytkownik ustawia własne progi alertu budżetowego (ostrzeżenie i przekroczenie) zamiast stałych 80% i 100%; dashboard i strona budżetu pokazują alerty według jego progów, a bez ustawienia zostają 80% i 100%.
- **Change ID:** configurable-budget-alert-thresholds
- **PRD refs:** FR-017
- **Prerequisites:** —
- **Parallel with:** S-19, S-22, S-23
- **Blockers:** —
- **Unknowns:**
  - Progi wspólne dla wszystkich limitów czy osobne dla limitu całościowego i każdej kategorii? — Owner: user (przy `/10x-plan`). Block: no.
- **Risk:** Rozszerza S-08 i zmienia regułę alertu, której używa też S-19; przebieg `/goal` wymaga planu z rozstrzygniętymi decyzjami, więc niewiadoma wyżej musi zostać zamknięta w planie, nie w trakcie przebiegu.
- **Status:** done

### S-21: Okresowy e-mail z aktywnymi alertami

- **Outcome:** użytkownik, u którego jest aktywny alert (próg duplikatów w kategorii albo próg budżetu), dostaje okresowy e-mail z ich podsumowaniem i linkiem do aplikacji; bez aktywnych alertów mail nie wychodzi, a użytkownik może z niego zrezygnować.
- **Change ID:** periodic-alert-summary-email
- **PRD refs:** FR-015
- **Prerequisites:** S-20
- **Parallel with:** S-19, S-22, S-23
- **Blockers:** DKIM i DMARC dla domeny nadawcy na MyDevil (dziś DMARC FAIL) — konfiguracja po stronie użytkownika; bez niej mail okresowy może trafiać do spamu (Open Roadmap Questions #1).
- **Unknowns:**
  - Częstotliwość (tygodniowo czy miesięcznie) i sposób rezygnacji (ustawienie na koncie czy link w mailu)? — Owner: user (przy `/10x-plan`). Block: no.
- **Risk:** Po S-20, bo „aktywny alert” budżetu liczy się z progów użytkownika; nowy job cykliczny musi nadrabiać pominięte przebiegi i mieć trwały znacznik wysyłki (`lessons.md`), a każde powtarzanie liczyć najgorszy przypadek maili na dobę.
- **Status:** done

### S-22: Logowanie e-mailem i hasłem

- **Outcome:** użytkownik podaje hasło przy rejestracji (działa po użyciu linku aktywacyjnego) albo ustawia lub zmienia je na stronie konta i od tej chwili może logować się e-mailem i hasłem; magic link działa dalej, a konto bez hasła loguje się jak dotąd.
- **Change ID:** password-sign-in
- **PRD refs:** FR-003
- **Prerequisites:** —
- **Parallel with:** S-19, S-20, S-21
- **Blockers:** —
- **Unknowns:**
  - ~~Minimalne wymagania hasła i czy zmiana hasła wylogowuje inne sesje?~~ Rozstrzygnięte 2026-12-02: 12–50 znaków i lista zakazanych haseł; zmiana wylogowuje inne sesje i usuwa niezużyte linki.
- **Risk:** Pierwsze przechowywanie sekretu użytkownika: odpowiedź na zły e-mail i złe hasło musi być taka sama jak dla nieznanego adresu (bez ujawniania kont), a hasło nigdy nie trafia do logu, odmowy ani maila.
- **Status:** done

### S-23: Blokada po nieudanych próbach hasła i samoobsługowe odblokowanie

- **Outcome:** po 3 nieudanych próbach hasła blokuje się logowanie hasłem (link z maila i sesje działają dalej), a właściciel zdejmuje blokadę sam, logując się linkiem z maila, bez administratora.
- **Change ID:** password-lockout-and-self-unlock
- **PRD refs:** FR-003
- **Prerequisites:** S-22
- **Parallel with:** S-19, S-20, S-21
- **Blockers:** —
- **Unknowns:**
  - ~~Liczba prób i okno czasowe przed blokadą oraz czy odblokowanie linkiem obejmuje też blokadę nałożoną przez administratora?~~ Rozstrzygnięte 2026-12-03: 3 próby, 15 minut od pierwszej pomyłki, blokada nie mija sama; blokady administratora link nie zdejmuje.
- **Zakres z przeglądu S-22 (F4):** limit prób obejmuje też zgadywanie obecnego hasła w `PUT /account/password`, nie tylko `POST /auth/sign-in`.
- **Risk:** Decyzja z 2026-12-03 (zastępuje tę z 2026-11-21 o `is_active = false`): blokujemy tylko logowanie hasłem, bo zgadujący może celowo blokować cudze konto. Zablokowane logowanie nie może zdradzać, czy hasło było dobre ani czy konto istnieje, a próby równoczesne nie mogą ominąć limitu.
- **Status:** done

## Backlog Handoff

| Roadmap ID | Change ID                            | Suggested issue title                                          | Ready for `/10x-plan` | Notes |
| ---------- | ------------------------------------ | -------------------------------------------------------------- | --------------------- | ----- |
| S-19       | budget-forecast-before-add           | Prognoza przekroczenia budżetu w formularzu nowej subskrypcji | yes                   | Gwiazda przewodnia; `/10x-plan`, potem `/10x-tdd` |
| S-20       | configurable-budget-alert-thresholds | Własne progi alertów budżetowych                               | yes                   | `/10x-plan`, potem `/goal` + `/10x-goal-implement` (trailer w commitach) |
| S-21       | periodic-alert-summary-email         | Okresowy e-mail z aktywnymi alertami                           | no                    | Po S-20; dostarczalność zależy od DKIM i DMARC |
| S-22       | password-sign-in                     | Logowanie e-mailem i hasłem                                    | yes                   | Po S-19, S-20 i dokumentach C5 (ryzyko `time`) |
| S-23       | password-lockout-and-self-unlock     | Blokada po nieudanych próbach i odblokowanie mailem            | no                    | Po S-22 |
| —          | observability-audit-rest             | Obserwowalność — reszta audytu z 2026-11-25                    | no                    | Punkt 8 raportu [`2026-11-25_sign-in-subscriptions-jobs-account-admin.md`](../audits/observability/2026-11-25_sign-in-subscriptions-jobs-account-admin.md), pominięty w `observability-audit-fixes`: J-N4, J-N6, J-N9, J-N11, L-N4, L-N5, L-N7, L-N8, A-N1, A-N3…A-N6, S-N2…S-N4, P-N7 oraz otwarte z poprzedniego audytu L9, L11, J12, S5, S6, S9, S11, S13, P9, P10. Poza raportem: krótki cache `/health` (30 s) — tylko przy celowym zalewaniu endpointu, decyzja 2026-11-30: zostaje bez zmian |

## Open Roadmap Questions

1. **Czy poczta MyDevil wystarczy dla magic linku, przypomnień i alarmów, czy potrzebny jest zewnętrzny dostawca e-maili?** Na produkcji 2026-11-09 maile dochodzą na Gmaila i Outlooka, SPF PASS, DKIM brak, DMARC FAIL; do naprawy DKIM i DMARC przed publicznym startem (konfiguracja bez kodu). — Owner: user. Block: — (dotyczy S-21: FR-015).
2. **Czy błędy z przeglądarki mają trafiać do API?** (PRD Open Questions #2) — Owner: user. Block: — (S-15 bez tego endpointu).
3. **Czy MyDevil rotuje i ogranicza logi procesów?** Założenie niepotwierdzone w audycie; pętla restartów albo access log mogą zapełnić dysk. — Owner: user. Block: — (dotyczy S-11, S-14).
4. ~~Jak w MVP realizujemy usunięcie danych w 30 dni?~~ Rozstrzygnięte w M-1 (S-10). ~~Czy MVP potrzebuje minimalnego alarmu?~~ Tak — S-11 (M-2).

## Parked

- **Plan M-4 — FR-026: ikony form płatności na liście** — Why parked: nice-to-have v2 na koniec (PRD v2). Ikona inline SVG z etykietą dla czytnika ekranu; w kompaktowej tabeli (container query poniżej 680 px) zastąpiłaby dopisek „· BLIK” pod nazwą.
- **Plan M-4 — FR-027: zaufane urządzenia i mail „to nie ja”** — Why parked: nice-to-have v2 na koniec (PRD v2); blokada mechanizmem z S-09.
- **Plan M-4 — NFR: powiadomienie o koncie nieaktywnym 12 miesięcy** — Why parked: pierwsze takie konta pojawią się najwcześniej rok po starcie (PRD v2).
- **Plan M-4 — wielowybór w filtrach listy subskrypcji (rozszerzenie FR-016, po S-18)** — Why parked: nice-to-have na koniec; S-18 świadomie dał jedną wartość na filtr. Zakres oszacowany 2026-11-25 (ok. pół dnia z testami, bez migracji): API `category`/`status` jako tablice (`IN`, walidacja `each`, jedna wartość dalej działa, więc zgodnie wstecz), front `mat-select multiple` z własnym tekstem pola („Aktywna, Trial” / „3 statusy”), pusty wybór = wszystkie, lista wczytywana po zamknięciu panelu wyboru; ponowna kontrola trzech szerokości (`lessons.md`).
- **Scraping promocji od dostawców** — Why parked: PRD §Non-Goals (ryzyko techniczne i prawne).
- **Współdzielone subskrypcje / split kosztów** — Why parked: PRD §Non-Goals (backlog v2).
- **Rekomendacja przejścia na plan roczny** — Why parked: PRD §Non-Goals (backlog v2).
- **Historia zmian cen w czasie** — Why parked: PRD §Non-Goals (backlog v2).
- **Obsługa wielu walut** — Why parked: PRD §Non-Goals (MVP tylko PLN).
- **Limit wysyłki linków logowania i pool SMTP, rate limiting API** — Why parked: przed publicznym startem; brak FR w PRD v2 (follow-up z S-01 i S-09).
- **Nice-to-have na odległą przyszłość — ochrona API przed zalewem prób logowania hasłem** — Why parked: ryzyko spowolnienia API przy celowym ataku zaakceptowane przez właściciela 2026-12-02 (przegląd planu S-22, F1); wrócić, gdy aplikacja będzie miała realne użycie. Warunek: bez celowego odrzucania poprawnych prób. Opcje: kolejka sprawdzeń bez odrzucania (w razie potrzeby z podziałem na adresy), osobny proces do haseł.
- **Widok audytu administratora w UI** — Why parked: pomysł z S-09 bez FR w PRD v2.

## Milestone History

- **M-1: MVP — kontrola subskrypcji i budżetu** (`mvp-subscription-control`) — closed 2026-11-22. Wszystkie FR konieczne z PRD v1 działają na produkcji: logowanie magic linkiem, lista z edycją i usuwaniem, sumy na dashboardzie, cykl życia i przypomnienie o trialu, duplikaty, limity budżetu, panel administratora i usunięcie konta (13/13 pozycji).
- **M-2: Widoczna produkcja i porządek w kategoriach** (`observable-production-and-categories`) — closed 2026-11-30. Operator dowiaduje się o awarii API, jobów i wysyłki maili z alarmu (watchdog z restartami i heartbeatem, potwierdzony alarm jobów, alarm ze ścieżki żądania z limitem), logi obu procesów mają wspólny format, wersję, id żądania i przyczyny odmów; użytkownik zmienia nazwę i usuwa własne kategorie oraz sortuje i filtruje listę (8/8 pozycji, 9/9 FR; powtórny audyt 2026-11-25 zamknął P1, J1, J2, L1; poprawki audytu w `observability-audit-fixes`).

## Done

- **F-01: (foundation) API łączy się z produkcyjną bazą danych, deploy robi kopię bazy i uruchamia migracje przed przełączeniem wersji, a frontend z innej subdomeny może wywołać API (pierwsze wywołanie potwierdzone na produkcji). Bez tabel domenowych — te dochodzą w slice'ach.** — Archived 2026-10-28 → `context/archive/2026-10-16-production-database-wiring/`. Lesson: —.
- **S-01: użytkownik rejestruje się e-mailem (z oświadczeniem o pełnoletności i akceptacją polityki prywatności) albo przy kolejnym wejściu wpisuje e-mail, dostaje jednorazowy, ograniczony czasowo link, loguje się nim i widzi swoją (na razie pustą) listę subskrypcji; inni użytkownicy nie mają do niej dostępu.** — Archived 2026-11-09 → `context/archive/2026-11-03-magic-link-sign-in/`. Lesson: —.
- **F-02: (foundation) istniejące ekrany S-01 mają docelowy wygląd i układ na desktopie i telefonie (Angular Material z motywem projektu), pod `/` jest strona startowa renderowana na serwerze, a kolejne slice'y korzystają z gotowego motywu, formularzy, przycisków i szkieletu strony.** — Archived 2026-11-11 → `context/archive/2026-11-10-ui-foundation/`. Lesson: —.
- **S-02: użytkownik dodaje subskrypcję (nazwa, kategoria z predefiniowanej listy lub własna, kwota w PLN, cykl miesięczny/roczny, forma płatności z zamkniętej listy, status, data końca triala, data następnego rozliczenia) i natychmiast widzi ją w tabeli wszystkich swoich subskrypcji.** — Archived 2026-11-11 → `context/archive/2026-11-11-first-subscription-in-list/`. Lesson: —.
- **F-03: (foundation) `frontend-subtracker` ma działający test runner (`ng test` / `npm test`), testy jednostkowe uruchamiane w CI (`ci.yml`, job `frontend`) i pierwsze testy czystych helperów: `shared/decimal.ts` (`parseDecimal`), `shared/pl-date-adapter.ts` (`parse`, w tym 31.02 i `d.m.rrrr`), `shared/date-only.ts` (`daysFromToday`, `toDateOnly` bez przesunięcia strefy), `subscriptions/subscription-amounts.ts` (`monthlyAmount`) i walidatory formularza subskrypcji. Kontrola celowego uszkodzenia dla każdego testu.** — Archived 2026-11-13 → `context/archive/2026-11-13-frontend-unit-tests/`. Lesson: —.
- **S-03: użytkownik poprawia dane istniejącej subskrypcji albo trwale usuwa błędnie dodaną — odrębnie od anulowania usługi w cyklu życia.** — Archived 2026-11-15 → `context/archive/2026-11-15-edit-and-delete-subscription/`. Lesson: —.
- **S-04: użytkownik widzi na dashboardzie łączny koszt subskrypcji miesięcznie i rocznie, z podziałem na kategorie, zgodny z ręcznym wyliczeniem.** — Archived 2026-11-15 → `context/archive/2026-11-15-dashboard-cost-totals/`. Lesson: —.
- **S-05: użytkownik anuluje subskrypcję (trafia do cancelled_pending), a system sam przenosi subskrypcje trial → active po dacie końca triala i cancelled_pending → cancelled po dacie następnego rozliczenia.** — Archived 2026-11-16 → `context/archive/2026-11-15-subscription-lifecycle/`. Lesson: —.
- **S-06: użytkownik z subskrypcją w trialu dostaje e-mail 7 dni przed końcem okresu próbnego — dokładnie raz.** — Archived 2026-11-16 → `context/archive/2026-11-16-trial-end-reminder/`. Lesson: —.
- **S-07: użytkownik ustawia próg aktywnych subskrypcji per kategoria (domyślnie 2) i po dodaniu lub edycji subskrypcji widzi na dashboardzie flagę przy kategorii, która go przekracza.** — Archived 2026-11-17 → `context/archive/2026-11-17-category-duplicate-warning/`. Lesson: —.
- **S-08: użytkownik ustawia miesięczny limit całościowy i limity per kategoria, a dashboard pokazuje alert przy 80% i 100% limitu, przeliczany po dodaniu lub edycji subskrypcji.** — Archived 2026-11-18 → `context/archive/2026-11-17-budget-limits-and-alerts/`. Lesson: —.
- **S-10: użytkownik usuwa swoje konto z poziomu aplikacji. Przed usunięciem widzi potwierdzenie z informacją, że dane (subskrypcje, własne kategorie) przepadną bezpowrotnie. Po usunięciu jest wylogowany, a jego sesje, tokeny logowania i dane domenowe znikają.** — Archived 2026-11-21 → `context/archive/2026-11-20-account-deletion/`. Lesson: —.
- **S-09: administrator (rola nadana ręcznie poza aplikacją) blokuje i odblokowuje konto lub resetuje dostęp użytkownika i ma wgląd w jego dane, w tym subskrypcje i kwoty.** — Archived 2026-11-21 → `context/archive/2026-11-21-admin-account-management/`. Lesson: widok listy w trzech szerokościach; przyciski i pola z tokenów motywu.
- **S-11: operator dostaje mail, gdy API przestaje odpowiadać albo pada w pętli restartów (sprawdzenie spoza procesu API), oraz gdy zadanie cykliczne zakończy się błędem albo nie zakończy się w ciągu 26 godzin; każdy przebieg zadania zostawia trwały ślad.** — Archived 2026-11-23 → `context/archive/2026-11-22-operator-liveness-alerts/`. Lesson: —.
- **S-13: każdy błąd serwera w logu API ma metodę, szablon trasy, id użytkownika i id żądania; wybrane odmowy 4xx (weryfikacja linku, sesja, CSRF/Origin, ranga administratora, walidacja) zostawiają linię z kodem przyczyny i nazwami pól, bez wartości i danych osobowych, z limitem.** — Archived 2026-11-23 → `context/archive/2026-11-23-request-context-and-denial-reasons/`. Lesson: —.
- **S-12: alarm do operatora dochodzi także wtedy, gdy nie działa wysyłka maili do użytkowników: na produkcji wymagany jest osobny kanał alarmowy, blokada powtórzeń zaczyna działać dopiero po przyjęciu alarmu, a odrzucenie adresata przez serwer pocztowy jest odróżnione od literówki.** — Archived 2026-11-24 → `context/archive/2026-11-23-independent-alert-channel/`. Lesson: —.
- **S-16: zadania cykliczne i wysyłka maili rozróżniają przyczyny porażki (brak konta, konto zablokowane, błąd bazy, błąd SMTP), a usunięcie konta, odmowy akcji administratora i jego wyszukiwania zostawiają ślad audytowy.** — Archived 2026-11-24 → `context/archive/2026-11-24-failure-causes-and-audit-trail/`. Lesson: —.
- **S-14: logi obu procesów mają jednolity format bez kodów kolorów, ze znacznikiem czasu ISO ze strefą; linia startowa i `/health` podają wdrożoną wersję; każde żądanie zostawia jedną linię access logu (metoda, trasa, status, czas).** — Archived 2026-11-25 → `context/archive/2026-11-24-log-format-version-and-access-log/`. Lesson: —.
- **S-17: użytkownik zmienia nazwę własnej kategorii albo usuwa ją, jeśli nie ma w niej subskrypcji; przy niepustej widzi komunikat, że najpierw musi przenieść albo usunąć jej subskrypcje. Kategorie predefiniowane się nie zmieniają, a próg duplikatów i limit budżetu usuwanej kategorii nie zostają osierocone.** — Archived 2026-11-25 → `context/archive/2026-11-24-own-category-rename-and-delete/`. Lesson: —.
- **S-15: strony i formularze nie zamieniają nieznanego błędu w ogólny komunikat bez zapisu przyczyny, błąd nawigacji przy renderowaniu na serwerze nie wygląda jak 404, a nieaktualny plik aplikacji po wdrożeniu przeładowuje stronę.** — Archived 2026-11-25 → `context/archive/2026-11-25-client-and-ssr-error-visibility/`. Lesson: —.
- **S-18: użytkownik sortuje listę subskrypcji (np. po nazwie, kwocie, dacie rozliczenia) i filtruje ją (np. po kategorii, statusie).** — Archived 2026-11-25 → `context/archive/2026-11-25-subscription-list-sort-filter/`. Lesson: —.
- **S-19: użytkownik wypełniający formularz nowej subskrypcji widzi, zanim ją zapisze, czy po jej dodaniu przekroczy miesięczny limit całościowy albo limit jej kategorii, i o ile złotych („jeśli dodasz tę subskrypcję, przekroczysz budżet o X zł”).** — Archived 2026-12-01 → `context/archive/2026-12-01-budget-forecast-before-add/`. Lesson: —.
- **S-20: użytkownik ustawia własne progi alertu budżetowego (ostrzeżenie i przekroczenie) zamiast stałych 80% i 100%; dashboard i strona budżetu pokazują alerty według jego progów, a bez ustawienia zostają 80% i 100%.** — Archived 2026-12-01 → `context/archive/2026-12-01-configurable-budget-alert-thresholds/`. Lesson: —.
- **S-21: użytkownik, u którego jest aktywny alert (próg duplikatów w kategorii albo próg budżetu), dostaje okresowy e-mail z ich podsumowaniem i linkiem do aplikacji; bez aktywnych alertów mail nie wychodzi, a użytkownik może z niego zrezygnować.** — Archived 2026-12-02 → `context/archive/2026-12-01-periodic-alert-summary-email/`. Lesson: —.
- **S-22: użytkownik podaje hasło przy rejestracji (działa po użyciu linku aktywacyjnego) albo ustawia lub zmienia je na stronie konta i od tej chwili może logować się e-mailem i hasłem; magic link działa dalej, a konto bez hasła loguje się jak dotąd.** — Archived 2026-12-03 → `context/archive/2026-12-02-password-sign-in/`. Lesson: —.
- **S-23: po 3 nieudanych próbach hasła blokuje się logowanie hasłem (link z maila i sesje działają dalej), a właściciel zdejmuje blokadę sam, logując się linkiem z maila, bez administratora.** — Archived 2026-12-04 → `context/archive/2026-12-02-password-lockout-and-self-unlock/`. Lesson: —.
