import { HttpErrorResponse } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButton } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogActions,
  MatDialogContent,
  MatDialogRef,
  MatDialogTitle,
} from '@angular/material/dialog';
import {
  AccountPasswordService,
  type AccountPassword,
  type SetPasswordRequest,
} from '../../../auth/account-password.service';
import { PASSWORD_ERROR_CODES, passwordErrorCode } from '../../../auth/password-errors';
import {
  newPasswordValidators,
  notBannedPassword,
  notWrongPassword,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  samePassword,
  signInPasswordValidators,
} from '../../../auth/password-validators';
import { ErrorReporter } from '../../../shared/error-reporter';
import { PasswordField } from '../../../shared/password-field/password-field';

// 'set' or 'changed': the password is saved. 'signed-out': the session ended meanwhile. "Anuluj"
// and Escape close the dialog without a result.
export type PasswordDialogResult = 'set' | 'changed' | 'signed-out';

// Fixed: only one such dialog is open at a time.
const PASSWORD_DIALOG_DESCRIPTION_ID = 'password-dialog-description';

const CURRENT_REQUIRED_MESSAGE = 'Aby zmienić hasło, podaj też obecne hasło.';
const INVALID_MESSAGE = 'Sprawdź hasła: coś wygląda na niepoprawne.';
// S-23: no attempt of the current password is left; a sign-in with a link lifts the lock.
const LOCKED_MESSAGE =
  'Hasło jest zablokowane po kilku błędnych próbach. Zaloguj się linkiem z maila, żeby je odblokować albo ustawić nowe.';
const CONFLICT_MESSAGE =
  'Hasło zostało w międzyczasie zmienione w innym miejscu. Spróbuj ponownie.';
// A lost answer does not tell whether the password was saved.
const UNAVAILABLE_MESSAGE =
  'Serwis jest chwilowo niedostępny. Nie wiadomo, czy hasło zostało zapisane. Spróbuj ponownie za chwilę.';

// The focus starts on the first field. On the phone the dialog keeps a 16px margin.
export function openPasswordDialog(
  dialog: MatDialog,
  password: AccountPassword,
): MatDialogRef<PasswordDialog, PasswordDialogResult> {
  return dialog.open<PasswordDialog, AccountPassword, PasswordDialogResult>(PasswordDialog, {
    data: password,
    ariaDescribedBy: PASSWORD_DIALOG_DESCRIPTION_ID,
    autoFocus: 'input',
    width: '480px',
    maxWidth: 'calc(100vw - 32px)',
  });
}

// S-22: sets or changes the password of the signed-in account. It sends the request itself, cannot
// be closed while it is in flight, and a failure keeps it open with a message.
@Component({
  selector: 'app-password-dialog',
  imports: [
    MatButton,
    MatDialogActions,
    MatDialogContent,
    MatDialogTitle,
    PasswordField,
    ReactiveFormsModule,
  ],
  templateUrl: './password-dialog.html',
  styleUrl: './password-dialog.scss',
})
export class PasswordDialog {
  private readonly passwords = inject(AccountPasswordService);
  private readonly reporter = inject(ErrorReporter);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly formBuilder = inject(NonNullableFormBuilder);
  private readonly dialogRef =
    inject<MatDialogRef<PasswordDialog, PasswordDialogResult>>(MatDialogRef);
  private readonly data = inject<AccountPassword>(MAT_DIALOG_DATA);
  private readonly currentField = viewChild<PasswordField>('currentField');
  // The last values the API refused.
  private bannedPassword: string | null = null;
  private wrongPassword: string | null = null;

  // Enabled only when it is shown, so a hidden field never blocks the submit.
  private readonly currentPassword = this.formBuilder.control(
    { value: '', disabled: !this.data.currentPasswordRequired },
    [...signInPasswordValidators, notWrongPassword(() => this.wrongPassword)],
  );
  private readonly newPassword = this.formBuilder.control('', [
    ...newPasswordValidators,
    notBannedPassword(() => this.bannedPassword),
  ]);
  private readonly repeatedPassword = this.formBuilder.control('', [
    Validators.required,
    samePassword(() => this.newPassword.value),
  ]);

  protected readonly form = this.formBuilder.group({
    currentPassword: this.currentPassword,
    newPassword: this.newPassword,
    repeatedPassword: this.repeatedPassword,
  });
  protected readonly passwordHint = `Od ${PASSWORD_MIN_LENGTH} do ${PASSWORD_MAX_LENGTH} znaków.`;
  protected readonly currentRequired = signal(this.data.currentPasswordRequired);
  // A password set meanwhile (another tab) turns "Ustaw" into "Zmień".
  private readonly hasPassword = signal(this.data.hasPassword);
  protected readonly actionLabel = computed(() =>
    this.hasPassword() ? 'Zmień hasło' : 'Ustaw hasło',
  );
  protected readonly sending = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    this.newPassword.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.repeatedPassword.updateValueAndValidity());
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.error.set(null));
  }

  // Without a result, like Escape (a static mat-dialog-close would return an empty string).
  protected cancel(): void {
    this.dialogRef.close();
  }

  protected save(): void {
    // The submit button stays focusable while disabled, and Enter in a field submits the form.
    if (this.sending() || this.form.invalid) {
      return;
    }
    const { currentPassword, newPassword } = this.form.getRawValue();
    const request: SetPasswordRequest = {
      newPassword,
      ...(this.currentRequired() ? { currentPassword } : {}),
    };
    this.sending.set(true);
    this.error.set(null);
    this.dialogRef.disableClose = true;
    this.passwords
      .set(request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.dialogRef.close(this.hasPassword() ? 'changed' : 'set'),
        error: (error: HttpErrorResponse) => {
          if (error.status === 401) {
            // sessionExpiredInterceptor goes to the sign-in page.
            this.dialogRef.close('signed-out');
            return;
          }
          this.sending.set(false);
          this.dialogRef.disableClose = false;
          this.handleError(error, request);
        },
      });
  }

  private handleError(error: HttpErrorResponse, request: SetPasswordRequest): void {
    switch (passwordErrorCode(error)) {
      case PASSWORD_ERROR_CODES.currentRequired:
        this.askForCurrent();
        return;
      case PASSWORD_ERROR_CODES.currentWrong:
        this.wrongPassword = request.currentPassword ?? null;
        this.currentPassword.updateValueAndValidity();
        return;
      case PASSWORD_ERROR_CODES.banned:
        this.bannedPassword = request.newPassword;
        this.newPassword.updateValueAndValidity();
        return;
      case PASSWORD_ERROR_CODES.locked:
        this.error.set(LOCKED_MESSAGE);
        return;
    }
    if (error.status === 400) {
      this.error.set(INVALID_MESSAGE);
      return;
    }
    if (error.status === 409) {
      // Only a password set or changed meanwhile gives this; a password is never removed.
      this.hasPassword.set(true);
      this.error.set(CONFLICT_MESSAGE);
      return;
    }
    this.reporter.report('PasswordDialog', error);
    this.error.set(UNAVAILABLE_MESSAGE);
  }

  // The session needs the current password since the page read the state (e.g. 15 minutes passed
  // since the sign-in with a link). The message goes in after enable(), which clears it.
  private askForCurrent(): void {
    this.hasPassword.set(true);
    this.currentRequired.set(true);
    this.currentPassword.enable();
    this.error.set(CURRENT_REQUIRED_MESSAGE);
    afterNextRender(() => this.currentField()?.focus(), { injector: this.injector });
  }
}
