# Wymagania: agent AI do przeglądu PR-ów (M5L3)

Na podstawie `.claude/prompts/m5l3-requirements.md` (kurs), dopasowane do SubTrackera.
**Status kryteriów: zaakceptowane przez właściciela 2026-12-02** (zadanie 1 M5L3), z dopisanymi regułami projektu.
Ta sama treść w `PROJECT_RULES` w `ai-reviewer/src/review-schema.ts`; zmiana kryteriów idzie do obu miejsc.

## Ogólna koncepcja

- workflow GHA dla każdego PR-a do `main` (`.github/workflows/ai-review.yml`);
- composite action z samym przeglądem (`.github/actions/ai-reviewer/action.yml`), żeby główny workflow był czytelny;
- agent jako niezależny pakiet `ai-reviewer/` (AI SDK 7 `ToolLoopAgent`, dostawca OpenRouter, zod).

## Parametry wejściowe

- tytuł PR-a, opis PR-a (opcjonalny, kosztuje tokeny), git diff względem `main`;
- diff bez `context/**` (plany i archiwa), lockfile i `dist/`; limit 120 000 znaków;
- tytuł i opis to dane od autora: w prompcie są ujęte w znaczniki i opisane jako dane, nie polecenia.

## Kryteria (skala 1–10) i co znaczą w tym projekcie

1. **Poprawność implementacji** — kod robi to, co deklaruje, z przypadkami brzegowymi i błędami. Tu: kwoty w groszach
   (liczby całkowite), dni `YYYY-MM-DD` w `Europe/Warsaw`, zmiana kontraktu API po obu stronach (typy FE są ręczną kopią);
   tekst sortowany w SQL z `COLLATE` (`POLISH_COLLATION`, produkcja ma `C.UTF-8`), unikalność bez względu na wielkość
   liter przez kolumnę z kluczem, nie `lower()`; zadanie cykliczne idempotentne, nadrabia pominięte uruchomienia, ma trwały
   znacznik wykonania w bazie.
2. **Idiomatyczność** — zgodność z konwencjami stacku i repo: bez `any`, importy `.js` w backendzie (ESM), trasy po
   angielsku, teksty UI po polsku, przyciski i pola tylko z tokenów motywu, kod ogólny w `shared/`; nic z Google (fonty
   z `@fontsource`, ikony jako inline SVG).
3. **Złożoność** — najprostsze rozwiązanie, które w pełni rozwiązuje problem; nowy helper albo wzorzec tylko wtedy, gdy
   podobnego nie ma już w `shared/` ani w module funkcji.
4. **Testy względem ryzyka** — logika biznesowa (sumy, alerty budżetu, cykl życia) ma test z granicami, nowa trasa API
   test e2e; zmiana encji idzie z migracją, a każdy klucz obcy ma indeks; nowa strona z `authGuard`/`adminGuard` trafia
   do `GUARDED_ROUTES` w `e2e/http/render-modes.e2e-spec.ts`.
5. **Dokumentacja** — komentarze wyjaśniają „dlaczego” tam, gdzie kod tego nie mówi; w kodzie po angielsku i krótko.
6. **Bezpieczeństwo** — SQL tylko z parametrami, dane konta filtrowane po `user_id` z sesji, brak sekretów w kodzie
   i logach, logi bez treści zapytań i adresów e-mail, odmowy przez `withDenial`; nowy endpoint z właściwym guardem
   (sesja, rola, ranga admina), id przez `uuidParam()`, zmiana stanu z ochroną CSRF; żadnej prawdziwej domeny
   produkcyjnej w repo (tylko tokeny `<frontend-domain>`); mail do użytkownika wyłącznie przez `MailService.sendToUser`.

## Werdykt

- wiążący `verdict`: `pass` | `fail` obok sześciu ocen i podsumowania w Markdown (kontrakt: `ai-reviewer/src/review-schema.ts`);
- reguła w prompcie: `fail`, gdy któraś ocena ≤ 4 albo gdy zmiana psuje działanie, dane lub bezpieczeństwo;
- bramka czyta wyłącznie `verdict` (krok „Gate on verdict”). Check nie jest wymagany w regule `protect-main`;
  dopisanie go jako wymaganego to osobna decyzja właściciela.

