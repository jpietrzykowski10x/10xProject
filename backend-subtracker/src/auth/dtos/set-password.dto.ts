import { ValidateIf } from 'class-validator';
import { NewPassword, SignInPassword } from '../password-policy.js';

export class SetPasswordDto {
  @NewPassword()
  newPassword: string;

  // Whether it is required depends on the account and the session (AccountPasswordService). Not
  // IsOptional, which would let null in.
  @ValidateIf((dto: SetPasswordDto) => dto.currentPassword !== undefined)
  @SignInPassword()
  currentPassword?: string;
}
