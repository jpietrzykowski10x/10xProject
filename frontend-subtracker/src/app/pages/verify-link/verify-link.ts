import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { PublicLayout } from '../../layout/public-layout/public-layout';
import { accountBlockedContact } from '../../auth/account-blocked';
import { AuthService } from '../../auth/auth.service';
import { SignInCompletion } from '../../auth/sign-in-completion';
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
  private readonly completion = inject(SignInCompletion);
  private readonly fragment = new URLSearchParams(inject(ActivatedRoute).snapshot.fragment ?? '');
  private readonly token = this.fragment.get('token');

  // The link of a registration with a password (S-22): using it turns that password on. The mark
  // only changes the words here; the API decides by the token alone.
  protected readonly activation = this.fragment.get('activation') === 'password';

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
      next: () =>
        this.completion.complete('VerifyLink').subscribe((stored) => {
          if (!stored) {
            this.state.set('cookieRejected');
          }
        }),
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
}
