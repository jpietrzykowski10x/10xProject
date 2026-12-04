# S-23: blokada logowania hasłem po 3 błędach — plan implementacji

## Overview

Po 3 błędnych hasłach blokuje się logowanie hasłem. Link z maila i otwarte sesje działają dalej. Właściciel zdejmuje blokadę, logując się linkiem.

## Current State Analysis

Hasło można dziś zgadywać bez końca: przy logowaniu (`POST /auth/sign-in`) i w polu obecnego hasła (`PUT /account/password`). Konto nie ma żadnego licznika prób. Szczegóły: `research.md`, sekcja „Uzupełnienie 2026-12-03”.

## Desired End State

- 3 błędy w ciągu 15 minut od pierwszego blokują logowanie hasłem. Blokada nie mija z czasem.
- Zablokowane logowanie odpowiada tak samo na dobre hasło, złe hasło i nieznany adres.
- Użycie linku z maila zdejmuje blokadę. Nowe hasło ustawione po zalogowaniu linkiem też.
- Właściciel dostaje mail o blokadzie, najwyżej raz na godzinę.
- Zalogowany użytkownik widzi jasny komunikat o blokadzie w oknie zmiany hasła, gdy próba zostanie odrzucona.

Dowód: testy automatyczne każdej fazy i lista ręczna fazy 3.

### Key Discoveries:

- `backend-subtracker/src/auth/services/auth.service.ts:308-353`: `signIn` sprawdza hasło przed blokadą wiersza, więc równoczesne próby omijałyby licznik zapisywany po błędzie.
- `auth.service.ts:335-340`: zablokowane konto daje 403 po dobrym haśle, a 401 po złym. Bez limitu pozwala to zgadywać hasło.
- `auth.service.ts:280-289`: `verify` zapisuje konto przy użyciu linku; tu wchodzi odblokowanie.
- `sendMailOnce` w `auth.service.ts` pilnuje odstępu między mailami, ale jest prywatna w `AuthService`.
- `backend-subtracker/src/auth/services/account-password.service.ts`, `set`: drugie miejsce sprawdzania hasła.
- `mail.type` to `varchar(30)`, więc nowy rodzaj maila nie zmienia schematu.

## What We're NOT Doing

- Blokady całego konta: `user.is_active`, link i sesje zostają bez zmian (decyzja właściciela z 2026-12-03).
- Blokady, która sama mija.
- Zdejmowania blokady nałożonej przez administratora.
- Osobnego tokenu i strony odblokowania: zastępuje je zwykły link.
- Zmian w panelu admina i wpisów w `admin_audit`.
- Logu i alarmu przy każdym złym haśle oraz maila do operatora.
- Limitu prób według adresu IP i ochrony przed zalewem żądań (ryzyko przyjęte w S-22).
- Ochrony przed wolnym zgadywaniem: 2 błędy co 15 minut (ok. 192 próby dziennie) nie dają blokady, maila ani logu (ryzyko przyjęte, wynika z limitu).
- Dodatkowego maila, gdy ktoś znów zablokuje hasło w ciągu tej samej godziny.

## Implementation Approach

Jeden serwis liczy próby dla obu tras. Próba jest zajmowana w bazie jednym `UPDATE`, zanim zacznie się sprawdzanie hasła. Dzięki temu najwyżej 3 sprawdzenia w jednym okresie mogą skończyć się sukcesem, także przy próbach wysłanych naraz.

**Sposób realizacji (decyzja właściciela, 2026-12-03):** fazy 1 i 2 przez `/10x-tdd`, bo to reguły z jasnym wynikiem. Faza 3 przez `/10x-implement`, bo to głównie ekrany, teksty i dokumenty.

## Critical Implementation Details

