// CI entry point. Reads the diff from DIFF_FILE and PR_TITLE / PR_BODY from the environment
// (untrusted PR text never goes through the command line), prints the run as JSON on stdout
// and writes the PR comment to COMMENT_FILE when given. Exit code 2 = the agent failed.
import { readFileSync, writeFileSync } from 'node:fs';
import { formatComment } from './format.js';
import { createReviewer, DEFAULT_MODEL } from './reviewer.js';

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`ai-reviewer: missing ${name}`);
    process.exit(2);
  }
  return value;
}

try {
  const reviewer = createReviewer({
    apiKey: required('LLM_PROVIDER_API_KEY'),
    model: process.env.REVIEW_MODEL || DEFAULT_MODEL,
  });
  const run = await reviewer.review({
    title: required('PR_TITLE'),
    body: process.env.PR_BODY,
    diff: readFileSync(required('DIFF_FILE'), 'utf8'),
  });
  if (process.env.COMMENT_FILE) writeFileSync(process.env.COMMENT_FILE, formatComment(run));
  console.error(
    `ai-reviewer: ${run.model} verdict=${run.review.verdict} tokens=${run.inputTokens}/${run.outputTokens} cost=${run.costUsd ?? 'n/a'} ${run.durationMs}ms`,
  );
  process.stdout.write(`${JSON.stringify(run)}\n`);
} catch (error) {
  // The message only: an SDK error may carry the request with headers.
  console.error(`ai-reviewer: review failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
