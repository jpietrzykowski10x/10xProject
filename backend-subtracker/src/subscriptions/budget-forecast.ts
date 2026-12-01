import { fromGrosze, toGrosze } from '../shared/money/grosze.js';
import { BudgetAlert, type BudgetAlertThresholds } from './budget-alert.js';
import {
  alertOf,
  alertThresholdsOf,
  COUNTED_STATUSES,
  monthlyGrosze,
  type UserBudgetSettings,
} from './cost-totals.js';
import type {
  BillingCycle,
  BudgetForecastResponse,
  LimitForecast,
  SubscriptionStatus,
} from './subscription.types.js';

// A counted subscription of the account (status in COUNTED_STATUSES), without the one being edited.
export interface ForecastRow {
  amount: string;
  billingCycle: BillingCycle;
  categoryId: string;
}

// The subscription as the form would save it. A null category is one the account cannot use: the
// save will refuse it, so only the overall limit is forecast.
export interface ForecastCandidate {
  categoryId: string | null;
  amount: string;
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
}

type ForecastLimits = Pick<
  UserBudgetSettings,
  | 'monthlyLimit'
  | 'limitByCategory'
  | 'budgetWarningPercent'
  | 'budgetAlarmPercent'
>;

function limitForecast(
  spentGrosze: number,
  limit: string | null,
  thresholds: BudgetAlertThresholds,
): LimitForecast | null {
  if (limit === null) {
    return null;
  }
  const limitGrosze = toGrosze(limit);
  const alert = alertOf(spentGrosze, limit, thresholds);
  return {
    limit,
    monthlyAfter: fromGrosze(spentGrosze),
    alert,
    overBy: fromGrosze(
      alert === BudgetAlert.EXCEEDED ? spentGrosze - limitGrosze : 0,
    ),
  };
}

// S-19 (FR-012): the state of the overall limit and of the candidate's category limit after the
// save. The sums and the alert come from the same functions as the cost totals (monthlyGrosze,
// COUNTED_STATUSES, budgetAlert, the account's alert thresholds), so the forecast and the alert
// after the save always agree; the thresholds go back too, for the form's text (S-20). It
// describes the state after the save, whatever it was before: a candidate that is not counted
// (cancelled) adds nothing, yet an exceeded budget is still forecast as exceeded.
export function budgetForecast(
  rows: readonly ForecastRow[],
  limits: ForecastLimits,
  candidate: ForecastCandidate,
): BudgetForecastResponse {
  const added = COUNTED_STATUSES.includes(candidate.status)
    ? monthlyGrosze(toGrosze(candidate.amount), candidate.billingCycle)
    : 0;
  let overall = added;
  let inCategory = added;
  for (const row of rows) {
    const monthly = monthlyGrosze(toGrosze(row.amount), row.billingCycle);
    overall += monthly;
    if (row.categoryId === candidate.categoryId) {
      inCategory += monthly;
    }
  }

  const thresholds = alertThresholdsOf(limits);
  return {
    overall: limitForecast(overall, limits.monthlyLimit, thresholds),
    category:
      candidate.categoryId === null
        ? null
        : limitForecast(
            inCategory,
            limits.limitByCategory.get(candidate.categoryId) ?? null,
            thresholds,
          ),
    budgetWarningPercent: limits.budgetWarningPercent,
    budgetAlarmPercent: limits.budgetAlarmPercent,
  };
}
