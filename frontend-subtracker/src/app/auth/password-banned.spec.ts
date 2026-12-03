import { HttpErrorResponse } from '@angular/common/http';
import { isPasswordBanned } from './password-banned';

// The oracle is the API contract: 400 with `code: 'password_banned'`.
describe('isPasswordBanned', () => {
  it.each([
    [400, { code: 'password_banned' }, true],
    [400, { code: 'other' }, false],
    [400, { message: ['email must be an email'] }, false],
    [400, null, false],
    [400, 'password_banned', false],
    [500, { code: 'password_banned' }, false],
  ])('reads %i %j as %j', (status, error, expected) => {
    expect(isPasswordBanned(new HttpErrorResponse({ status, error }))).toBe(expected);
  });
});
