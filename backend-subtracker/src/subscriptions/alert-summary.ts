import type { JobRunReport } from '../jobs/job-run.types.js';
import { escapeHtml } from '../mail/escape-html.js';
import type { MailContent } from '../mail/mail.types.js';
import { formatPln } from '../shared/money/grosze.js';
import { isDateOnly } from '../shared/validation/date-only.js';
import { BudgetAlert } from './budget-alert.js';
import { DuplicateWarning } from './duplicate-warning.js';
import type { CostTotalsResponse } from './subscription.types.js';

// The month the summary job handles on `today` (YYYY-MM-DD in APP_TIME_ZONE): its first day,
// YYYY-MM-01. An account is due for that month when it is active, was created before that day and
// has not been handled for it yet (alert-summary.service.ts).
export function summaryMonth(today: string): string {
  if (!isDateOnly(today)) {
    throw new Error(`Not a YYYY-MM-DD day: ${JSON.stringify(today)}`);
  }
  return `${today.slice(0, 8)}01`;
}

// The last day of the month on which a failed summary is still retried: through the 7th the claim
// is released after a failure, so the next run tries again; from the 8th the claim stays and the
// account gets no summary that month (lost). Like the 7-day window of the trial reminder, it bounds
// the operator alerts a lasting failure (a full mailbox, a broken lookup) gives to one week.
export const ALERT_SUMMARY_RETRY_DAYS = 7;

// Whether a summary that failed on `today` (YYYY-MM-DD in APP_TIME_ZONE) is released for a retry.
export function retriesFailedSummary(today: string): boolean {
  summaryMonth(today);
  return Number(today.slice(8, 10)) <= ALERT_SUMMARY_RETRY_DAYS;
}

// A monthly limit in an alert state, with the monthly spend against it (API amounts, "130.00").
export interface LimitAlertItem {
  alert: Exclude<BudgetAlert, BudgetAlert.NONE>;
  spent: string;
  limit: string;
}

// A category's duplicate warning: its count of counted subscriptions against its threshold.
export interface DuplicateAlertItem {
  warning: Exclude<DuplicateWarning, DuplicateWarning.NONE>;
  count: number;
  threshold: number;
}

// One line of the summary: the overall limit (category null) or one category with its limit alert,
// its duplicate warning or both.
export interface AlertSummaryItem {
  category: string | null;
  limit: LimitAlertItem | null;
  duplicates: DuplicateAlertItem | null;
}

function limitAlert(
  alert: BudgetAlert,
  spent: string,
  limit: string | null,
): LimitAlertItem | null {
  if (alert === BudgetAlert.NONE) {
    return null;
  }
  // budgetAlert() gives no alert without a limit, so this is a programming error.
  if (limit === null) {
    throw new Error(`A ${alert} limit alert without a limit`);
  }
  return { alert, spent, limit };
}

// The active alerts of an account (S-21): every state the frontend shows in colour, i.e. any
// limit state but none (near, alarm, reached, exceeded) and any duplicate warning but none
// (reached, exceeded). The overall limit comes first, then the categories in the order of the
// totals. An empty list means no mail.
export function activeAlerts(totals: CostTotalsResponse): AlertSummaryItem[] {
  const items: AlertSummaryItem[] = [];
  const overall = limitAlert(
    totals.budgetAlert,
    totals.monthly,
    totals.monthlyLimit,
  );
  if (overall !== null) {
    items.push({ category: null, limit: overall, duplicates: null });
  }
  for (const item of totals.categories) {
    const limit = limitAlert(item.budgetAlert, item.monthly, item.monthlyLimit);
    const duplicates: DuplicateAlertItem | null =
      item.duplicateWarning === DuplicateWarning.NONE
        ? null
        : {
            warning: item.duplicateWarning,
            count: item.subscriptionCount,
            threshold: item.duplicateThreshold,
          };
    if (limit !== null || duplicates !== null) {
      items.push({ category: item.category.name, limit, duplicates });
    }
  }
  return items;
}

// The words of a limit state, a copy of BUDGET_ALERT_LABELS in the frontend
// (subscriptions/subscription-labels.ts), so the mail says what the dashboard shows; pinned to the
// frontend copy by backend-subtracker/test/contract/alert-labels.contract.spec.ts.
export const BUDGET_ALERT_LABELS: Record<LimitAlertItem['alert'], string> = {
  [BudgetAlert.NEAR]: 'Zbliżasz się do limitu',
  [BudgetAlert.ALARM]: 'Przekroczono próg alarmowy',
  [BudgetAlert.REACHED]: 'Wykorzystano limit',
  [BudgetAlert.EXCEEDED]: 'Przekroczono limit',
};

