import {
  Validators,
  type AbstractControl,
  type ValidationErrors,
  type ValidatorFn,
} from '@angular/forms';

// Must match PASSWORD_MIN_LENGTH and PASSWORD_MAX_LENGTH in backend-subtracker/src/auth/password-policy.ts;
// pinned by backend-subtracker/test/contract/password.contract.spec.ts.
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 50;

// PostgreSQL stores no U+0000 in a text, so the API refuses it.
const NUL = '\u0000';

// Counted like the API: code points of the NFC form, nothing trimmed. Empty is left to
// Validators.required.
export function passwordLength(min: number, max: number): ValidatorFn {
  return (control: AbstractControl<string>): ValidationErrors | null => {
    const value = control.value.normalize('NFC');
    const length = [...value].length;
    return length === 0 || (length >= min && length <= max && !value.includes(NUL))
      ? null
      : { passwordLength: { min, max } };
  };
}

// A password being set (registration, account page).
export const newPasswordValidators: ValidatorFn[] = [
  Validators.required,
  passwordLength(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH),
];

// A password typed at sign-in: the minimum belongs to setting a password.
export const signInPasswordValidators: ValidatorFn[] = [
  Validators.required,
  passwordLength(1, PASSWORD_MAX_LENGTH),
];

// The repeated password must be the same as `password()`, compared in the form the API stores.
// The other control is read at validation time; re-run this validator when it changes.
export function samePassword(password: () => string): ValidatorFn {
  return (control: AbstractControl<string>): ValidationErrors | null =>
    control.value === '' || control.value.normalize('NFC') === password().normalize('NFC')
      ? null
      : { samePassword: true };
}

// The value the API has just refused as too common; any other value clears the error.
export function notBannedPassword(banned: () => string | null): ValidatorFn {
  return (control: AbstractControl<string>): ValidationErrors | null =>
    control.value !== '' && control.value === banned() ? { bannedPassword: true } : null;
}

// The current password the API has just refused; any other value clears the error.
export function notWrongPassword(wrong: () => string | null): ValidatorFn {
  return (control: AbstractControl<string>): ValidationErrors | null =>
    control.value !== '' && control.value === wrong() ? { wrongPassword: true } : null;
}
