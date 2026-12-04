# Raport zespołowy — moduł 5 (10xChampion)

> Stan na 2026-12-04. Sekcje 1–4 opisują to, co jest w repozytorium, sekcja 5 to decyzje właściciela.

## 1. Opisany projekt

**SubTracker** (`10xProject`): ten sam projekt co w raporcie 10xArchitect (`context/architect-report.md`).
Dwie niezależne aplikacje (Angular 22 SSR, NestJS 12) bez wspólnego narzędzia monorepo, wdrażane z GitHub Actions
na MyDevil. Praca na gałęziach `change/<id>` i `chore/<id>`, merge do `main` tylko przez PR, a `main` wdraża.

| Element | Plik |
| --- | --- |
| Agent przeglądu kodu (M5L2–M5L3) | `ai-reviewer/`, `.github/actions/ai-reviewer/`, `.github/workflows/ai-review.yml` |
| Wymagania i wybór modelu | `context/changes/ai-code-review/requirements.md` |
| Przegląd PR względem planu (M5L3) | `.github/workflows/impl-review.yml`, `.claude/skills/10x-impl-review-ci/` |
| Bramki CI i wdrożenie | `.github/workflows/ci.yml`, `deploy-backend.yml`, `deploy-frontend.yml` |
| Przebieg bez nadzoru (M5L5) | `context/archive/2026-12-01-configurable-budget-alert-thresholds/` (S-20) |

## 2. Przegląd kodu przez AI w pipeline (M5L2–M5L3)

**`ai-cr`: własny agent na każdym PR do `main`.** Pakiet `ai-reviewer/` to AI SDK 7 `ToolLoopAgent` na modelu
z OpenRouter, z odpowiedzią wymuszoną schematem zod. Dostaje tytuł, opis i diff PR-a bez `context/`, lockfile'ów
i `dist/` (limit 120 000 znaków). Tytuł i opis są w prompcie oznaczone jako dane, nie polecenia. Zwraca sześć ocen
(1–10): poprawność, idiomatyczność, złożoność, testy względem ryzyka, dokumentacja, bezpieczeństwo. Każde kryterium
ma opisane reguły SubTrackera (kwoty w groszach, `COLLATE` dla tekstu sortowanego w SQL, `withDenial`, guardy, brak
prawdziwej domeny w repo…). Na końcu jest wiążący werdykt `pass`/`fail`: `fail`, gdy któraś ocena wynosi 4 lub mniej.

- **Skutki w PR:** komentarz z tabelą ocen, modelem, tokenami i kosztem, etykieta `ai-cr:passed` albo
  `ai-cr:failed` i czerwony check przy `fail`. Ponowny przegląd uruchamia etykieta `ai-cr:review`.
- **Koszt pod kontrolą:** `concurrency` anuluje poprzedni przebieg tego samego PR-a. Diff z samą dokumentacją albo
  brak sekretu kończy się komunikatem i zielonym jobem, bez wywołania modelu.
- **Jakość samego agenta:** testy jednostkowe w jobie `ai-reviewer` w `ci.yml` (bez wywołań modelu) i evale
  promptfoo w `ai-reviewer/evals/`.
- **Działanie:** przeszedł na PR-ach #104, #105, #107 i #109 (wszystkie `ai-cr:passed`).

**`impl-review`: przegląd PR względem jego planu.** Claude Code Action ze skillem `/10x-impl-review-ci`, uruchamiany
etykietą `impl-review` na PR-ach realizujących `plan.md`. W odróżnieniu od `ai-cr` to agent z dostępem do
repozytorium i środowiska: Postgres 16 na `C.UTF-8` ze schematem z migracji i zależności obu aplikacji. Sam uruchamia
testy jednostkowe, e2e API i `migration:show`. Raport commituje do gałęzi PR-a, a werdykt publikuje jako status
`impl-review-ci/verdict`: APPROVED, NEEDS ATTENTION albo REJECTED. REJECTED blokuje merge, chyba że PR ma etykietę
`impl-review-override`. Uwierzytelnienie to token subskrypcji (`claude setup-token`), bez płatnego API. Skill jest
brany z `origin/main`, więc PR nie może podmienić własnego recenzenta.

| | `impl-review` | `ai-cr` |
| --- | --- | --- |
| Pytanie | czy zrobiono to, co zaplanowano, i czy to działa | czy kod w diffie jest dobry |
| Wejście | plan, repozytorium, testy, baza | tytuł, opis, diff |
| Silnik | Claude Code (Opus), do 60 tur, do 45 min | jedno wywołanie modelu z OpenRouter, do 10 min |
| Wynik | raport w repo, komentarz, status commita | komentarz, etykieta, check |
| Obejście bramki | etykieta `impl-review-override` | brak (check nie jest wymagany) |

## 3. Wybór modelu na podstawie evali

