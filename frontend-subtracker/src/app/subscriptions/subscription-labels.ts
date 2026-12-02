// The single source of the Polish names of subscription codes, for the list and the form.
import { formatNumber } from '@angular/common';
import { daysFromToday } from '../shared/date-only';
import { polishPlural } from '../shared/polish-plural';
import {
  type AlertLevel,
  alarmUsageHundredths,
  budgetAlertLevel,
  budgetBarFill,
  budgetUsagePercent,
  countBudgetAlerts,
} from './budget-alert';
import { countDuplicateWarnings } from './duplicate-warning';
import type {
  BillingCycle,
  BudgetAlert,
  CategoryCostTotal,
  CostTotals,
  DuplicateWarning,
  LimitForecast,
  PaymentMethod,
  Subscription,
  SubscriptionSort,
  SubscriptionStatus,
} from './subscription.types';

export const STATUS_LABELS: Record<SubscriptionStatus, string> = {
  trial: 'Trial',
  active: 'Aktywna',
  cancelled_pending: 'W trakcie anulowania',
  cancelled: 'Anulowana',
};

// S-18: the orders of the "Sortuj" field on /subscriptions; the default first.
export const SORT_LABELS: Record<SubscriptionSort, string> = {
  status_then_date: 'Najbliższe najpierw',
  name_asc: 'Nazwa A–Ż',
  name_desc: 'Nazwa Ż–A',
  amount_desc: 'Najdroższe miesięcznie',
  amount_asc: 'Najtańsze miesięcznie',
  date_asc: 'Data rosnąco',
  date_desc: 'Data malejąco',
};

// The option of the "Kategoria" and "Status" fields that turns the filter off.
export const ALL_FILTER_LABEL = 'Wszystkie';

// The list of an account without subscriptions, and an empty result of the filters.
export const noSubscriptionsMessage = 'Nie masz jeszcze żadnych subskrypcji.';
export const noFilterResultsMessage = 'Brak subskrypcji spełniających filtry.';

// The billing-cycle switch in the form.
export const BILLING_CYCLE_LABELS: Record<BillingCycle, string> = {
  monthly: 'Miesiąc',
  yearly: 'Rok',
};

// Under the amount in the desktop table.
export const BILLING_CYCLE_NOTES: Record<BillingCycle, string> = {
  monthly: 'miesięcznie',
  yearly: 'rocznie',
};

// After the amount in the phone list.
export const BILLING_CYCLE_SHORT: Record<BillingCycle, string> = {
  monthly: '/ mies.',
  yearly: '/ rok',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  credit_card: 'Karta kredytowa',
  debit_card: 'Karta debetowa',
  blik: 'BLIK',
  bank_transfer: 'Przelew lub zlecenie stałe',
  e_wallet: 'Portfel elektroniczny',
  other: 'Inne',
};

// What the date in the "Kolejna data" column means for each status.
export const DATE_NOTES: Record<SubscriptionStatus, string> = {
  trial: 'koniec triala',
  active: 'rozliczenie',
  cancelled_pending: 'do',
  cancelled: 'zakończona',
};

// The date the list shows and the API sorts by: the end of the trial for a trial, otherwise the
// next billing date.
export function referenceDate(subscription: Subscription): string {
  return subscription.status === 'trial' && subscription.trialEndDate !== null
    ? subscription.trialEndDate
    : subscription.nextBillingDate;
}

// "dziś", "jutro", "za N dni"; null for a past day, since "za -3 dni" makes no sense. The lifecycle
// job (S-05) moves past dates on daily at 00:05 and on every API start, so a past day here means at
// most a day's delay (or a list opened before midnight).
export function relativeDays(days: number | null): string | null {
  if (days === null || days < 0) {
    return null;
  }
  if (days === 0) {
    return 'dziś';
  }
  return days === 1 ? 'jutro' : `za ${days} dni`;
}

// How far away the end of a trial is; only a trial shows it.
function trialCountdown(subscription: Subscription, today: Date): string | null {
  return subscription.status === 'trial'
    ? relativeDays(daysFromToday(referenceDate(subscription), today))
    : null;
}