- **Kolejność:** zajęcie próby (osobny `UPDATE`), argon2, potem transakcja z blokadą wiersza `user`. Argon2 nigdy w transakcji.
- **Odmowa też kosztuje argon2:** gdy próby nie da się zająć, i tak wykonujemy jedno sprawdzenie z hashem zastępczym. Inaczej szybka odpowiedź zdradzi blokadę.
- **Blokadę nakłada tylko błąd trzeciej próby.** Jeśli inna próba w tym czasie się udała i wyzerowała licznik, blokady nie ma.
- **Minuta zapasu po trzeciej próbie:** gdy licznik wynosi 3, nowe liczenie rusza dopiero po 16 minutach. Inaczej próba z początku następnego okresu wyzerowałaby licznik, zanim trzeci błąd zdąży nałożyć blokadę.
- **Czas licznika tylko z bazy** (`now()`), nie z zegara aplikacji.

## Phase 1: API: blokada logowania hasłem

### Overview

Logowanie hasłem ma limit prób, blokadę, odblokowanie linkiem, mail i jedną linię w logu. Realizacja: `/10x-tdd`.

### Changes Required:

#### 1. Kolumny

**File**: `backend-subtracker/src/users/entities/user.entity.ts`, `src/database/migrations/`

**Intent**: Licznik i blokada przetrwają restart i wdrożenie.

**Contract**: `failed_password_attempts` `smallint` NOT NULL, domyślnie 0; `password_attempts_since` `timestamptz` nullable; `password_locked` `boolean` NOT NULL, domyślnie `false`. Wszystkie `select: false`. Bez indeksów, bo żadne zapytanie po nich nie szuka kont. Migracja `migration:generate -- PasswordLockout`, przegląd i `migration:run` na `subtracker-db`.

#### 2. Liczenie prób

**File**: `src/auth/services/password-attempts.service.ts` (nowy), `src/auth/auth.constants.ts`, `src/auth/auth.module.ts`

**Intent**: Jedno miejsce z regułą „3 próby, 15 minut”.

**Contract**: Stałe `PASSWORD_ATTEMPT_LIMIT = 3`, `PASSWORD_ATTEMPT_WINDOW` (15 minut) i `PASSWORD_ATTEMPT_GRACE` (1 minuta).

- `claim(userId)`: jeden `UPDATE … RETURNING` dla konta z hasłem, bez blokady i z wolną próbą. Gdy od `password_attempts_since` minęło co najmniej 15 minut albo pole jest puste, licznik zaczyna od 1 z nowym czasem; inaczej rośnie o 1, a czas pierwszej próby zostaje. Przy liczniku 3 nie ma wolnej próby, dopóki nie minie 15 minut i minuta zapasu. Zwraca numer próby i hash hasła albo `null`.
- `fail(userId, attempt, checkedHash)`: przy próbie nr 3 ustawia `password_locked`, o ile licznik nadal wynosi 3, a hash się nie zmienił. Zwraca `true` tylko temu, kto nałożył blokadę.
- `reset(manager, userId)`: zeruje trzy kolumny w transakcji wywołującego.

Konto bez hasła nie ma liczonych prób.

#### 3. Logowanie

**File**: `src/auth/services/auth.service.ts`

**Intent**: Limit działa przed sprawdzeniem hasła, a odpowiedź niczego nie zdradza.

**Contract**: `signIn`: znajdź konto, zajmij próbę, sprawdź hasło (hash zastępczy, gdy nie ma konta, hasła albo wolnej próby). Brak wolnej próby daje zwykłe 401 także dla dobrego hasła. Złe hasło: `fail`, potem to samo 401. Dobre hasło: transakcja jak dziś, dodatkowo sprawdza, że hasło nie jest zablokowane, i woła `reset`. Konto zablokowane przez administratora: 403 jak dziś, ale próba zostaje policzona, więc po trzech jest 401.

#### 4. Odblokowanie linkiem

**File**: `src/auth/services/auth.service.ts`

**Intent**: Użycie zwykłego linku zdejmuje blokadę hasła.

**Contract**: `verify` woła `reset` w swojej transakcji, po zużyciu tokenu. Odmowa (zły link, konto zablokowane przez administratora) niczego nie zeruje.

