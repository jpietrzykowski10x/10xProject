# S-22: logowanie i rejestracja z hasłem — plan implementacji

## Overview

Użytkownik może założyć konto z hasłem albo z samym linkiem. Konto z hasłem loguje się i hasłem, i magic linkiem. Hasło ustawia się lub zmienia na stronie konta.

## Current State Analysis

Sesję tworzy dziś tylko `AuthService.verify`. Nie ma żadnego kodu haseł. Rejestracja zakłada konto od razu, ale adres (`email_verified_at`) potwierdza dopiero link. Szczegóły i odwołania do kodu: `research.md`.

## Desired End State

- Rejestracja: link albo e-mail, hasło i powtórzone hasło; hasło rusza po użyciu linku aktywacyjnego.
- Logowanie: link albo hasło. Błędne dane zawsze dają tę samą odpowiedź.
- Strona konta: ustawienie i zmiana hasła, bez usuwania.
- Hasło nie pojawia się w logach, mailach ani odpowiedziach.

Dowód: testy automatyczne każdej fazy i listy ręczne poniżej.

### Key Discoveries:

- `backend-subtracker/src/auth/services/auth.service.ts:152-220`: `verify`, wzór blokad i tworzenia sesji.
- `auth.service.ts:303-324`: `issueLink` kasuje wcześniejsze linki, więc oczekujące hasło może leżeć w tokenie.
- `auth.service.ts:350-405`: gotowa brama „najwyżej jeden mail na godzinę”.
- `src/cli/role-script.ts` i `src/users/services/roles-seeder.ts`: wzór komendy i danych startowych.
- `mail.type` to `varchar(30)`, więc nowe rodzaje maila nie zmieniają schematu.
- `deploy/mydevil/deploy.sh:96`: `npm ci` działa przed zatrzymaniem API; nieudana instalacja argon2 nie powoduje przestoju.

## What We're NOT Doing

- Limitu prób i blokady po złych hasłach: to S-23.
- Logu i alarmu o złym haśle (decyzja właściciela).
- Liczenia prób rejestracji zajętego adresu (decyzja właściciela).
- Usuwania hasła: celowo, link i tak zawsze działa.
- Ponownego wpisywania hasła przy aktywacji: wystarcza sam link (decyzja właściciela).
- Ustawiania hasła istniejącego konta przez rejestrację.
- Osobnej strony „nie pamiętam hasła”: zastępuje ją logowanie linkiem.
- Sprawdzania fragmentów hasła i zewnętrznych baz wycieków.
- Zmiany rejestracji samym linkiem dla istniejącego konta: nadal wysyła link do logowania.

## Implementation Approach

Najpierw baza i haszowanie, potem trzy części API, na końcu ekrany. Logowanie hasłem jest drugim wejściem do istniejącej drogi sesji. Argon2 działa zawsze poza transakcją, żeby nie trzymać blokady wiersza.

**Sposób realizacji (decyzja właściciela, 2026-12-02):** faza 1 przez `/10x-implement`, fazy 2–4 przez `/10x-tdd`, fazy 5–7 przez `/10x-implement`.

## Critical Implementation Details

- **Cudze hasło przy rejestracji:** obcy może zarejestrować czyjś adres ze swoim hasłem. Właściciel skrzynki, który użyje linku, włączy to hasło. Ryzyko zmniejszają tylko ostrzeżenia w mailu i na stronie oraz związanie hasła z jednym tokenem; prośba o zwykły link kasuje oczekujące hasło.
- **`select: false`:** hash trzeba jawnie dobrać w zapytaniu (`addSelect`). Nie może trafić do odpowiedzi ani obiektu użytkownika w żądaniu.
- **Kolejność:** blokada `user`, potem tokeny i sesje, jak w całym module `auth`.

## Phase 1: Podstawa: argon2, baza, lista zakazanych haseł

### Overview

Backend umie haszować i sprawdzać hasło, baza ma na nie miejsce, a operator może rozszerzać listę zakazanych haseł. Użytkownik jeszcze nic nie widzi.

### Changes Required:

#### 1. Haszowanie

**File**: `backend-subtracker/package.json`, `src/shared/security/password-hash.ts` (nowy) i test obok

