import {
  BUDGET_ALERT_PERCENT_FRACTION_DIGITS,
  BUDGET_ALERT_PERCENT_MAX,
  BUDGET_ALERT_PERCENT_MIN,
  BudgetAlert,
} from '../../src/subscriptions/budget-alert.js';
import {
  DUPLICATE_THRESHOLD_MAX,
  DUPLICATE_THRESHOLD_MIN,
  DuplicateWarning,
} from '../../src/subscriptions/duplicate-warning.js';
import {
  AMOUNT_MAX,
  BillingCycle,
  CATEGORY_NAME_MAX_LENGTH,
  PaymentMethod,
  SUBSCRIPTION_NAME_MAX_LENGTH,
  SUBSCRIPTION_PAGE_MAX,
  SUBSCRIPTION_PAGE_SIZE,
  SubscriptionSort,
  SubscriptionStatus,
} from '../../src/subscriptions/subscription.types.js';
import { readFrontendSource } from '../support/frontend-source.js';

// The codes the frontend sends or recognises are exactly the backend's, and the bounds its forms
// check are the API's: a value added on one side only fails here, not in the browser.
// Left out on purpose: the default alert thresholds (BUDGET_WARNING_PERCENT_DEFAULT,
// BUDGET_ALARM_PERCENT_DEFAULT) and DEFAULT_DUPLICATE_THRESHOLD, because the frontend has no
// constants for them and always takes the account's values from GET /budget.
const BACKEND_TYPES_FILE =
  'backend-subtracker/src/subscriptions/subscription.types.ts';
const BACKEND_BUDGET_ALERT_FILE =
  'backend-subtracker/src/subscriptions/budget-alert.ts';
const BACKEND_DUPLICATE_WARNING_FILE =
  'backend-subtracker/src/subscriptions/duplicate-warning.ts';
const FRONTEND_TYPES_FILE = 'subscriptions/subscription.types.ts';
const FRONTEND_BUDGET_FILE = 'budget/budget.types.ts';

type FrontendKind = 'stringUnion' | 'constArray';

// One row per pair: the frontend's union (or `as const` array) against the backend enum's values.
const VALUE_SETS: [string, FrontendKind, string[], string][] = [
  [
    'SubscriptionStatus',
    'stringUnion',
    Object.values(SubscriptionStatus),
    BACKEND_TYPES_FILE,
  ],
  [
    'BillingCycle',
    'stringUnion',
    Object.values(BillingCycle),
    BACKEND_TYPES_FILE,
  ],
  [
    'PaymentMethod',
    'stringUnion',
    Object.values(PaymentMethod),
    BACKEND_TYPES_FILE,
  ],
  [
    'DuplicateWarning',
    'stringUnion',
    Object.values(DuplicateWarning),
    BACKEND_DUPLICATE_WARNING_FILE,
  ],
  [
    'BudgetAlert',
    'stringUnion',
    Object.values(BudgetAlert),
    BACKEND_BUDGET_ALERT_FILE,
  ],
  // The frontend derives its SubscriptionSort type from this array.
  [
    'SUBSCRIPTION_SORTS',
    'constArray',
    Object.values(SubscriptionSort),
    `${BACKEND_TYPES_FILE} (SubscriptionSort)`,
  ],
];

// One row per constant of the same name: frontend file and backend value.
const CONSTANTS: [string, string, number, string][] = [
  [
    'SUBSCRIPTION_PAGE_SIZE',
    FRONTEND_TYPES_FILE,
    SUBSCRIPTION_PAGE_SIZE,
    BACKEND_TYPES_FILE,
  ],
  [
    'SUBSCRIPTION_PAGE_MAX',
    FRONTEND_TYPES_FILE,
    SUBSCRIPTION_PAGE_MAX,
    BACKEND_TYPES_FILE,
  ],
  [
    'SUBSCRIPTION_NAME_MAX_LENGTH',
    FRONTEND_TYPES_FILE,
    SUBSCRIPTION_NAME_MAX_LENGTH,
    BACKEND_TYPES_FILE,
  ],
  [
    'CATEGORY_NAME_MAX_LENGTH',
    FRONTEND_TYPES_FILE,
    CATEGORY_NAME_MAX_LENGTH,
    BACKEND_TYPES_FILE,
  ],
  ['AMOUNT_MAX', FRONTEND_TYPES_FILE, AMOUNT_MAX, BACKEND_TYPES_FILE],
  [
    'DUPLICATE_THRESHOLD_MIN',
    FRONTEND_BUDGET_FILE,
    DUPLICATE_THRESHOLD_MIN,
    BACKEND_DUPLICATE_WARNING_FILE,
  ],
  [
    'DUPLICATE_THRESHOLD_MAX',
    FRONTEND_BUDGET_FILE,
    DUPLICATE_THRESHOLD_MAX,
    BACKEND_DUPLICATE_WARNING_FILE,
  ],
  [
    'BUDGET_ALERT_PERCENT_MIN',
    FRONTEND_BUDGET_FILE,
    BUDGET_ALERT_PERCENT_MIN,
    BACKEND_BUDGET_ALERT_FILE,
  ],
  [
    'BUDGET_ALERT_PERCENT_MAX',
    FRONTEND_BUDGET_FILE,
    BUDGET_ALERT_PERCENT_MAX,
    BACKEND_BUDGET_ALERT_FILE,
  ],
  [
    'BUDGET_ALERT_PERCENT_FRACTION_DIGITS',
    FRONTEND_BUDGET_FILE,
    BUDGET_ALERT_PERCENT_FRACTION_DIGITS,
    BACKEND_BUDGET_ALERT_FILE,
  ],
];

describe('contract values: backend vs frontend', () => {
  const frontendTypes = readFrontendSource(FRONTEND_TYPES_FILE);
  // Each frontend file parsed once for all its constants.
  const frontendFiles = new Map(
    [FRONTEND_TYPES_FILE, FRONTEND_BUDGET_FILE].map((file) => [
      file,
      readFrontendSource(file),
    ]),
  );

  // Compared sorted: the order of a union or an enum means nothing to the contract, but a value
  // repeated on the frontend (twice in the sort select) does. The message lists the values only one
  // side has and the frontend's repeated ones.
  it.each(VALUE_SETS)(
    '%s has the same values on both sides',
    (name, kind, backendValues, backendFile) => {
      const frontendValues = frontendTypes[kind](name);
      const onlyBackend = backendValues.filter(
        (value) => !frontendValues.includes(value),
      );
      const onlyFrontend = frontendValues.filter(
        (value) => !backendValues.includes(value),
      );
      const repeated = frontendValues.filter(
        (value, index) => frontendValues.indexOf(value) !== index,
      );
      expect(
        [...backendValues].sort(),
        `${name} diverged: ${backendFile} (actual) vs frontend-subtracker/src/app/${FRONTEND_TYPES_FILE} (expected); ` +
          `only in the backend: [${onlyBackend.join(', ')}], only in the frontend: [${onlyFrontend.join(', ')}], ` +
          `repeated in the frontend: [${repeated.join(', ')}]`,
      ).toEqual([...frontendValues].sort());
    },
  );

  it.each(CONSTANTS)(
    '%s is the same on both sides',
    (name, frontendFile, backendValue, backendFile) => {
      const frontend = frontendFiles.get(frontendFile);
      if (frontend === undefined) {
        throw new Error(`No parsed frontend file ${frontendFile}`);
      }
      expect(
        backendValue,
        `${name} diverged: ${backendFile} (actual) vs frontend-subtracker/src/app/${frontendFile} (expected)`,
      ).toBe(frontend.numberConst(name));
    },
  );
});
