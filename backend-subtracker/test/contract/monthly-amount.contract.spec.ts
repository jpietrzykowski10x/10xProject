import { fromGrosze, toGrosze } from '../../src/shared/money/grosze.js';
import { monthlyGrosze } from '../../src/subscriptions/cost-totals.js';
import { BillingCycle } from '../../src/subscriptions/subscription.types.js';
import {
  readFrontendSource,
  type RecordFieldValue,
} from '../support/frontend-source.js';

// The monthly amount of the API's totals equals the frontend's on its lists: both sides pass the
// same hand-worked vectors (test-plan.md §2, risk #4), kept in one frontend file.
const BACKEND_FILE = 'backend-subtracker/src/subscriptions/cost-totals.ts';
const VECTORS_FILE = 'subscriptions/monthly-amount.vectors.ts';
// As many as the cases the plan names; fewer means the file lost some, and none would compare
// nothing with nothing.
const MIN_VECTORS = 8;

const CYCLES: readonly string[] = Object.values(BillingCycle);

function isBillingCycle(value: RecordFieldValue): value is BillingCycle {
  return typeof value === 'string' && CYCLES.includes(value);
}

function stringField(
  vector: Record<string, RecordFieldValue>,
  field: string,
): string {
  const value = vector[field];
  if (typeof value !== 'string') {
    throw new Error(
      `${field} of ${JSON.stringify(vector)} in frontend-subtracker/src/app/${VECTORS_FILE} is not a string`,
    );
  }
  return value;
}

describe('monthly amount: backend vs shared vectors', () => {
  const vectors = readFrontendSource(VECTORS_FILE).recordArray(
    'MONTHLY_AMOUNT_VECTORS',
  );

  it(`has at least ${MIN_VECTORS} vectors`, () => {
    expect(
      vectors.length,
      `MONTHLY_AMOUNT_VECTORS in frontend-subtracker/src/app/${VECTORS_FILE} has too few vectors`,
    ).toBeGreaterThanOrEqual(MIN_VECTORS);
  });

  it.each(vectors)('turns $amount ($cycle) into $monthly a month', (vector) => {
    const cycle = vector['cycle'];
    if (!isBillingCycle(cycle)) {
      throw new Error(
        `Unknown cycle ${JSON.stringify(cycle)} in frontend-subtracker/src/app/${VECTORS_FILE}`,
      );
    }
    const amount = stringField(vector, 'amount');
    expect(
      fromGrosze(monthlyGrosze(toGrosze(amount), cycle)),
      `${JSON.stringify(vector)} diverged: ${BACKEND_FILE} (actual) vs frontend-subtracker/src/app/${VECTORS_FILE} (expected)`,
    ).toBe(stringField(vector, 'monthly'));
  });
});
