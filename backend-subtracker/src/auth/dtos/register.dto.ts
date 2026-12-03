import { Equals, ValidateIf } from 'class-validator';
import { NewPassword } from '../password-policy.js';
import { ValidEmail } from './request-link.dto.js';

export class RegisterDto {
  @ValidEmail()
  email: string;

  @Equals(true)
  confirmedAdult: boolean;

  @Equals(true)
  acceptedPrivacyPolicy: boolean;

  // Absent means an account that signs in with links only. Not IsOptional, which would let null in.
  @ValidateIf((dto: RegisterDto) => dto.password !== undefined)
  @NewPassword()
  password?: string;
}
