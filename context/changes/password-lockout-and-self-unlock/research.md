---
date: 2026-12-02T21:00:00+01:00
researcher: Claude (Opus 5.5) z właścicielem
git_commit: 68c7032
branch: change/password-lockout-and-self-unlock
repository: 10xProject (SubTracker)
topic: "S-23: blokada po nieudanych próbach hasła i samoobsługowe odblokowanie (FR-003)"
tags: [research, auth, lockout, account-access, admin, mail, unlock-token, frontend]
status: complete
last_updated: 2026-12-02
last_updated_by: Claude (Opus 5.5)
---

# Research: S-23 — blokada po nieudanych próbach hasła i samoobsługowe odblokowanie

> **Uzupełnienie 2026-12-03 (po S-22, kod `953407b`) jest na końcu i ma pierwszeństwo.** Część główna opisuje kod sprzed S-22 i blokadę całego konta (wariant B), który właściciel odrzucił.

**Date**: 2026-12-02, wieczór (Europe/Warsaw)
**Researcher**: Claude (Opus 5.5) z właścicielem
**Git Commit**: `68c7032` (`origin/main`; S-22 jeszcze niezbudowane)
**Branch**: `change/password-lockout-and-self-unlock`
**Repository**: 10xProject (SubTracker)

## Research Question

Na czym S-23 może zbudować blokadę konta po kilku nieudanych próbach hasła (mechanizm S-09, `is_active = false`)
i odblokowanie linkiem z maila bez administratora, i co musi rozstrzygnąć plan. Ryzyko: blokada wyłącza też magic link
i sesje, a zgadujący może celowo blokować cudze konto, więc link odblokowujący i mail o blokadzie najwyżej raz na
godzinę są częścią slice'u. Wejście: research S-22 `context/archive/2026-12-02-password-sign-in/research.md` — przepływ sesji, odmowy, brak limitów w API, wybór biblioteki hasha.

## Summary

- **Zależność:** S-23 wymaga trasy logowania hasłem z S-22 (dziś `grep password` w `backend-subtracker/src` trafia tylko
  w konfigurację SMTP i bazy). Liczenie prób siedzi na tej trasie, więc plan S-23 powstaje po planie S-22.
- **Blokada jest dziś jednym bitem.** Stan blokady to wyłącznie `user.is_active` (`backend-subtracker/src/users/entities/user.entity.ts:22-23`);
  nie ma kolumny powodu, czasu ani licznika. Żeby odblokowanie linkiem nie zdejmowało blokady administratora
  (roadmapa: „raczej nie”), potrzebny jest nowy stan, np. kolumna pochodzenia blokady. Miejsca czytające tylko `is_active`
  (sesja, trasy logowania, `MailService`, joby) działają bez zmian, czyli konto zablokowane po próbach jest też
  pomijane przez joby — tak samo jak przy blokadzie administratora.
- **`AccountAccessService` da się użyć bez admina:** hook audytu jest opcjonalny (`src/auth/services/account-access.service.ts:149-167,186-208`),
  ale typ i treść maila są zaszyte w `block`/`unblock` (:71-123), więc samoblokada potrzebuje parametru albo metody obok.
- **Token odblokowujący kopiuje magic link** (`src/auth/entities/magic-link-token.entity.ts:14-40`, `issueLink`
  i `verify` w `src/auth/services/auth.service.ts:152-220,303-323`): sha256, jednorazowość atomowym `UPDATE`, token we
  fragmencie adresu, tylko POST, najpierw blokada wiersza `user`. **Musi to być osobna tabela:** `block()` kasuje
  niezużyte `magic_link_token` (`account-access.service.ts:175-177`), więc token w tej tabeli zniknąłby razem z blokadą
  (wniosek z kodu, do potwierdzenia w planie). Sprzątanie: jeden krok więcej w `AuthCleanupService.purge`
  (`src/auth/services/auth-cleanup.service.ts:26-43`) i nowy licznik w `job_run.counters`.
