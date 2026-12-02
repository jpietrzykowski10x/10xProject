# ai-reviewer

[Polski](#polski) · [English](#english)

---

## Polski

Agent AI do przeglądu pull requestów SubTrackera (10xDevs, moduł 5: lekcje 2 i 3). Niezależny pakiet npm, jak obie aplikacje: polecenia `npm` uruchamiasz w tym katalogu.

**Jak działa.** `ToolLoopAgent` z AI SDK 7 na modelu z OpenRouter dostaje tytuł PR-a i diff, ocenia zmianę w sześciu kryteriach (skala 1–10) i zwraca wiążący werdykt `pass`/`fail` z podsumowaniem. Kształt odpowiedzi wymusza schemat zod (`src/review-schema.ts`, structured output): ten sam kontrakt czytają CLI w CI, komentarz na PR i evale promptfoo. Kryteria i zasady projektu: [`context/changes/ai-code-review/requirements.md`](../context/changes/ai-code-review/requirements.md).

| Plik | Rola |
|---|---|
| `src/review-schema.ts` | prompt systemowy z zasadami projektu, schemat sześciu ocen, werdykt |
| `src/reviewer.ts` | agent (`createReviewer`), tokeny i koszt z OpenRouter |
| `src/diff.ts` | pomija `context/`, lockfile i `dist/`, obcina diff do 120 000 znaków |
| `src/prompts.ts` | treść PR-a jako dane (osłona przed poleceniami w tytule i opisie) |
| `src/format.ts` | komentarz na PR: werdykt, tabela ocen, model, tokeny, koszt |
| `src/cli.ts` | wejście dla CI: `DIFF_FILE`, `PR_TITLE`, `PR_BODY`, `LLM_PROVIDER_API_KEY`, `REVIEW_MODEL`, `COMMENT_FILE` |
| `promptfooconfig.yaml`, `evals/` | te same diffy, ten sam agent, trzy modele |

**W CI.** `.github/workflows/ai-review.yml` uruchamia agenta na każdym PR-ze do `main` przez akcję `.github/actions/ai-reviewer`: komentarz z ocenami, etykieta `ai-cr:passed` albo `ai-cr:failed`, a przy `fail` czerwony check. Ponowny przegląd: dodaj etykietę `ai-cr:review`. Bez sekretu `LLM_PROVIDER_API_KEY` (albo gdy zmieniło się tylko `context/`) job pisze o tym i przechodzi. Model zmienisz zmienną repozytorium `AI_REVIEW_MODEL` (domyślnie `openai/gpt-5.6-luna`, wybrany macierzą evali, zob. `requirements.md`). Job `ai-reviewer` w `ci.yml` buduje pakiet i uruchamia testy jednostkowe, bez wywołań modelu.

**Lokalnie.**

```sh
npm ci
npm test                      # testy jednostkowe, bez sieci
npm run build
# przegląd własnego diffu (klucz tylko w zmiennej środowiskowej, nigdy w pliku w repo):
git diff origin/main...HEAD -- . ':(exclude)context/**' > /tmp/pr.diff
LLM_PROVIDER_API_KEY=... PR_TITLE="mój PR" DIFF_FILE=/tmp/pr.diff node dist/cli.js
# evale: trzy modele na trzech diffach z wbudowanymi błędami
PROMPTFOO_DISABLE_TELEMETRY=1 OPENROUTER_API_KEY=... npm run eval
npx promptfoo view            # macierz wyników: pass/fail, koszt, czas
```

---

## English

AI pull request review agent for SubTracker (10xDevs module 5, lessons 2 and 3). An independent npm package like both apps: run `npm` commands in this directory.

**How it works.** An AI SDK 7 `ToolLoopAgent` on an OpenRouter model gets the PR title and diff, scores the change on six criteria (1–10) and returns a binding `pass`/`fail` verdict with a summary. A zod schema (`src/review-schema.ts`, structured output) enforces the shape; the CI CLI, the PR comment and the promptfoo evals read the same contract. Criteria and project rules: [`context/changes/ai-code-review/requirements.md`](../context/changes/ai-code-review/requirements.md).

**In CI.** `.github/workflows/ai-review.yml` runs the agent on every PR into `main` through the `.github/actions/ai-reviewer` action: a comment with the scores, the label `ai-cr:passed` or `ai-cr:failed`, and a red check on `fail`. Re-run: add the label `ai-cr:review`. Without the secret `LLM_PROVIDER_API_KEY` (or when only `context/` changed) the job says so and passes. Change the model with the repository variable `AI_REVIEW_MODEL` (default `openai/gpt-5.6-luna`, chosen by the eval matrix, see `requirements.md`). The `ai-reviewer` job in `ci.yml` builds the package and runs the unit tests, without model calls.

**Locally.** `npm ci`, `npm test` (no network), `npm run build`, then `LLM_PROVIDER_API_KEY=... PR_TITLE=... DIFF_FILE=... node dist/cli.js`. Evals: `PROMPTFOO_DISABLE_TELEMETRY=1 OPENROUTER_API_KEY=... npm run eval`, then `npx promptfoo view`. Keep the key in the environment only, never in a file in the repository.