**Intent**: Jedno miejsce do haszowania i sprawdzania hasła pakietem `argon2`. Kod jest ogólny, więc leży w `shared/`.

**Contract**: `hashPassword(plain): Promise<string>` (argon2id, 19 MiB, 2 przebiegi, 1 wątek, format PHC z solą) i `verifyPassword(hash | null, plain): Promise<boolean>`. Przy `null` porównuje ze stałym hashem zastępczym o tych samych parametrach i zwraca `false`. `argon2.verify` zawsze z `await`. Treść błędów nigdy nie zawiera hasła ani hasha.

#### 2. Reguły hasła

**File**: `src/auth/password-policy.ts`, `src/shared/validation/`

**Intent**: Wspólna reguła dla rejestracji i strony konta.

**Contract**: Hasło po normalizacji Unicode NFC, bez przycinania spacji, ma 12–50 znaków (liczonych jak `[...value].length`). Przy logowaniu sprawdzamy tylko: tekst, niepusty, najwyżej 50 znaków po tej samej normalizacji. Komunikaty walidacji nie używają `$value`.

#### 3. Kolumny

**File**: `src/users/entities/user.entity.ts`, `src/auth/entities/session.entity.ts`, `src/auth/entities/magic-link-token.entity.ts`

**Intent**: Miejsce na hash konta, hash czekający na aktywację i sposób zalogowania.

**Contract**: `user.password_hash` oraz `magic_link_token.pending_password_hash`: `varchar(255)`, nullable, `select: false`. `session.sign_in_method`: `varchar(10)` NOT NULL, `link` albo `password`, domyślnie `link`. Bez nowych indeksów, bo żadne zapytanie po tych kolumnach nie szuka.

#### 4. Lista zakazanych haseł

**File**: `src/auth/entities/banned-password.entity.ts`, `src/auth/banned-passwords.ts`, `src/auth/services/banned-passwords-seeder.ts` (nowe)

**Intent**: Rozszerzalna kolekcja popularnych haseł, z ok. 100 pozycjami na start.

**Contract**: Tabela `banned_password`: `id`, `password_key varchar(150)` unikalny, `created_at`. Klucz to NFC i małe litery policzone w aplikacji (nie `lower()` w SQL). Zakazane jest hasło, którego cały klucz jest na liście. Pozycje startowe mają co najmniej 12 znaków. W dev dodaje je seeder wzorem `users/services/roles-seeder.ts`, na produkcji migracja danych.

#### 5. Komenda operatora

**File**: `src/cli/banned-password-add.ts`, `src/cli/banned-password-remove.ts` (nowe), `package.json`, `deploy/mydevil/README.md`

**Intent**: Dodawanie i usuwanie pozycji na serwerze, tak jak role admina.

**Contract**: `npm run banned-password:add -- <hasło>` i `banned-password:remove`; na serwerze `cli/*.js`. Wzór: `src/cli/role-script.ts` (`synchronize: false`, kod wyjścia 1 przy błędzie). Powtórne dodanie nie jest błędem. Pozycja spoza 12–50 znaków jest odrzucana z wyjaśnieniem. Skrypt nie wypisuje podanego hasła.

#### 6. Migracje

**File**: `src/database/migrations/`

**Intent**: Schemat na produkcji zmieniają tylko migracje.

**Contract**: `migration:generate -- PasswordSignIn`, przegląd, potem osobna migracja danych `SeedBannedPasswords`; `migration:run` na `subtracker-db`.

### Success Criteria:

#### Automated Verification:

- `npm run lint` i `npm run build` w backendzie przechodzą
- Testy jednostkowe (`npm test`): hasła po 50 znaków różne tylko ostatnim znakiem są rozróżniane; `null` daje `false`; granice 11/12/50/51; klucz listy nie zależy od wielkości liter
- Migracje wchodzą na `subtracker-db`, a ponowne `migration:generate` zgłasza brak zmian
- Testy e2e backendu przechodzą (`npm run test:e2e`)
- Test zgodności: lista startowa w kodzie jest taka sama jak w migracji `SeedBannedPasswords`

#### Manual Verification:

- `argon2` instaluje się i haszuje na MyDevil pod `node24` (próba w katalogu tymczasowym)
- Lokalna komenda `banned-password:add` dodaje pozycję, a drugie wywołanie nie zgłasza błędu

**Implementation Note**: po testach automatycznych poczekaj na ręczne potwierdzenie.

---

## Phase 2: API logowania hasłem

### Overview

`POST /auth/sign-in` tworzy sesję po poprawnym e-mailu i haśle.

### Changes Required:

#### 1. Logowanie

**File**: `src/auth/dtos/password-sign-in.dto.ts` (nowy), `src/auth/services/auth.service.ts`

**Intent**: Druga droga do tej samej sesji co w `verify`.

**Contract**: Najpierw odczyt konta z `password_hash` bez blokady i `verifyPassword` (hash zastępczy, gdy konta lub hasła nie ma). Potem transakcja: blokada wiersza `user`, ponowne sprawdzenie, że hash jest ten sam, a konto aktywne, i `SessionService.create` ze sposobem `password`. Nieznany adres, złe hasło, brak hasła i zmiana hasła w trakcie: identyczne 401. Zablokowane konto: 403 `account_blocked` tylko po dobrym haśle, bez maila o blokadzie.

#### 2. Trasa

**File**: `src/auth/controllers/auth.controller.ts`, `src/auth/services/session.service.ts`

**Intent**: Publiczna trasa z ciasteczkiem, jak `verify`.

**Contract**: `POST /auth/sign-in` `{ email, password }` → 200 `AuthUser` i ciasteczko. `SessionService.create` przyjmuje sposób logowania; `verify` podaje `link`. Złe hasło bez `withDenial`, czyli bez linii w `Denials`. 403 blokady zachowuje dotychczasowy kod odmowy.

#### 3. Testy

**File**: `test/auth/password-sign-in.e2e-spec.ts` (nowy), `test/routes.e2e-spec.ts`

**Intent**: Dowód prywatności odpowiedzi i logów.

**Contract**: Wzór `neutralShape` z `privacy-validation.e2e-spec.ts`; nowa trasa w `EXPECTED_ROUTES`.

### Success Criteria:

#### Automated Verification:

- e2e: dobre hasło daje sesję ze sposobem `password`, a magic link na tym samym koncie dalej działa
- e2e: nieznany adres, złe hasło i konto bez hasła dają identyczne 401, a za każdym razem wykonuje się jedno sprawdzenie argon2
- e2e: zablokowane konto daje 401 przy złym i 403 przy dobrym haśle
- e2e: hasło nie pojawia się w żadnej linii logu, także przy 500 i błędzie walidacji; złe hasło nie zostawia linii `Denials`
- `npm test`, `npm run test:e2e` i `npm run lint` przechodzą po fazie 2

---

## Phase 3: API rejestracji z hasłem

### Overview

Rejestracja przyjmuje opcjonalne hasło, które zaczyna działać po użyciu linku aktywacyjnego.

### Changes Required:

#### 1. Rejestracja

**File**: `src/auth/dtos/register.dto.ts`, `src/auth/services/auth.service.ts`

**Intent**: Nowe konto może powstać z hasłem; bez hasła wszystko działa jak dziś.

**Contract**: `POST /auth/register` dostaje opcjonalne `password`. Reguły i zakaz popularnych (400 `{ code: "password_banned" }`) sprawdzane przed szukaniem konta. Hash liczony zawsze, gdy podano hasło, przed transakcją. Adres niepotwierdzony: `issueLink` zapisuje `pending_password_hash` w tokenie, więc nowy link kasuje poprzednie oczekujące hasło. Konto powstaje od razu jako niepotwierdzone, jak dziś przy magic linku; bez linku nie można się na nie zalogować. Odpowiedź 202 bez zmian.

#### 2. Adres z potwierdzonym kontem

**File**: `src/auth/services/auth.service.ts`, `src/mail/mail.types.ts`, `src/auth/mail-templates.ts`

**Intent**: Nie rejestrujemy drugi raz istniejącego konta.

