---
date: 2026-12-01T22:04:53Z
researcher: Claude (Opus 5.5) z właścicielem projektu
git_commit: 26e6185
branch: change/periodic-alert-summary-email
repository: jpietrzykowski10x/10xProject
topic: "S-21 (FR-015): okresowy e-mail z aktywnymi alertami — wzorzec joba z mailem, źródło stanów alertów, rezygnacja, limity i dostarczalność"
tags: [research, codebase, jobs, mail, budget-alerts, duplicate-warning, s-21]
status: complete
last_updated: 2026-12-01
last_updated_by: Claude (Opus 5.5)
---

# Research: okresowy e-mail z aktywnymi alertami (S-21)

**Date**: 2026-12-01T22:04:53Z
**Researcher**: Claude (Opus 5.5) z właścicielem projektu
**Git Commit**: 26e6185
**Branch**: change/periodic-alert-summary-email
**Repository**: jpietrzykowski10x/10xProject

Skróty: `be/` = `backend-subtracker/src/`, `fe/` = `frontend-subtracker/src/app/`, `bp` = `context/foundation/backend-patterns.md`.

## Research Question

Przed `/10x-plan` dla S-21 (FR-015): jak działa dziś przypomnienie o trialu (wzorzec joba z mailem, znacznik
wysyłki, nadrabianie), skąd brać stany alertów (cost-totals, budget-alert, duplicate-warning), jak zrobić
rezygnację (link w mailu bez logowania vs ustawienie na koncie), jakie są limity maili i blokery dostarczalności
(DKIM/DMARC).

## Summary

- **Wzorzec joba istnieje i jest opisany jako wzór „dla FR-015”**: przypomnienie o trialu (`be/subscriptions/trial-reminder.scheduler.ts`,
  `be/subscriptions/services/trial-reminder.service.ts`) — cron w `Europe/Warsaw`, przebieg startowy w tle, flaga
  przeciw nakładaniu, `JobRunService.track` z licznikami i alarmem do operatora przy `partial`/`failed`, trwały
  znacznik wysyłki z rezerwacją i zwolnieniem, jeden mail zbiorczy na użytkownika.
- **Stany alertów liczy jedna ścieżka**: `SubscriptionsService.totals(userId)` (`be/subscriptions/services/subscriptions.service.ts:173`)
  → czysta funkcja `costTotals` (`be/subscriptions/cost-totals.ts:91`). Daje stan limitu całościowego i, dla każdej
  kategorii z co najmniej jedną wliczaną subskrypcją, `duplicateWarning` i `budgetAlert`. Funkcji zbiorczej dla
  wielu użytkowników nie ma (sprawdzony zakres: `be/subscriptions/**`); per użytkownik to 3 zapytania.
- **„Aktywny alert” nie jest zdefiniowany** — to decyzja do `/10x-plan` (`context/foundation/roadmap.md:78`, Q-04
  w `context/domain/domain-distillation.md`). Kandydaci w kodzie: duplikaty `reached`/`exceeded`, budżet
  `near`/`alarm`/`reached`/`exceeded` (pomarańczowe: `near`, `reached`; czerwone: `alarm`, `exceeded`).
- **Rezygnacja**: brak gotowego mechanizmu. Klocki do linku bez logowania istnieją (losowy token + hash w bazie,
  `@Public()`, `withDenial`); preferencji konta poza budżetem nie ma gdzie dziś trzymać (tabela `user` nie ma kolumn
  preferencji, `budget_settings` wprost ich nie przyjmuje). Transport nie obsługuje nagłówków `List-Unsubscribe`.
- **Częstotliwość a /health**: `/health` uznaje job za `stale` po 26 h bez przebiegu (`be/jobs/job-health.ts:6`),
  więc job musi biec co dobę; mail tygodniowy albo miesięczny oznacza codzienny przebieg, który wysyła tylko
  wtedy, gdy minął okres od poprzedniego maila danego użytkownika (wniosek).