// The note under the date in the desktop table: "koniec triala, za 4 dni", "rozliczenie", …
export function dateNote(subscription: Subscription, today: Date): string {
  const countdown = trialCountdown(subscription, today);
  const note = DATE_NOTES[subscription.status];
  return countdown === null ? note : `${note}, ${countdown}`;
}

// The text before the date on the phone: "za 4 dni, " for a trial, "do " while the cancellation
// runs out, nothing otherwise.
export function phoneDatePrefix(subscription: Subscription, today: Date): string {
  if (subscription.status === 'cancelled_pending') {
    return 'do ';
  }
  const countdown = trialCountdown(subscription, today);
  return countdown === null ? '' : `${countdown}, `;
}

// The status message after a new subscription is saved.
export function addedSubscriptionMessage(name: string): string {
  return `Dodano subskrypcję „${name}”.`;
}

// The status message after an edited subscription is saved.
export function updatedSubscriptionMessage(name: string): string {
  return `Zapisano zmiany w subskrypcji „${name}”.`;
}

// The status message after a subscription is deleted.
export function deletedSubscriptionMessage(name: string): string {
  return `Usunięto subskrypcję „${name}”.`;
}

// The status message after a subscription is cancelled (it is now cancelled_pending).
export function cancelledSubscriptionMessage(name: string): string {
  return `Anulowano subskrypcję „${name}”.`;
}

// The status message after a cancelled_pending subscription is resumed (it is active again).
export function resumedSubscriptionMessage(name: string): string {
  return `Przywrócono subskrypcję „${name}”.`;
}

// The error when "Przywróć" did not reach the API or the API failed; the list stays as it was.
export function resumeFailedMessage(name: string): string {
  return `Nie udało się przywrócić subskrypcji „${name}”. Spróbuj ponownie.`;
}

// The status message when a cancel or resume finds the subscription in another status (409),
// e.g. changed in another tab; the list is read again.
export const conflictSubscriptionMessage = 'Stan subskrypcji zmienił się w międzyczasie.';

// The status message when the edited subscription is gone (e.g. deleted in another tab).
export const missingSubscriptionMessage = 'Tej subskrypcji już nie ma na liście.';

const SUBSCRIPTION_FORMS = { one: 'subskrypcja', few: 'subskrypcje', many: 'subskrypcji' };

// "1 subskrypcja", "3 subskrypcje", "12 subskrypcji": the count in a category of the cost totals.
export function subscriptionCountLabel(count: number): string {
  return `${count} ${polishPlural(count, SUBSCRIPTION_FORMS)}`;
}

// S-07: the state of a category's duplicate warning in words; the alert summary mail says the same.
// Pinned to the backend copy (alert-summary.ts) by backend-subtracker/test/contract/
// alert-labels.contract.spec.ts: change both sides together, or that spec fails.
export const DUPLICATE_WARNING_LABELS: Record<Exclude<DuplicateWarning, 'none'>, string> = {
  reached: 'Osiągnięto próg',
  exceeded: 'Przekroczono próg',
};

// The description of a category's duplicate warning (S-07): "Osiągnięto próg: 2 z 2",
// "Przekroczono próg: 3 z 2"; null without a warning, and for a code the map does not know (e.g. a
// new one from the API), so it is never shown as "undefined".
export function duplicateWarningNote(item: CategoryCostTotal): string | null {
  const warning = item.duplicateWarning;
  return warning !== 'none' && warning in DUPLICATE_WARNING_LABELS
    ? `${DUPLICATE_WARNING_LABELS[warning]}: ${item.subscriptionCount} z ${item.duplicateThreshold}`
    : null;
}

const EXCEEDED_FORMS = {
  one: 'kategoria przekroczyła',
  few: 'kategorie przekroczyły',
  many: 'kategorii przekroczyło',
};
const REACHED_FORMS = {
  one: 'kategoria osiągnęła',
  few: 'kategorie osiągnęły',
  many: 'kategorii osiągnęło',
};

// The spoken state of the collapsed category list: "1 kategoria przekroczyła próg, 2 kategorie
// osiągnęły próg"; null when no category warns.
export function duplicateWarningsSummary(categories: readonly CategoryCostTotal[]): string | null {
  const parts: string[] = [];
  const exceeded = countDuplicateWarnings(categories, 'exceeded');
  if (exceeded > 0) {
    parts.push(`${exceeded} ${polishPlural(exceeded, EXCEEDED_FORMS)} próg`);
  }
  const reached = countDuplicateWarnings(categories, 'reached');
  if (reached > 0) {
    parts.push(`${reached} ${polishPlural(reached, REACHED_FORMS)} próg`);
  }
  return parts.length > 0 ? parts.join(', ') : null;
}