// As duplicateWarningNote in the frontend: "Osiągnięto próg: 3 z 3", "Przekroczono próg: 4 z 3";
// pinned to the frontend copy by backend-subtracker/test/contract/alert-labels.contract.spec.ts.
export const DUPLICATE_WARNING_LABELS: Record<
  DuplicateAlertItem['warning'],
  string
> = {
  [DuplicateWarning.REACHED]: 'Osiągnięto próg',
  [DuplicateWarning.EXCEEDED]: 'Przekroczono próg',
};

const OVERALL_LIMIT_LABEL = 'Limit całościowy';

export interface AlertSummaryMailInput {
  items: AlertSummaryItem[];
  // FRONTEND_URL, without a trailing slash.
  frontendUrl: string;
}

// "Przekroczono limit (130,00 zł z 120,00 zł)"; "Osiągnięto próg: 3 z 3"; both joined by "; ".
function alertDescription(item: AlertSummaryItem): string {
  const parts: string[] = [];
  if (item.limit !== null) {
    const { alert, spent, limit } = item.limit;
    parts.push(
      `${BUDGET_ALERT_LABELS[alert]} (${formatPln(spent)} z ${formatPln(limit)})`,
    );
  }
  if (item.duplicates !== null) {
    const { warning, count, threshold } = item.duplicates;
    parts.push(`${DUPLICATE_WARNING_LABELS[warning]}: ${count} z ${threshold}`);
  }
  return parts.join('; ');
}

// The one monthly mail of an account (S-21, FR-015): its active alerts at the time of sending, a
// link to the dashboard and how to turn the mail off.
export function alertSummaryMail({
  items,
  frontendUrl,
}: AlertSummaryMailInput): MailContent {
  if (items.length === 0) {
    throw new Error('An alert summary needs at least one alert');
  }
  const dashboardUrl = `${frontendUrl}/dashboard`;
  const accountUrl = `${frontendUrl}/account`;
  const lines = items.map((item) => ({
    label: item.category ?? OVERALL_LIMIT_LABEL,
    description: alertDescription(item),
  }));

  const intro =
    'Oto Twoje aktywne alerty limitów i duplikatów subskrypcji w SubTrackerze:';
  const linkLabel = 'Otwórz podsumowanie w SubTrackerze';
  const optOut = 'Wyłącz te maile w ustawieniach konta:';

  const textLines = lines.map((line) => `- ${line.label}: ${line.description}`);
  const htmlLines = lines.map(
    (line) =>
      `<li><strong>${escapeHtml(line.label)}</strong>: ${escapeHtml(line.description)}</li>`,
  );

  return {
    subject: 'SubTracker: podsumowanie alertów',
    text: [
      intro,
      textLines.join('\n'),
      `${linkLabel}:\n${dashboardUrl}`,
      `${optOut} ${accountUrl}`,
    ].join('\n\n'),
    html: [
      `<p>${escapeHtml(intro)}</p>`,
      `<ul>${htmlLines.join('')}</ul>`,
      `<p><a href="${escapeHtml(dashboardUrl)}">${escapeHtml(linkLabel)}</a></p>`,
      `<p>${escapeHtml(optOut)} <a href="${escapeHtml(accountUrl)}">${escapeHtml(accountUrl)}</a></p>`,
    ].join(''),
  };
}

// What one run did over the accounts due for the month: queued (read as due), mailed, handled
// without a mail (no active alert, the mail turned off), skipped (the account was deleted or
// blocked after the claim, the latter released so an unblocked account gets it later, or the
// server refused the address as nonexistent), failed (the claim was released, so the next run tries
// again) and lost (a failure after the 7th, ALERT_SUMMARY_RETRY_DAYS,
// or a claim that could not be released, so the account gets no summary this month).
export interface AlertSummaryRunResult {
  usersQueued: number;
  usersMailed: number;
  usersWithoutAlerts: number;
  usersOptedOut: number;
  usersSkipped: number;
  usersFailed: number;
  usersLost: number;
}

// The failure code of a run in which every failure left nobody mailed.
export const ALERT_SUMMARY_ALL_FAILED = 'send: all_users_failed';

// How a run reads in the job register, like trialReminderReport: failed or lost users make it
// partial (lost too when a summary is lost); failures with nobody mailed make it failed, with its
// counters. Accounts without alerts, opted out or skipped are no failure.
export function alertSummaryReport(
  result: AlertSummaryRunResult,
): JobRunReport {
  const report: JobRunReport = {
    counters: { ...result },
    partial: result.usersFailed > 0 || result.usersLost > 0,
    lost: result.usersLost > 0,
  };
  if (result.usersFailed > 0 && result.usersMailed === 0) {
    report.failed = ALERT_SUMMARY_ALL_FAILED;
  }
  return report;
}