- **Dostarczalność**: bloker z roadmapy — DKIM brak, DMARC FAIL (`roadmap.md:115,160`), konfiguracja po stronie
  właściciela, bez kodu. Limitu wysyłki SMTP MyDevil nie ma w repo.

## Detailed Findings

### 1. Wzorzec joba z mailem (przypomnienie o trialu)

- Cron `TRIAL_REMINDER_CRON = '0 2 * * *'` z `timeZone: APP_TIME_ZONE` (`be/subscriptions/trial-reminder.scheduler.ts:17,48`).
  Przebieg przy starcie idzie w tle — `void this.run('startup')` (`:39`) — żeby SMTP nie opóźniał health-checku deployu;
  pozostałe joby czekają na przebieg startowy (`bp:203`).
- Flaga `running` (`trial-reminder.scheduler.ts:59-80`): drugi przebieg w trakcie daje `recordSkipped`. Blokady między
  procesami nie ma; API działa jako jeden proces (potwierdzone przez właściciela 2026-12-01, Q-05 w destylacji domeny).
- `JobRunService.track(job, trigger, run)` (`be/jobs/job-run.service.ts:95-194`): wiersz `job_run`, liczniki, wynik
  `success`/`partial`/`failed` z raportu (`be/jobs/job-run.types.ts:25-30`), jedna linia podsumowania, przy `partial`
  lub `failed` mail do operatora (`notifyOperator`) i `alert_sent`. Raport joba mapuje funkcja w rodzaju
  `trialReminderReport` (`be/subscriptions/trial-reminder.ts:133-145`).
- Rezerwacja i zwolnienie znacznika (`be/subscriptions/services/trial-reminder.service.ts:56-74,149-164,227-246`):
  wspólna funkcja warunków dla odczytu i rezerwacji, warunkowy `UPDATE … RETURNING`, mail, a przy porażce zwolnienie.
  Wynik `sendToUser` decyduje per użytkownik (`:196-212`): `sent`; `recipient_typo` zostawia rezerwację; `no_account`
  i `blocked` zwalniają i pomijają; `send_failed` i `lookup_failed` zwalniają i liczą porażkę. Świadomie przyjęte
  ryzyko: pad procesu między rezerwacją a wysyłką gubi mail jednego użytkownika (`bp:229`; zaakceptowane ponownie
  przez właściciela 2026-12-01).
- Treść maila to czysta funkcja `{subject, text, html}` z `escapeHtml` dla każdej wartości w HTML
  (`be/subscriptions/trial-reminder.ts:67-124`, `be/mail/escape-html.ts:10`); link z `FRONTEND_URL`
  (`be/subscriptions/services/trial-reminder.service.ts:92`). Kwoty w mailach formatuje `formatPln`
  (`be/shared/money/grosze.ts:18-21`).
- Wzór testów e2e: `test/subscriptions/trial-reminder.e2e-spec.ts` — serwis wołany z „dziś” w parametrze, fałszywy
  transport z `sent[]` i `failMailTo` (`test/support/e2e-app.ts:91-96,158-164`), przypadki: drugi przebieg bez zmian,
  zwolnienie i ponowienie, konto zablokowane po rezerwacji, wyjątek przy wysyłce, utracone zwolnienie.

**Lista miejsc, których dotyka nowy job** (z raportu badacza, kotwice sprawdzone wyrywkowo):
nazwa w `JOB_NAMES` (`be/jobs/job-run.types.ts:2`, `varchar(40)`); scheduler i serwis jako providery modułu z importem
`JobsModule` (wzór `be/subscriptions/subscriptions.module.ts:43-45`); nowa wartość `MailType` (`be/mail/mail.types.ts:1`,
`varchar(30)`); testy z literalną mapą jobów (`be/health/health.controller.spec.ts:83`, `be/jobs/job-health.spec.ts`,
`be/watchdog/run-watchdog.spec.ts:30-34`, `test/jobs/health.e2e-spec.ts`); `idle()` w `test/support/e2e-app.ts:260-262`
przy starcie w tle; dokumentacja „cztery joby” (`deploy/mydevil/README.md:240,528`), sekcja jobów w `bp` i CLAUDE.md.

