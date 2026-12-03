import { inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, map, Observable, of, tap } from 'rxjs';
import { ErrorReporter } from '../shared/error-reporter';
import { AuthService } from './auth.service';

// The last step of every sign-in (e-mail link, password), after the API accepted it.
@Injectable({ providedIn: 'root' })
export class SignInCompletion {
  private readonly auth = inject(AuthService);
  private readonly reporter = inject(ErrorReporter);
  private readonly router = inject(Router);

  // The API has set the session cookie, but a browser that blocks cookies for the API drops it
  // without a word, and the visitor would land on /sign-in with no explanation (L-N3). Asking for
  // the session tells the two apart; it also fills AuthService.currentUser for the next page.
  // Emits true when the list opens and false when the cookie was refused; `context` is the name of
  // the reporting page.
  complete(context: string): Observable<boolean> {
    return this.auth.session().pipe(
      map((user) => user !== null),
      // An outage is not a refused cookie: the list's guard checks the session again and shows
      // /unavailable when the API is down.
      catchError(() => of(true)),
      tap((stored) => {
        if (stored) {
          // replaceUrl takes a used link token out of the address bar and the history.
          void this.router.navigate(['/subscriptions'], { replaceUrl: true });
        } else {
          this.reporter.report(context, new Error('session cookie not stored'));
        }
      }),
    );
  }
}
