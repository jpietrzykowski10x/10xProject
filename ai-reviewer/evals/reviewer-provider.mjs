// promptfoo custom provider: runs the real review agent from dist/ (npm run build first),
// so the evals test the same code, prompt and schema as the CI job; only the model changes.
import { createReviewer } from '../dist/reviewer.js';

export default class ReviewerProvider {
  constructor(options) {
    this.model = options.config.model;
    this.label = options.label ?? `reviewer:${this.model}`;
  }

  id() {
    return this.label;
  }

  async callApi(_prompt, context) {
    const apiKey = process.env.OPENROUTER_API_KEY ?? process.env.LLM_PROVIDER_API_KEY;
    if (!apiKey) return { error: 'Set OPENROUTER_API_KEY' };
    try {
      const reviewer = createReviewer({ apiKey, model: this.model });
      const run = await reviewer.review({ title: context.vars.title, diff: context.vars.diff });
      return {
        output: JSON.stringify(run.review),
        tokenUsage: {
          prompt: run.inputTokens,
          completion: run.outputTokens,
          total: (run.inputTokens ?? 0) + (run.outputTokens ?? 0),
        },
        cost: run.costUsd,
      };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }
}