- **Maile:** dzisiejsze teksty nie pasują — `accountBlockedMail` mówi „zablokowane przez administratora” i podaje
  kontakt (`src/auth/mail-templates.ts:46-60`), `accountUnblockedMail` mówi „Administrator odblokował” (:67-75).
  Mail o samoblokadzie musi trafić do `ACCOUNT_ACCESS_MAIL_TYPES` (`src/mail/mail.types.ts:25-29`), bo w chwili wysyłki
  konto jest już nieaktywne (`src/mail/services/mail.service.ts:151`). Bramka „raz na godzinę” liczy dziś tylko
  `ACCOUNT_BLOCKED` (`auth.service.ts:394-405`); nowy typ trzeba w niej uwzględnić.
- **Prywatność odpowiedzi:** 403 `account_blocked` (`src/auth/account-blocked.exception.ts`) zdradza, że adres jest
  zablokowany. Dla blokady administratora uzasadniono to tym, że trzeba znać adres; przy blokadzie wywołanej przez
  zgadującego ten argument nie wystarcza (`context/archive/2026-11-21-admin-account-management/research.md:188`).
  Front musi też odróżnić samoblokadę od blokady administratora (nowy kod albo pole `reason`), inaczej pokaże
  „skontaktuj się z administratorem”.
- **Liczenie prób:** brak liczników; pomocniki w pamięci (`src/shared/rate-limit/*`) z założenia nie przyjmują kluczy
  od klienta, a licznik w pamięci zeruje się przy restarcie i deployu. Trwała opcja: kolumny licznika i początku okna na
  `user`, aktualizowane pod blokadą wiersza; reset przy odczycie (okno minęło), bez joba.

## Detailed Findings

### Blokada administratora a samoblokada

- `AdminUsersService.search` filtruje ``user.isActive = :isActive`` (`src/admin/services/admin-users.service.ts:116-119`); enum filtra `ALL/ACTIVE/BLOCKED` (`src/admin/admin-user.types.ts:15-19`); `toSummary` zwraca `isActive` (`admin-users.service.ts:69-82`), szczegóły dokładają `emailVerifiedAt` (:157-161); `block`/`unblock` admina (:168-178) przez `change()` (:192-231) z rangą i audytem w hooku.
- `AccountAccessService.block` (`account-access.service.ts:71-96`): 409, gdy już nieaktywne; `isActive=false`, `endSessionsAndLinks` (:171-184), mail `accountBlockedMail({contact: SUPPORT_EMAIL})`. `unblock` (:99-123): 409, gdy aktywne; `isActive=true`, mail z linkiem do `/sign-in`. `change()` (:149-167): `pessimistic_write` na wierszu `user`, potem opcjonalny hook, potem zmiana.
- `admin_audit` (`src/admin/entities/admin-audit.entity.ts:14-36`): akcje `VIEW, BLOCK, UNBLOCK, RESET_SESSIONS, SEARCH, DENIED, ACCOUNT_DELETED, ROLE_GRANTED, ROLE_REVOKED` (`src/admin/admin-audit.types.ts:43-58`); akcje dostępu wymagają `actorId: string` (:61-62, :88-111). Zapis samoblokady/samoodblokowania wymagałby nowych członków unii z aktorem `null` albo równym kontu (precedens: `ACCOUNT_DELETED`).
- Kolumna pochodzenia blokady dotknęłaby: `toSummary` i `AdminUserSummary` oraz frontowego `admin/admin.types.ts:25`; ewentualnie filtra statusu; kontroli stanu w `block`/`unblock` (czy admin odblokowuje blokadę po próbach, czy link zdejmuje tylko blokadę po próbach); ustawiania i czyszczenia kolumny w tej samej transakcji.
- Bez zmian (czytają tylko `is_active`): `session.service.ts:48` (`session_inactive`), `auth.service.ts:101,133,182` (403), `mail.service.ts:151`, `subscriptions/active-owner.ts:6` (joby cyklu życia i przypomnień), `subscriptions/services/alert-summary.service.ts:46`.
- Front admina: `frontend-subtracker/src/app/admin/admin-labels.ts:8-10` (`accountStatusLabel` „Aktywne/Zablokowane”), `pages/admin/admin-users/admin-users.html:69-71` i `admin-users.ts:72-75,102,131-133` (filtr), `pages/admin/admin-user/admin-user.html:50-51,68-80` (status i akcje).
- Testy dotykające blokady (z wyszukiwania): e2e `test/admin/admin-users.e2e-spec.ts`, `test/auth/{account-access,denials,token-rules,privacy-validation}.e2e-spec.ts`, e2e jobów z `isActive:false`; unit `account-access.service.spec.ts`, `auth.service.spec.ts`, `session-auth.guard.spec.ts`, `mail.service.spec.ts`; front `admin-users.spec.ts`, `admin-user.spec.ts`, `admin-action-dialog.spec.ts`.

