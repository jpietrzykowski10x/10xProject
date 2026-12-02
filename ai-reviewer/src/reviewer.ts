// The review agent (M5L2): AI SDK 7 ToolLoopAgent on OpenRouter with structured output.
// Exported so the CLI (CI) and the promptfoo provider (evals) run exactly the same code.
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import { Output, ToolLoopAgent } from 'ai';
import { prepareDiff } from './diff.js';
import { buildUserPrompt } from './prompts.js';
import { REVIEW_SCHEMA, SYSTEM_PROMPT, type Review } from './review-schema.js';

// Chosen from the promptfoo matrix of 2026-12-02 (context/changes/ai-code-review/requirements.md, 'Wybór modelu'):
// 3/3 tests, the cheapest and the fastest of the three models.
export const DEFAULT_MODEL = 'openai/gpt-5.6-luna';

export interface ReviewerOptions {
  apiKey: string;
  model?: string;
}

export interface ReviewRequest {
  title: string;
  body?: string;
  diff: string;
}

export interface ReviewRun {
  review: Review;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  // USD reported by OpenRouter usage accounting; undefined when the provider gives none.
  costUsd?: number;
  durationMs: number;
}

interface OpenRouterMetadata {
  openrouter?: { usage?: { cost?: number } };
}

export function createReviewer({ apiKey, model = DEFAULT_MODEL }: ReviewerOptions) {
  const openrouter = createOpenRouter({ apiKey });
  const agent = new ToolLoopAgent({
    model: openrouter.chat(model, { usage: { include: true } }),
    instructions: SYSTEM_PROMPT,
    output: Output.object({ schema: REVIEW_SCHEMA }),
    temperature: 0,
  });

  return {
    model,
    async review({ title, body, diff }: ReviewRequest): Promise<ReviewRun> {
      const started = Date.now();
      const result = await agent.generate({
        prompt: buildUserPrompt({ title, body, diff: prepareDiff(diff) }),
      });
      const metadata = result.providerMetadata as OpenRouterMetadata | undefined;
      return {
        review: REVIEW_SCHEMA.parse(result.output),
        model,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        costUsd: metadata?.openrouter?.usage?.cost,
        durationMs: Date.now() - started,
      };
    },
  };
}
