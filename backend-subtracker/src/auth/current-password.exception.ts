import { BadRequestException, HttpStatus } from '@nestjs/common';

export const CURRENT_PASSWORD_REQUIRED = 'current_password_required';
export const CURRENT_PASSWORD_WRONG = 'current_password_wrong';
export const PASSWORD_LOCKED = 'password_locked';

const MESSAGES = {
  [CURRENT_PASSWORD_REQUIRED]: 'Current password required',
  [CURRENT_PASSWORD_WRONG]: 'Current password wrong',
  [PASSWORD_LOCKED]: 'Password locked',
} as const;

// A 400, not a 401: the session is fine, and a 401 would make the frontend sign the user out. It
// carries no denial: a typo says nothing about the system.
export class CurrentPasswordException extends BadRequestException {
  constructor(code: keyof typeof MESSAGES) {
    super({
      statusCode: HttpStatus.BAD_REQUEST,
      code,
      message: MESSAGES[code],
    });
  }
}