### Token odblokowujący

- Wzór encji: `magic-link-token.entity.ts:14-40` — uuid, `@Index() user_id` z FK `onDelete: 'CASCADE'` i `Relation<User>`, `token_hash varchar(64) unique`, `created_at`, `expires_at` z indeksem pod sprzątanie, `used_at`.
- Wzór przepływu (`auth.service.ts`): `issueLink` (:303-323) — wiersz użytkownika już zablokowany, kasuje wcześniejsze niezużyte tokeny, 32 bajty base64url, `expiresAt` z zegara bazy; `verify` (:152-220) — odczyt po hashu bez blokady (:156-163), blokada użytkownika (:172-175), atomowy `UPDATE … used_at` z `affected !== 1` → `link_race` (:189-203), `refusedLink` (:224-252). Kolejność blokad: :70-72. Token we fragmencie: :337-338.
- Kody odmów: `src/auth/auth-denials.ts:4-17`; prefiks `link_` jest alarmowany (`src/shared/alerts/request-failure-monitor.ts:56`), `unlock_*` nie będzie, dopóki nie trafi na listę — wybór świadomy.
- Sprzątanie: `AuthCleanupService.purge` (`auth-cleanup.service.ts:26-43`) kasuje tokeny starsze niż 7 dni (`CLEANUP_RETENTION`, `src/auth/auth.constants.ts:12`) i sesje; `AuthCleanupScheduler` (`src/auth/auth-cleanup.scheduler.ts:67-93`) przekazuje wynik jako `counters` do `JobRunService.track` (`src/jobs/job-run.types.ts:26-31`). Nowa tabela = nowy krok `inStep`, nowe pole wyniku, aktualizacja `test/auth/auth-cleanup.e2e-spec.ts`; bez nowego `JobName` (`job-run.types.ts:2-8`).

### Maile

- `MailType` (`src/mail/mail.types.ts:1-10`): `MAGIC_LINK, TRIAL_REMINDER, ALERT_SUMMARY, OPERATOR_ALERT, ACCOUNT_BLOCKED, ACCOUNT_UNBLOCKED, SESSIONS_RESET`; kolumna `mail.type` to `varchar(30)` (`src/mail/entities/mail.entity.ts:20-21`), więc nowa wartość do 30 znaków nie wymaga migracji.
- `ACCOUNT_ACCESS_MAIL_TYPES` (`mail.types.ts:25-29`) — typy docierające do zablokowanego konta; sprawdzenie w `mail.service.ts:151`.
- Szablony (`src/auth/mail-templates.ts`): `magicLinkMail` (:13-37) jako wzór maila z linkiem i czasem ważności; `accountBlockedMail` (:46-60) i `accountUnblockedMail` (:67-75) mówią o administratorze; `signInAgainMail` (:87-100) escapuje link w HTML.
- Bramka godzinowa: `blockedMailAttemptedRecently` (`auth.service.ts:394-405`) czyta wiersze `mail` typu `ACCOUNT_BLOCKED`; `requestLink` na zablokowanym koncie wysyła ponownie `accountBlockedMail` (:139-145, :350-381). Przy samoblokadzie ponowna wysyłka powinna nieść nowy link odblokowujący, więc `requestLink` (i trasa hasła) muszą znać pochodzenie blokady.
- Alarm operatora o nieudanych wysyłkach działa per `MailType` (`mail.service.ts`, `alertStateOf(type)`; numery linii przybliżone), więc nowy typ dostaje własne okno bez zmian w kodzie.

