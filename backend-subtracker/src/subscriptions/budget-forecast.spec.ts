import { BudgetAlert } from './budget-alert.js';
import {
  budgetForecast,
  type ForecastCandidate,
  type ForecastRow,
} from './budget-forecast.js';
import { BillingCycle, SubscriptionStatus } from './subscription.types.js';

const STREAMING = 'category-streaming';
const MUZYKA = 'category-muzyka';

const row = (
  amount: string,
  categoryId = STREAMING,
  billingCycle = BillingCycle.MONTHLY,
): ForecastRow => ({ amount, billingCycle, categoryId });

const candidate = (
  amount: string,
  overrides: Partial<ForecastCandidate> = {},
): ForecastCandidate => ({
  categoryId: STREAMING,
  amount,
  billingCycle: BillingCycle.MONTHLY,
  status: SubscriptionStatus.ACTIVE,
  ...overrides,
});

// The default alert thresholds (80% and 100%) unless a test names its own.
const limits = (
  monthlyLimit: string | null,
  byCategory: Record<string, string | null> = {},
  budgetWarningPercent = '80.00',
  budgetAlarmPercent = '100.00',
) => ({
  monthlyLimit,
  limitByCategory: new Map(Object.entries(byCategory)),
  budgetWarningPercent,
  budgetAlarmPercent,
});

// The oracle is the S-19 plan (phase 2): the state of each limit after the save, worked out with the
// same rule as the alert of the totals (S-08 budget-alert.ts), on whole grosze. The overall limit
// counts every row, the category limit only the rows of the candidate's category.
describe('budgetForecast', () => {
  it('gives no forecast for a limit that is not set', () => {
    expect(
      budgetForecast([row('50.00')], limits(null), candidate('10.00')),
    ).toEqual({
      overall: null,
      category: null,
      budgetWarningPercent: '80.00',
      budgetAlarmPercent: '100.00',
    });
  });

  // The oracle is the S-20 plan ("Implementation Approach"): the forecast uses the account's
  // thresholds, here 60% and 90% of a 100 zł limit, and gives them back for the form's text.
  it.each([
    // 50 + 9.99 = 59.99%: no alert
    ['9.99', BudgetAlert.NONE, '0.00'],
    // exactly 60%
    ['10.00', BudgetAlert.NEAR, '0.00'],
    // exactly 90% is not over the alarm threshold
    ['40.00', BudgetAlert.NEAR, '0.00'],
    // one grosz over 90%
    ['40.01', BudgetAlert.ALARM, '0.00'],
    // the limit itself is over the alarm threshold
    ['50.00', BudgetAlert.ALARM, '0.00'],
    // over the limit: exceeded, with the excess
    ['50.01', BudgetAlert.EXCEEDED, '0.01'],
  ])(
    'adds %s zł to 50 zł of a 100 zł limit with thresholds 60 / 90 as %s',
    (amount, alert, overBy) => {
      const forecast = budgetForecast(
        [row('50.00')],
        limits('100.00', { [STREAMING]: '100.00' }, '60.00', '90.00'),
        candidate(amount),
      );

      expect(forecast.overall).toMatchObject({ alert, overBy });
      expect(forecast.category).toMatchObject({ alert, overBy });
      expect(forecast).toMatchObject({
        budgetWarningPercent: '60.00',
        budgetAlarmPercent: '90.00',
      });
    },
  );

  it.each([
    // 150 + 9.99 of 200 = 79.99%: no alert
    ['9.99', BudgetAlert.NONE, '159.99', '0.00'],
    // 150 + 10 = exactly 80%
    ['10.00', BudgetAlert.NEAR, '160.00', '0.00'],
    // exactly the limit is reached, not over it
    ['50.00', BudgetAlert.REACHED, '200.00', '0.00'],
    // one grosz over the limit
    ['50.01', BudgetAlert.EXCEEDED, '200.01', '0.01'],
  ])(
    'adds %s zł to 150 zł of a 200 zł overall limit as %s',
    (amount, alert, monthlyAfter, overBy) => {
      const forecast = budgetForecast(
        [row('100.00'), row('50.00', MUZYKA)],
        limits('200.00'),
        candidate(amount),
      );

      expect(forecast.overall).toEqual({
        limit: '200.00',
        monthlyAfter,
        alert,
        overBy,
      });
    },
  );

  it('reports the whole excess after the save when the budget is over already', () => {
    // 220 of 200 before, 230 after: the forecast says 30, not the 10 this subscription adds
    const forecast = budgetForecast(
      [row('220.00')],
      limits('200.00'),
      candidate('10.00'),
    );

    expect(forecast.overall).toMatchObject({
      alert: BudgetAlert.EXCEEDED,
      overBy: '30.00',
    });
  });

  it('counts only the rows of the candidate category towards its limit, even with none yet', () => {
    // Muzyka has a limit but no subscription; the Streaming row counts only towards the overall one
    const forecast = budgetForecast(
      [row('100.00', STREAMING)],
      limits('200.00', { [MUZYKA]: '30.00' }),
      candidate('35.00', { categoryId: MUZYKA }),
    );

    expect(forecast.category).toEqual({
      limit: '30.00',
      monthlyAfter: '35.00',
      alert: BudgetAlert.EXCEEDED,
      overBy: '5.00',
    });
    expect(forecast.overall).toMatchObject({ monthlyAfter: '135.00' });
  });

  it('counts a yearly amount as a twelfth rounded to the grosz, like the totals', () => {
    // 1233.87 a year → 102.82 a month (monthlyGrosze), in a row and in the candidate
    const forecast = budgetForecast(
      [row('1233.87', STREAMING, BillingCycle.YEARLY)],
      limits('300.00'),
      candidate('1233.87', { billingCycle: BillingCycle.YEARLY }),
    );

    expect(forecast.overall).toMatchObject({ monthlyAfter: '205.64' });
  });

  it('leaves out a candidate that is not counted, but still forecasts the state after the save', () => {
    // A cancelled subscription costs nothing; the budget stays over without it
    const forecast = budgetForecast(
      [row('210.00')],
      limits('200.00'),
      candidate('50.00', { status: SubscriptionStatus.CANCELLED }),
    );

    expect(forecast.overall).toEqual({
      limit: '200.00',
      monthlyAfter: '210.00',
      alert: BudgetAlert.EXCEEDED,
      overBy: '10.00',
    });
  });

  it('gives no category forecast without a usable category, the overall one still', () => {
    const forecast = budgetForecast(
      [row('10.00')],
      limits('100.00', { [STREAMING]: '20.00' }),
      candidate('5.00', { categoryId: null }),
    );

    expect(forecast.category).toBeNull();
    expect(forecast.overall).toMatchObject({ monthlyAfter: '15.00' });
  });

  it.each([
    // a limit of 0 and nothing spent: no alert, as in budgetAlert
    ['0.00', BudgetAlert.NONE, '0.00'],
    // the first grosz over a limit of 0
    ['0.01', BudgetAlert.EXCEEDED, '0.01'],
  ])('treats %s zł under a limit of 0 as %s', (amount, alert, overBy) => {
    const forecast = budgetForecast([], limits('0.00'), candidate(amount));

    expect(forecast.overall).toMatchObject({ alert, overBy });
  });
});
