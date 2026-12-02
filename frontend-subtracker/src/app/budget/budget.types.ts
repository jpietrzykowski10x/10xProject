// The API contract of GET and PUT /budget (backend-subtracker/src/subscriptions: subscription.types.ts,
// dtos/update-budget.dto.ts, duplicate-warning.ts). S-08 extends the same types with the limits.
// The constants are pinned to the backend by
// backend-subtracker/test/contract/contract-values.contract.spec.ts (interfaces are not).
import type { Category } from '../subscriptions/subscription.types';

// The threshold of active subscriptions per category (S-07): a whole number from 0 to 99. The
// user's default threshold has the same range.
export const DUPLICATE_THRESHOLD_MIN = 0;
export const DUPLICATE_THRESHOLD_MAX = 99;

// S-20: a limit alert threshold is a share of a limit in percent, from 0 to 100 with at most two
// decimals; the warning threshold strictly below the alarm one. 80 and 100 until the user saves a
// pair.
export const BUDGET_ALERT_PERCENT_MIN = 0;
export const BUDGET_ALERT_PERCENT_MAX = 100;
export const BUDGET_ALERT_PERCENT_FRACTION_DIGITS = 2;

export interface CategoryBudget {
  category: Category;
  duplicateThreshold: number;
  // S-08: the category's monthly limit in the API's format ("80.00"); null: no limit.
  monthlyLimit: string | null;
}

// GET and PUT /budget: the user's default threshold (3 until they save one) and every category of
// the user, defaults first, in the order of GET /categories. A category without a threshold of its
// own shows the current default; a new own category gets a copy of the default when it is created.
// S-08: `monthlyLimit` is the overall monthly limit (null: none).
// S-20: the account's limit alert thresholds in the API's format ("80.00", "92.50"), the same for
// the overall limit and every category limit.
export interface BudgetResponse {
  defaultDuplicateThreshold: number;
  monthlyLimit: string | null;
  budgetWarningPercent: string;
  budgetAlarmPercent: string;
  categories: CategoryBudget[];
}

// One category of PUT /budget: a field left out stays as it is, `monthlyLimit: null` removes the
// limit; at least one of the two fields is required.
export interface CategoryBudgetRequest {
  categoryId: string;
  duplicateThreshold?: number;
  monthlyLimit?: number | null;
}

// PUT /budget: only what the request names changes; at least one field is required.
// A limit is an amount from 0 to 99 999,99 with at most two decimals; null removes it.
// S-20: the alert thresholds go as a pair, both or neither, the warning strictly below the alarm;
// anything else is a 400.
// 400 for the whole request when any category is unknown or another account's; nothing is saved then.
export interface UpdateBudgetRequest {
  defaultDuplicateThreshold?: number;
  monthlyLimit?: number | null;
  budgetWarningPercent?: number;
  budgetAlarmPercent?: number;
  categories?: CategoryBudgetRequest[];
}
