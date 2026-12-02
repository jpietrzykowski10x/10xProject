# Review fixes queued from `reviews/impl-review.md` (2026-12-02)

One follow-up change after PR #104 is merged (branch from `origin/main`). Details, locations and reasons are in the
report; this is the work list.

## Code and workflow (F1–F4, F6–F10)

- [ ] **F1** Build and run the agent from `origin/main` (as `impl-review.yml` takes its skill with `git archive`); the PR
  supplies only the diff, title and body. Note in the README how a change to `ai-reviewer/` itself gets reviewed.
- [ ] **F2** Move `concurrency` from workflow to job level in `ai-review.yml`.
- [ ] **F3** `GH_TOKEN` only on the "Comment and label" step; `persist-credentials: false` on checkout.
- [ ] **F4** After parsing, force `verdict = fail` when the lowest score is ≤ 4 (tighten only); validate integer 1–10 in
  code; unit tests for both.
- [ ] **F6** Nonce delimiters (or escaped closing tags) for title, body and diff; say that code comments in the diff are
  data.
- [ ] **F7** `if: failure()` step: remove `ai-cr:passed` / `ai-cr:review`, post a short "review failed" note.
- [ ] **F8** `maxOutputTokens`, `stopWhen: stepCountIs(1)`, `AbortSignal.timeout`; cap the PR body; skip the model when
  the prepared diff is empty; one sticky comment; keep promptfoo out of the review install.
- [ ] **F9** Replace `is-json` with a schema check (or drop it); `llm-rubric` for the clean-label fixture.
- [ ] **F10** Pin actions by SHA, `defaults.run.shell: bash`, job name `ai-review`, type-check the specs.
- [ ] **F11** (first CI run, PR #104, 2026-12-02) The comment shows the score table twice: once from `format.ts`, once
  inside the model's `summary`. Tell the model in the prompt/schema that the summary carries no score table.

## Owner (F5)

- [x] Read and accept (or edit) the six criteria in `requirements.md` and `PROJECT_RULES`; remove the "szkic" note. (2026-12-02: accepted with added project rules)
- [x] `npm run eval` locally; choose the default model from the matrix; record it in `requirements.md` and the README. (2026-12-02: `openai/gpt-5.6-luna`)
- [x] Screenshots for 10xChampion: pipeline view with the job, job logs, the LLM comment on a PR. (2026-12-02: PR #104, run 46932431417)
