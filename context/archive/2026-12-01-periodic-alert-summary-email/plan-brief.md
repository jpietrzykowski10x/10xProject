# Miesięczny e-mail z aktywnymi alertami (S-21) — Plan Brief

> Full plan: `context/changes/periodic-alert-summary-email/plan.md`
> Research: `context/changes/periodic-alert-summary-email/research.md`

## What & Why

FR-015: użytkownik z aktywnymi alertami budżetu albo duplikatów dostaje okresowe podsumowanie mailem, żeby nie musiał
zaglądać do aplikacji, by zauważyć przekroczony limit. Bez aktywnych alertów mail nie wychodzi, a użytkownik może go
wyłączyć.

## Starting Point

Alerty istnieją tylko na ekranie: dashboard i `/budget` liczą je przy każdym odczycie (`SubscriptionsService.totals`).
Jest gotowy wzorzec joba z mailem (przypomnienie o trialu): cron, przebieg startowy w tle, rezerwacja znacznika przed
wysyłką, rejestr przebiegów z alarmem do operatora. Konto nie ma żadnych preferencji poza budżetem.

## Desired End State

1. dnia każdego miesiąca (z nadrobieniem, gdy API było wyłączone) konto z włączonymi powiadomieniami i co najmniej
jednym aktywnym alertem dostaje mail: stan limitu całościowego i każdej kategorii z alertem tymi samymi słowami co
frontend, link do `/dashboard` i link do wyłączenia na `/account`. Na `/account` jest przełącznik „Włącz powiadomienia
mailowe”, domyślnie włączony.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
| --- | --- | --- | --- |
| Częstotliwość | Raz w miesiącu | Częściej nie ma sensu dla budżetu miesięcznego | Research (decyzja właściciela) |
| Aktywny alert | Wszystko, co front pokazuje: limity `near/alarm/reached/exceeded`, duplikaty `reached/exceeded` | Ostrzeżenia też są ważne, nie tylko alarmy | Research (decyzja właściciela) |
| Rezygnacja | Przełącznik na `/account` | Ustawienie konta, bez publicznych tras | Research (decyzja właściciela) |
| Termin wysyłki | 1. dzień miesiąca, nadrabianie pominiętych dni; alert w trakcie miesiąca czeka | Przewidywalny rytm podsumowania | Plan |
| Domyślnie | Włączony dla nowych i istniejących kont | Funkcja działa od razu; łatwo wyłączyć | Plan |
| Treść rezygnacji | Link do `/account` w stopce, bez `List-Unsubscribe` | Bez tokenów i zmian transportu | Plan |
| Przechowywanie | Dwie kolumny w `user` (przełącznik, znacznik miesiąca) | Jedna wartość na konto, kaskada usuwania z wiersza | Plan |
| Job | Codziennie 09:00 Warszawa + start w tle | Reguła `stale` 26 h i wzorzec trial-reminder | Research |

## Scope

**In scope:**
- Kolumny i migracja, `GET`/`PUT /account/settings`
- Job `alert-summary` z regułą miesiąca, treścią maila, rejestracją w `/health` i dokumentacją
- Sekcja „Powiadomienia” na `/account`, testy komponentu i w przeglądarce

**Out of scope:**
- `List-Unsubscribe` i link rezygnacji bez logowania
- Mail częściej albo od razu po alercie; pamiętanie poprzednich stanów
- DKIM/DMARC (krok właściciela, poza kodem)

## Architecture / Approach

Za miesiąc M (Europe/Warsaw) w kolejce jest każde aktywne konto założone przed 1. dniem M bez znacznika M. Job rezerwuje
konto (znacznik := M), sprawdza przełącznik, liczy `totals()` i wybiera aktywne alerty; mail tylko gdy są. Porażka
wysyłki zwalnia znacznik, więc kolejny dzień ponawia; wysłane i rozpatrzone konta czekają do kolejnego miesiąca.

## Phases at a Glance

| Phase | What it delivers | Key risk |
| --- | --- | --- |
| 1. Preferencja konta w API | Kolumny, migracja, `/account/settings` | Walidacja `boolean` (napis „false”) |
| 2. Job miesięcznego podsumowania | Reguła miesiąca, mail, `/health`, dokumentacja | Strefa czasu `M` i `created_at`; lista jobów w testach |
| 3. Przełącznik na `/account` | Sekcja „Powiadomienia”, zapis od razu | Przywrócenie stanu po błędzie zapisu |

**Prerequisites:** S-20 (zmergowane); DKIM/DMARC zalecane przed pierwszą wysyłką na produkcji.
**Estimated effort:** ok. 1 sesja na 3 fazy przez `/10x-implement`.

## Open Risks & Assumptions

- Deploy w środku miesiąca da od razu jeden mail kontom z alertami (nadrobienie bieżącego miesiąca) — zamierzone.
- Bez DKIM/DMARC mail może trafiać do spamu.
- Pad procesu między rezerwacją a wysyłką gubi mail jednego użytkownika na ten miesiąc (przyjęte ryzyko wzorca).

## Success Criteria (Summary)

- Konto z alertem dostaje 1. dnia miesiąca jeden mail z tymi samymi stanami co dashboard; konto bez alertów nic nie dostaje.
- Wyłączenie przełącznika na `/account` zatrzymuje maile od następnego miesiąca.
- Drugi przebieg, restart ani kolejny dzień nie wysyłają ponownie w tym samym miesiącu.