### Front: strona odblokowania i komunikat blokady

- Wzór: `pages/verify-link/verify-link.ts` — token z fragmentu (:28-30), stany (:10-17), POST dopiero po kliknięciu, bo skanery poczty otwierają linki (:44-69), `replaceUrl` po sukcesie (:91-93). Czy odblokowanie od razu loguje, to decyzja planu.
- Parser 403: `frontend-subtracker/src/app/auth/account-blocked.ts` (kod `account_blocked` i kontakt); używają go `register`, `sign-in` (`sign-in.ts:15,39-55`, `sign-in.html:21-28`), `verify-link` i przyszły formularz hasła z S-22.
- Nowa trasa (np. `/auth/unlock`, po angielsku zgodnie z `lessons.md`): wpis w `app.routes.ts` jak `auth/verify` (:29-30), `RenderMode.Client` w `app.routes.server.ts` (jak :24-27; bez wpisu `'**'` ją prerenderuje, :56-59), dopisanie do `GUARDED_ROUTES` (`e2e/http/render-modes.e2e-spec.ts:11-22`) i do listy tras `Client` w `CLAUDE.md`.

### Liczenie nieudanych prób

- Brak liczników i znaczników prób w `user` (`user.entity.ts:13-48`).
- `FixedWindowLimiter` i `ThresholdWindow` (`src/shared/rate-limit/`) są w pamięci i według komentarzy tylko dla zamkniętego zbioru kluczy; e-mail i id konta to zbiór otwarty. Jeden proces API (`context/domain/domain-distillation.md:223-224`) wystarcza dla bram w pamięci, ale licznik w pamięci zeruje się przy restarcie i deployu.
- Trwała opcja: `failed_password_attempts` i początek okna (albo `last_failed_at`) na `user`, aktualizowane pod blokadą wiersza; reset przy odczycie. Indeks tylko wtedy, gdy zapytanie po nich filtruje (`lessons.md`). Mail o blokadzie pełni rolę znacznika (wiersz `mail` jako bramka), jak dziś.
- Kod odmowy `password_*` będzie logowany (do 10 linii na kod i trasę na minutę), ale nie alarmowany, dopóki nie trafi na listę w `request-failure-monitor.ts:56-61`; alarm z kodu osiągalnego bez logowania pozwala każdemu wywołać maile do operatora (komentarz :144-146).

## Code References

- `backend-subtracker/src/users/entities/user.entity.ts:22-23` — `is_active`, jedyny stan blokady
- `backend-subtracker/src/auth/services/account-access.service.ts:71-123,149-208` — blokada, odblokowanie, transakcja i hook
- `backend-subtracker/src/admin/admin-audit.types.ts:43-111` — akcje audytu i wymóg aktora
- `backend-subtracker/src/auth/entities/magic-link-token.entity.ts:14-40` — wzór encji tokenu
- `backend-subtracker/src/auth/services/auth.service.ts:152-220,303-323,394-405` — `verify`, `issueLink`, bramka godzinowa
- `backend-subtracker/src/auth/services/auth-cleanup.service.ts:26-43` — sprzątanie tokenów
- `backend-subtracker/src/mail/mail.types.ts:1-29` — typy maili i typy dostępu
- `backend-subtracker/src/auth/mail-templates.ts:13-100` — szablony
- `frontend-subtracker/src/app/pages/verify-link/verify-link.ts:10-93` — wzór strony z tokenem
- `frontend-subtracker/src/app/auth/account-blocked.ts` — parser 403
- `frontend-subtracker/src/app/admin/admin-labels.ts:8-10` — etykieta statusu konta

