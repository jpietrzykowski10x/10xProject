import { SCORE_FIELDS, type Review } from './review-schema.js';
import type { ReviewRun } from './reviewer.js';

// The PR comment: verdict, the six scores as a table, the model's summary and a footer with
// model, tokens and cost, so the team sees what each review costs.
export function formatComment(run: ReviewRun): string {
  const { review } = run;
  const icon = review.verdict === 'pass' ? '✅' : '❌';
  const rows = SCORE_FIELDS.map(([key, label]) => `| ${label} | ${review[key]}/10 |`);
  const cost = run.costUsd === undefined ? 'brak danych' : `$${run.costUsd.toFixed(4)}`;
  return [
    `## 🤖 AI Code Review: ${icon} ${review.verdict}`,
    '',
    '| Kryterium | Ocena |',
    '|---|---|',
    ...rows,
    '',
    review.summary.trim(),
    '',
    `<sub>Model: \`${run.model}\` · tokeny: ${run.inputTokens ?? '?'} → ${run.outputTokens ?? '?'} · koszt: ${cost} · ${(run.durationMs / 1000).toFixed(1)} s</sub>`,
    '',
  ].join('\n');
}

export function lowestScore(review: Review): number {
  return Math.min(...SCORE_FIELDS.map(([key]) => review[key]));
}
