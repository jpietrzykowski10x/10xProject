import { JOB_STALE_AFTER_HOURS } from '../jobs/job-health.js';
import { escapeHtml } from '../mail/escape-html.js';
import type { MailContent } from '../mail/mail.types.js';
import { APP_TIME_ZONE } from '../shared/date/calendar-day.js';
import {
  REMIND_EVERY_HOURS,
  type WatchdogAction,
  type WatchdogTarget,
} from './watchdog-policy.js';

export type WatchdogMailAction = Exclude<WatchdogAction, 'none'>;

export interface WatchdogMailInput {
  target: WatchdogTarget;
  action: WatchdogMailAction;
  // Consecutive failed checks: the current count when down, the count before the recovery.
  failures: number;
  firstFailureAt: string | undefined;
  now: Date;
  // The `jobs` target only: which jobs are stale or failed without the API's alert, or that /health
  // did not report them at all.
  jobs?: JobsProblem;
  // The `api` target only: the API answered, but /health reports the database as down.
  databaseDown?: boolean;
  // The `restarts` target only: restarts counted in the last hour and the version /health gave.
  restarts?: { count: number; version: string | undefined };
}

export type JobsProblem =
  | { kind: 'stale'; jobs: string[] }
  | { kind: 'unalerted'; jobs: string[] }
  | { kind: 'unreadable' };

const TARGET_NAMES: Record<
  Exclude<WatchdogTarget, 'jobs' | 'restarts'>,
  string
> = {
  api: 'API',
  frontend: 'Frontend',
};

function restartsSubjectOf(action: WatchdogMailAction): string {
  switch (action) {
    case 'alert-down':
      return 'SubTracker: API restartuje się w pętli';
    case 'remind-down':
      return 'SubTracker: API nadal restartuje się w pętli';
    case 'recovered':
      return 'SubTracker: API przestało się restartować';
  }
}

function jobsSubjectOf(problem: JobsProblem | undefined): string {
  switch (problem?.kind) {
    case 'unreadable':
      return 'stan zadań cyklicznych nieczytelny';
    case 'unalerted':
      return 'zadanie cykliczne się nie udało, a alarm z API nie dotarł';
    default:
      return `zadanie cykliczne nie ruszyło od ${JOB_STALE_AFTER_HOURS} h`;
  }
}

function subjectOf(input: WatchdogMailInput): string {
  if (input.target === 'jobs') {
    if (input.action === 'recovered') {
      return 'SubTracker: zadania cykliczne działają ponownie';
    }
    const problem = jobsSubjectOf(input.jobs);
    return `SubTracker: ${input.action === 'remind-down' ? 'nadal ' : ''}${problem}`;
  }
  if (input.target === 'restarts') {
    return restartsSubjectOf(input.action);
  }
  const name = TARGET_NAMES[input.target];
  if (input.databaseDown === true && input.action !== 'recovered') {
    return `SubTracker: ${name} ${input.action === 'remind-down' ? 'nadal ' : ''}bez bazy danych`;
  }
  switch (input.action) {
    case 'alert-down':
      return `SubTracker: ${name} nie odpowiada`;
    case 'remind-down':
      return `SubTracker: ${name} nadal nie odpowiada`;
    case 'recovered':
      return `SubTracker: ${name} działa ponownie`;
  }
}

function sentenceOf(action: WatchdogMailAction): string {
  switch (action) {
    case 'alert-down':
      return 'Watchdog wykrył awarię.';
    case 'remind-down':
      return `Awaria trwa. Kolejne przypomnienie za ${REMIND_EVERY_HOURS} h, jeśli nic się nie zmieni.`;
    case 'recovered':
      return 'Cel znów działa poprawnie.';
  }
}

function timeOf(iso: string | undefined): string {
  const at = iso === undefined ? Number.NaN : Date.parse(iso);
  return Number.isNaN(at)
    ? 'nieznany'
    : `${new Date(at).toLocaleString('pl-PL', { timeZone: APP_TIME_ZONE })} (${APP_TIME_ZONE})`;
}

// One line per unalerted job, one line otherwise.
function jobsLines(problem: JobsProblem): string[] {
  switch (problem.kind) {
    case 'unreadable':
      return ['stan zadań: /health nie zwrócił poprawnego pola jobs'];
    case 'stale':
      return [
        `zadania bez przebiegu od ${JOB_STALE_AFTER_HOURS} h: ${problem.jobs.join(', ')}`,
      ];
    case 'unalerted':
      return problem.jobs.map(
        (job) =>
          `przebieg ${job} się nie udał, a alarm z API nie dotarł; szczegóły w job_run i err.log`,
      );
  }
}

// The operator mail of the watchdog: the target, the failure count and when the failure started.
// No user data; the watchdog never reads any.
export function watchdogMail(input: WatchdogMailInput): MailContent {
  const lines = [
    `cel: ${input.target}`,
    `kolejne nieudane sprawdzenia: ${input.failures}`,
    `pierwsza porażka: ${timeOf(input.firstFailureAt)}`,
    `teraz: ${timeOf(input.now.toISOString())}`,
  ];
  if (input.jobs !== undefined && input.action !== 'recovered') {
    lines.push(...jobsLines(input.jobs));
  }
  if (input.databaseDown === true && input.action !== 'recovered') {
    lines.push(
      'przyczyna: API odpowiada, ale /health zgłasza niedziałającą bazę danych (db: error)',
    );
  }
  if (input.restarts !== undefined) {
    lines.push(
      `restarty API w ostatniej godzinie: ${input.restarts.count}`,
      `wersja: ${input.restarts.version ?? 'nieznana'}`,
    );
    if (input.action !== 'recovered') {
      lines.push('przyczyna restartów: szczegóły w err.log (linie Fatal)');
    }
  }
  return composeMail(subjectOf(input), sentenceOf(input.action), lines);
}

function composeMail(
  subject: string,
  sentence: string,
  lines: string[],
): MailContent {
  const footer = 'Szczegóły w logu watchdoga i w logach aplikacji na serwerze.';
  return {
    subject,
    text: `${sentence}\n${lines.join('\n')}\n${footer}`,
    html: `<p>${escapeHtml(sentence)}</p><p>${lines.map(escapeHtml).join('<br>')}</p><p>${escapeHtml(footer)}</p>`,
  };
}

export interface PersistFailureMailInput {
  // The `errno` code of the failed read or write (e.g. EACCES), or `damaged` for a state file that
  // is not valid JSON. Never a path: it names the home directory.
  error: string;
  // The targets down in this run: their own alerts may never come, as the failure count is lost.
  down: WatchdogTarget[];
  now: Date;
}

// The mail about a state file the watchdog cannot read or write: without it no failure is ever
// counted up to an alert. Sent at most once an hour (runWatchdog), never with a path.
export function persistFailureMail(
  input: PersistFailureMailInput,
): MailContent {
  const lines = [
    `błąd: ${input.error}`,
    `cele, które teraz nie działają: ${input.down.length > 0 ? input.down.join(', ') : 'brak'}`,
    `teraz: ${timeOf(input.now.toISOString())}`,
    'Do naprawy uprawnień albo miejsca na dysku watchdog nie policzy kolejnych porażek ani nie wyśle alarmów o nich.',
  ];
  return composeMail(
    'SubTracker: watchdog nie może zapisać stanu',
    'Watchdog nie może odczytać albo zapisać pliku stanu (state.json).',
    lines,
  );
}
