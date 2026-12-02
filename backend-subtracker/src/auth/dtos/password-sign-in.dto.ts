import { SignInPassword } from '../password-policy.js';
import { ValidEmail } from './request-link.dto.js';

export class PasswordSignInDto {
  @ValidEmail()
  email: string;

  @SignInPassword()
  password: string;
}