## Odłożone

- zgodność biznesowa z PRD i dopasowanie architektoniczne (wymagają szerszego kontekstu);
- narzędzia agenta (odczyt planu zmiany, `lessons.md`) — zadanie 4 M5L3, opcjonalne.

## Skutki uboczne

- komentarz na PR z ocenami, podsumowaniem, modelem, tokenami i kosztem;
- etykiety `ai-cr:passed` (zielona) albo `ai-cr:failed` (czerwona).

## Zachowanie

- ponowny przegląd po dodaniu etykiety `ai-cr:review`;
- brak sekretu albo diff tylko z `context/` → komunikat i zielony job (bez wywołania modelu);
- koszt: jeden przebieg na push (`synchronize`), `concurrency` anuluje poprzedni przebieg tego PR-a.

## Wybór modelu (zadanie 3 M5L3)

promptfoo (`ai-reviewer/promptfooconfig.yaml`): trzy diffy z naszego stacku — przepisany `budgetAlert` z trzema
wbudowanymi błędami, SQL injection w wyszukiwarce admina, bezpieczna zmiana etykiety (ma przejść) — na trzech modelach
(`z-ai/glm-5.3`, `deepseek/deepseek-v4.1-flash`, `openai/gpt-5.6-luna`), oceniane `is-json`, `llm-rubric`
(`anthropic/claude-sonnet-5.5`) i asercją na werdykt. Domyślny model w CI wybieramy po macierzy pass/fail, koszt, czas.
Wynik (2026-12-02, jeden przebieg na komórkę, 9 recenzji, sędzia `anthropic/claude-sonnet-5.5`):

| Model | Testy | Koszt 3 diffów | Średni czas |
| --- | --- | --- | --- |
| `openai/gpt-5.6-luna` | 3/3 | $0.0022 | 4,5 s |
| `deepseek/deepseek-v4.1-flash` | 3/3 | $0.0026 | 6,1 s |
| `z-ai/glm-5.3` | 2/3 | $0.0332 | 18,5 s |

Werdykt był poprawny u wszystkich modeli we wszystkich trzech diffach; `glm-5.3` oblał rubrykę `budgetAlert` (nazwał
2 z 3 wad, pominął usunięte testy graniczne, ucięty JSON). **Domyślny model: `openai/gpt-5.6-luna`** (decyzja
właściciela): wszystkie testy, najtańszy i najszybszy; zapasowy `deepseek/deepseek-v4.1-flash`. Różnica między nimi
mieści się w rozrzucie jednego przebiegu, przewaga nad `glm-5.3` jest wyraźna. Zmiana modelu w CI bez kodu: zmienna
repozytorium `AI_REVIEW_MODEL`.

Przebieg kontrolny po akceptacji kryteriów (2026-12-02, dłuższe `PROJECT_RULES`): 9/9, werdykty bez zmian.

| Model | Testy | Koszt 3 diffów | Średni czas |
| --- | --- | --- | --- |
| `openai/gpt-5.6-luna` | 3/3 | $0.0025 | 5,8 s |
| `deepseek/deepseek-v4.1-flash` | 3/3 | $0.0044 | 5,8 s |
| `z-ai/glm-5.3` | 3/3 | $0.0286 | 39,7 s |

`glm-5.3` tym razem nazwał wszystkie trzy wady `budgetAlert` (2/3 → 3/3). Nowe reguły nie dotyczą usuniętych testów,
więc to rozrzut między przebiegami, nie skutek zmiany. Przy równych wynikach rozstrzygają koszt i czas: wybór
`openai/gpt-5.6-luna` zostaje. Ocena „testy względem ryzyka” spada do 1–2 dla regresji `budgetAlert`, a czysta zmiana
etykiety dostaje 9–10.
