import { BadRequestException, HttpStatus } from '@nestjs/common';

export const PASSWORD_BANNED = 'password_banned';

// The 400 of a password on the banned list. It depends on the password alone, never on the address.
export class PasswordBannedException extends BadRequestException {
  constructor() {
    super({
      statusCode: HttpStatus.BAD_REQUEST,
      code: PASSWORD_BANNED,
      message: 'Password banned',
    });
  }
}