### 2. Skąd stany alertów

- `SubscriptionsService.totals(userId)` (`be/subscriptions/services/subscriptions.service.ts:173-193`): wiersze
  wliczane (`COUNTED_STATUSES` = trial, active, cancelled_pending, `be/subscriptions/cost-totals.ts:24-28`) z kategorią,
  `BudgetService.budgetSettings(userId)` i czysta funkcja `costTotals` (`cost-totals.ts:91-142`). `SubscriptionsModule`
  eksportuje `SubscriptionsService` i `BudgetService` (`be/subscriptions/subscriptions.module.ts:48`), więc job może
  ich użyć bez żądania HTTP.
- Odpowiedź (`be/subscriptions/subscription.types.ts:82-103`): na koncie `monthly`, `yearly`, `monthlyLimit`, `budgetAlert`
  limitu całościowego; per kategoria nazwa, sumy, `subscriptionCount`, `duplicateThreshold`, `duplicateWarning`,
  `monthlyLimit`, `budgetAlert`. Lista kategorii obejmuje tylko kategorie z co najmniej jedną wliczaną subskrypcją
  (`cost-totals.ts:97-108`).
- Znaczenie stanów: `BudgetAlert` (`be/subscriptions/budget-alert.ts`) — `near` od progu ostrzeżenia, `alarm` ponad progiem
  alarmowym w limicie, `reached` równo limit, `exceeded` ponad limit; `DuplicateWarning` (`be/subscriptions/duplicate-warning.ts`)
  — `reached` liczba = próg (≥ 1), `exceeded` liczba > próg. Kolory we froncie (`fe/subscriptions/budget-alert.ts:13-19`).
- Konto bez wliczanych subskrypcji nie może mieć żadnego alertu: alert budżetu wymaga wydatku > 0, ostrzeżenie
  o duplikatach liczby ≥ 1 (wniosek z `budget-alert.ts` i `duplicate-warning.ts`). Kandydatów można więc wybrać jednym
  zapytaniem po `subscription` z warunkiem `OWNER_IS_ACTIVE` (`be/subscriptions/active-owner.ts:5-6`).
- Polskie teksty do maila istnieją tylko we froncie (`fe/subscriptions/subscription-labels.ts:177-302`: etykiety stanów,
  podsumowania z formami liczby mnogiej). W backendzie nie ma `polishPlural` (grep w `be/`); trzeba by je przenieść
  albo powtórzyć (wniosek).

### 3. Rezygnacja z maila

- Klocki do linku bez logowania (`be/auth`): losowy token `randomBytes(32)` w base64url, w bazie tylko sha256
  (`be/auth/services/auth.service.ts:39,310`, `be/auth/services/session.service.ts:22`), unikalny hash w tabeli z
  `ON DELETE CASCADE`, atomowy `UPDATE` z warunkiem, trasy `@Public()` (`be/auth/guards/session-auth.guard.ts:13-26`),
  odmowy przez `withDenial` (`bp:121`). Tokenu bez terminu ważności ani podpisu HMAC nie ma (sprawdzony zakres: `be/auth`).
- CSRF (`be/config/http-security.ts:21`, `bp:63`): odrzucane są żądania zapisu z przeglądarki z obcej strony; GET
  przechodzi, klient bez nagłówka `Origin` też (wniosek: jednoklikowy POST z klienta poczty przejdzie).
