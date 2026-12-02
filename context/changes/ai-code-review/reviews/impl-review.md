<!-- IMPL-REVIEW-REPORT -->
# Implementation Review: Agent AI do przeglądu PR-ów w CI (10xChampion, M5L2–M5L3)

- **Plan**: none — reviewed against `context/changes/ai-code-review/requirements.md` (the change has no plan.md)
- **Scope**: Full change (commit 4cd6fe8)
- **Reviewed phases**: none (no plan phases; requirements sections reviewed: all)
- **Date**: 2026-12-02
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 5 warnings, 5 observations

## Verdicts

| Dimension | Verdict |
|-----------|---------|
| Plan Adherence | WARNING |
| Scope Discipline | PASS |
| Safety & Quality | WARNING |
| Architecture | PASS |
| Pattern Consistency | WARNING |
| Success Criteria | PASS |

Requirements matched: workflow on PRs into `main`, composite action, `ai-reviewer/` package (AI SDK 7 ToolLoopAgent, OpenRouter, zod, no tools), diff filters (`context/**`, `package-lock.json`, `dist/`, 120 000 chars), title/body as data via env (no script injection, `pull_request` not `_target`), six criteria with project meanings, binding `verdict`, labels, `ai-cr:review` re-run, no-secret / context-only skip, three fixtures × three models, `llm-rubric` with claude-sonnet-5.5. Checks: `npm test` 8/8, `npm run build` and `tsc --noEmit` exit 0 (evals not run: need an OpenRouter key). Evidence for 10xChampion (pipeline run, job logs, LLM comment) still pending: no run with the secret yet (GitHub Actions outage 2026-12-02).

## Findings

### F1 — PR-controlled agent code runs with the secret and a write token

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: .github/actions/ai-reviewer/action.yml (checkout of the PR, `npm ci`, build), .github/workflows/ai-review.yml
- **Detail**: The prompt, schema, CLI and `npm ci` install scripts come from the PR checkout and run with `LLM_PROVIDER_API_KEY` and a `pull-requests`/`issues: write` token. A same-repo PR can change `review-schema.ts`/`cli.ts` to always pass or send the key elsewhere. Fork PRs are safe (no secret → notice and pass). Today only the owner pushes, and the check is not required.
- **Fix A ⭐ Recommended**: Build the agent and action from `origin/main` (as `impl-review.yml` takes its skill with `git archive origin/main`); use only the PR's diff as input.
  - Strength: The gate cannot be rewritten by the PR it judges; same pattern already in the repo.
  - Tradeoff: A change to the agent itself is reviewed by the previous version until merged.
  - Confidence: HIGH — standard pattern for secret-holding PR workflows.
  - Blind spot: Bootstrapping a first change to `ai-reviewer/` needs a note.
- **Fix B**: Accept for a solo repo; document the risk in requirements.md and revisit before making the check required.
  - Strength: No work now.
  - Tradeoff: Gate integrity depends on who can push.
  - Confidence: MEDIUM — fine while solo.
  - Blind spot: Collaborators added later.
- **Decision**: QUEUED — Fix A (build the agent from origin/main), follow-ups/review-fixes.md

### F2 — Workflow-level concurrency lets any label cancel a review

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: .github/workflows/ai-review.yml:19-21 with :25
- **Detail**: `concurrency` is evaluated before the job's `if`, so adding any label (e.g. `impl-review`) starts a run that cancels the review in progress and is itself skipped; `gh pr create --label X` sends opened+labeled, so the PR gets no review. A skipped job counts as success if the check is ever made required. `impl-review.yml:83` documents the same effect.
- **Fix**: Move `concurrency` to the job (as `impl-review.yml:32`), so only runs that pass the `if` join the group.
- **Decision**: QUEUED — follow-ups/review-fixes.md

### F3 — GH_TOKEN and checkout credentials reach every step

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: .github/workflows/ai-review.yml (job-level `env.GH_TOKEN`, `actions/checkout`)
- **Detail**: `GH_TOKEN` is in the job env, so `npm ci`, the build and the agent see it; `actions/checkout` keeps credentials (`persist-credentials` defaults to true).
- **Fix**: Set `GH_TOKEN` only on the "Comment and label" step and add `persist-credentials: false` to checkout.
- **Decision**: QUEUED — follow-ups/review-fixes.md

