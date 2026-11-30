import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ErrorReporter } from './error-reporter';

// The oracle is the rule "one console line with the context and the description, the raw error
// next to it for the visitor's own console".

it('writes one console line with the context, the description and the raw error', () => {
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const error = new HttpErrorResponse({ status: 500, url: 'http://localhost:3000/budget?x=1' });

    TestBed.inject(ErrorReporter).report('Budget', error);

    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledWith('[Budget] HTTP 500 /budget', error);
  } finally {
    consoleError.mockRestore();
  }
});

it('writes nothing for a 401, which the session-expired interceptor already handles', () => {
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    TestBed.inject(ErrorReporter).report(
      'Subscriptions',
      new HttpErrorResponse({ status: 401, url: 'http://localhost:3000/subscriptions' }),
    );

    expect(consoleError).not.toHaveBeenCalled();
  } finally {
    consoleError.mockRestore();
  }
});

// L-N10: GET /auth/session answers a signed-out visitor with `user: null`, so a 401 from it is a
// fault the caller marks as unexpected; it is then reported like any other error.
it('writes a 401 the caller marks as unexpected', () => {
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const error = new HttpErrorResponse({ status: 401, url: 'http://localhost:3000/auth/session' });

    TestBed.inject(ErrorReporter).report('authGuard', error, { unexpected401: true });

    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledWith('[authGuard] HTTP 401 /auth/session', error);
  } finally {
    consoleError.mockRestore();
  }
});