- Miejsce na przełącznik: tabela `user` nie ma kolumn preferencji (`be/users/entities/user.entity.ts:19-34`);
  `budget_settings` przyjmuje tylko ustawienia budżetu — komentarz encji: „Account preferences that are not about
  the budget (e.g. a theme) belong to the users module, not here” (`be/subscriptions/entities/budget-settings.entity.ts:19`).
  Strona `/account` ma dziś adres i „Usuń konto” (`fe/pages/account/account.html:3-17`). Nowa tabela z `user_id`
  dostaje `ON DELETE CASCADE` i wpis w teście usuwania konta (`bp:171`, `test/auth/account-deletion.e2e-spec.ts:117-123`).
- Nagłówki: `smtpSender` przekazuje do `sendMail` tylko `from`, `to`, `subject`, `text`, `html`
  (`be/mail/mail.transport.ts:40-46`); `MailContent` nie ma pola nagłówków (`be/mail/mail.types.ts`). `List-Unsubscribe`
  wymagałby rozszerzenia transportu i fałszywego transportu w e2e.

### 4. Częstotliwość, limity, alarmy

- `/health`: job jest `stale` po 26 h bez zakończonego przebiegu albo bez przebiegu z crona (`be/jobs/job-health.ts:6,15-53`);
  watchdog alarmuje o `stale`. Job rzadszy niż dobowy wywoła alarm, chyba że zmieni się reguła (wniosek).
- Limitu wysyłki SMTP MyDevil nie ma w repo; roadmapa odkłada limity i pool SMTP „przed publicznym startem”
  (`roadmap.md:176`). Przypomnienia wysyłają maile w pętli po kolei, bez dławienia (`trial-reminder.service.ts:114`).
- Alarm o nieudanym mailu do użytkownika ma okno per `MailType` (15 min po przyjętym alarmie;
  `be/mail/services/mail.service.ts:34,37,319-440`); nowy typ dostaje własne okno.
- Najgorszy przypadek przy znaczniku per okres: jeden mail na konto z aktywnym alertem na okres, plus najwyżej jeden
  alarm operatora na przebieg przy `partial`/`failed` (wniosek z wzorca; zasada „bez spamujących powtórzeń”).

### 5. Dostarczalność i zgody

- Bloker S-21 (`roadmap.md:115`): „DKIM i DMARC dla domeny nadawcy na MyDevil (dziś DMARC FAIL) — konfiguracja po
  stronie użytkownika”. Stan z 2026-11-09: „SPF PASS, DKIM brak, DMARC FAIL” (`roadmap.md:160`). `infrastructure.md:103`
  wskazuje zapasowego dostawcę z API HTTP jako plan B.
- PRD mówi tylko o „wysyłce maili transakcyjnych” (`prd.md:142`); osobnej zgody na mail okresowy nie ma, przy
  rejestracji zbierane są dwie zgody (`be/auth/dtos/register.dto.ts:8-12`). Polityka prywatności „w przygotowaniu”
  (`fe/pages/privacy-policy/privacy-policy.html:3`).

## Code References

- `be/subscriptions/trial-reminder.scheduler.ts:17,39,59-80` — cron, start w tle, flaga przeciw nakładaniu
- `be/subscriptions/services/trial-reminder.service.ts:56-74,149-164,196-246` — warunki, rezerwacja, wyniki, zwolnienie
- `be/subscriptions/trial-reminder.ts:67-145` — treść maila i raport joba
- `be/jobs/job-run.service.ts:95-194`, `be/jobs/job-run.types.ts:2,25-30`, `be/jobs/job-health.ts:6` — rejestr przebiegów i /health
- `be/subscriptions/services/subscriptions.service.ts:173-193`, `be/subscriptions/cost-totals.ts:24,91-142` — stany alertów
- `be/subscriptions/budget-alert.ts`, `be/subscriptions/duplicate-warning.ts` — reguły stanów
- `be/mail/mail.transport.ts:40-46`, `be/mail/mail.types.ts:1`, `be/mail/services/mail.service.ts:124-178` — transport, typy, wysyłka
- `be/subscriptions/entities/budget-settings.entity.ts:19`, `be/users/entities/user.entity.ts:19-34` — gdzie (nie) trzymać preferencji
- `fe/subscriptions/subscription-labels.ts:177-302` — polskie teksty stanów