### F4 — The gate trusts the model's verdict; scores are not validated

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: ai-reviewer/src/review-schema.ts:34-35, ai-reviewer/src/reviewer.ts:53, ai-reviewer/src/format.ts:25-27
- **Detail**: "Any score ≤ 4 → fail" lives only in the prompt (requirements: "reguła w prompcie"); `lowestScore` is used only in tests, so a `pass` with a score of 3 (or a verdict steered by a comment in the diff) passes the gate. Scores are bare `z.number()`: 0, 11 or 7.5 parse.
- **Fix**: After parsing, force `verdict = fail` when `lowestScore <= 4` (it may only tighten), and validate integer 1–10 in code; add unit tests for both.
- **Decision**: QUEUED — follow-ups/review-fixes.md

### F5 — Owner items left open: criteria draft and default model before evals

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Plan Adherence
- **Location**: context/changes/ai-code-review/requirements.md:4, :59; ai-reviewer/src/reviewer.ts:9; ai-reviewer/README.md:23,47
- **Detail**: requirements.md still says "Status kryteriów: szkic do akceptacji właściciela" (M5L3 task 1: the six criteria must be the owner's) and "do uzupełnienia po pierwszym `npm run eval`" for the model, while `DEFAULT_MODEL = 'z-ai/glm-5.3'` and the README present it as chosen.
- **Fix**: Owner reads and accepts (or edits) the six criteria and removes the "szkic" note; run `npm run eval` locally, pick the default model from the matrix (pass/fail, cost, latency) and record the choice in requirements.md and README (change `DEFAULT_MODEL` if the matrix says so).
  - Strength: Closes M5L3 tasks 1 and 3 with evidence that is the owner's.
  - Tradeoff: Needs the owner's time and a few cents of evals.
  - Confidence: HIGH — the lesson asks for exactly this.
  - Blind spot: Eval results not seen yet.
- **Decision**: OWNER — accept criteria, run evals, record the model choice

### F6 — Prompt frame tags are not escaped

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: ai-reviewer/src/prompts.ts:18-20
- **Detail**: Title, body and diff sit in fixed `<title>`/`<description>`/`<diff>` tags; a literal closing tag in the content can forge structure. The "data, not instructions" line covers title and body, only implicitly the diff.
- **Fix**: Random nonce in the delimiters (or escape closing tags) and state that code comments in the diff are data too.
- **Decision**: QUEUED — follow-ups/review-fixes.md

### F7 — A failed review leaves stale labels and no note

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: .github/workflows/ai-review.yml ("Comment and label" runs only with a verdict)
- **Detail**: On a model/API error the job is red (correct), but an earlier `ai-cr:passed` stays and `ai-cr:review` is not removed, so re-adding it fires no `labeled` event.
- **Fix**: An `if: failure()` step that removes `ai-cr:passed`/`ai-cr:review` and posts a short "review failed" note.
- **Decision**: QUEUED — follow-ups/review-fixes.md

### F8 — Cost and noise bounds

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: ai-reviewer/src/reviewer.ts:37-43, ai-review.yml (empty-diff check, `gh pr comment`), .github/actions/ai-reviewer/action.yml (`npm ci`)
- **Detail**: No `maxOutputTokens`, step cap or timeout (only the 10-min job timeout); PR body uncapped; a lockfile/dist-only PR still calls the model with "(pusty diff)"; a new comment on every push; `npm ci` installs promptfoo on every review run.
- **Fix**: `maxOutputTokens` + `stopWhen: stepCountIs(1)` + `AbortSignal.timeout`, cap the body, skip when the prepared diff is empty, one sticky comment (`gh pr comment --edit-last` with fallback), keep promptfoo out of the review install.
- **Decision**: QUEUED — follow-ups/review-fixes.md

### F9 — Evals: `is-json` checks nothing, clean fixture has no rubric

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: ai-reviewer/promptfooconfig.yaml:36,51,59-66; ai-reviewer/evals/reviewer-provider.mjs:22
- **Detail**: The provider returns `JSON.stringify(run.review)`, so `is-json` always passes; the clean-label fixture has only `is-json` and the verdict check.
- **Fix**: Replace `is-json` with a schema check (or drop it) and add an `llm-rubric` to the clean-label fixture (e.g. "no false findings").
- **Decision**: QUEUED — follow-ups/review-fixes.md

### F10 — Workflow and TS conventions

- **Severity**: OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: .github/workflows/ai-review.yml, .github/actions/ai-reviewer/action.yml, ai-reviewer/tsconfig.json
- **Detail**: `impl-review.yml` (the other secret-holding workflow) pins actions by SHA, ai-review uses `@v5`; no `defaults.run.shell: bash` unlike the other workflows; generic job name `review` for a future required check; `*.spec.ts` excluded from tsc and vitest does not type-check.
- **Fix**: Pin by SHA, add the shell default, rename the job to `ai-review`, type-check the specs (`tsc --noEmit` with a spec tsconfig).
- **Decision**: QUEUED — follow-ups/review-fixes.md
