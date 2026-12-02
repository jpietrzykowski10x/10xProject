import { describe, expect, it } from 'vitest';
import { prepareDiff } from './diff.js';

const file = (path: string, body = '+x\n') =>
  `diff --git a/${path} b/${path}\nindex 1..2 100644\n--- a/${path}\n+++ b/${path}\n@@ -0,0 +1 @@\n${body}`;

describe('prepareDiff', () => {
  it('keeps source files and drops context docs, lockfiles and build output', () => {
    const diff =
      file('backend-subtracker/src/a.ts') +
      file('context/changes/x/plan.md') +
      file('frontend-subtracker/package-lock.json') +
      file('ai-reviewer/dist/cli.js');
    const out = prepareDiff(diff);
    expect(out.text).toContain('backend-subtracker/src/a.ts');
    expect(out.text).not.toContain('context/changes');
    expect(out.skippedFiles).toEqual([
      'context/changes/x/plan.md',
      'frontend-subtracker/package-lock.json',
      'ai-reviewer/dist/cli.js',
    ]);
    expect(out.truncated).toBe(false);
  });

  it('cuts the diff at the limit and says so', () => {
    const out = prepareDiff(file('src/big.ts', `+${'a'.repeat(500)}\n`), 100);
    expect(out.truncated).toBe(true);
    expect(out.text).toContain('[diff obcięty do 100 znaków]');
    expect(out.text.length).toBeLessThan(200);
  });

  it('returns an empty text for an empty diff', () => {
    expect(prepareDiff('')).toEqual({ text: '', skippedFiles: [], truncated: false });
  });
});
