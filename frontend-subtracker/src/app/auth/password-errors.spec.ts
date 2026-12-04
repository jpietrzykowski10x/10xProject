import { HttpErrorResponse } from '@angular/common/http';
import { passwordErrorCode } from './password-errors';

// The oracle is the API contract: 400 with one of four codes.
describe('passwordErrorCode', () => {
  it.each([
    [400, { code: 'password_banned' }, 'password_banned'],
    [400, { code: 'current_password_required' }, 'current_password_required'],
    [400, { code: 'current_password_wrong' }, 'current_password_wrong'],
    [400, { code: 'password_locked' }, 'password_locked'],
    [400, { code: 'other' }, null],
    [400, { message: ['newPassword must be a string'] }, null],
    [400, null, null],
    [400, 'password_banned', null],
    [409, { code: 'current_password_wrong' }, null],
  ])('reads %i %j as %j', (status, error, expected) => {
    expect(passwordErrorCode(new HttpErrorResponse({ status, error }))).toBe(expected);
  });
});
