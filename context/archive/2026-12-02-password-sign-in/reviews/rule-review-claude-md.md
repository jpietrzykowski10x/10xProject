# Rule Review — CLAUDE.md

**Overall:** dobre, konkretne reguły; główny problem to dwa bardzo długie akapity architektury.

Data: 2026-12-03 (`/10x-rule-review`, M1L4). Przegląd niczego nie zmienia w pliku.

## Scorecard

| # | Check | Verdict | Score |
|---|---|---|---|
| 1 | Length | OK | 75 niepustych linii |
| 2 | Direct snippets | OK | 0 bloków |
| 3 | Precise language | OK | 0 niejasnych zwrotów |
| 4 | Redundant knowledge | WARN | 2 miejsca |
| 5 | Rule ordering | WARN | dobre sekcje, ale reguły ukryte w akapitach |

## Findings

### 1. Length — OK
Liczba linii jest w normie, ale plik ma ponad 28 tys. znaków, więc sama liczba linii zaniża koszt kontekstu.

### 2. Direct snippets — OK
Brak kodu do przeniesienia.

### 3. Precise language — OK
Reguły da się sprawdzić w diffie.

### 4. Redundant knowledge — WARN
- `CLAUDE.md:34` — szczegóły jobów, alarmów, logów i budżetu powtarzają `context/foundation/backend-patterns.md` → zostawić zakazy i odnośniki do sekcji.
- `CLAUDE.md`, „Commands” — część poleceń jest też w README → zostawić polecenia z pułapkami, resztę zastąpić odnośnikiem `@README.md`.

### 5. Rule ordering — WARN
- Kolejność sekcji jest dobra: pułapki są na górze. Przestawianie nie jest potrzebne.
- `CLAUDE.md:34` (ok. 10 tys. znaków) i `CLAUDE.md:33` (ok. 3 tys.) to pojedyncze akapity; ważne reguły (np. `withDenial`, „nigdy zasoby od Google”) giną w środku.

## Top 3 actions
1. Podzielić `CLAUDE.md:34` na krótkie punkty według modułów, a szczegóły przenieść do `backend-patterns.md`.
2. Wyjąć zakazy z `CLAUDE.md:33` do „Tripwires”.
3. Skrócić „Commands” do poleceń z pułapkami.

Po każdej takiej zmianie sprawdzić zachowanie agenta w następnej sesji; jedna zmiana naraz.

**Decyzja (2026-12-03):** skracanie odłożone na po certyfikacji, żeby nie opóźniać S-23. W S-22 doszło tylko jedno krótkie zdanie o hasłach.