## Architecture Insights

- Cała aplikacja traktuje „zablokowane” jako jeden bit; S-23 dodaje drugi wymiar (kto zablokował), który dotyka głównie modułu admina, maili i frontu, a nie sesji i jobów.
- Wzorzec „jednorazowy token we fragmencie, POST po kliknięciu, najpierw blokada użytkownika” jest sprawdzony w S-01 i daje się przenieść 1:1; różnica to przetrwanie tokenu przez blokadę.
- Bramka „raz na godzinę” to wiersz `mail`, nie licznik w pamięci — ten sam mechanizm może ograniczać maile o samoblokadzie.

## Historical Context (from prior changes)

- `context/foundation/roadmap.md` (S-23) — wynik, ryzyko, decyzja z 2026-11-21 o `is_active = false`, otwarte pytania.
- `context/archive/2026-11-21-admin-account-management/research.md:186-188`, `plan.md:82`, `plan-brief.md` — blokada przez `is_active`, samoodblokowanie odłożone „do FR-003”, powód blokady świadomie poza zakresem S-09.
- `context/foundation/backend-patterns.md:49-58,91` — `AccountAccessService`, wyjątek 403, typy maili dostępu, bramka godzinowa.
- `context/foundation/prd.md:67,146,149` — FR-002 i Access Control: odblokowanie przez administratora (do aktualizacji).
- `context/domain/glossary.md:60` i `domain-distillation.md` T-25 (:64), T-29 (:68), R-15 (:145), R-18 (:148), Q-05 (:203,223) — definicje i niezmienniki do aktualizacji.
- `context/foundation/test-plan.md:40-48,167` — ryzyko #6 „Nadużycie logowania” jako naturalne miejsce dla blokady; przepis e2e ustawia blokadę przez `isActive:false`.

## Related Research

- `context/archive/2026-12-02-password-sign-in/research.md` — S-22, podstawa tego slice'u.
- `context/archive/2026-11-21-admin-account-management/research.md` — blokada kont S-09.

## Open Questions

Decyzje właściciela przy `/10x-plan` (po planie S-22):