**Contract**: Gdy `email_verified_at` jest ustawione i podano hasło: bez tokenu, bez zmiany hasła i zgód, to samo 202. Mail `ACCOUNT_EXISTS`: nastąpiła próba rejestracji tego adresu; jeśli to Ty próbowałeś w ten sposób dodać hasło, zrób to po zalogowaniu, w zakładce Konto. Mail nie podaje liczby prób, a próby pominięte przez limit nie są nigdzie zapisywane. Najwyżej jedna próba maila na godzinę na konto, przez uogólnioną bramę `sendBlockedMailOnce` (pamięć dla trwających prób i wiersz `mail`); klucz to rodzaj maila i id konta, więc mail o blokadzie i `ACCOUNT_EXISTS` mają osobne limity. Zablokowane konto dalej daje 403.

#### 3. Aktywacja

**File**: `src/auth/services/auth.service.ts`, `src/auth/mail-templates.ts`

**Intent**: Użycie linku z maila włącza hasło z tej rejestracji.

**Contract**: `verify` w swojej transakcji: gdy token ma `pending_password_hash`, a `email_verified_at` było puste, zapisuje go w `user.password_hash`; hash w tokenie czyści zawsze. Link ma fragment `#token=…&activation=password`; znacznik służy tylko wyglądowi strony. Mail mówi: link włączy hasło podane przy rejestracji; jeśli to nie Ty, nie klikaj.

### Success Criteria:

#### Automated Verification:

- e2e: po rejestracji z hasłem logowanie hasłem przed użyciem linku daje 401, a po nim działa
- e2e: nowsza rejestracja albo prośba o link unieważnia starsze oczekujące hasło
- e2e: rejestracja z hasłem na potwierdzone konto nie zmienia hasła, zgód ani linków i wysyła najwyżej jeden mail na godzinę, także przy równoczesnych żądaniach
- e2e: rejestracja z hasłem na zajęty adres daje tę samą odpowiedź co rejestracja magic linkiem na zajęty adres
- e2e: po rejestracji z hasłem zwykły link potwierdza konto bez hasła
- e2e: odpowiedź dla nowego i istniejącego adresu jest identyczna, a zakazane hasło daje to samo 400 dla obu
- Szablony maili nie zawierają hasła (`npm test`)
- `npm run test:e2e` i `npm run lint` przechodzą po fazie 3
- e2e: mail o blokadzie i `ACCOUNT_EXISTS` nie zatrzymują się nawzajem

---

## Phase 4: API konta: ustawienie i zmiana hasła

### Overview

Zalogowany użytkownik ustawia albo zmienia hasło; inne urządzenia są wylogowywane.

### Changes Required:

#### 1. Trasy

**File**: `src/auth/controllers/account-password.controller.ts`, `src/auth/dtos/set-password.dto.ts` (nowe), `test/routes.e2e-spec.ts`

**Intent**: Strona konta wie, co pokazać, i zapisuje hasło.

**Contract**: `GET /account/password` → `{ hasPassword, currentPasswordRequired }` z `Cache-Control: no-store`. `PUT /account/password` `{ newPassword, currentPassword? }` → 204. Błędy 400 z kodami `current_password_required`, `current_password_wrong`, `password_banned`. Ścieżka poza `/auth/`, więc 401 obsłuży interceptor frontu. Usuwania hasła nie ma.

#### 2. Zapis

**File**: `src/auth/services/account-password.service.ts` (nowy), `src/auth/services/session.service.ts`

**Intent**: Bezpieczna zmiana z wylogowaniem innych urządzeń.

**Contract**: Obecne hasło jest potrzebne, gdy konto ma hasło, chyba że bieżąca sesja powstała z linku najwyżej 15 minut temu (zegar bazy). Argon2 poza transakcją. W transakcji: blokada `user`, potem sprawdzenie, że konto jest aktywne i bieżąca sesja żyje (inaczej 401), a hash się nie zmienił (inaczej 409); zapis hasha, unieważnienie innych sesji, usunięcie niezużytych linków. Nowe hasło może być takie samo jak stare.

#### 3. Mail

**File**: `src/mail/mail.types.ts`, `src/auth/mail-templates.ts`

**Intent**: Właściciel dowiaduje się o zmianie.

