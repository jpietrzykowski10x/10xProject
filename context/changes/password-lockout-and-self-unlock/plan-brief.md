# S-23: blokada logowania hasłem po 3 błędach — skrót planu

> Full plan: `context/changes/password-lockout-and-self-unlock/plan.md`
> Research: `context/changes/password-lockout-and-self-unlock/research.md`

## What & Why

Dziś hasło można zgadywać bez końca. Po zmianie 3 błędy blokują logowanie hasłem, a właściciel odblokowuje je sam, logując się linkiem z maila.

## Starting Point

S-22 dodało logowanie hasłem i zmianę hasła na stronie Konto. Żadna z tych tras nie ma limitu prób.

## Desired End State

Po 3 błędach hasło nie działa, nawet dobre. Link z maila i otwarte sesje działają dalej. Obcy nie dowie się z odpowiedzi, czy konto istnieje ani czy trafił hasło.

## Key Decisions Made

| Decision | Choice | Why | Source |
| --- | --- | --- | --- |
| Co blokujemy | Tylko logowanie hasłem | Ktoś obcy nie odetnie właściciela od konta | Research |
| Limit | 3 błędy, 15 minut od pierwszego; po 3 próbach minuta zapasu | Decyzja właściciela; zapas, żeby trzeci błąd zawsze zdążył zablokować | Research / Plan |
| Koniec blokady | Nie mija sama | Inaczej można zgadywać 3 razy co 15 minut | Research |
| Odblokowanie | Zalogowanie linkiem albo nowe hasło po nim | Link potwierdza dostęp do skrzynki | Research |
| Tekst przy logowaniu | Ten sam co po złym haśle, z radą o linku | Nie zdradza konta | Research |
| Strona Konto | Jasny komunikat o blokadzie | Użytkownik jest już zalogowany | Plan |
| Mail | Najwyżej raz na godzinę | Właściciel wie, skrzynka nie jest zalana | Research |
| Log | Jedna linia przy blokadzie | Widać atak na wiele kont | Plan |
| Licznik | Kolumny na koncie | Przetrwa restart i wdrożenie | Plan |
| Realizacja | Fazy 1–2 `/10x-tdd`, faza 3 `/10x-implement` | Reguły pasują do testów przed kodem | Plan |

## Scope

**In scope:**
- Limit przy logowaniu i przy zmianie hasła, blokada, odblokowanie linkiem, mail, log, teksty, testy, dokumenty.

**Out of scope:**
- Blokada całego konta, panel admina, osobny link odblokowujący, limit według IP.

## Architecture / Approach

Próba jest liczona w bazie przed sprawdzeniem hasła, więc wiele prób naraz nie ominie limitu. Jeden serwis obsługuje obie trasy.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. API: blokada logowania | Limit, blokada, odblokowanie, mail, log, migracja | Próby wysłane naraz i różnice w odpowiedziach |
| 2. API: strona Konto | Wspólny licznik, nowe hasło odblokowuje | Obejście limitu przez stronę Konto |
| 3. Ekrany, testy, dokumenty | Teksty, test w przeglądarce, opisy | Komunikat zdradzający blokadę |

**Prerequisites:** S-22 na produkcji (jest).
**Estimated effort:** ok. 1–2 sesje i krótkie testy ręczne.

## Open Risks & Assumptions

- Kto zna adres, może zablokować komuś logowanie hasłem. Link dalej działa.
- 3 próby to mało, więc zwykłe pomyłki też zablokują hasło.
- 2 błędy co 15 minut (ok. 192 próby dziennie) nigdy nie blokują hasła.
- Druga blokada w tej samej godzinie nie wysyła kolejnego maila.
- Zostaje drobna różnica czasu pracy bazy dla nieznanego adresu.

## Success Criteria (Summary)

- Po 3 błędach nawet dobre hasło nie działa, a link tak.
- Po zalogowaniu linkiem hasło znowu działa.
- Odpowiedzi nie zdradzają konta, hasła ani blokady.
