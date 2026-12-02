import { IsBoolean } from 'class-validator';

// The whole settings object: the only field is required. Without implicit conversion in the
// global pipe the string "false" stays a string, so IsBoolean refuses it.
export class UpdateAccountSettingsDto {
  @IsBoolean()
  alertSummaryEmails: boolean;
}