#### 5. Mail i log

**File**: `src/auth/services/rate-limited-mail.service.ts` (nowy, przeniesione `sendMailOnce`), `src/mail/mail.types.ts`, `src/auth/mail-templates.ts`, `src/auth/auth.constants.ts`

**Intent**: Właściciel dowiaduje się o blokadzie, a skrzynka nie jest zalewana.

**Contract**: Rodzaj `PASSWORD_LOCKED`, poza `ACCOUNT_ACCESS_MAIL_TYPES`. Treść: hasło zablokowano po kilku błędnych próbach; zaloguj się linkiem, żeby je odblokować; jeśli to nie Ty próbowałeś, po zalogowaniu ustaw nowe hasło. Link do `/sign-in`, bez hasła i bez liczby prób. Wysyłka bez `await`, najwyżej raz na godzinę na konto, osobno od pozostałych maili. Log: jedna linia `log` przy nałożeniu blokady, z samym id konta. Zachowanie maili `ACCOUNT_BLOCKED` i `ACCOUNT_EXISTS` bez zmian.

#### 6. Testy

**File**: `test/auth/password-lockout.e2e-spec.ts` (nowy), `src/auth/services/auth.service.spec.ts` (tworzy `AuthService` ręcznie, więc dostaje nowe zależności), test jednostkowy szablonu maila

**Intent**: Dowód reguł, prywatności i odporności na równoczesne próby.

**Contract**: Upływ 15 minut udaje zapis `password_attempts_since` w bazie. Wzór prywatności: `neutralShape` z `privacy-validation.e2e-spec.ts`.

### Success Criteria:

#### Automated Verification:

- e2e: trzeci błąd w ciągu 15 minut od pierwszego blokuje hasło; dwa błędy i dobre hasło zerują licznik
- e2e: błąd po 15 minutach od pierwszego zaczyna liczenie od nowa, a nałożona blokada nie mija
- e2e: po blokadzie dobre hasło, złe hasło i nieznany adres dają identyczne 401, każde po jednym sprawdzeniu argon2
- e2e: przy wielu równoczesnych próbach najwyżej 3 dostają sprawdzenie prawdziwego hasha
- e2e: po blokadzie działają otwarte sesje i link; użycie linku zdejmuje blokadę, a blokady administratora nie
- e2e: konto zablokowane przez administratora po 3 próbach odpowiada 401 także na dobre hasło
- e2e: mail `PASSWORD_LOCKED` wychodzi najwyżej raz na godzinę, także przy równoczesnych próbach, i nie zatrzymuje innych maili
- e2e: przy blokadzie jest jedna linia logu z id konta, bez adresu i hasła; złe hasło nie zostawia linii `Denials`
- Migracja wchodzi na `subtracker-db`, a ponowne `migration:generate` zgłasza brak zmian
- `npm test`, `npm run test:e2e` i `npm run lint` przechodzą po fazie 1
- e2e: po 3 zajętych próbach bez blokady nowe liczenie rusza dopiero po 16 minutach; trzecia próba, która kończy się błędem po upływie 15 minut, nadal blokuje

---

## Phase 2: API: strona Konto

### Overview

Pole obecnego hasła ma ten sam licznik co logowanie. Realizacja: `/10x-tdd`.

### Changes Required:

#### 1. Zmiana hasła

**File**: `src/auth/services/account-password.service.ts`, `password-attempts.service.ts`

**Intent**: Strona Konto nie pozwala obejść limitu, a nowe hasło zdejmuje blokadę.

**Contract**: Gdy obecne hasło jest wymagane i podane: `claim`, sprawdzenie, przy błędzie `fail` z mailem i logiem jak przy logowaniu. Brak podanego hasła nie liczy się jako próba. Sesja z linku do 15 minut nie podaje hasła, więc działa także przy blokadzie. Udana zmiana woła `reset` w tej samej transakcji. Dobre obecne hasło zeruje licznik od razu, o ile hasło nie jest zablokowane, a hash się nie zmienił, więc odmowa z innego powodu (zakazane nowe hasło, 409) nie zużywa prób.

