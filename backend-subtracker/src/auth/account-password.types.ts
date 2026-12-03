// What the account page shows: whether the account has a password, and whether changing it in this
// session takes the current one.
export interface AccountPasswordResponse {
  hasPassword: boolean;
  currentPasswordRequired: boolean;
}