**Contract**: `PASSWORD_CHANGED` po commicie, bez `await`: hasło ustawiono lub zmieniono, inne urządzenia wylogowano; jeśli to nie Ty, zaloguj się linkiem i od razu ustaw nowe. Bez hasła w treści.

### Success Criteria:

#### Automated Verification:

- e2e: konto bez hasła ustawia je bez obecnego; konto z hasłem bez niego dostaje `current_password_required`, a ze złym `current_password_wrong`
- e2e: sesja z linku młodsza niż 15 minut zmienia hasło bez obecnego, a starsza sesja z linku i sesja z hasła go wymagają
- e2e: bieżąca sesja działa, inne sesje i niezużyte linki nie; stare hasło daje 401, nowe działa
- e2e: po zmianie wychodzi jeden mail `PASSWORD_CHANGED`, a po odmowie żaden
- e2e: dwie równoczesne zmiany nie zostawiają mieszanego stanu, a usunięcie konta usuwa hash
- `npm run test:e2e`, `npm test` i `npm run lint` przechodzą po fazie 4

---

## Phase 5: Ekrany logowania, rejestracji i aktywacji

### Overview

Gość wybiera link albo hasło przy logowaniu i rejestracji.

### Changes Required:

#### 1. Pole hasła

**File**: `frontend-subtracker/src/app/shared/password-field/`, `src/app/auth/password-validators.ts` (nowe)

**Intent**: Jedno pole z przyciskiem pokaż/ukryj, używane wszędzie.

**Contract**: `mat-form-field` z `MatIconButton`, ikona inline SVG, `aria-label` i `aria-pressed`. Walidatory: 12–50 znaków jak w API i zgodność dwóch pól. Tylko tokeny motywu.

#### 2. Logowanie

**File**: `src/app/pages/sign-in/`, `src/app/auth/auth.service.ts`

**Intent**: Przełącznik „Link z maila / Hasło”, domyślnie link.

**Contract**: `MatButtonToggleGroup`; adres zostaje przy zmianie trybu, hasło jest czyszczone. `signIn(email, password)`; 401: „Nieprawidłowy e-mail lub hasło.”; 403: istniejący komunikat blokady. Po sukcesie `auth.session()` i przejście na `/subscriptions`, wspólnym kodem z `verify-link` (z przypadkiem `cookieRejected`). Pod hasłem „Nie pamiętasz hasła? Zaloguj się linkiem.” przełącza tryb i dodaje, że nowe hasło ustawisz na stronie konta. `autocomplete="current-password"`.

#### 3. Rejestracja

**File**: `src/app/pages/register/`

**Intent**: Ten sam przełącznik oraz pola „Hasło” i „Powtórz hasło”.

**Contract**: Hasło trafia do żądania tylko w trybie hasła; powtórzenie nigdy. `password_banned` to błąd na polu. Po wysłaniu ten sam ogólny komunikat „Sprawdź skrzynkę”. `autocomplete="new-password"`. Teksty „Bez hasła” i „Link zamiast hasła” przeredagowane.

#### 4. Aktywacja

**File**: `src/app/pages/verify-link/`

**Intent**: Ostrzeżenie przed włączeniem cudzego hasła.

**Contract**: Przy `activation=password`: tytuł o aktywacji, przycisk „Aktywuj konto” i tekst: włączasz hasło podane przy rejestracji; jeśli to nie Ty, zamknij stronę.

### Success Criteria:

#### Automated Verification:

- Testy komponentów (`npm run test:ci`): tryby, walidacja, 401, 403, `password_banned`, odrzucone ciasteczko, żądanie bez pola powtórzenia
- Test: hasło nie trafia do `ErrorReporter` ani do adresu strony
- `npm run build` frontu przechodzi po fazie 5

#### Manual Verification:

- Rejestracja z hasłem, link z konsoli API i logowanie hasłem działają lokalnie
- Ekrany wejścia są czytelne na telefonie, przy ok. 900 px i na pełnym ekranie, z długim adresem i błędami
- Menedżer haseł przeglądarki proponuje zapis i wypełnienie; pola i przełączniki działają z klawiatury

**Implementation Note**: po testach automatycznych poczekaj na ręczne potwierdzenie.

---

## Phase 6: Ekran konta

### Overview

