import { HttpErrorResponse } from '@angular/common/http';

// Must match PASSWORD_BANNED in backend-subtracker/src/auth/password-banned.exception.ts.
export const PASSWORD_BANNED_CODE = 'password_banned';

// The API answers a password from its list of common ones with 400 and
// `{ code: 'password_banned' }`. Any other 400 is a refused field.
export function isPasswordBanned(error: HttpErrorResponse): boolean {
  const body: unknown = error.error;
  return (
    error.status === 400 &&
    typeof body === 'object' &&
    body !== null &&
    (body as { code?: unknown }).code === PASSWORD_BANNED_CODE
  );
}
