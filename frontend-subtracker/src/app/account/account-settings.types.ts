// The API contract of GET and PUT /account/settings (backend-subtracker/src/users:
// account-settings.types.ts, dtos/update-account-settings.dto.ts). PUT takes the whole object.
export interface AccountSettings {
  // S-21: the monthly mail with the account's limit and duplicate alerts; true for a new account.
  alertSummaryEmails: boolean;
}
