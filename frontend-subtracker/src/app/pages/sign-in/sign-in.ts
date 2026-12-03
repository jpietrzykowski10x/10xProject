import { HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { FormGroupDirective, NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { MatButton } from '@angular/material/button';
import { MatButtonToggle, MatButtonToggleGroup } from '@angular/material/button-toggle';
import { MatError, MatFormField, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { RouterLink } from '@angular/router';
import { FORM_FIELD_DEFAULTS } from '../../shared/form-field-defaults';
import { PublicLayout } from '../../layout/public-layout/public-layout';
import { accountBlockedContact } from '../../auth/account-blocked';
import { AuthService } from '../../auth/auth.service';
import { signInPasswordValidators } from '../../auth/password-validators';
import { SignInCompletion } from '../../auth/sign-in-completion';
import { ErrorReporter } from '../../shared/error-reporter';
import { PasswordField } from '../../shared/password-field/password-field';
import { emailValidators } from '../../auth/email-validators';

type SignInMode = 'link' | 'password';

type SignInState =
  | 'idle'
  | 'sending'
  | 'sent'
  | 'invalid'
  | 'wrongPassword'
  | 'blocked'
  | 'unavailable'
  // The API accepted the password, but the browser did not store the session cookie (L-N3).
  | 'cookieRejected';

@Component({
  selector: 'app-sign-in',
  providers: [FORM_FIELD_DEFAULTS],
  imports: [
    MatButton,
    MatButtonToggle,
    MatButtonToggleGroup,
    MatError,
    MatFormField,
    MatInput,
    MatLabel,
    PasswordField,
    PublicLayout,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './sign-in.html',
})
export class SignIn {
  private readonly auth = inject(AuthService);
  private readonly completion = inject(SignInCompletion);
  private readonly reporter = inject(ErrorReporter);
  private readonly formDirective = viewChild.required(FormGroupDirective);
  private readonly emailInput = viewChild.required<ElementRef<HTMLInputElement>>('emailInput');

  protected readonly form = inject(NonNullableFormBuilder).group({
    email: ['', emailValidators],
    // Enabled only in the password mode, so a hidden field never blocks the submit.
    password: [{ value: '', disabled: true }, signInPasswordValidators],
  });
  protected readonly mode = signal<SignInMode>('link');
  // The visitor came to the link from "forgot the password".
  protected readonly forgotPassword = signal(false);
  // The contact address of a 403 account_blocked answer; '' when the API sent none.
  protected readonly blockedContact = signal('');
  protected readonly state = signal<SignInState>('idle');

  // The address stays, the password and the messages go.
  protected setMode(mode: SignInMode): void {
    this.mode.set(mode);
    this.state.set('idle');
    this.forgotPassword.set(false);
    this.formDirective().resetForm({ ...this.form.getRawValue(), password: '' });
    if (mode === 'password') {
      this.form.controls.password.enable();
    } else {
      this.form.controls.password.disable();
    }
  }

  // The button that was clicked disappears, so the focus goes to the field that is left.
  protected useLinkInstead(): void {
    this.setMode('link');
    this.forgotPassword.set(true);
    this.emailInput().nativeElement.focus();
  }

  protected submit(): void {
    if (this.form.invalid) {
      return;
    }

    this.state.set('sending');
    const { email, password } = this.form.getRawValue();
    if (this.mode() === 'password') {
      this.auth.signIn(email, password).subscribe({
        next: () =>
          this.completion.complete('SignIn').subscribe((stored) => {
            if (!stored) {
              this.state.set('cookieRejected');
            }
          }),
        error: (error: HttpErrorResponse) => {
          if (error.status === 401) {
            this.state.set('wrongPassword');
            return;
          }
          this.handleError(error);
        },
      });
      return;
    }
    this.auth.requestLink(email).subscribe({
      next: () => this.state.set('sent'),
      error: (error: HttpErrorResponse) => this.handleError(error),
    });
  }

  private handleError(error: HttpErrorResponse): void {
    const contact = accountBlockedContact(error);
    if (contact !== null) {
      this.blockedContact.set(contact);
      this.state.set('blocked');
      return;
    }
    if (error.status === 400) {
      this.state.set('invalid');
      return;
    }
    this.reporter.report('SignIn', error);
    this.state.set('unavailable');
  }
}