promptfoo (`ai-reviewer/promptfooconfig.yaml`): trzy diffy ze stacku projektu na trzech modelach. Pierwszy to
przepisany `budgetAlert` z trzema celowymi błędami, drugi to SQL injection w wyszukiwarce admina, trzeci to bezpieczna
zmiana etykiety, która ma przejść. Oceniają je asercja na werdykt i `llm-rubric` z innym modelem jako sędzią.

| Model | Testy | Koszt 3 diffów | Średni czas |
| --- | --- | --- | --- |
| `openai/gpt-5.6-luna` | 3/3 | $0.0022 | 4,5 s |
| `deepseek/deepseek-v4.1-flash` | 3/3 | $0.0026 | 6,1 s |
| `z-ai/glm-5.3` | 2/3 | $0.0332 | 18,5 s |

Domyślny model to `openai/gpt-5.6-luna`, a zapasowy `deepseek/deepseek-v4.1-flash`. Model zmienia się bez zmiany
kodu, zmienną repozytorium `AI_REVIEW_MODEL`. Przebieg kontrolny po dopisaniu reguł projektu do kryteriów dał 9/9
i nie zmienił żadnego werdyktu.

## 4. Delegowanie zaplanowanej pracy (M5L5)

**S-20: własne progi alertu budżetowego** (FR-017) przeszedł w osobnej sesji Claude Code przez
`/goal` + `/10x-goal-implement`, równolegle z S-19 realizowanym przez `/10x-tdd`. Każdy commit fazy ma trailer
`Run: /goal + /10x-goal-implement` (`b1509c8`, `5236447`, `6e80378`), więc przebieg bez nadzoru widać w historii gita.

- **Kontrakt zadania:** zatwierdzony `plan.md` z trzema fazami (API → frontend → test w przeglądarce
  i dokumentacja). Każda faza kończy się zielonym pełnym zestawem testów swojej aplikacji, bo agent commituje po
  każdej.
- **Zielony przebieg nie zamknął zmiany:** potem był lokalny `/10x-impl-review` (APPROVED, 2 ostrzeżenia
  i 3 obserwacje poprawione w `6771d10`) i ręczna checklista. Wiersze 3.3–3.4, czyli wygląd w trzech szerokościach
  i stan alarmowy, potwierdziłem sam przed merge'em.

**Bramki, na które spada praca agenta.** `ci.yml` sprawdza każdą gałąź poza `main`:
- testy obu aplikacji, frontend w dwóch strefach czasowych;
- e2e API na Postgresie z collation produkcji;
- testy w przeglądarce (Playwright);
- shellcheck skryptów wdrożenia;
- testy agenta przeglądu.

Merge do `main` uruchamia `deploy-*.yml`: wdrożenie z kopią bazy, migracjami, health-checkiem i automatycznym
powrotem do poprzedniej wersji.

## 5. Decyzje, które należą do mnie

Kryteria agenta `ai-cr` przeczytałem i zaakceptowałem dopiero po dopisaniu do nich reguł tego projektu. Bez nich
model oceniałby kod według ogólnych zasad i nie znałby pułapek tego projektu, np. sortowania
tekstu bez `COLLATE`, które wychodzi dopiero na produkcyjnym `C.UTF-8`. Model wybrałem z macierzy evali, a nie z
nazwy: wygrał najtańszy i najszybszy, a różnicę do drugiego uznałem za rozrzut jednego przebiegu, więc zostawiłem go
jako zapasowy. Checku `ai-cr` świadomie nie dodałem do wymaganych w regule `protect-main`. Agent widzi tylko diff
i może się mylić, a bramki bez możliwości obejścia nie chciałem opierać na jednym wywołaniu modelu.

`impl-review` w CI działał na pierwszych PR-ach opartych na planie, a po PR #76 (S-12) przeniosłem go do lokalnej sesji
przed archiwizacją zmiany. Commit z raportem i `[skip ci]` wymagał obejść, żeby wymagane checki w ogóle się uruchomiły
(ponowne uruchomienie `ci.yml` i job `pr-statuses` przepisujący wyniki na statusy commita). Otwarcie PR-a od razu
z etykietą anulowało właściwy przegląd, a raz agent nie zdołał wypchnąć raportu. Lokalny `/10x-impl-review` daje ten
sam raport w tym samym miejscu i pozwala od razu poprawić uwagi, więc koszt obsługi wersji w CI przestał się opłacać.
Workflow zostawiłem w repozytorium jako działającą konfigurację.

Przebieg `/goal` wybrałem dla slice'u o jasnym kontrakcie i bez kroków ręcznych w środku faz, a slice'y, w których
liczyła się kolejność testów, prowadziłem sam przez `/10x-tdd`. Uwag z przeglądu samego agenta `ai-cr` (F1–F11
w `context/changes/ai-code-review/follow-ups/review-fixes.md`, m.in. budowanie agenta z `origin/main` zamiast z PR-a
i przypięcie akcji po SHA) nie wdrożyłem w tej zmianie. Zostały jako osobna lista, bo agent działa poprawnie na
prawdziwych PR-ach, a te poprawki utwardzają go na wypadek PR-ów od osób z zewnątrz, których w tym projekcie nie ma.
