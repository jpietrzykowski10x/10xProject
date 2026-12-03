import { HttpErrorResponse } from '@angular/common/http';
import { PASSWORD_ERROR_CODES, passwordErrorCode } from './password-errors';

// The API answers a password from its list of common ones with 400 and
// `{ code: 'password_banned' }`. Any other 400 is a refused field.
export function isPasswordBanned(error: HttpErrorResponse): boolean {
  return passwordErrorCode(error) === PASSWORD_ERROR_CODES.banned;
}