Zmiany w trakcie, gdy obecne hasło było wymagane:

- `claim(userId, expectedHash?)` dostaje tu hash odczytany na początku. Gdy hash konta jest już inny, próba nie zostaje zajęta, a odpowiedź to 409. Brak wolnej próby przy tym samym hashu daje `password_locked`.
- Zerowanie po dobrym haśle to nowa operacja `succeed(userId, checkedHash)` z warunkiem „hasło niezablokowane i ten sam hash”. Gdy się nie uda: hasło zablokowane daje `password_locked`, inny hash daje 409.
- Końcowa transakcja pod blokadą wiersza sprawdza jeszcze raz: inny hash daje 409 jak dziś, zablokowane hasło daje `password_locked`. `reset` dopiero po tych sprawdzeniach.

Sesja z linku do 15 minut pomija sprawdzanie blokady, bo ma prawo ją zdjąć.

#### 2. Kod odmowy

**File**: `src/auth/current-password.exception.ts`, `test/contract/password.contract.spec.ts`, `frontend-subtracker/src/app/auth/password-errors.ts`

**Intent**: Front rozpozna zablokowane hasło.

**Contract**: 400 z kodem `password_locked`, gdy nie ma wolnej próby. Trzeci błąd sam daje jeszcze `current_password_wrong`. Bez `withDenial`. Bieżąca sesja zostaje. Front dostaje ten sam kod w `PASSWORD_ERROR_CODES`, więc test zgodności jest zielony już w tej fazie.

### Success Criteria:

#### Automated Verification:

- e2e: błędy z logowania i ze strony Konto liczą się razem; po blokadzie strona Konto daje `password_locked` także dla dobrego hasła, a sesja działa
- e2e: brak obecnego hasła i zakazane nowe hasło nie nakładają blokady
- e2e: przy blokadzie sesja z linku młodsza niż 15 minut ustawia nowe hasło i zdejmuje blokadę; nowe hasło działa
- e2e: równoczesne zmiany z błędnym hasłem nie omijają limitu
- Test zgodności kodów w `backend-subtracker/test/contract/` obejmuje `password_locked`
- `npm test`, `npm run test:e2e` i `npm run lint` przechodzą po fazie 2
- e2e: blokada nałożona w trakcie zmiany z dobrym obecnym hasłem daje `password_locked` i zostaje; hasło zmienione w trakcie daje 409 bez zużycia próby
- `npm run test:ci` i `npm run build` frontu przechodzą po fazie 2

---

## Phase 3: Ekrany, testy w przeglądarce i dokumenty

### Overview

Użytkownik widzi, co zrobić, a dokumenty zgadzają się z kodem. Realizacja: `/10x-implement`.

### Changes Required:

#### 1. Logowanie

**File**: `frontend-subtracker/src/app/pages/sign-in/`

**Intent**: Rada pasuje do złego hasła i do blokady, więc niczego nie zdradza.

**Contract**: Każde 401: „Nieprawidłowy e-mail lub hasło. Możesz zalogować się linkiem z maila.” Reszta strony bez zmian. Stary tekst zmieniamy też w `sign-in.spec.ts`.

#### 2. Strona Konto

**File**: `frontend-subtracker/src/app/pages/account/password-dialog/`

**Intent**: Zalogowany użytkownik wie, że hasło jest zablokowane.

**Contract**: Kod `password_locked`: komunikat „Hasło jest zablokowane po kilku błędnych próbach. Zaloguj się linkiem z maila, żeby je odblokować albo ustawić nowe.” Okno zostaje otwarte, błąd nie trafia do `ErrorReporter`.

#### 3. Playwright

**File**: `frontend-subtracker/e2e/browser/password-sign-in.e2e-spec.ts`

**Intent**: Sprawdzenie drogi na prawdziwym API.

