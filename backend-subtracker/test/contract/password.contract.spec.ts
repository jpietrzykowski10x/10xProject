import {
  CURRENT_PASSWORD_REQUIRED,
  CURRENT_PASSWORD_WRONG,
  PASSWORD_LOCKED,
} from '../../src/auth/current-password.exception.js';
import { PASSWORD_BANNED } from '../../src/auth/password-banned.exception.js';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '../../src/auth/password-policy.js';
import { readFrontendSource } from '../support/frontend-source.js';

// The password forms (S-22) check the API's limits and recognise the API's codes: a value changed
// on one side only fails here, not in the browser.
const BACKEND_POLICY_FILE = 'backend-subtracker/src/auth/password-policy.ts';
const BACKEND_CODES_FILES =
  'backend-subtracker/src/auth/password-banned.exception.ts and current-password.exception.ts';
const FRONTEND_VALIDATORS_FILE = 'auth/password-validators.ts';
const FRONTEND_ERRORS_FILE = 'auth/password-errors.ts';

describe('password: backend vs frontend', () => {
  it.each([
    ['PASSWORD_MIN_LENGTH', PASSWORD_MIN_LENGTH, 12],
    ['PASSWORD_MAX_LENGTH', PASSWORD_MAX_LENGTH, 50],
  ])('%s is the same on both sides', (name, backendValue, planned) => {
    expect(
      backendValue,
      `${name} diverged: ${BACKEND_POLICY_FILE} (actual) vs frontend-subtracker/src/app/${FRONTEND_VALIDATORS_FILE} (expected)`,
    ).toBe(readFrontendSource(FRONTEND_VALIDATORS_FILE).numberConst(name));
    expect(backendValue, `${name} differs from the plan of S-22`).toBe(planned);
  });

  it('the error codes are the same on both sides', () => {
    expect(
      {
        banned: PASSWORD_BANNED,
        currentRequired: CURRENT_PASSWORD_REQUIRED,
        currentWrong: CURRENT_PASSWORD_WRONG,
        locked: PASSWORD_LOCKED,
      },
      `PASSWORD_ERROR_CODES diverged: ${BACKEND_CODES_FILES} (actual) vs frontend-subtracker/src/app/${FRONTEND_ERRORS_FILE} (expected)`,
    ).toEqual(
      readFrontendSource(FRONTEND_ERRORS_FILE).stringRecord(
        'PASSWORD_ERROR_CODES',
      ),
    );
  });
});
