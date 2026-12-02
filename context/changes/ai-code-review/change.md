---
change_id: ai-code-review
title: Agent AI do przeglądu PR-ów w CI (10xChampion, M5L2–M5L3)
status: impl_reviewed
created: 2026-12-02
updated: 2026-12-02
archived_at: null
---

## Notes

Ścieżka 10xChampion: pipeline review kodu (M5L2 + M5L3). Własny agent (`ai-reviewer/`, AI SDK 7
ToolLoopAgent + OpenRouter + zod), composite action `.github/actions/ai-reviewer`, workflow
`.github/workflows/ai-review.yml`, evale promptfoo na trzech modelach. Wymagania i kryteria:
`requirements.md`. Dowód do formularza: zrzuty (widok pipeline'u z jobem, logi joba, komentarz LLM
na PR) — po ustawieniu sekretu `LLM_PROVIDER_API_KEY` i pierwszym PR-ze.