// S-08: the state of a monthly limit in words, so colour is never the only information. Pinned to
// the backend copy (alert-summary.ts) by backend-subtracker/test/contract/
// alert-labels.contract.spec.ts: change both sides together, or that spec fails.
export const BUDGET_ALERT_LABELS: Record<Exclude<BudgetAlert, 'none'>, string> = {
  near: 'Zbliżasz się do limitu',
  // S-20: above the account's alarm threshold, yet not above the limit.
  alarm: 'Przekroczono próg alarmowy',
  reached: 'Wykorzystano limit',
  exceeded: 'Przekroczono limit',
};

// The words of a budget alert; null without one.
export function budgetAlertNote(alert: BudgetAlert): string | null {
  return alert === 'none' ? null : BUDGET_ALERT_LABELS[alert];
}

// An API amount in the Polish number format of `locale` ("1233.87" → "1 233,87").
function formatAmount(amount: string, locale: string): string {
  return formatNumber(Number(amount), locale, '1.2-2');
}

// S-20: an alert threshold in the API's format in the Polish number format of `locale`, without
// trailing zeros ("90.00" → "90", "92.50" → "92,5", "92.25" → "92,25"); the form fields of /budget
// show it the same way.
export function formatPercent(percent: string, locale: string): string {
  return formatNumber(Number(percent), locale, '1.0-2');
}

// "170,00 z 200,00 zł (85%)": the spending against a limit, the share rounded down (99.9% shows
// as 99%). A limit of 0 has no share, so it shows only "5,00 z 0,00 zł".
export function budgetUsageText(spent: string, limit: string, locale: string): string {
  const usage = `${formatAmount(spent, locale)} z ${formatAmount(limit, locale)} zł`;
  const percent = budgetUsagePercent(spent, limit);
  return percent === null ? usage : `${usage} (${percent}%)`;
}

// "90,00 z 80,00 zł": a category's monthly sum against its limit; null without a limit.
export function categoryLimitUsage(item: CategoryCostTotal, locale: string): string | null {
  return item.monthlyLimit === null
    ? null
    : `${formatAmount(item.monthly, locale)} z ${formatAmount(item.monthlyLimit, locale)} zł`;
}

// "Limit: 90,00 z 80,00 zł": the same with its label (a phone card); null without a limit.
export function categoryLimitNote(item: CategoryCostTotal, locale: string): string | null {
  const usage = categoryLimitUsage(item, locale);
  return usage === null ? null : `Limit: ${usage}`;
}

const USED_FORMS = {
  one: 'kategoria wykorzystała',
  few: 'kategorie wykorzystały',
  many: 'kategorii wykorzystało',
};
const NEAR_FORMS = {
  one: 'kategoria zbliża się',
  few: 'kategorie zbliżają się',
  many: 'kategorii zbliża się',
};

// The spoken limit state of the categories, from the most severe: "1 kategoria przekroczyła limit,
// 1 kategoria przekroczyła próg alarmowy, 2 kategorie zbliżają się do limitu"; null when no
// category is close to its limit.
export function budgetAlertsSummary(categories: readonly CategoryCostTotal[]): string | null {
  const parts: string[] = [];
  const exceeded = countBudgetAlerts(categories, 'exceeded');
  if (exceeded > 0) {
    parts.push(`${exceeded} ${polishPlural(exceeded, EXCEEDED_FORMS)} limit`);
  }
  const alarm = countBudgetAlerts(categories, 'alarm');
  if (alarm > 0) {
    parts.push(`${alarm} ${polishPlural(alarm, EXCEEDED_FORMS)} próg alarmowy`);
  }
  const reached = countBudgetAlerts(categories, 'reached');
  if (reached > 0) {
    parts.push(`${reached} ${polishPlural(reached, USED_FORMS)} limit`);
  }
  const near = countBudgetAlerts(categories, 'near');
  if (near > 0) {
    parts.push(`${near} ${polishPlural(near, NEAR_FORMS)} do limitu`);
  }
  return parts.length > 0 ? parts.join(', ') : null;
}

