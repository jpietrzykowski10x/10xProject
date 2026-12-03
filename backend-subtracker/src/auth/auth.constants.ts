export const SESSION_COOKIE_NAME = 'subtracker_session';

// Both in milliseconds.
export const MAGIC_LINK_TTL = 15 * 60 * 1000;
export const SESSION_TTL = 30 * 24 * 60 * 60 * 1000;

// For this long after signing in with a link, in milliseconds, a password is changed without the
// current one: whoever opened the mailbox just now is the owner, also one who forgot the password.
export const RECENT_LINK_SIGN_IN = 15 * 60 * 1000;

// This many failed passwords within the window lock signing in with the password (S-23). Both
// periods in milliseconds. With all attempts taken but no lock yet, a new count starts only after
// the grace: the last attempt may still be in its check, and must find its count.
export const PASSWORD_ATTEMPT_LIMIT = 3;
export const PASSWORD_ATTEMPT_WINDOW = 15 * 60 * 1000;
export const PASSWORD_ATTEMPT_GRACE = 60 * 1000;

// Stored with each consent, so accounts that accepted the placeholder policy stay recognisable.
export const PRIVACY_POLICY_VERSION = '0-placeholder';

// How long expired tokens and expired or revoked sessions stay before the cleanup job deletes
// them, in milliseconds.
export const CLEANUP_RETENTION = 7 * 24 * 60 * 60 * 1000;

// The mail about a registration attempt on a taken address goes out at most this often, in
// milliseconds: anyone can make the attempt, so it must not flood the owner's inbox.
export const ACCOUNT_EXISTS_MAIL_INTERVAL = 60 * 60 * 1000;

// The mail about a locked password goes out at most this often, in milliseconds: anyone who knows
// the address can lock it again after each unlock.
export const PASSWORD_LOCKED_MAIL_INTERVAL = 60 * 60 * 1000;

// A blocked account asking for a link gets the mail about the block again at most this often, in
// milliseconds: the 403 already says so on the page, and repeated requests must not flood the inbox.
export const BLOCKED_MAIL_RESEND_INTERVAL = 60 * 60 * 1000;
