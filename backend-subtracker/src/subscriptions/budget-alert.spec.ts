import {
  BUDGET_ALARM_PERCENT_DEFAULT,
  BUDGET_ALERT_PERCENT_MAX,
  BUDGET_WARNING_PERCENT_DEFAULT,
  BudgetAlert,
  budgetAlert,
  type BudgetAlertThresholds,
} from './budget-alert.js';

const DEFAULTS: BudgetAlertThresholds = {
  warningPercent: '80.00',
  alarmPercent: '100.00',
};

// The oracle is the S-08 plan ("Critical Implementation Details"): below 80% of the limit no alert,
// from 80% near, exactly the limit reached, above it exceeded; nothing spent or no limit never
// alerts. Amounts are in grosze. With the default thresholds S-20 keeps exactly these states.
describe('budgetAlert', () => {
  it.each([
    // no limit
    [0, null, BudgetAlert.NONE],
    [5000, null, BudgetAlert.NONE],
    // a limit of 0: nothing spent stays quiet, the first grosz is over it
    [0, 0, BudgetAlert.NONE],
    [1, 0, BudgetAlert.EXCEEDED],
    // a limit of 100.00 zł: 79.99 zł is below 80%
    [7999, 10000, BudgetAlert.NONE],
    // exactly 80%
    [8000, 10000, BudgetAlert.NEAR],
    // one grosz below the limit
    [9999, 10000, BudgetAlert.NEAR],
    // exactly the limit
    [10000, 10000, BudgetAlert.REACHED],
    // one grosz over the limit
    [10001, 10000, BudgetAlert.EXCEEDED],
    // nothing spent under a limit
    [0, 10000, BudgetAlert.NONE],
  ])(
    'gives %i gr spent against a limit of %j gr %j',
    (spent, limit, expected) => {
      expect(budgetAlert(spent, limit, DEFAULTS)).toBe(expected);
    },
  );

  it('warns from 80% and alarms over 100% when the account saved no thresholds', () => {
    expect(BUDGET_WARNING_PERCENT_DEFAULT).toBe(80);
    expect(BUDGET_ALARM_PERCENT_DEFAULT).toBe(100);
    expect(BUDGET_ALERT_PERCENT_MAX).toBe(100);
  });

  // The oracle is the S-20 plan ("Implementation Approach"): a limit of 100 zł with a warning of
  // 60% and an alarm of 90%.
  it.each([
    [5999, BudgetAlert.NONE],
    [6000, BudgetAlert.NEAR],
    [9000, BudgetAlert.NEAR],
    [9001, BudgetAlert.ALARM],
    // the limit itself is over the alarm threshold, so it is not merely reached
    [10000, BudgetAlert.ALARM],
    [10001, BudgetAlert.EXCEEDED],
  ])('gives %i gr of 100 zł with thresholds 60 / 90 %j', (spent, expected) => {
    expect(
      budgetAlert(spent, 10000, {
        warningPercent: '60.00',
        alarmPercent: '90.00',
      }),
    ).toBe(expected);
  });

  // 92.5% of 200 zł is exactly 185 zł.
  it.each([
    [18500, BudgetAlert.NEAR],
    [18501, BudgetAlert.ALARM],
  ])(
    'gives %i gr of 200 zł with an alarm threshold of 92.5% %j',
    (spent, expected) => {
      expect(
        budgetAlert(spent, 20000, {
          warningPercent: '80.00',
          alarmPercent: '92.50',
        }),
      ).toBe(expected);
    },
  );

  it.each([
    [0, BudgetAlert.NONE],
    [1, BudgetAlert.NEAR],
  ])('gives %i gr with a warning threshold of 0% %j', (spent, expected) => {
    expect(
      budgetAlert(spent, 10000, {
        warningPercent: '0.00',
        alarmPercent: '100.00',
      }),
    ).toBe(expected);
  });

  it.each([
    [0, BudgetAlert.NONE],
    [1, BudgetAlert.EXCEEDED],
  ])(
    'gives %i gr under a limit of 0 with thresholds 60 / 90 %j',
    (spent, expected) => {
      expect(
        budgetAlert(spent, 0, {
          warningPercent: '60.00',
          alarmPercent: '90.00',
        }),
      ).toBe(expected);
    },
  );
});
