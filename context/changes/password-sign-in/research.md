---
date: 2026-12-02T20:30:00+01:00
researcher: Claude (Opus 5.5) z właścicielem
git_commit: 68c7032
branch: change/password-sign-in
repository: 10xProject (SubTracker)
topic: "S-22: logowanie e-mailem i hasłem obok magic linku (FR-003)"
tags: [research, auth, password, session, denials, frontend, sign-in, account]
status: complete
last_updated: 2026-12-02
last_updated_by: Claude (Opus 5.5)
---

# Research: S-22 — logowanie e-mailem i hasłem obok magic linku

**Date**: 2026-12-02, wieczór (Europe/Warsaw)
**Researcher**: Claude (Opus 5.5) z właścicielem
**Git Commit**: `68c7032` (`origin/main` z merge'em #103)
**Branch**: `change/password-sign-in`
**Repository**: 10xProject (SubTracker)

## Research Question

Jak dziś działa uwierzytelnianie w backendzie i froncie i co trzeba dobudować, żeby zalogowany użytkownik mógł ustawić
albo zmienić hasło na stronie konta i od tej chwili logować się e-mailem i hasłem, przy czym magic link działa dalej,
a konto bez hasła loguje się jak dotąd (FR-003, roadmapa S-22). Ryzyko: pierwsze przechowywanie sekretu użytkownika —
ta sama odpowiedź na zły e-mail, złe hasło i nieznany adres; hasło nigdy w logu, odmowie ani mailu.

## Summary

- **Fundament jest gotowy.** Jedynym miejscem, które dziś tworzy sesję, jest `AuthService.verify` (`backend-subtracker/src/auth/services/auth.service.ts:152-220`): blokada wiersza `user`, sprawdzenie `isActive` z wyjątkiem `AccountBlockedException`, `SessionService.create(userId, userAgent, manager)` (`session.service.ts:74-87`) i ciasteczko w kontrolerze (`auth.controller.ts:54-68`). Logowanie hasłem może skopiować tę sekwencję jako nowa trasa `@Public()` obok `verify`; CSRF obejmuje każdy POST globalnie (`src/config/http-security.ts:21`).
- **Hasło nie ma dziś drogi do logu** na sprawdzonych ścieżkach: access log bierze tylko metodę, szablon trasy, status, czas, id użytkownika i żądania (`src/shared/logging/access-log.ts:12-36`); odmowa walidacji loguje nazwy pól, nie wartości (`src/shared/validation/validation-pipe.ts:26-62`); 4xx bez odmowy nie ma linii; dla `QueryFailedError` linia 5xx podaje tylko kod (`src/shared/filters/safe-logging-exception.filter.ts:47-48`). **Ryzyko szczątkowe:** linia 5xx zawiera `message` innych błędów i do 3 przyczyn (`:50-57`), więc kod haszowania nie może wkładać hasła ani hasha do treści `Error`.
- **Nie ma żadnego ograniczania prób** na trasach logowania (brak `@nestjs/throttler`, brak limitów per IP/konto; `src/shared/rate-limit/*` ma w komentarzach zakaz kluczy od klienta). Do S-23 zgadywanie online jest nieograniczone; ograniczanie API jest w roadmapie zaparkowane, nie odrzucone (`context/foundation/roadmap.md`, Parked).
- **Biblioteka do haseł to decyzja do planu.** `backend-patterns.md:42` mówi „Argon2 zostaje dla haseł (FR-003)”, ale backend nie ma dziś żadnej zależności z kompilacją natywną (jedyny `hasInstallScript` w lockfile to opcjonalny `fsevents`), deploy robi `npm ci --omit=dev` na FreeBSD (`deploy/mydevil/deploy.sh:96`), a `infrastructure.md:105` wymienia moduły natywne jako ryzyko. `argon2` (0.44.0 w `fyi/nestboilerplate`) ma krok budowania natywnego; w repo nie ma dowodu, że zbudował się na MyDevil. Alternatywa bez zależności: `node:crypto` `scrypt` + `timingSafeEqual` (moduł już używany).
- **Front nie ma żadnego kodu hasła.** `/sign-in` (`frontend-subtracker/src/app/pages/sign-in/`) ma jedno pole e-mail i stany `idle|sending|sent|invalid|blocked|unavailable`; po zalogowaniu wzorem jest `verify-link.ts:74-93` (potwierdzenie sesji przez `auth.session()`, przypadek odrzuconego ciasteczka, przejście na `/subscriptions`). `/account` ma dwa panele (Powiadomienia, Usuń konto), więc zmiana hasła pasuje jako trzeci panel z dialogiem wzorem `delete-account-dialog`. Obie trasy są już `RenderMode.Client` i w `GUARDED_ROUTES`.
- **Dokumenty, które S-22 zdezaktualizuje:** PRD Access Control mówi „bez przechowywania haseł” (`prd.md:142`); `backend-patterns.md:42` (argon2), tekst „Link zamiast hasła” na `/sign-in` (`sign-in.html:45-51`); `test-plan.md` §2 nie ma ryzyka dla haseł (ryzyko #6 obejmuje link i sesję).
- **Decyzje właściciela do planu** (sekcja Open Questions): minimalne wymagania hasła, wylogowanie innych sesji przy zmianie, biblioteka hasha, zachowanie zablokowanego konta na trasie hasła, ewentualny minimalny limit prób w S-22, mail „hasło zmienione”.

## Detailed Findings

### Backend: przepływ logowania i sesji

- Trasy `AuthController` (`backend-subtracker/src/auth/controllers/auth.controller.ts`): `POST register` (:36-41) i `POST request-link` (:45-50) — `@Public`, 202; `POST verify` (:54-68) — jedyna trasa tworząca sesję; `GET session` (:72-107) — publiczne 200 `{user|null}`, odrzucone ciasteczko czyści i zapisuje przez `DenialLog.record(..., 200)`; `GET me` (:109-113); `POST logout` (:117-129) — publiczne, idempotentne 204; `POST delete-account` (:133-142).
- `AuthService` (`src/auth/services/auth.service.ts`): kolejność blokad opisana w :70-72 (najpierw wiersz `user`, potem tokeny i sesje); `register` (:92-121) z `createUserIfAbsent` (:256-287) i `lockUser` (`pessimistic_write` po e-mailu, :292-300); `requestLink` (:125-147) — nieznany adres daje ten sam 202, zablokowany idzie przez `sendBlockedMailOnce` i dostaje 403; brama maila o blokadzie `blockedMailInFlight` (:77, :350-381) plus odczyt `mail` z ostatniej godziny (:394-405).
- `verify` (:152-220) w jednej transakcji: odczyt niezużytego tokenu bez blokady → blokada użytkownika (:172-175) → brak użytkownika `link_user_missing`, zablokowany 403 `link_account_blocked` (token zostaje) → atomowy `UPDATE` tokenu (:189-203) → `email_verified_at` tylko gdy NULL (:205-208) → `sessions.create(user.id, userAgent, manager)` (:213-217) → `{ user: toAuthUser(user), sessionToken }`.
- `SessionService` (`src/auth/services/session.service.ts`): `create` (:74-87) — 32 bajty losowe, sha256 (`hashToken` :21-23), TTL 30 dni, opcjonalny `manager`; `check` (:98-114), `rejectionOf` (:41-52), `setCookie` (:129-134), opcje ciasteczka (:63-69: httpOnly, `SameSite=Lax`, `secure` i `domain` tylko w PROD); `toAuthUser` (:26-34) bierze tylko aktywne role.
- `AccountBlockedException` (`src/auth/account-blocked.exception.ts:15-26`): 403 `{ code: 'account_blocked', contact, message }` — jedyny udokumentowany wyjątek od identycznych odpowiedzi (`context/foundation/backend-patterns.md:58`).
- Walidacja adresu: `ValidEmail()` normalizuje przed walidacją (`src/auth/dtos/request-link.dto.ts:91-99`); `normalizeEmail` = `trim().toLowerCase()` (`src/users/normalize-email.ts`).

### Backend: encja `user` i miejsce na hash

- `src/users/entities/user.entity.ts:13-48`: `id`, `email` (varchar 254, unique), `is_active`, `email_verified_at`, `consents_accepted_at`, `privacy_policy_version`, `alert_summary_emails`, `alert_summary_sent_for`, `created_at`, relacja `userRoles`.
- Nullable `password_hash` (i ewentualnie `password_changed_at`) pasuje do tej encji: bez klucza obcego, więc bez indeksu; wyszukiwanie idzie po unikalnym `email`. Usunięcie konta (S-10) to `DELETE user` z kaskadą (`context/archive/2026-11-20-account-deletion/plan.md:5,82`), więc hash znika razem z kontem.
- `select: false` warto rozważyć: `SessionService.check` ładuje użytkownika przy każdym żądaniu, `AccountAccessService` i `lockUser` używają `findOne` bez `select`. Dziś nic nie serializuje encji (odpowiedzi to DTO: `toAuthUser`, admin `toSummary` w `src/admin/services/admin-users.service.ts:69-82`), więc to obrona w głąb, nie łatka na wyciek.
- Migracje według `lessons.md`: `migration:generate` względem `subtracker-db`, przegląd, `migration:run`, commit z kodem; najnowsze to `src/database/migrations/1796197430024-AlertSummaryEmails.ts`, `1796152686193-BudgetAlertThresholds.ts`.

### Backend: odmowy, logi i ochrona hasła

- `withDenial` (`src/shared/logging/denial.ts:21-32`) dopina ukrytą właściwość; `formatDenial` (:58-77) przepuszcza w kodzie tylko `[a-z_]`, w id i nazwach pól `[0-9a-z_.:/-]`. `DenialLog.record` (`src/shared/logging/denial-log.ts:37-50`): limit 10 linii na kod i trasę na minutę, `warn` w kontekście `Denials`.
- Kody w `src/auth/auth-denials.ts`: `LinkDenial` (:169-182), `SessionRejection` (:187-192), `SIGNIN_ACCOUNT_BLOCKED_DENIAL` (:196), `DELETE_EMAIL_MISMATCH_DENIAL` (:200). Nowy kod = stała w tym pliku, `throw withDenial(new UnauthorizedException(), { code, ids })`, test e2e ze `spyOnDenials` (`test/support/denial-lines.ts`; `backend-patterns.md:121-127,143`).
- Alarm operatora (`src/shared/alerts/request-failure-monitor.ts`): prefiksy `link_`, `csrf_` (:56) i kod `session_unknown` (:61), 20 w 10 min. Kod `password_*`/`signin_*` nie alarmuje, dopóki nie trafi na listę; `backend-patterns.md:142` każe logować odmowę tylko wtedy, gdy jej skok mówi o usterce systemu — dla złego hasła to decyzja do planu (pomyłka użytkownika kontra sygnał zgadywania).
- Ścieżki logów sprawdzone pod kątem hasła w treści żądania: access log (`access-log.ts:12-36`, `request-context.ts:36-53`) — bez URL, query, treści i nagłówków; linia 5xx (`safe-logging-exception.filter.ts:179-193`) — `message` błędów innych niż `QueryFailedError` (:50-57), dla `QueryFailedError` tylko kod (:47-48); 4xx bez odmowy — bez linii (:147-175), błąd body-parsera (413, zły JSON) — bez linii (`test/auth/unexpected-errors.e2e-spec.ts:56-68`); odmowa walidacji — tylko nazwy pól (`validation-pipe.ts:26-62`). Komunikat walidacji z `$value` odesłałby hasło w odpowiedzi (nie w logu) — do unikania. `AppLogger` i `mail-templates.ts` nie zostały przeczytane w całości.

### Backend: ograniczanie prób (S-22 i podstawa S-23)

- Brak `@nestjs/throttler` w `backend-subtracker/package.json`; wyszukiwanie `throttl`, `rate.?limit`, `trust proxy`, `x-forwarded`, `req.ip` w `src/` znalazło tylko pomocniki logów i alarmów. `trust proxy` nie jest ustawione, więc za proxy MyDevil `req.ip` to najpewniej adres proxy (wniosek, niesprawdzony).
- `src/shared/rate-limit/`: `FixedWindowLimiter` i `ThresholdWindow` nie usuwają kluczy i według komentarzy nie mogą dostawać wartości od klienta; `doublingBackoff`. Stan w pamięci procesu — przy jednym procesie API wystarczający (ten sam argument co `blockedMailInFlight`, `context/domain/domain-distillation.md:223-224`).
- Dla S-23: `AccountAccessService.block` (`src/auth/services/account-access.service.ts:71-96`) kończy sesje i linki i mailuje `ACCOUNT_BLOCKED`; brama „najwyżej raz na godzinę” (`auth.service.ts:350-405`); trwały licznik prób wymagałby nowej kolumny lub tabeli.

### Backend: biblioteka do haseł

- W `backend-subtracker/package.json` nie ma `argon2`, `bcrypt` ani `@node-rs/*`. W lockfile jedyny `hasInstallScript` to opcjonalny deweloperski `fsevents`.
- `fyi/nestboilerplate/package.json:49` miał `argon2 ^0.44.0` (użycia w `fyi/nestboilerplate/src/auth/services/auth.service.ts:11,91,179,289`); jego lockfile oznacza go `hasInstallScript: true` z `node-gyp-build` i `node-addon-api` (`fyi/nestboilerplate/package-lock.json:4427-4441`). W `fyi/` i `deploy/mydevil/` nie ma notatki, że zbudował się na FreeBSD, ani o narzędziach kompilacji na serwerze.
- `deploy/mydevil/deploy.sh:96` uruchamia `npm ci --omit=dev` przed zatrzymaniem API (:114-119), więc nieudana instalacja przerywa deploy bez przestoju; CI instaluje tylko na Linuksie (`.github/workflows/ci.yml:251`), więc nie złapie błędu budowania na FreeBSD.
- Alternatywa: `node:crypto` `scrypt` z losową solą i `timingSafeEqual`, bez nowej zależności; wymaga zmiany zdania w `backend-patterns.md:42`.
- Równa odpowiedź także w czasie: dla nieznanego adresu i konta bez hasła trzeba wykonać porównanie z hashem zastępczym, inaczej czas odpowiedzi zdradzi konto. Dla tras linku różnica czasu jest świadomie przyjęta na MVP (`auth.service.ts:325-327`, `context/archive/2026-11-03-magic-link-sign-in/plan-brief.md:78`).

### Backend: strona konta i „wyloguj inne sesje”

- `GET/PUT /account/settings`: `src/users/controllers/account-settings.controller.ts:10-28`, `src/users/services/account-settings.service.ts` (id zawsze z sesji, :35-66); `UsersModule` nie importuje `AuthModule`.
- Uwierzytelnione akcje konta w `auth/`: `delete-account` z wzorem `src/auth/services/account-deletion.service.ts:27-41` (transakcja, blokada wiersza, `withDenial` przy niezgodności).
- `AccountAccessService.endSessionsAndLinks` (`account-access.service.ts:171-184`) jest prywatne: usuwa niezużyte linki i unieważnia wszystkie sesje; `resetSessions` (:126-147) owija to w transakcję z blokadą (`change`, :149-167) i mailuje `SESSIONS_RESET`. Wylogowanie innych sesji przy zmianie hasła z zachowaniem bieżącej wymaga wariantu z wyjątkiem bieżącej sesji (albo nowej sesji po unieważnieniu wszystkich). `AuthModule` eksportuje `AccountAccessService` (`src/auth/auth.module.ts:37`).

### Frontend

- `/sign-in` — `frontend-subtracker/src/app/pages/sign-in/sign-in.ts`: stany (:15), jedno pole `email` z `emailValidators` (:36-38; `auth/email-validators.ts:5-9`), `submit()` (:43-66) z mapowaniem 403 `account_blocked` (`auth/account-blocked.ts:9-22`), 400 i zgłoszeniem nieznanego błędu `reporter.report('SignIn', …)`. Szablon `sign-in.html`: `app-public-layout`, formularz `.st-form` (:7-14), komunikaty (:16-37), `mat-flat-button` „Wyślij link” (:39), sekcja „Link zamiast hasła” (:45-51) — do przeredagowania.
- Po zalogowaniu: `pages/verify-link/verify-link.ts:74-93` — `auth.session()` uzupełnia `currentUser` i wykrywa odrzucone ciasteczko (`cookieRejected`), potem `router.navigate(['/subscriptions'], { replaceUrl: true })`.
- Dwa sposoby logowania na jednej stronie — istniejące wzorce: `MatButtonToggleGroup` (`subscriptions/subscription-form/subscription-form.ts:26,111`, `.html:91-99`); `MatTabs` nieużywane; kolumna treści układu publicznego ma `max-width: 420px` (`layout/public-layout/public-layout.scss:50-52`).
- `AuthService` frontu (`auth/auth.service.ts`): sygnał `currentUser` (:22-25), metody `register`, `requestLink`, `verify`, `session(cookie?)`, `logout`, `deleteAccount` (:27-60); tylko `session()` odświeża użytkownika.
- `session-expired.interceptor.ts:15-31`: 401 spoza `/auth/` przekierowuje na `/sign-in`; 401 z `/auth/` obsługuje strona. Trasa zmiany hasła pod `/auth/` musi obsłużyć 401 sama (jak `delete-account-dialog.ts:122-129`), pod `/account/` dostanie przekierowanie automatycznie.
- `/account` — `pages/account/account.ts` i `.html`: panele `account__section` „Powiadomienia” (:8-45) i „Usuń konto” (:47-56); style `account.scss` (:23-32, telefon :70-83). Wzorce dialogów: `delete-account-dialog` (`role: 'alertdialog'`, szerokość 480px, wysyłka w dialogu, 401/400/nieznany błąd) i `rename-category-dialog` (`setErrors` z odpowiedzi serwera na polu).
- Brak pola hasła, przełącznika widoczności, walidatora hasła i zgodności; ikony tylko inline SVG, `MatIconButton` już używany (`pages/budget/budget.ts:29`).
- Tryby renderowania: `sign-in`, `auth/verify`, `account` są `RenderMode.Client` (`app.routes.server.ts:20-27,40-43`); `GUARDED_ROUTES` już zawiera `/account`, `/sign-in`, `/register`, `/auth/verify` (`e2e/http/render-modes.e2e-spec.ts:11-22`). Bez nowej trasy frontu nic tu się nie zmienia.

### Testy, na których plan może się wzorować

- Backend e2e (`backend-subtracker/test/auth/`): `privacy-validation.e2e-spec.ts` — identyczne odpowiedzi dla znanego i nieznanego adresu przez `neutralShape` (:23, :33-56) i wyjątek blokady (:61) — wzór dla „zły e-mail, złe hasło, nieznany adres”; `token-rules.e2e-spec.ts` — atak login CSRF (:87-102); `denials.e2e-spec.ts` — kody ze `spyOnDenials`; `unexpected-errors.e2e-spec.ts` — 500 bez adresu w logu (:26-54) — wzór dla „hasło nigdy w linii błędu”; `account-access.e2e-spec.ts`, `account-deletion.e2e-spec.ts`; pomocniki `auth-e2e.ts` (`postRegister`, `postVerify`, `signIn`, `mailsTo`, `findUser`). Nowa trasa trafia do `EXPECTED_ROUTES` w `test/routes.e2e-spec.ts`.
- Front: `pages/sign-in/sign-in.spec.ts` (blokada :42-115, harnessy Material), `verify-link.spec.ts`, `account.spec.ts`, `delete-account-dialog.spec.ts`. Przeglądarkowe e2e nie logują się przez UI: `e2e/support/accounts.ts` wstawia użytkownika i sesję wprost do bazy (:128-161); ścieżka hasła w e2e wymaga sposobu nadania hasła kontu testowemu.

## Code References

- `backend-subtracker/src/auth/services/auth.service.ts:152-220` — `verify`, wzór sekwencji logowania
- `backend-subtracker/src/auth/services/session.service.ts:74-87` — tworzenie sesji w transakcji
- `backend-subtracker/src/auth/controllers/auth.controller.ts:54-68` — ustawienie ciasteczka po logowaniu
- `backend-subtracker/src/auth/account-blocked.exception.ts:15-26` — 403 `account_blocked`
- `backend-subtracker/src/auth/auth-denials.ts:169-200` — kody odmów auth
- `backend-subtracker/src/shared/filters/safe-logging-exception.filter.ts:47-57,147-193` — co trafia do linii 5xx
- `backend-subtracker/src/shared/validation/validation-pipe.ts:26-62` — odmowa walidacji z nazwami pól
- `backend-subtracker/src/auth/services/account-access.service.ts:126-184` — unieważnianie sesji i linków
- `backend-subtracker/src/users/entities/user.entity.ts:13-48` — encja `user`
- `deploy/mydevil/deploy.sh:96` — `npm ci --omit=dev` na serwerze
- `frontend-subtracker/src/app/pages/sign-in/sign-in.ts:15,43-66` — stany i wysyłka formularza logowania
- `frontend-subtracker/src/app/pages/verify-link/verify-link.ts:74-93` — potwierdzenie sesji i przejście po logowaniu
- `frontend-subtracker/src/app/auth/session-expired.interceptor.ts:15-31` — 401 poza `/auth/`
- `frontend-subtracker/src/app/pages/account/account.html:8-56` — panele strony konta

## Architecture Insights

- Jedna droga do sesji (`SessionService.create` w transakcji z blokadą wiersza `user`) — logowanie hasłem powinno być drugim wejściem do tej samej drogi, nie osobnym mechanizmem.
- Kolejność blokad „najpierw użytkownik, potem tokeny/sesje” (`auth.service.ts:70-72`) obowiązuje także nową trasę.
- Prywatność odpowiedzi: identyczne odpowiedzi dla znanego i nieznanego adresu z jednym wyjątkiem (`account_blocked`); hasło dodaje wymiar czasu (porównanie z hashem zastępczym).
- Logi są bezpieczne z konstrukcji (szablony tras, nazwy pól, kody), a nie przez filtrowanie treści — zasada dla nowego kodu: żadnych wartości od użytkownika w treści `Error`.

## Historical Context (from prior changes)

- `context/foundation/prd.md:66,69-70,142,149` — FR-003 to nice-to-have obok magic linku; Access Control „bez przechowywania haseł” (do aktualizacji); odblokowanie przez administratora.
- `context/foundation/roadmap.md` (S-22, S-23, Parked) — wynik S-22, ryzyko, otwarte pytania; decyzja z 2026-11-21: blokada S-23 przez `is_active = false`; „limit wysyłki linków … rate limiting API” zaparkowany przed publicznym startem.
- `context/foundation/backend-patterns.md:42,58,110,121-143` — argon2 dla haseł, wyjątek `account_blocked`, brakujący `await argon2.verify` w boilerplate jako przestroga, reguły odmów i logów.
- `context/archive/2026-11-03-magic-link-sign-in/plan.md:39-40,215-222` i `plan-brief.md:28,74-79` — te same odpowiedzi dla `verify`, odroczony limit linków, przyjęty na MVP kanał czasowy, polityka prywatności jako placeholder.
- `context/archive/2026-11-21-admin-account-management/research.md:186-188` i `plan.md:82` — blokada przez `is_active`, samodzielne odblokowanie odłożone „do FR-003”.
- `context/archive/2026-11-20-account-deletion/plan.md:5,82` — usunięcie konta kaskadą.
- `context/foundation/infrastructure.md:105` — moduły natywne na FreeBSD jako ryzyko.
- `context/foundation/test-plan.md` §2 (ryzyko #6 „Nadużycie logowania”, nowe ryzyko dostaje kolejny numer), §7 (limit wysyłki celowo nietestowany).
- `context/domain/glossary.md:60` — „konto zablokowane” = wyłączone przez administratora (S-23 rozszerzy).

## Related Research

- `context/archive/2026-11-21-admin-account-management/research.md` — blokada kont (podstawa S-23).
- `context/archive/2026-11-03-magic-link-sign-in/` — plan i brief S-01.

## Open Questions

Decyzje właściciela przy `/10x-plan`:

1. **Minimalne wymagania hasła** (roadmapa: Unknowns S-22) — długość minimalna i maksymalna (górny limit chroni przed kosztownym haszowaniem bardzo długich wejść), czy coś poza długością.
2. **Czy zmiana hasła wylogowuje inne sesje** (roadmapa) — wymaga wariantu `endSessionsAndLinks` z wyjątkiem bieżącej sesji; czy przy okazji kasuje niezużyte linki; czy mail o zmianie hasła (bez hasła w treści) do właściciela.
3. **Biblioteka hasha** — `argon2` (zgodnie z `backend-patterns.md:42`, ale moduł natywny niesprawdzony na FreeBSD; wymagałby próby `npm ci` na serwerze przed planem) kontra `node:crypto` `scrypt` (bez zależności, wymaga zmiany `backend-patterns.md`).
4. **Zablokowane konto na trasie hasła** — 403 `account_blocked` dla każdego hasła (jak dziś na trasach linku) czy dopiero po poprawnym haśle; wpływ na prywatność odpowiedzi i na S-23.
5. **Minimalne ograniczenie prób w S-22** — zostawić zgadywanie nieograniczone do S-23, czy dodać prosty limit w pamięci (wymaga rozstrzygnięcia `req.ip` za proxy MyDevil i klucza nie od klienta).
6. **Kod odmowy złego hasła** — logować i czy alarmować (sygnał zgadywania) wbrew zasadzie „nie logujemy pomyłek użytkownika”.
7. **Ustawienie hasła a `email_verified_at`** — logowanie hasłem nie potwierdza skrzynki; ustawić hasło może tylko konto z sesją, a sesja powstaje dziś tylko z `verify`, więc konto z hasłem ma zawsze potwierdzony adres — do potwierdzenia w planie.
8. **Ponowne uwierzytelnienie przy zmianie hasła** — czy zmiana wymaga obecnego hasła (gdy jest ustawione).
9. **Dokumenty do aktualizacji** — PRD Access Control, `backend-patterns.md:42`, `test-plan.md` (nowe ryzyko #8 przez `/10x-test-plan --refresh`), tekst „Link zamiast hasła”, polityka prywatności przed publicznym startem.