1. **Liczba prób i okno** przed blokadą (roadmapa) oraz czy licznik jest trwały (kolumny na `user`) czy w pamięci.
2. **Czy link odblokowujący zdejmuje blokadę administratora** (roadmapa: raczej nie) — wymaga kolumny pochodzenia blokady; czy administrator może zdjąć blokadę po próbach (dziś „Odblokuj” w panelu działa na każde `is_active = false`).
3. **Prywatność odpowiedzi** — czy trasa hasła na koncie zablokowanym po próbach odpowiada 403 (ujawnia, że adres istnieje i jest zablokowany) czy tak samo jak na złe hasło; jak front odróżnia samoblokadę od blokady administratora (nowy kod czy pole `reason`).
4. **Czy odblokowanie od razu loguje** czy tylko odblokowuje (logowanie potem hasłem albo linkiem).
5. **Mail o blokadzie:** nowy typ (np. `ACCOUNT_LOCKED`, w `ACCOUNT_ACCESS_MAIL_TYPES` i w bramce godzinowej) czy parametr `ACCOUNT_BLOCKED`; co robi `requestLink` na koncie zablokowanym po próbach (nowy link odblokowujący zamiast kontaktu).
6. **Audyt:** czy samoblokada i samoodblokowanie trafiają do `admin_audit` (nowe akcje, aktor `null` albo konto) i czy panel admina pokazuje pochodzenie blokady.
7. **Kod odmowy i alarm:** `password_*`/`unlock_*` logowane bez alarmu czy z alarmem (ryzyko maili do operatora wywoływanych z zewnątrz).
8. **Dokumenty do aktualizacji:** PRD (FR-002, Access Control), `glossary.md`, `domain-distillation.md`, `backend-patterns.md:58`, `test-plan.md` (ryzyko #6 albo nowe), `CLAUDE.md` (akapit S-09 i lista tras `Client`).

## Uzupełnienie 2026-12-03: kod po S-22 i decyzje właściciela

### Decyzje właściciela

- **Wariant A:** blokujemy tylko logowanie hasłem. Link z maila i sesje działają dalej, a zalogowanie linkiem zdejmuje blokadę. `user.is_active` się nie zmienia, więc nie trzeba tabeli tokenów, strony odblokowania ani zmian w panelu admina. Zmienia to decyzję z 2026-11-21.
- **3 nieudane próby** w ciągu **15 minut od pierwszej pomyłki**; potem liczenie zaczyna się od nowa.
- Zerują się tylko błędy sprzed blokady. Sama blokada nie mija z czasem: zdejmuje ją zalogowanie linkiem.
- Zablokowane logowanie pokazuje ten sam tekst co złe hasło, z radą „Możesz zalogować się linkiem z maila”.
- Mail o blokadzie najwyżej raz na godzinę: jak się odblokować, a jeśli to nie właściciel próbował, rada zmiany hasła.
- Blokady nałożonej przez administratora link nie zdejmuje.

### Nowe ryzyka

1. **Blokada nie zatrzyma zgadywania.** `AuthService.signIn` na zablokowanym koncie daje 401 po złym haśle,
   a 403 po dobrym (`auth.service.ts:319-340`). Napastnik może zgadywać dalej i po 403 poznać hasło.
   Po odblokowaniu użyje go. Przy blokadzie po próbach odpowiedź musi być taka sama dla dobrego i złego hasła.
2. **Równoczesne próby omijają limit.** Argon2 działa przed blokadą wiersza. Próbę trzeba zaliczyć
   atomowo przed sprawdzeniem hasła, a nie dopiero po błędzie.
3. **Licznik może zdradzić, czy konto istnieje.** Zapis tylko dla istniejących kont zmienia czas odpowiedzi,
   a inna odpowiedź po N próbach zdradza konto. Dziś nieznany adres i złe hasło są nie do odróżnienia.
4. **Każdy może zablokować cudze konto,** jeśli zna adres. Przy `is_active = false` ofiara traci też
   link i sesje (`block()` kończy je), wypada też z zadań i maili. `request-link` i `register` odpowiadają 403,
   więc widać, że adres jest zablokowany.
5. **Obecne hasło na stronie konta** też trzeba liczyć (`account-password.service.ts`, `set`).
   `block()` wylogowałby wtedy także bieżącą sesję.

### Co się zmieniło względem researchu

- Trasa hasła istnieje: `POST /auth/sign-in`; złe hasło celowo nie zostawia linii `Denials`.
- Bramka maili jest już ogólna: `sendMailOnce` z typem, kontem i odstępem. Nowy typ trzeba dodać do
  `RateLimitedMail` i do nazwy w `logMailSkipped`.
- Doszły typy maili `ACCOUNT_EXISTS` i `PASSWORD_CHANGED`; żaden nie dociera do zablokowanego konta.
- Konto z hasłem ma zawsze potwierdzony adres, więc blokada nie kasuje oczekującego hasła z rejestracji.
- Licznik powinny zerować: udane logowanie hasłem, użycie linku i ustawienie hasła.
- Wzór strony z tokenem to `verify-link` + `auth/sign-in-completion.ts`; formularze hasła używają `accountBlockedContact`.
- Ryzyko w planie testów to teraz #8 (hasła), nie tylko #6.
- Numery linii w `auth.service.ts` i `mail.types.ts` są nieaktualne.

W wariancie A ryzyko 4 dotyczy tylko logowania hasłem: kto zna adres, może je zablokować, ale właściciel wchodzi linkiem.
