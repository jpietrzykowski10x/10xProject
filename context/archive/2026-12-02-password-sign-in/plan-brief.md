# S-22: logowanie i rejestracja z hasłem — Plan Brief

> Full plan: `context/changes/password-sign-in/plan.md`
> Research: `context/changes/password-sign-in/research.md`

## What & Why

Dziś wejść do aplikacji można tylko linkiem z maila. Dodajemy pełną drogę z hasłem (FR-003): rejestrację, logowanie i zmianę hasła. Magic link działa dalej.

## Starting Point

Link tworzy sesję i potwierdza adres. Kodu haseł nie ma ani w API, ani na ekranach.

## Desired End State

Użytkownik zakłada konto linkiem albo hasłem. Kto ma hasło, loguje się oboma sposobami. Hasło dodaje i zmienia na stronie konta.

## Key Decisions Made

| Decision | Choice | Why | Source |
| --- | --- | --- | --- |
| Hash | argon2id, pakiet `argon2` | Właściciel używa go już na MyDevil | Plan |
| Hasło | 12–50 znaków | Długie, z górną granicą kosztu | Plan |
| Popularne hasła | Tabela, ok. 100 na start, komenda operatora | Listę można rozszerzać; porównujemy całe hasło | Plan |
| Rejestracja | Link albo hasło z powtórzeniem | Hasło to pełna, osobna droga | Plan |
| Aktywacja | Sam link z maila | Wygoda; ostrzeżenia zmniejszają ryzyko cudzego hasła | Plan |
| Przed wejściem w link | Niepotwierdzone konto w bazie | Tak samo jak dziś przy magic linku | Plan |
| Zwykły link przed aktywacją | Potwierdza konto bez hasła | Zwykły link nie włączy cudzego hasła | Plan |
| Zajęty adres | Ogólny ekran i mail najwyżej raz na godzinę, bez licznika prób | Hasło istniejącego konta ustawia się tylko na stronie konta | Plan |
| Złe dane | Identyczne 401 | Nie zdradza, czy konto istnieje | Plan |
| Zablokowane konto | 403 tylko po dobrym haśle | Właściciel dowie się o blokadzie, zgadujący nie | Plan |
| Limit prób | Brak do S-23 | Blokadę dodaje następna pozycja | Plan |
| Log złego hasła | Brak | S-23 ograniczy próby | Plan |
| Zmiana | Obecne hasło, chyba że sesja z linku ma do 15 minut | Chroni otwartą sesję i rozwiązuje zapomniane hasło | Plan |
| Inne urządzenia | Wylogowane, stare linki skasowane, mail | Zmiana wyrzuca intruza | Plan |
| Usunięcie hasła | Celowo brak | Link i tak zawsze działa | Plan |
| Logowanie | Przełącznik „Link / Hasło”, domyślnie link | Widać tylko potrzebne pola | Plan |
| Testy w przeglądarce | Pełna ścieżka i odmowy | Więcej pewności przy wrażliwej funkcji | Plan |

## Scope

**In scope:**

- API i ekrany rejestracji, aktywacji, logowania i hasła na stronie konta
- lista zakazanych haseł, migracje, maile, testy, dokumenty

**Out of scope:**

- blokada po złych próbach (S-23), usuwanie hasła, osobna strona resetu, bazy wycieków

## Architecture / Approach

Hash leży przy koncie, a hash z rejestracji czeka w tokenie linku. Logowanie hasłem używa tej samej drogi tworzenia sesji co link. Argon2 działa poza transakcją.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Podstawa: argon2, baza, lista zakazanych haseł | Haszowanie, miejsce w bazie i lista zakazanych haseł | argon2 na FreeBSD |
| 2. API logowania hasłem | Trasa logowania e-mailem i hasłem | Różnice w odpowiedziach i czasie |
| 3. API rejestracji z hasłem | Rejestracja z hasłem i aktywacja linkiem | Cudze hasło na czyimś adresie |
| 4. API konta: ustawienie i zmiana hasła | Ustawienie i zmiana hasła na koncie | Wyścigi przy zmianie i blokadzie |
| 5. Ekrany logowania, rejestracji i aktywacji | Wybór linku lub hasła na ekranach wejścia | Czytelność dwóch trybów |
| 6. Ekran konta | Panel „Hasło” i okno zmiany | Zmiana wymogu w otwartym oknie |
| 7. Testy w przeglądarce i dokumenty | Pełna ścieżka w Chromium i dokumenty | Dłuższe testy |

**Prerequisites:** żadne na start; próba argon2 na MyDevil pod Node 24 jest częścią fazy 1
**Estimated effort:** ok. 5–7 sesji, 7 faz; faza 1 i fazy 5–7 przez `/10x-implement`, fazy 2–4 przez `/10x-tdd`

## Open Risks & Assumptions

- Celowy zalew prób logowania może spowolnić całe API. Ryzyko zaakceptowane przez właściciela 2026-12-02; zabezpieczenie odłożone do Parked.
- Do S-23 liczba prób zgadywania nie jest ograniczona.
- Kto użyje linku z cudzej rejestracji, włączy cudze hasło. Ostrzegają przed tym mail i strona.
- Zakładamy, że argon2 zbuduje się też pod Node 24. Nieudane `npm ci` przerywa deploy bez przestoju.

## Success Criteria (Summary)

- Nowe konto z hasłem działa po użyciu linku, a logowanie oboma sposobami prowadzi do listy.
- Odpowiedź nie zdradza, czy adres ma konto, a hasła nie ma w logach ani mailach.
- Zmiana hasła wylogowuje inne urządzenia i powiadamia właściciela.
