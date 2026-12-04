import { HttpErrorResponse } from '@angular/common/http';

// Must match the codes in backend-subtracker/src/auth/password-banned.exception.ts and
// current-password.exception.ts; pinned by backend-subtracker/test/contract/password.contract.spec.ts.
export const PASSWORD_ERROR_CODES = {
  banned: 'password_banned',
  currentRequired: 'current_password_required',
  currentWrong: 'current_password_wrong',
  locked: 'password_locked',
} as const;

type PasswordErrorCode = (typeof PASSWORD_ERROR_CODES)[keyof typeof PASSWORD_ERROR_CODES];

// The API refuses a password with 400 and `{ code }`. Any other 400 is a refused field: null.
export function passwordErrorCode(error: HttpErrorResponse): PasswordErrorCode | null {
  const body: unknown = error.error;
  if (error.status !== 400 || typeof body !== 'object' || body === null) {
    return null;
  }
  const { code } = body as { code?: unknown };
  return Object.values(PASSWORD_ERROR_CODES).find((known) => known === code) ?? null;
}
