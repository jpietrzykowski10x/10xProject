// The API contract of backend-subtracker/src/subscriptions (subscription.types.ts, dtos/).
// Codes stay in English; Polish names live in subscription-labels.ts. The unions and constants are
// pinned to the backend by backend-subtracker/test/contract/contract-values.contract.spec.ts
// (interfaces are not): change both sides together.

export type SubscriptionStatus = 'trial' | 'active' | 'cancelled_pending' | 'cancelled';

export type BillingCycle = 'monthly' | 'yearly';

// FR-004: credit card, debit card, BLIK, bank transfer / standing order, e-wallet, other.
export type PaymentMethod =
  'credit_card' | 'debit_card' | 'blik' | 'bank_transfer' | 'e_wallet' | 'other';

// The duplicate warning of a category in the cost totals (S-07), from the least to the most severe.
export type DuplicateWarning = 'none' | 'reached' | 'exceeded';

// S-08/S-20 (backend budget-alert.ts): how a monthly sum compares with its monthly limit, by the
// account's alert thresholds (a warning and an alarm share of the limit, budget/budget.types.ts).
// `none` without a limit, with nothing spent or below the warning threshold; `near` from the
// warning threshold up; `alarm` above the alarm threshold yet not above the limit; `reached` at
// exactly the limit (possible only with an alarm threshold of 100%); `exceeded` above the limit
// (with a limit of 0, from the first grosz).
export type BudgetAlert = 'none' | 'near' | 'alarm' | 'reached' | 'exceeded';

// The orders of GET /subscriptions (backend SubscriptionSort, FR-016). The default groups by status
// and then takes the nearest date; every other one starts with its own key and falls back to the
// default order.
export const SUBSCRIPTION_SORTS = [
  'status_then_date',
  'name_asc',
  'name_desc',
  'amount_desc',
  'amount_asc',
  'date_asc',
  'date_desc',
] as const;

export type SubscriptionSort = (typeof SUBSCRIPTION_SORTS)[number];

export const DEFAULT_SUBSCRIPTION_SORT: SubscriptionSort = 'status_then_date';

// Rows per page of GET /subscriptions: the API's default, so the page never sends it.
export const SUBSCRIPTION_PAGE_SIZE = 25;
// The highest page the API accepts (a larger one is a 400); the address reads it as page 1.
export const SUBSCRIPTION_PAGE_MAX = 1_000_000;

export const SUBSCRIPTION_NAME_MAX_LENGTH = 100;
export const CATEGORY_NAME_MAX_LENGTH = 50;
export const AMOUNT_MAX = 99999.99;

export interface Category {
  id: string;
  name: string;
  isDefault: boolean;
}

// `amount` is the price per billing cycle with two decimals ("43.00"); dates are calendar days
// (YYYY-MM-DD) without a time zone; `trialEndDate` is set only for a trial.
export interface Subscription {
  id: string;
  name: string;
  category: Category;
  amount: string;
  billingCycle: BillingCycle;
  paymentMethod: PaymentMethod;
  status: SubscriptionStatus;
  trialEndDate: string | null;
  nextBillingDate: string;
  createdAt: string;
}

// What the list on /subscriptions shows: the order, the filters (null: all) and the page, from 1.
// The address and the request carry only the values that differ from the default.
export interface SubscriptionListQuery {
  sort: SubscriptionSort;
  category: string | null;
  status: SubscriptionStatus | null;
  page: number;
}

// GET /subscriptions: one page of the account's list, already in the requested order. `total`
// counts every row that matches the filters, so a page past the end has no items but the real
// total.
export interface SubscriptionPage {
  items: Subscription[];
  total: number;
  page: number;
  pageSize: number;
}

// POST /subscriptions. `trialEndDate` is required for a trial and must be absent or null otherwise;
// `nextBillingDate` must not be earlier than `trialEndDate`.
export interface CreateSubscriptionRequest {
  name: string;
  categoryId: string;
  amount: number;
  billingCycle: BillingCycle;
  paymentMethod: PaymentMethod;
  status: SubscriptionStatus;
  trialEndDate?: string | null;
  nextBillingDate: string;
}

// POST /categories; 409 when the user or a default category already has the name (any case).
export interface CreateCategoryRequest {
  name: string;
}

// GET /subscriptions/totals (backend cost-totals.ts). Amounts are in the API's format ("102.82").
// Only trial, active and cancelled_pending subscriptions count. `monthly` is the sum of the
// per-subscription monthly amounts (a yearly one divided by 12 and rounded each); `yearly` is the
// real yearly spend (monthly × 12 plus yearly unchanged).
// S-07 (backend duplicate-warning.ts): `duplicateWarning` compares `subscriptionCount` with the
// user's `duplicateThreshold` for the category: `exceeded` above it, `reached` at it (from one
// subscription up), `none` otherwise.
export interface CategoryCostTotal {
  category: Category;
  monthly: string;
  yearly: string;
  subscriptionCount: number;
  duplicateThreshold: number;
  duplicateWarning: DuplicateWarning;
  // S-08: the category's monthly limit (null: none) and how its `monthly` compares with it.
  monthlyLimit: string | null;
  budgetAlert: BudgetAlert;
}

// S-19 (backend budget-forecast.ts): the state of one monthly limit after a save. `overBy` is how
// far `monthlyAfter` goes over `limit` when the alert is exceeded, "0.00" otherwise.
export interface LimitForecast {
  limit: string;
  monthlyAfter: string;
  alert: BudgetAlert;
  overBy: string;
}

// GET /subscriptions/forecast: null for a limit that is not set (or a category the account cannot
// use). S-20: the account's alert thresholds in the API's format ("80.00", "92.50") come along, so
// the form can name the alarm threshold a save goes over.
export interface BudgetForecast {
  overall: LimitForecast | null;
  category: LimitForecast | null;
  budgetWarningPercent: string;
  budgetAlarmPercent: string;
}

// The query of GET /subscriptions/forecast: the form's fields that change the sums, the amount in
// the API's format; `subscriptionId` only while editing.
export interface BudgetForecastQuery {
  categoryId: string;
  amount: string;
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
  subscriptionId?: string;
}

// `categories` holds only categories with a counted subscription, in display order: monthly
// descending, then the Polish name order.
export interface CostTotals {
  monthly: string;
  yearly: string;
  // S-08: the overall monthly limit (null: none) and how `monthly` compares with it.
  monthlyLimit: string | null;
  budgetAlert: BudgetAlert;
  categories: CategoryCostTotal[];
}
