import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal, viewChild } from '@angular/core';
import {
  FormGroupDirective,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { MatButton } from '@angular/material/button';
import { MatButtonToggle, MatButtonToggleGroup } from '@angular/material/button-toggle';
import { MatCheckbox } from '@angular/material/checkbox';
import { MatError, MatFormField, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { RouterLink } from '@angular/router';
import { FORM_FIELD_DEFAULTS } from '../../shared/form-field-defaults';
import { PublicLayout } from '../../layout/public-layout/public-layout';
import { accountBlockedContact } from '../../auth/account-blocked';
import { AuthService, type RegisterRequest } from '../../auth/auth.service';
import { isPasswordBanned } from '../../auth/password-banned';
import {
  newPasswordValidators,
  notBannedPassword,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  samePassword,
} from '../../auth/password-validators';
import { ErrorReporter } from '../../shared/error-reporter';
import { PasswordField } from '../../shared/password-field/password-field';
import { emailValidators } from '../../auth/email-validators';

type RegisterMode = 'link' | 'password';

type RegisterState = 'idle' | 'sending' | 'sent' | 'invalid' | 'blocked' | 'unavailable';

@Component({
  selector: 'app-register',
  providers: [FORM_FIELD_DEFAULTS],
  imports: [
    MatButton,
    MatButtonToggle,
    MatButtonToggleGroup,
    MatCheckbox,
    MatError,
    MatFormField,
    MatInput,
    MatLabel,
    PasswordField,
    PublicLayout,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './register.html',
})
export class Register {
  private readonly auth = inject(AuthService);
  private readonly reporter = inject(ErrorReporter);
  private readonly formBuilder = inject(NonNullableFormBuilder);
  private readonly formDirective = viewChild.required(FormGroupDirective);
  // The last password the API refused as too common.
  private bannedPassword: string | null = null;

  // Both are enabled only in the password mode, so a hidden field never blocks the submit.
  private readonly password = this.formBuilder.control({ value: '', disabled: true }, [
    ...newPasswordValidators,
    notBannedPassword(() => this.bannedPassword),
  ]);
  private readonly repeatedPassword = this.formBuilder.control({ value: '', disabled: true }, [
    Validators.required,
    samePassword(() => this.password.value),
  ]);

  protected readonly passwordHint = `Od ${PASSWORD_MIN_LENGTH} do ${PASSWORD_MAX_LENGTH} znaków.`;
  protected readonly form = this.formBuilder.group({
    email: ['', emailValidators],
    confirmedAdult: [false, Validators.requiredTrue],
    acceptedPrivacyPolicy: [false, Validators.requiredTrue],
    password: this.password,
    repeatedPassword: this.repeatedPassword,
  });
  protected readonly mode = signal<RegisterMode>('link');
  // The contact address of a 403 account_blocked answer; '' when the API sent none.
  protected readonly blockedContact = signal('');
  protected readonly state = signal<RegisterState>('idle');
  protected readonly submitted = signal(false);

  constructor() {
    this.password.valueChanges.subscribe(() => this.repeatedPassword.updateValueAndValidity());
  }

  // The address and the statements stay, the passwords and the messages go.
  protected setMode(mode: RegisterMode): void {
    this.mode.set(mode);
    this.state.set('idle');
    this.submitted.set(false);
    this.bannedPassword = null;
    this.formDirective().resetForm({
      ...this.form.getRawValue(),
      password: '',
      repeatedPassword: '',
    });
    for (const control of [this.password, this.repeatedPassword]) {
      if (mode === 'password') {
        control.enable();
      } else {
        control.disable();
      }
    }
  }

  protected submit(): void {
    this.submitted.set(true);
    if (this.form.invalid) {
      return;
    }

    this.state.set('sending');
    const { email, confirmedAdult, acceptedPrivacyPolicy, password } = this.form.getRawValue();
    const request: RegisterRequest = {
      email,
      confirmedAdult,
      acceptedPrivacyPolicy,
      ...(this.mode() === 'password' ? { password } : {}),
    };
    this.auth.register(request).subscribe({
      next: () => this.state.set('sent'),
      error: (error: HttpErrorResponse) => {
        const contact = accountBlockedContact(error);
        if (contact !== null) {
          this.blockedContact.set(contact);
          this.state.set('blocked');
          return;
        }
        if (isPasswordBanned(error)) {
          this.bannedPassword = password;
          this.password.updateValueAndValidity();
          this.state.set('idle');
          return;
        }
        if (error.status === 400) {
          this.state.set('invalid');
          return;
        }
        this.reporter.report('Register', error);
        this.state.set('unavailable');
      },
    });
  }
}