Na stronie konta jest panel „Hasło” z oknem ustawienia albo zmiany.

### Changes Required:

#### 1. Panel i okno

**File**: `src/app/pages/account/`, `src/app/pages/account/password-dialog/` (nowy)

**Intent**: Użytkownik widzi, czy ma hasło, i może je ustawić lub zmienić.

**Contract**: Trzeci `account__section`: „Ustaw hasło” albo „Zmień hasło”. Okno wzorem `delete-account-dialog`: obecne hasło tylko przy `currentPasswordRequired`, nowe i powtórzone. Błędy z kodów API na polach; `current_password_required` dodaje pole obecnego hasła; 409 prosi o ponowienie. Tekst mówi o wylogowaniu innych urządzeń. Po sukcesie komunikat i odświeżenie stanu panelu.

#### 2. Klient API

**File**: `src/app/auth/account-password.service.ts` (nowy)

**Intent**: Odczyt i zapis hasła.

**Contract**: Metody dla `GET` i `PUT /account/password`; nieznane błędy przez `ErrorReporter`, 401 przez interceptor.

### Success Criteria:

#### Automated Verification:

- Testy komponentów (`npm run test:ci`): panel z hasłem i bez, okno w obu wariantach, każdy kod błędu, 409, sukces
- `npm run build` frontu przechodzi po fazie 6
- Test zgodności w `backend-subtracker/test/contract/`: limity 12 i 50 oraz kody błędów hasła są takie same w API i na froncie

#### Manual Verification:

- Ustawienie i zmiana hasła działają, drugie urządzenie zostaje wylogowane, mail pojawia się w konsoli API
- Po zalogowaniu linkiem okno nie pyta o obecne hasło, a po 15 minutach pyta
- Panel i okno wyglądają dobrze w trzech szerokościach

**Implementation Note**: po testach automatycznych poczekaj na ręczne potwierdzenie.

---

## Phase 7: Testy w przeglądarce i dokumenty

### Overview

Pełna droga i odmowy są sprawdzone w Chromium, a dokumenty zgadzają się z nową funkcją.

### Changes Required:

#### 1. Playwright

**File**: `frontend-subtracker/e2e/browser/password-sign-in.e2e-spec.ts` (nowy), `e2e/support/accounts.ts`

**Intent**: Sprawdzenie całości na prawdziwym API.

**Contract**: Ustaw hasło na koncie → wyloguj → zaloguj hasłem; złe hasło pokazuje błąd; zmiana wylogowuje drugi kontekst przeglądarki. Konta i sesje testowe są sprzątane.

#### 2. Dokumenty

**File**: `context/foundation/prd.md`, `roadmap.md`, `backend-patterns.md`, `test-plan.md`, `context/domain/glossary.md`, `CLAUDE.md`, `deploy/mydevil/README.md`, `backend-subtracker/README.md`

**Intent**: Usunięcie zdań sprzecznych z nową funkcją.

**Contract**: PRD Access Control bez „bez przechowywania haseł”; wynik S-22 z rejestracją hasłem; sekcja o hasłach w `backend-patterns.md`; nowe ryzyko #8 w `test-plan.md`; sekcja poza blokiem 10x-cli w `CLAUDE.md`; komendy listy po polsku i angielsku. Bez domeny produkcyjnej.

### Success Criteria:

#### Automated Verification:

- `npm run build:e2e` i `npm run e2e` przechodzą
- `npm run test:ci` frontu oraz `npm run test:e2e` i `npm run lint` backendu przechodzą
- W PRD nie ma już „bez przechowywania haseł”, a na ekranach „Link zamiast hasła”

#### Manual Verification:

- Po wdrożeniu `/health` jest `ok`, a ustawienie hasła i logowanie hasłem działają na produkcji

**Implementation Note**: po testach automatycznych poczekaj na ręczne potwierdzenie.

---

## Testing Strategy

### Unit Tests:

- Haszowanie, reguły hasła, klucz listy, szablony maili, komponenty Angular.

### Integration Tests:

- API e2e: prywatność odpowiedzi, aktywacja, zmiana hasła, sesje, wyścigi, logi. Przeglądarka: pełna ścieżka i odmowy.

### Manual Testing Steps:

1. Załóż konto z hasłem, użyj linku z konsoli API i zaloguj się hasłem.
2. Zaloguj się na to samo konto linkiem.
3. Spróbuj zarejestrować ten adres ponownie z hasłem: ekran ogólny, mail z informacją, hasło bez zmian.
4. Zmień hasło i sprawdź, że drugie urządzenie zostało wylogowane.

## Performance Considerations

Jedno sprawdzenie zajmuje ok. 19 MiB. Pula wątków Node (domyślnie 4) ogranicza równoczesne haszowanie do ok. 76 MiB.

**Ryzyko zaakceptowane przez właściciela (2026-12-02):** celowy zalew prób logowania może zająć pulę wątków i spowolnić całe API. Na tym etapie życia produktu S-22 nie dodaje kolejki, limitu równoczesnych sprawdzeń ani odmowy 503. Możliwe zabezpieczenie jest w `roadmap.md`, sekcja Parked.

## Migration Notes

Nowe kolumny są nullable albo mają wartość domyślną, więc obecne konta i sesje działają bez zmian. Istniejące sesje dostają `link`. Na produkcji migracje uruchamia tylko `deploy.sh`; cofnięcie to kopia bazy.

## References

- Related research: `context/changes/password-sign-in/research.md`
- Wzorce: `context/foundation/backend-patterns.md`, `context/foundation/lessons.md`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Podstawa: argon2, baza, lista zakazanych haseł

#### Automated

- [x] 1.1 `npm run lint` i `npm run build` w backendzie przechodzą — 26191c3
- [x] 1.2 Testy jednostkowe (`npm test`): hasła po 50 znaków różne tylko ostatnim znakiem są rozróżniane; `null` daje `false`; granice 11/12/50/51; klucz listy nie zależy od wielkości liter — 26191c3
- [x] 1.3 Migracje wchodzą na `subtracker-db`, a ponowne `migration:generate` zgłasza brak zmian — 26191c3
- [x] 1.4 Testy e2e backendu przechodzą (`npm run test:e2e`) — 26191c3
- [x] 1.7 Test zgodności: lista startowa w kodzie jest taka sama jak w migracji `SeedBannedPasswords` — 26191c3

#### Manual

- [x] 1.5 `argon2` instaluje się i haszuje na MyDevil pod `node24` (próba w katalogu tymczasowym) — 26191c3
- [x] 1.6 Lokalna komenda `banned-password:add` dodaje pozycję, a drugie wywołanie nie zgłasza błędu — 26191c3

### Phase 2: API logowania hasłem

#### Automated

- [x] 2.1 e2e: dobre hasło daje sesję ze sposobem `password`, a magic link na tym samym koncie dalej działa — 0f9dc5e
- [x] 2.2 e2e: nieznany adres, złe hasło i konto bez hasła dają identyczne 401, a za każdym razem wykonuje się jedno sprawdzenie argon2 — 0f9dc5e
- [x] 2.3 e2e: zablokowane konto daje 401 przy złym i 403 przy dobrym haśle — 0f9dc5e
- [x] 2.4 e2e: hasło nie pojawia się w żadnej linii logu, także przy 500 i błędzie walidacji; złe hasło nie zostawia linii `Denials` — 0f9dc5e
- [x] 2.5 `npm test`, `npm run test:e2e` i `npm run lint` przechodzą po fazie 2 — 0f9dc5e

### Phase 3: API rejestracji z hasłem

#### Automated

- [x] 3.1 e2e: po rejestracji z hasłem logowanie hasłem przed użyciem linku daje 401, a po nim działa — c330b74
- [x] 3.2 e2e: nowsza rejestracja albo prośba o link unieważnia starsze oczekujące hasło — c330b74
- [x] 3.3 e2e: rejestracja z hasłem na potwierdzone konto nie zmienia hasła, zgód ani linków i wysyła najwyżej jeden mail na godzinę, także przy równoczesnych żądaniach — c330b74
- [x] 3.4 e2e: rejestracja z hasłem na zajęty adres daje tę samą odpowiedź co rejestracja magic linkiem na zajęty adres — c330b74
- [x] 3.5 e2e: po rejestracji z hasłem zwykły link potwierdza konto bez hasła — c330b74
- [x] 3.6 e2e: odpowiedź dla nowego i istniejącego adresu jest identyczna, a zakazane hasło daje to samo 400 dla obu — c330b74
- [x] 3.7 Szablony maili nie zawierają hasła (`npm test`) — c330b74
- [x] 3.8 `npm run test:e2e` i `npm run lint` przechodzą po fazie 3 — c330b74
- [x] 3.9 e2e: mail o blokadzie i `ACCOUNT_EXISTS` nie zatrzymują się nawzajem — c330b74