**Contract**: 3 błędy → dobre hasło nie działa → otwarta sesja działa → nowe hasło z sesji z linku odblokowuje i pozwala się zalogować. Odblokowanie samym linkiem dowodzi e2e API, bo w przeglądarce nie ma dostępu do maila. Istniejące dwa sprawdzenia starego tekstu 401 w tym pliku dostają nowy tekst.

#### 4. Dokumenty

**File**: `context/foundation/prd.md`, `backend-patterns.md`, `architecture.md`, `test-plan.md`, `context/domain/glossary.md`, `CLAUDE.md`

**Intent**: Usunięcie zdań sprzecznych z nową funkcją.

**Contract**: PRD: blokada hasła i odblokowanie linkiem w Access Control. `backend-patterns.md`: sekcja „Hasła” bez „Limitu prób jeszcze nie ma”. Słownik: „hasło zablokowane” obok „konto zablokowane”. Ryzyko #8 w planie testów: zgadywanie hasła. `CLAUDE.md`: jedno krótkie zdanie, poza blokiem 10x-cli. Bez domeny produkcyjnej.

### Success Criteria:

#### Automated Verification:

- Testy komponentów (`npm run test:ci`): tekst przy 401, kod `password_locked` w oknie, brak raportu błędu
- `npm run build` frontu, `npm run build:e2e` i `npm run e2e` przechodzą
- `npm run test:e2e`, `npm test` i `npm run lint` backendu przechodzą po fazie 3
- W `backend-patterns.md` nie ma już „Limitu prób jeszcze nie ma”

#### Manual Verification:

- Lokalnie: 3 błędy blokują hasło, mail jest w konsoli API, logowanie linkiem odblokowuje hasło
- Komunikaty na logowaniu i w oknie Konta są czytelne na telefonie, przy ok. 900 px i na pełnym ekranie
- Po wdrożeniu `/health` jest `ok`, a blokada i odblokowanie linkiem działają na produkcji

**Implementation Note**: po testach automatycznych poczekaj na ręczne potwierdzenie.

---

## Testing Strategy

### Unit Tests:

- Szablon maila, komponenty Angular, zgodność kodów.

### Integration Tests:

- API e2e: limit, okres 15 minut, blokada, odblokowanie, prywatność, równoczesność, mail, log. Przeglądarka: jedna pełna droga.

### Manual Testing Steps:

1. Wpisz 3 razy złe hasło, potem dobre: logowanie ma odmówić.
2. Znajdź mail w konsoli API.
3. Zaloguj się linkiem, wyloguj i zaloguj hasłem: ma działać.
4. Na stronie Konto wpisz 3 razy złe obecne hasło: czwarta próba pokazuje komunikat o blokadzie.

## Performance Considerations

Każda próba hasła to jeden dodatkowy `UPDATE` po kluczu głównym. Liczba sprawdzeń argon2 się nie zmienia.

**Przyjęte ograniczenie:** nieznany adres nie wykonuje tego `UPDATE`, więc zostaje drobna różnica czasu pracy bazy. Podobną różnicę przyjęto przy linkach w S-01.

## Migration Notes

Nowe kolumny mają wartości domyślne albo są nullable, więc obecne konta działają bez zmian i bez blokady. Na produkcji migrację uruchamia tylko `deploy.sh`.

## References

- Related research: `context/changes/password-lockout-and-self-unlock/research.md`
- S-22: `context/archive/2026-12-02-password-sign-in/plan.md`
- Wzorce: `context/foundation/backend-patterns.md`, `context/foundation/lessons.md`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: API: blokada logowania hasłem

#### Automated

