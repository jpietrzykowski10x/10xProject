# Strażnik kontraktu BE↔FE — Plan Brief

> Full plan: `context/archive/2026-12-02-refactor-opportunities/plan.md`
> Research: `context/archive/2026-12-02-refactor-opportunities/research.md`

## What & Why

Backend i frontend SubTrackera trzymają ręczne kopie kontraktu: etykiety stanów alertu (mail S-21 i front), wartości
statusów, cykli, form płatności, sortowań i alertów, stałe limitów oraz regułę kwoty miesięcznej. Żaden test nie łączy
kopii, więc ich rozjazd przechodzi przez wszystkie bramki CI. Plan dodaje strażnika: specy zgodności w CI, które czytają
źródła frontu i porównują je z backendem.

## Starting Point

Dwie niezależne aplikacje bez monorepo (świadoma decyzja). Kopie są udokumentowane komentarzem „kept in step by hand” i
wpisem w `backend-patterns.md`; każda strona testuje tylko własną kopię. Wzorzec czytania źródła drugiej aplikacji już
jest w `frontend-subtracker/e2e/support/accounts.ts:20-29`.

## Desired End State

Zmiana słowa w etykiecie, nowa wartość unii albo inne zaokrąglenie kwoty po jednej stronie czerwieni job `backend` w CI z
komunikatem, która para i który plik się rozjechały. Duplikacja zostaje, ale jest przypięta; dokumenty mówią, gdzie
dopisać nową parę.

## Key Decisions Made

| Decision | Choice | Why (1 sentence) | Source |
|---|---|---|---|
| Która opcja z rankingu | #1 strażnik kontraktu | Jedyny dług, który dziś przechodzi przez wszystkie bramki, przy najniższym koszcie i bez zmian w działaniu | Research + Plan (właściciel) |
| Zakres | K1 + K2a + K3: etykiety, wartości unii/enumów i stałych, wektory kwoty | Pokrywa cały „prawdziwy dług” TD-1, TD-2 (wartości), TD-3 | Plan (właściciel) |
| Kształt interfejsów (nazwy pól) | poza zakresem | Wymaga parsowania interfejsów obu stron; wartości łapią najczęstszy rozjazd | Plan (właściciel) |
| Para 'mies.' vs '/ mies.' (mail o trialu vs front) | poza strażnikiem | To różne formaty, a nie kopia jednego tekstu | Plan (właściciel) |
| Włączenie sprawdzeń | od razu zielone + celowe zepsucie w każdej fazie | Specy opisują dzisiejszy stan, więc nikogo nie blokują; zepsucie dowodzi skuteczności | Plan (właściciel) |
| Odczyt frontu z backendu | AST TypeScriptu, nie import ani regex | `subscription-labels.ts` importuje `@angular/common`; `typescript` jest w devDependencies BE | Plan |
| Wektory kwoty | plik `.ts` bez importów we froncie | Front nie ma `resolveJsonModule`; spec FE importuje, spec BE parsuje | Plan |
| Wspólny pakiet / OpenAPI | odrzucone | Łamie decyzję „bez monorepo”, nie przeżyje deployu na FreeBSD; OpenAPI koszt L | Research |

## Scope

**In scope:**
- helper AST `backend-subtracker/test/support/frontend-source.ts` z własnym specem;
- mapa `DUPLICATE_WARNING_LABELS` we froncie (bez zmiany tekstów) i eksport map maila;
- trzy specy w `backend-subtracker/test/contract/` (etykiety, wartości, kwoty) i wektory w specu frontu;
- komentarze przy kopiach, `backend-patterns.md`, `test-plan.md` §6.3.

**Out of scope:**
- wspólny pakiet typów, generacja z OpenAPI, etykiety w odpowiedzi API;
- kształt interfejsów, para 'mies.', ujednolicenie `toGrosze`;
- K4 (unieważnianie sum), K5 (statusy), K6 (komparator kolejności).

## Architecture / Approach

`readFrontendSource(path)` parsuje plik frontu (`ts.createSourceFile`) i zwraca literały eksportowanych symboli: unie
stringów, tablice `as const`, liczby, mapy stringów, tablice obiektów. Specy kontraktowe w `backend-subtracker/test/contract/`
porównują je z wartościami importowanymi z kodu backendu. Biegną w `npm test`, czyli w jobie `backend` CI; nic nie trafia
do `dist/` ani do bundla frontu.

## Phases at a Glance

| Phase | What it delivers | Key risk |
|---|---|---|
| 1. Czytnik źródła i etykiety (K1) | helper AST z testem, mapa duplikatów we froncie, spec etykiet | helper cicho zwraca pusty wynik → spec porównuje nic z niczym (zabezpieczone wyjątkiem) |
| 2. Wartości kontraktu (K2a) | spec sześciu unii/enumów i stałych; stałe `BUDGET_ALERT_PERCENT_MIN`/`_FRACTION_DIGITS` w BE użyte przez DTO | podmiana `@IsAmount` w DTO progów zmienia odpowiedź 400 (pilnują spec DTO i e2e budżetu) |
| 3. Wektory kwoty (K3) | wspólne wektory, spec FE i BE | wyrocznia przepisana z kodu zamiast policzona ręcznie |
| 4. Domknięcie | komentarze i dokumenty, pełne zestawy | brak |

**Prerequisites:** brak (gałąź z `origin/main`, Node 24).
**Estimated effort:** ~1 sesja, 4 małe fazy, każda osobnym commitem.

## Open Risks & Assumptions

- Zakładamy, że formatowanie źródeł frontu zostaje w zasięgu helpera (literały w deklaracji); wartość wyliczana
  wywołaniem funkcji daje czytelny wyjątek, a nie fałszywy zielony.
- Job `backend` robi pełny checkout repo (dziś tak; zmiana na sparse checkout wyłączyłaby strażnika — wyjątek o brakującym pliku).

## Success Criteria (Summary)

- Celowe zepsucie jednej kopii w każdej z trzech par czerwieni CI z czytelnym komunikatem.
- Zero komentarzy „kept in step by hand” w kodzie; dokumenty wskazują specy, które pilnują kopii.
