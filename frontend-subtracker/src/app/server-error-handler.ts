import { ErrorHandler, inject, Injectable } from '@angular/core';
import { ErrorReporter } from './shared/error-reporter';

// Angular's ErrorHandler on the server (app.config.server.ts): an error thrown by a component while
// a page renders reaches it instead of a bare console.error with the whole error object, and leaves
// one `ERROR [Render]` line of the SSR log through ServerErrorReporter, with the request's method
// and path (never its query) and the stack frames (P-N3).
@Injectable()
export class ServerErrorHandler implements ErrorHandler {
  private readonly reporter = inject(ErrorReporter);

  handleError(error: unknown): void {
    this.reporter.report('Render', error);
  }
}