### Phase 4: API konta: ustawienie i zmiana hasła

#### Automated

- [x] 4.1 e2e: konto bez hasła ustawia je bez obecnego; konto z hasłem bez niego dostaje `current_password_required`, a ze złym `current_password_wrong` — e1d59ca
- [x] 4.2 e2e: sesja z linku młodsza niż 15 minut zmienia hasło bez obecnego, a starsza sesja z linku i sesja z hasła go wymagają — e1d59ca
- [x] 4.3 e2e: bieżąca sesja działa, inne sesje i niezużyte linki nie; stare hasło daje 401, nowe działa — e1d59ca
- [x] 4.4 e2e: po zmianie wychodzi jeden mail `PASSWORD_CHANGED`, a po odmowie żaden — e1d59ca
- [x] 4.5 e2e: dwie równoczesne zmiany nie zostawiają mieszanego stanu, a usunięcie konta usuwa hash — e1d59ca
- [x] 4.6 `npm run test:e2e`, `npm test` i `npm run lint` przechodzą po fazie 4 — e1d59ca

### Phase 5: Ekrany logowania, rejestracji i aktywacji

#### Automated

- [x] 5.1 Testy komponentów (`npm run test:ci`): tryby, walidacja, 401, 403, `password_banned`, odrzucone ciasteczko, żądanie bez pola powtórzenia — 4bcfd36
- [x] 5.2 Test: hasło nie trafia do `ErrorReporter` ani do adresu strony — 4bcfd36
- [x] 5.3 `npm run build` frontu przechodzi po fazie 5 — 4bcfd36

#### Manual

- [x] 5.4 Rejestracja z hasłem, link z konsoli API i logowanie hasłem działają lokalnie — 4bcfd36
- [x] 5.5 Ekrany wejścia są czytelne na telefonie, przy ok. 900 px i na pełnym ekranie, z długim adresem i błędami — 4bcfd36
- [x] 5.6 Menedżer haseł przeglądarki proponuje zapis i wypełnienie; pola i przełączniki działają z klawiatury — 4bcfd36

### Phase 6: Ekran konta

#### Automated

- [x] 6.1 Testy komponentów (`npm run test:ci`): panel z hasłem i bez, okno w obu wariantach, każdy kod błędu, 409, sukces — 447ecd6
- [x] 6.2 `npm run build` frontu przechodzi po fazie 6 — 447ecd6
- [x] 6.6 Test zgodności w `backend-subtracker/test/contract/`: limity 12 i 50 oraz kody błędów hasła są takie same w API i na froncie — 447ecd6

#### Manual

- [x] 6.3 Ustawienie i zmiana hasła działają, drugie urządzenie zostaje wylogowane, mail pojawia się w konsoli API — 447ecd6
- [x] 6.4 Po zalogowaniu linkiem okno nie pyta o obecne hasło, a po 15 minutach pyta — 447ecd6
- [x] 6.5 Panel i okno wyglądają dobrze w trzech szerokościach — 447ecd6

### Phase 7: Testy w przeglądarce i dokumenty

#### Automated

- [x] 7.1 `npm run build:e2e` i `npm run e2e` przechodzą — 090ae3d
- [x] 7.2 `npm run test:ci` frontu oraz `npm run test:e2e` i `npm run lint` backendu przechodzą — 090ae3d
- [x] 7.3 W PRD nie ma już „bez przechowywania haseł”, a na ekranach „Link zamiast hasła” — 090ae3d

#### Manual

- [x] 7.4 Po wdrożeniu `/health` jest `ok`, a ustawienie hasła i logowanie hasłem działają na produkcji — 953407b