## Architecture Insights

- Joby z efektem poza bazą zawsze mają trwały znacznik i rezerwację przed wysyłką (`bp:223`, `lessons.md`
  „Zadania cykliczne nadrabiają pominięte uruchomienia”); bez niego przebieg startowy i cron tego samego dnia
  wysłałyby mail dwa razy.
- Stan alertu nie jest zapisywany, liczony przy odczycie (`bp:167`; PRD poprawione 2026-12-01). Mail musi więc
  policzyć stany w chwili wysyłki tą samą ścieżką co dashboard, żeby mówiły to samo.
- Moduł funkcji trzyma swoje szablony maili i spec obok (`be/auth/mail-templates.ts`, `be/subscriptions/trial-reminder.ts`).

## Historical Context (from prior changes)

- `context/archive/2026-11-16-trial-end-reminder/plan.md:55,219` — wzorzec joba z efektem zewnętrznym zapisany wprost „dla FR-015”; FR-015 poza zakresem.
- `context/archive/2026-11-17-budget-limits-and-alerts/plan.md:40`, `2026-11-17-category-duplicate-warning/plan.md:47` — FR-015 jawnie wykluczony.
- `context/archive/2026-12-01-configurable-budget-alert-thresholds/plan.md:42` — „Mail z alertami (S-21) — osobna zmiana; użyje tej samej reguły, gdy powstanie” (progi z S-20 obowiązują też w mailu).

## Related Research

- `context/domain/domain-distillation.md` — Q-04 (definicja aktywnego alertu), B-01 (wieloznaczne „aktywne”), T-28 (mail okresowy missing in code).
- Archiwum `2026-11-16-trial-end-reminder` nie ma `research.md` (tylko `plan.md`, `plan-brief.md`, `reviews/`); wzorzec opisuje jego plan.

## Decyzje właściciela (2026-12-01, po researchu)

- **Częstotliwość: raz w miesiącu**, nie częściej (odpowiedź na pytanie 2 niżej). Job i tak biegnie codziennie
  (reguła `stale` 26 h), a mail wychodzi, gdy od poprzedniego maila użytkownika minął miesiąc.
- **Aktywny alert = wszystko, co pokazuje frontend**, także ostrzeżenia, nie tylko alarmy (pytanie 1): limit
  całościowy i limity kategorii w stanach `near`, `alarm`, `reached`, `exceeded` oraz ostrzeżenia o duplikatach
  `reached` i `exceeded`. Mail zbiera w treści wszystkie te alerty.
- **Rezygnacja: przełącznik w ustawieniach konta** (`/account`), np. „Włącz powiadomienia mailowe” (pytanie 3).
  Do ustalenia w planie: wartość domyślna, miejsce przechowywania i czy mail ma też link do ustawień.
- **DKIM i DMARC** sprawdzamy przy okazji S-21 (pytanie 5, część o blokerze); zapisane w `fyi/todo-next.txt`.

## Open Questions

Decyzje właściciela do `/10x-plan` (nie luki w dowodach; 1–3 i bloker z 5 rozstrzygnięte wyżej):
1. Definicja „aktywnego alertu”: które stany (tylko czerwone, wszystkie poza `none`, tylko zmiany od poprzedniego maila) i czy limit całościowy, kategorie i duplikaty razem.
2. Częstotliwość: tygodniowo czy miesięcznie (job i tak dobowy, wysyłka po upływie okresu od poprzedniego maila).
3. Rezygnacja: link w mailu bez logowania, ustawienie na `/account`, czy oba; domyślnie włączony czy wyłączony; gdzie trzymać preferencję.
4. Czy mail ma nagłówek `List-Unsubscribe` (wymaga rozszerzenia transportu).
5. Czy mail jest usługowy (bez zgody) czy wymaga zgody; oraz czy S-21 czeka na DKIM i DMARC (bloker z roadmapy).