// The spoken state of the collapsed category list, duplicates first, then limits: "1 kategoria
// przekroczyła próg, 1 kategoria zbliża się do limitu"; null when no category warns.
export function categoryAlertsSummary(categories: readonly CategoryCostTotal[]): string | null {
  const parts = [duplicateWarningsSummary(categories), budgetAlertsSummary(categories)].filter(
    (part): part is string => part !== null,
  );
  return parts.length > 0 ? parts.join(', ') : null;
}

// S-08: the overall monthly limit as the cost totals column and /dashboard show it next to the
// monthly sum.
export interface BudgetBar {
  // How full the bar is, 0–100, capped at a full bar.
  fill: number;
  // "170,00 z 200,00 zł (85%)"
  usage: string;
  alert: BudgetAlert;
  level: AlertLevel;
  // "Zbliżasz się do limitu"; null without an alert.
  note: string | null;
}

// The bar of the overall monthly limit; null without a limit (no bar, no text).
export function budgetBar(totals: CostTotals, locale: string): BudgetBar | null {
  const { monthly, monthlyLimit, budgetAlert } = totals;
  if (monthlyLimit === null) {
    return null;
  }
  return {
    fill: budgetBarFill(monthly, monthlyLimit),
    usage: budgetUsageText(monthly, monthlyLimit, locale),
    alert: budgetAlert,
    level: budgetAlertLevel(budgetAlert),
    note: budgetAlertNote(budgetAlert),
  };
}

// S-19: one line of the budget forecast in the subscription form, for the overall limit or the
// limit of the chosen category: orange from the account's warning threshold up to its alarm
// threshold or exactly the limit, with the share ("Po zapisie wykorzystasz 85% limitu całościowego
// (170,00 z 200,00 zł)."); red above the limit with the whole excess after the save ("Po zapisie
// przekroczysz limit kategorii Rozrywka o 30,00 zł (…)."); S-20: red above the alarm threshold
// (`alarmPercent`, in the API's format) with the threshold and the share ("Po zapisie przekroczysz
// próg alarmowy (90%) limitu całościowego: wykorzystasz 95% (95,00 z 100,00 zł)."); null below the
// warning threshold. The level is the colour of the alert, the same as everywhere else; the share
// is rounded down, except over the alarm threshold (alarmUsageHundredths: two decimals, rounded up).
export function forecastNote(
  kind: 'overall' | 'category',
  forecast: LimitForecast,
  categoryName: string | null,
  alarmPercent: string,
  locale: string,
): { level: Exclude<AlertLevel, 'none'>; text: string } | null {
  const level = budgetAlertLevel(forecast.alert);
  if (level === 'none') {
    return null;
  }
  const usage = `(${formatAmount(forecast.monthlyAfter, locale)} z ${formatAmount(forecast.limit, locale)} zł)`;
  const category = categoryName === null ? '' : ` ${categoryName}`;
  const ofLimit = kind === 'overall' ? 'limitu całościowego' : `limitu kategorii${category}`;
  const percent = budgetUsagePercent(forecast.monthlyAfter, forecast.limit);
  const share = percent === null ? '' : `${percent}% `;
  if (forecast.alert === 'alarm') {
    const threshold = formatPercent(alarmPercent, locale);
    // The share up to two decimals, rounded up, so it always reads above the threshold.
    const hundredths = alarmUsageHundredths(forecast.monthlyAfter, forecast.limit);
    const alarmShare =
      hundredths === null ? '' : `${formatNumber(hundredths / 100, locale, '1.0-2')}% `;
    return {
      level,
      text: `Po zapisie przekroczysz próg alarmowy (${threshold}%) ${ofLimit}: wykorzystasz ${alarmShare}${usage}.`,
    };
  }
  if (level === 'exceeded') {
    const limit = kind === 'overall' ? 'limit całościowy' : `limit kategorii${category}`;
    return {
      level,
      text: `Po zapisie przekroczysz ${limit} o ${formatAmount(forecast.overBy, locale)} zł ${usage}.`,
    };
  }
  return { level, text: `Po zapisie wykorzystasz ${share}${ofLimit} ${usage}.` };
}
