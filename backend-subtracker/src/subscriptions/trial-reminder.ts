import type { JobRunReport } from '../jobs/job-run.types.js';
import { escapeHtml } from '../mail/escape-html.js';
import type { MailContent } from '../mail/mail.types.js';
import {
  addDays,
  daysBetween,
  formatPolishDate,
} from '../shared/date/calendar-day.js';
import { formatPln } from '../shared/money/grosze.js';
import type { TrialReminderRunResult } from './services/trial-reminder.service.js';
import { BillingCycle } from './subscription.types.js';

// A trial is reminded about when its end is at most this many days ahead: from today up to and
// including today + 7. A trial that entered the window late (added inside it, or a missed run)
// is reminded about on the next run.
export const TRIAL_REMINDER_DAYS_BEFORE = 7;

// The window of trial end dates (inclusive, YYYY-MM-DD) that are due for a reminder today.
export function trialReminderWindow(today: string): {
  from: string;
  to: string;
} {
  return { from: today, to: addDays(today, TRIAL_REMINDER_DAYS_BEFORE) };
}

// One trial in the reminder mail; amount as the API's string ("43.00"), the price per cycle after
// the trial.
export interface TrialReminderItem {
  name: string;
  trialEndDate: string;
  amount: string;
  billingCycle: BillingCycle;
}

export interface TrialReminderMailInput {
  items: TrialReminderItem[];
  today: string;
  subscriptionsUrl: string;
}

const CYCLE_LABELS: Record<BillingCycle, string> = {
  [BillingCycle.MONTHLY]: 'mies.',
  [BillingCycle.YEARLY]: 'rok',
};

// "dziś", "jutro" or "za N dni"; the job only reminds about trials that have not ended yet.
function daysLeftLabel(today: string, trialEndDate: string): string {
  const days = daysBetween(today, trialEndDate);
  if (days < 0) {
    throw new Error(`Trial ended before today: ${trialEndDate}`);
  }
  if (days === 0) {
    return 'dziś';
  }
  if (days === 1) {
    return 'jutro';
  }
  return `za ${days} dni`;
}

// "43.00" → "43,00 zł / mies."
function amountPerCycle(amount: string, cycle: BillingCycle): string {
  return `${formatPln(amount)} / ${CYCLE_LABELS[cycle]}`;
}

// The one mail a run sends to a user, listing all of that user's trials due for a reminder.
export function trialReminderMail({
  items,
  today,
  subscriptionsUrl,
}: TrialReminderMailInput): MailContent {
  if (items.length === 0) {
    throw new Error('A trial reminder needs at least one trial');
  }
  const lines = [...items]
    .sort(
      (a, b) =>
        a.trialEndDate.localeCompare(b.trialEndDate) ||
        a.name.localeCompare(b.name, 'pl'),
    )
    .map((item) => ({
      name: item.name,
      daysLeft: daysLeftLabel(today, item.trialEndDate),
      endDate: formatPolishDate(item.trialEndDate),
      price: amountPerCycle(item.amount, item.billingCycle),
    }));

  const subject =
    lines.length === 1
      ? `Okres próbny „${lines[0].name}” kończy się ${lines[0].daysLeft}`
      : `Kończą się okresy próbne (${lines.length})`;
  const intro =
    lines.length === 1
      ? 'Wkrótce kończy się okres próbny subskrypcji:'
      : 'Wkrótce kończą się okresy próbne subskrypcji:';
  const hint =
    'Jeśli nie chcesz płacić, zrezygnuj u dostawcy przed końcem okresu próbnego, a potem oznacz subskrypcję jako anulowaną w SubTrackerze.';
  const linkLabel = 'Otwórz listę subskrypcji w SubTrackerze';

  const textLines = lines.map(
    (line) =>
      `- ${line.name}: koniec ${line.endDate} (${line.daysLeft}), potem ${line.price}`,
  );
  const htmlLines = lines.map(
    (line) =>
      `<li><strong>${escapeHtml(line.name)}</strong>: koniec ${escapeHtml(line.endDate)} (${escapeHtml(line.daysLeft)}), potem ${escapeHtml(line.price)}</li>`,
  );

  return {
    subject,
    text: [
      intro,
      textLines.join('\n'),
      hint,
      `${linkLabel}:\n${subscriptionsUrl}`,
    ].join('\n\n'),
    html: [
      `<p>${escapeHtml(intro)}</p>`,
      `<ul>${htmlLines.join('')}</ul>`,
      `<p>${escapeHtml(hint)}</p>`,
      `<p><a href="${escapeHtml(subscriptionsUrl)}">${escapeHtml(linkLabel)}</a></p>`,
    ].join(''),
  };
}

// The failure code of a run in which every user due for a reminder had their mail fail.
export const TRIAL_REMINDER_ALL_FAILED = 'send: all_users_failed';

// How a run of the reminders reads in the job register. Users whose mail failed stay due for the
// next run and lost reminders are not retried; the operator hears about both (partial). When mail
// failed for every user and nobody got one (e.g. the users' SMTP is down) the run is failed, with
// its counters. Skipped users are no failure.
export function trialReminderReport(
  result: TrialReminderRunResult,
): JobRunReport {
  const report: JobRunReport = {
    counters: { ...result },
    partial: result.usersFailed > 0 || result.remindersLost > 0,
    lost: result.remindersLost > 0,
  };
  if (result.usersFailed > 0 && result.usersNotified === 0) {
    report.failed = TRIAL_REMINDER_ALL_FAILED;
  }
  return report;
}