- [x] 1.1 e2e: trzeci błąd w ciągu 15 minut od pierwszego blokuje hasło; dwa błędy i dobre hasło zerują licznik — 21bc138
- [x] 1.2 e2e: błąd po 15 minutach od pierwszego zaczyna liczenie od nowa, a nałożona blokada nie mija — 21bc138
- [x] 1.3 e2e: po blokadzie dobre hasło, złe hasło i nieznany adres dają identyczne 401, każde po jednym sprawdzeniu argon2 — 21bc138
- [x] 1.4 e2e: przy wielu równoczesnych próbach najwyżej 3 dostają sprawdzenie prawdziwego hasha — 21bc138
- [x] 1.5 e2e: po blokadzie działają otwarte sesje i link; użycie linku zdejmuje blokadę, a blokady administratora nie — 21bc138
- [x] 1.6 e2e: konto zablokowane przez administratora po 3 próbach odpowiada 401 także na dobre hasło — 21bc138
- [x] 1.7 e2e: mail `PASSWORD_LOCKED` wychodzi najwyżej raz na godzinę, także przy równoczesnych próbach, i nie zatrzymuje innych maili — 21bc138
- [x] 1.8 e2e: przy blokadzie jest jedna linia logu z id konta, bez adresu i hasła; złe hasło nie zostawia linii `Denials` — 21bc138
- [x] 1.9 Migracja wchodzi na `subtracker-db`, a ponowne `migration:generate` zgłasza brak zmian — 21bc138
- [x] 1.10 `npm test`, `npm run test:e2e` i `npm run lint` przechodzą po fazie 1 — 21bc138
- [x] 1.11 e2e: po 3 zajętych próbach bez blokady nowe liczenie rusza dopiero po 16 minutach; trzecia próba, która kończy się błędem po upływie 15 minut, nadal blokuje — 21bc138

### Phase 2: API: strona Konto

#### Automated

- [x] 2.1 e2e: błędy z logowania i ze strony Konto liczą się razem; po blokadzie strona Konto daje `password_locked` także dla dobrego hasła, a sesja działa — 93ece4b
- [x] 2.2 e2e: brak obecnego hasła i zakazane nowe hasło nie nakładają blokady — 93ece4b
- [x] 2.3 e2e: przy blokadzie sesja z linku młodsza niż 15 minut ustawia nowe hasło i zdejmuje blokadę; nowe hasło działa — 93ece4b
- [x] 2.4 e2e: równoczesne zmiany z błędnym hasłem nie omijają limitu — 93ece4b
- [x] 2.5 Test zgodności kodów w `backend-subtracker/test/contract/` obejmuje `password_locked` — 93ece4b
- [x] 2.6 `npm test`, `npm run test:e2e` i `npm run lint` przechodzą po fazie 2 — 93ece4b
- [x] 2.7 e2e: blokada nałożona w trakcie zmiany z dobrym obecnym hasłem daje `password_locked` i zostaje; hasło zmienione w trakcie daje 409 bez zużycia próby — 93ece4b
- [x] 2.8 `npm run test:ci` i `npm run build` frontu przechodzą po fazie 2 — 93ece4b

### Phase 3: Ekrany, testy w przeglądarce i dokumenty

#### Automated

- [x] 3.1 Testy komponentów (`npm run test:ci`): tekst przy 401, kod `password_locked` w oknie, brak raportu błędu — 0e446db
- [x] 3.2 `npm run build` frontu, `npm run build:e2e` i `npm run e2e` przechodzą — 0e446db
- [x] 3.3 `npm run test:e2e`, `npm test` i `npm run lint` backendu przechodzą po fazie 3 — 0e446db
- [x] 3.4 W `backend-patterns.md` nie ma już „Limitu prób jeszcze nie ma” — 0e446db

#### Manual

- [x] 3.5 Lokalnie: 3 błędy blokują hasło, mail jest w konsoli API, logowanie linkiem odblokowuje hasło — 0e446db
- [x] 3.6 Komunikaty na logowaniu i w oknie Konta są czytelne na telefonie, przy ok. 900 px i na pełnym ekranie — 0e446db
- [ ] 3.7 Po wdrożeniu `/health` jest `ok`, a blokada i odblokowanie linkiem działają na produkcji
