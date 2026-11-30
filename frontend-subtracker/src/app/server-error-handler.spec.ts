import { ErrorHandler } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ServerErrorHandler } from './server-error-handler';
import { ErrorReporter } from './shared/error-reporter';

// The oracle: a component error during a server render goes to the ErrorReporter as `Render`,
// which on the server writes the SSR log line (ServerErrorReporter, its own spec).

it('reports an error of a render as Render', () => {
  const report = vi.fn<(context: string, error: unknown) => void>();
  TestBed.configureTestingModule({
    providers: [
      { provide: ErrorHandler, useClass: ServerErrorHandler },
      { provide: ErrorReporter, useValue: { report } },
    ],
  });
  const error = new TypeError('x is not a function');

  TestBed.inject(ErrorHandler).handleError(error);

  expect(report).toHaveBeenCalledExactlyOnceWith('Render', error);
});
