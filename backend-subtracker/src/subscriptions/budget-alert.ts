import { toGrosze } from '../shared/money/grosze.js';

// The state of a monthly limit (S-08, FR-011), worked out on every read of the totals, so no alert
// state is stored. The share is never computed: the comparison stays on whole numbers.
export enum BudgetAlert {
  NONE = 'none',
  NEAR = 'near',
  // Over the account's alarm threshold (S-20), yet not over the limit itself.
  ALARM = 'alarm',
  REACHED = 'reached',
  EXCEEDED = 'exceeded',
}

// The account's alert thresholds (S-20, FR-017) when it has saved none: near from 80% of a limit,
// and an alarm threshold of 100%, which no spend under the limit can go over, so without saved
// thresholds the states are exactly those of S-08.
export const BUDGET_WARNING_PERCENT_DEFAULT = 80;
export const BUDGET_ALARM_PERCENT_DEFAULT = 100;
// A threshold is a share of the limit from 0, never above it (going over the limit is `exceeded`),
// with at most two decimals, the scale of the numeric(5,2) columns. The frontend keeps the same
// three bounds (budget/budget.types.ts); the contract spec compares them.
export const BUDGET_ALERT_PERCENT_MIN = 0;
export const BUDGET_ALERT_PERCENT_MAX = 100;
export const BUDGET_ALERT_PERCENT_FRACTION_DIGITS = 2;

// The account's thresholds in the API's format of the numeric(5,2) columns ("92.50"), warning
// strictly below alarm (UpdateBudgetDto keeps it so).
export interface BudgetAlertThresholds {
  warningPercent: string;
  alarmPercent: string;
}

// A threshold in hundredths of a percent (92.50% → 9250). The format is the same two-decimal one as
// an amount, so toGrosze reads it without a float.
const hundredthsOf = (percent: string): number => toGrosze(percent);

// 100% in hundredths of a percent: spent × 10000 compared with limit × threshold stays on integers.
const WHOLE = 100 * 100;

// No limit, or nothing spent: no alert, even with a limit of 0. Over the limit: exceeded (with a
// limit of 0 the first grosz already is). Over the alarm threshold: alarm. Exactly the limit
// (possible only with an alarm threshold of 100%): reached. From the warning threshold up: near.
export function budgetAlert(
  spentGrosze: number,
  limitGrosze: number | null,
  thresholds: BudgetAlertThresholds,
): BudgetAlert {
  if (limitGrosze === null || spentGrosze === 0) {
    return BudgetAlert.NONE;
  }
  if (spentGrosze > limitGrosze) {
    return BudgetAlert.EXCEEDED;
  }
  if (
    spentGrosze * WHOLE >
    limitGrosze * hundredthsOf(thresholds.alarmPercent)
  ) {
    return BudgetAlert.ALARM;
  }
  if (spentGrosze === limitGrosze) {
    return BudgetAlert.REACHED;
  }
  if (
    spentGrosze * WHOLE >=
    limitGrosze * hundredthsOf(thresholds.warningPercent)
  ) {
    return BudgetAlert.NEAR;
  }
  return BudgetAlert.NONE;
}
