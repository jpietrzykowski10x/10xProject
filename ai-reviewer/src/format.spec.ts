import { describe, expect, it } from 'vitest';
import { formatComment, lowestScore } from './format.js';
import type { ReviewRun } from './reviewer.js';

const run: ReviewRun = {
  review: {
    implementationCorrectness: 8,
    idiomaticity: 7,
    complexity: 9,
    testRiskCoverage: 3,
    documentation: 6,
    securitySafety: 10,
    verdict: 'fail',
    summary: 'Brak testu granicy 80 %.\n',
  },
  model: 'z-ai/glm-5.3',
  inputTokens: 1200,
  outputTokens: 300,
  costUsd: 0.00123,
  durationMs: 4200,
};

describe('formatComment', () => {
  it('shows verdict, six scores, summary and the cost footer', () => {
    const comment = formatComment(run);
    expect(comment).toContain('## 🤖 AI Code Review: ❌ fail');
    expect(comment).toContain('| Testy względem ryzyka | 3/10 |');
    expect(comment.match(/\/10 \|/g)).toHaveLength(6);
    expect(comment).toContain('Brak testu granicy 80 %.');
    expect(comment).toContain('koszt: $0.0012 · 4.2 s');
  });

  it('says when the provider gave no cost', () => {
    expect(formatComment({ ...run, costUsd: undefined })).toContain('koszt: brak danych');
  });
});

describe('lowestScore', () => {
  it('returns the weakest criterion', () => {
    expect(lowestScore(run.review)).toBe(3);
  });
});
