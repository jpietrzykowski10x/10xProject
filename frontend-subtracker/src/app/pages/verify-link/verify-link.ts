import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { PublicLayout } from '../../layout/public-layout/public-layout';
import { accountBlockedContact } from '../../auth/account-blocked';
import { AuthService } from '../../auth/auth.service';
import { ErrorReporter } from '../../shared/error-reporter';

type VerifyState =
  | 'ready'
  | 'sending'
  | 'invalid'
  | 'blocked'
  | 'unavailable'
  // The API accepted the link, but the browser did not store the session cookie (L-N3).
  | 'cookieRejected';

@Component({
  selector: 'app-verify-link',
  imports: [MatButton, PublicLayout, RouterLink],
  templateUrl: './verify-link.html',
})
export class VerifyLink {
  private readonly auth = inject(AuthService);
  private readonly reporter = inject(ErrorReporter);
  private readonly router = inject(Router);
  private readonly token = new URLSearchParams(inject(ActivatedRoute).snapshot.fragment ?? '').get(
    'token',
  );

  // The contact address of a 403 account_blocked answer; '' when the API sent none.
  protected readonly blockedContact = signal('');
  protected readonly state = signal<VerifyState>(this.token ? 'ready' : 'invalid');

  constructor() {
    // A link cut short by the mail program, or a page opened by hand; reported so that a template
    // of the mail that lost the fragment shows up (L-N9). The route is client-rendered only.
    if (!this.token) {
      this.reporter.report('VerifyLink', new Error('link without token'));
    }
  }

  // Runs only on the click: mail scanners open the link, and that must not consume the token.
  protected signIn(): void {
    if (!this.token) {
      return;
    }

    this.state.set('sending');
    this.auth.verify(this.token).subscribe({
      next: () => this.confirmSession(),
      // 400 comes from validation of a malformed token, so to the user it is a bad link as well.
      error: (error: HttpErrorResponse) => {
        const contact = accountBlockedContact(error);
        if (contact !== null) {
          this.blockedContact.set(contact);
          this.state.set('blocked');
          return;
        }
        if (error.status === 400 || error.status === 401) {
          this.state.set('invalid');
          return;
        }
        this.reporter.report('VerifyLink', error);
        this.state.set('unavailable');
      },
    });
  }

  // The API has set the session cookie, but a browser that blocks cookies for the API drops it
  // without a word, and the visitor would land on /sign-in with no explanation (L-N3). Asking for
  // the session tells the two apart; it also fills AuthService.currentUser for the next page.
  private confirmSession(): void {
    this.auth.session().subscribe({
      next: (user) => {
        if (user === null) {
          this.reporter.report('VerifyLink', new Error('session cookie not stored'));
          this.state.set('cookieRejected');
          return;
        }
        this.openList();
      },
      // An outage is not a refused cookie: the list's guard checks the session again and shows
      // /unavailable when the API is down.
      error: () => this.openList(),
    });
  }

  // replaceUrl takes the used token out of the address bar and the history.
  private openList(): void {
    void this.router.navigate(['/subscriptions'], { replaceUrl: true });
  }
}
