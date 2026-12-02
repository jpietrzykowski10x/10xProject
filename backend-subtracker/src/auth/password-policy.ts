import {
  hasCodePointLength,
  NormalizedText,
  normalizeText,
} from '../shared/validation/normalized-text.js';

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 50;

// A password being set (registration, account page).
export const NewPassword = () =>
  NormalizedText(PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH);

// A password typed at sign-in: the maximum only bounds the cost of hashing, the minimum belongs to
// setting a password.
export const SignInPassword = () => NormalizedText(1, PASSWORD_MAX_LENGTH);

// The same rule as NewPassword outside a DTO (the operator's scripts).
export function isNewPasswordLength(plain: string): boolean {
  return hasCodePointLength(
    normalizeText(plain),
    PASSWORD_MIN_LENGTH,
    PASSWORD_MAX_LENGTH,
  );
}

// The form a banned password is stored and looked up by. Folded in the application, so it does not
// depend on the locale of the database.
export function toPasswordKey(plain: string): string {
  return normalizeText(plain).toLowerCase();
}
