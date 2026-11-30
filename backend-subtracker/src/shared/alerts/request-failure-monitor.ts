import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { DEPLOYED_VERSION } from '../deploy/deploy-info.js';
import { type BackoffOptions, doublingBackoff } from '../rate-limit/backoff.js';
import { ThresholdWindow } from '../rate-limit/threshold-window.js';
import {
  OPERATOR_ALERTS,
  type OperatorAlert,
  type OperatorAlerts,
} from './operator-alerts.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

// 5xx answers of one route (method and template) within the window that alert the operator.
export const SERVER_ERROR_ALERT_THRESHOLD = 5;
// Denials of one code within the window that alert the operator.
export const DENIAL_ALERT_THRESHOLD = 20;
export const REQUEST_ALERT_WINDOW_MS = 10 * MINUTE;
// The first quiet time of one key after its series; when it ends, a summary names what it skipped.
// While the key keeps failing, each next quiet time is twice as long, at most
// REQUEST_ALERT_MAX_QUIET_MS (15, 30, 60, 120, 240, 360 min: the numbers of the mail-failure
// summary in MailService).
export const REQUEST_ALERT_COOLDOWN_MS = 15 * MINUTE;
export const REQUEST_ALERT_MAX_QUIET_MS = 6 * HOUR;
// Series alerts (5xx routes and denial codes together) with a mail of their own per budget window
// (REQUEST_ALERT_COOLDOWN_MS at first). A database outage fails every route at once: the series
// past this budget are folded into one combined mail at the end of the budget window, so the alert
// mailbox does not hit its sending limit and bury the other mails. A window that reported something
// makes the next one twice as long, at most REQUEST_ALERT_MAX_QUIET_MS.
export const REQUEST_ALERT_BUDGET = 3;

// Denial code prefixes whose series says something about the system, not a user's mistake: broken
// sign-in links and a wrong CORS_ORIGINS.
export const ALERTED_DENIAL_PREFIXES: readonly string[] = ['link_', 'csrf_'];
// Single codes alerted on their own. Of the session codes only session_unknown: a regression that
// breaks the session lookup (hashing, secrets, the cookie's domain) shows as session_unknown for
// everyone, while session_missing, session_expired, session_revoked and session_inactive describe
// the state of one user's cookie or account and keep only their denial lines.
export const ALERTED_DENIAL_CODES: readonly string[] = ['session_unknown'];

type FailureKind = 'server_error' | 'denial';

const KIND_LABEL: Readonly<Record<FailureKind, string>> = {
  server_error: '5xx',
  denial: 'odmowa',
};

const THRESHOLD: Readonly<Record<FailureKind, number>> = {
  server_error: SERVER_ERROR_ALERT_THRESHOLD,
  denial: DENIAL_ALERT_THRESHOLD,
};

const BACKOFF: BackoffOptions = {
  firstMs: REQUEST_ALERT_COOLDOWN_MS,
  maxMs: REQUEST_ALERT_MAX_QUIET_MS,
};

interface FoldedSeries {
  kind: FailureKind;
  key: string;
  count: number;
}

// What a key skipped in quiet times that have ended, for the combined mail.
interface LaterReport {
  kind: FailureKind;
  key: string;
  count: number;
  // Total length of the quiet times reported here.
  quietMs: number;
  // The next quiet time when the key still fails; undefined when it has calmed down.
  nextQuietMs: number | undefined;
}

interface KeyQuiet {
  // 0 for the first quiet time of a streak, +1 for every next one (the back-off step).
  step: number;
  quietMs: number;
  quietUntil: number;
  // Whether the series that opened the streak got a mail of its own (else it was folded).
  ownAlert: boolean;
}

interface BudgetWindow {
  start: number;
  endsAt: number;
  step: number;
  used: number;
  closed: boolean;
  // Set when closed: whether its combined mail reported anything.
  reported: boolean;
}

// Turns a series of 5xx answers on one route, or of one alerted denial code, into one mail to
// the operator. The alert goes in the background (a request never waits for SMTP); alertsSent()
// awaits the ones on the way, also at shutdown. At most REQUEST_ALERT_BUDGET series get a mail of
// their own per budget window; the rest go into one combined mail when that window ends.
//
// Back-off, so a long-lasting problem cannot flood the alert mailbox and the `mail` table (each mail
// is a row and an SMTP login; MyDevil bans an IP after failed logins):
// - After a series the key is quiet (its events only counted). When the quiet time ends with fewer
//   than a series' worth skipped (the threshold of its kind), the problem has calmed down: one
//   summary names the count (its own mail when the series had one, else in the combined mail).
//   With a series' worth or more the key still fails: it is quiet again at once, twice as long
//   (15, 30, 60, 120, 240, 360 min), and its count goes into the combined mail, never a mail of its
//   own; a key that keeps failing is mailed only through the combined mail.
// - Reset of a key: a series that comes at least as long after the end of the key's quiet time as
//   that quiet time lasted (never less than 15 min, so more than a whole window without a series)
//   starts again at 15 min. A key that produces a series sooner keeps doubling.
// - The budget window (and so the combined mail) is twice as long as the one before when that one
//   reported something and the new one starts within the length of the old one; otherwise, and
//   after a window that reported nothing, it is 15 min again.
// Worst case during a day-long outage of every route: 3 series alerts plus one combined mail per
// window (15, 30, 60, 120, 240, 360, 360 min…) ≈ 10 mails on the first day and 4 per day after
// (the spec simulates 24 h of failures on 5 routes and 2 codes).
//
// The mail names the kind, the key (route template or code), the counts and the deployed version
// only: never a user, a request id or an address. The monitor itself logs no warn/error line; in DEV
// without NOTIFICATION_ADMINISTRATOR_MAIL the channel (MailService.notifyOperator) logs one warn
// line with the subject instead of sending, and the subject holds route templates and codes only.
@Injectable()
export class RequestFailureMonitor
  implements BeforeApplicationShutdown, OnApplicationShutdown
{
  private readonly logger = new Logger(RequestFailureMonitor.name);
  private readonly windows: Readonly<Record<FailureKind, ThresholdWindow>> = {
    server_error: new ThresholdWindow({
      threshold: SERVER_ERROR_ALERT_THRESHOLD,
      windowMs: REQUEST_ALERT_WINDOW_MS,
      cooldownMs: REQUEST_ALERT_COOLDOWN_MS,
    }),
    denial: new ThresholdWindow({
      threshold: DENIAL_ALERT_THRESHOLD,
      windowMs: REQUEST_ALERT_WINDOW_MS,
      cooldownMs: REQUEST_ALERT_COOLDOWN_MS,
    }),
  };
  // Back-off state by kind and key; a closed set of keys (route templates and alerted codes).
  private readonly quiet = new Map<string, KeyQuiet>();
  private budget: BudgetWindow | undefined;
  // Series past the budget, by kind and key, until the combined mail reports them.
  private readonly folded = new Map<string, FoldedSeries>();
  // Counts of quiet times that have ended, by kind and key, until the combined mail reports them.
  private readonly later = new Map<string, LaterReport>();
  private combinedTimer: NodeJS.Timeout | undefined;
  private readonly quietTimers = new Set<NodeJS.Timeout>();
  private readonly pendingAlerts = new Set<Promise<unknown>>();

  constructor(
    @Inject(OPERATOR_ALERTS) private readonly alerts: OperatorAlerts,
    @Inject(DEPLOYED_VERSION) private readonly version: string,
  ) {}

  // A 5xx answer of the route; `routeTemplate` is `(unrouted)` for a request without a route.
  serverError(method: string, routeTemplate: string): void {
    this.count('server_error', `${method} ${routeTemplate}`);
  }

  // A denial; only the alerted codes and prefixes count.
  denial(code: string): void {
    if (
      ALERTED_DENIAL_CODES.includes(code) ||
      ALERTED_DENIAL_PREFIXES.some((prefix) => code.startsWith(prefix))
    ) {
      this.count('denial', code);
    }
  }

  // Resolves when the alerts, summaries and combined mails on the way have ended (e2e
  // start()/close(), shutdown).
  async alertsSent(): Promise<void> {
    await Promise.all(this.pendingAlerts);
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.alertsSent();
  }

  onApplicationShutdown(): void {
    for (const timer of this.quietTimers) {
      clearTimeout(timer);
    }
    this.quietTimers.clear();
    if (this.combinedTimer !== undefined) {
      clearTimeout(this.combinedTimer);
      this.combinedTimer = undefined;
    }
  }

  // Never throws: it runs inside the exception filter.
  private count(kind: FailureKind, key: string): void {
    try {
      const now = Date.now();
      const decision = this.windows[kind].hit(key, now);
      if (!decision.alert) {
        return;
      }
      const allowed = this.takeBudget(now);
      const quietUntil = this.startQuiet(kind, key, now, allowed);
      if (allowed) {
        this.send(
          seriesAlert(
            kind,
            key,
            decision.count,
            decision.skipped,
            this.version,
          ),
        );
      } else {
        // Its key stays quiet as after an alert; what comes meanwhile goes into a combined mail.
        this.fold(kind, key, decision.count + decision.skipped, now);
      }
      this.scheduleQuietEnd(kind, key, quietUntil);
    } catch (error) {
      this.logger.log(
        `Counting a request failure for the operator alert failed: ${error instanceof Error ? error.name : 'unknown'}`,
      );
    }
  }

  // Opens the next quiet time of the key and returns its end. The back-off step grows while the
  // key produces series sooner than its last quiet time lasted after it ended; otherwise it starts
  // again at 15 min.
  private startQuiet(
    kind: FailureKind,
    key: string,
    now: number,
    ownAlert: boolean,
  ): number {
    const id = `${kind} ${key}`;
    const previous = this.quiet.get(id);
    const step =
      previous !== undefined && now - previous.quietUntil < previous.quietMs
        ? previous.step + 1
        : 0;
    const quietMs = doublingBackoff(step, BACKOFF);
    const quietUntil = now + quietMs;
    this.quiet.set(id, { step, quietMs, quietUntil, ownAlert });
    this.windows[kind].quietUntil(key, quietUntil);
    return quietUntil;
  }

  private scheduleQuietEnd(
    kind: FailureKind,
    key: string,
    quietUntil: number,
  ): void {
    const timer = setTimeout(
      () => {
        this.quietTimers.delete(timer);
        try {
          this.endQuiet(kind, key, quietUntil);
        } catch (error) {
          this.logger.log(
            `Reporting the end of a quiet time for the operator alert failed: ${error instanceof Error ? error.name : 'unknown'}`,
          );
        }
      },
      Math.max(0, quietUntil - Date.now()),
    );
    timer.unref();
    this.quietTimers.add(timer);
  }

  private endQuiet(kind: FailureKind, key: string, quietUntil: number): void {
    const state = this.quiet.get(`${kind} ${key}`);
    // A newer quiet time of the key has its own timer.
    if (state === undefined || state.quietUntil !== quietUntil) {
      return;
    }
    // A timer can fire a moment before the wall clock reaches the end of the quiet time.
    const now = Math.max(Date.now(), quietUntil);
    const skipped = this.windows[kind].drain(key, now);
    if (skipped === 0) {
      return;
    }
    if (skipped >= THRESHOLD[kind]) {
      // Still failing: quiet again at once, twice as long; reported in the combined mail.
      const next = this.startQuiet(kind, key, now, false);
      this.addLater(kind, key, skipped, state.quietMs, next - now, now);
      this.scheduleQuietEnd(kind, key, next);
      return;
    }
    if (state.ownAlert) {
      this.send(summaryAlert(kind, key, skipped, state.quietMs, this.version));
      return;
    }
    this.addLater(kind, key, skipped, state.quietMs, undefined, now);
  }

  // The budget window open at `now`, a new one when the last has ended (its combined mail, if
  // due and not sent yet, goes first).
  private currentBudget(now: number): BudgetWindow {
    const current = this.budget;
    if (current !== undefined && !current.closed && now < current.endsAt) {
      return current;
    }
    if (current !== undefined && !current.closed) {
      this.closeBudget();
    }
    const lengthOf = (window: BudgetWindow): number =>
      window.endsAt - window.start;
    const step =
      current !== undefined &&
      current.reported &&
      now - current.endsAt < lengthOf(current)
        ? current.step + 1
        : 0;
    const window: BudgetWindow = {
      start: now,
      endsAt: now + doublingBackoff(step, BACKOFF),
      step,
      used: 0,
      closed: false,
      reported: false,
    };
    this.budget = window;
    return window;
  }

  private takeBudget(now: number): boolean {
    const window = this.currentBudget(now);
    if (window.used >= REQUEST_ALERT_BUDGET) {
      return false;
    }
    window.used += 1;
    return true;
  }

  // A series past the budget: counted for the combined mail at the end of the budget window.
  private fold(
    kind: FailureKind,
    key: string,
    count: number,
    now: number,
  ): void {
    // First, so a window that has ended sends its mail before this joins the next one.
    this.currentBudget(now);
    const id = `${kind} ${key}`;
    const folded = this.folded.get(id);
    if (folded === undefined) {
      this.folded.set(id, { kind, key, count });
    } else {
      folded.count += count;
    }
    this.scheduleCombined(now);
  }

  private addLater(
    kind: FailureKind,
    key: string,
    count: number,
    quietMs: number,
    nextQuietMs: number | undefined,
    now: number,
  ): void {
    this.currentBudget(now);
    const id = `${kind} ${key}`;
    const report = this.later.get(id);
    if (report === undefined) {
      this.later.set(id, { kind, key, count, quietMs, nextQuietMs });
    } else {
      report.count += count;
      report.quietMs += quietMs;
      report.nextQuietMs = nextQuietMs;
    }
    this.scheduleCombined(now);
  }

  // The combined mail goes at the end of the budget window open at `now`.
  private scheduleCombined(now: number): void {
    const window = this.currentBudget(now);
    if (this.combinedTimer !== undefined) {
      return;
    }
    const timer = setTimeout(
      () => {
        this.combinedTimer = undefined;
        try {
          this.closeBudget();
        } catch (error) {
          this.logger.log(
            `Sending the combined operator alert failed: ${error instanceof Error ? error.name : 'unknown'}`,
          );
        }
      },
      Math.max(0, window.endsAt - Date.now()),
    );
    timer.unref();
    this.combinedTimer = timer;
  }

  // Ends the budget window and sends its combined mail when it has something to report.
  private closeBudget(): void {
    const window = this.budget;
    if (window === undefined || window.closed) {
      return;
    }
    window.closed = true;
    if (this.combinedTimer !== undefined) {
      clearTimeout(this.combinedTimer);
      this.combinedTimer = undefined;
    }
    const folded = [...this.folded.values()];
    const later = [...this.later.values()];
    this.folded.clear();
    this.later.clear();
    window.reported = folded.length + later.length > 0;
    if (window.reported) {
      this.send(
        combinedAlert(
          folded,
          later,
          window.endsAt - window.start,
          this.version,
        ),
      );
    }
  }

  private send(alert: OperatorAlert): void {
    // notify never rejects.
    const sent = this.alerts.notify(alert);
    this.pendingAlerts.add(sent);
    void sent.finally(() => this.pendingAlerts.delete(sent));
  }
}

function seriesAlert(
  kind: FailureKind,
  key: string,
  count: number,
  skipped: number,
  version: string,
): OperatorAlert {
  const minutes = REQUEST_ALERT_WINDOW_MS / MINUTE;
  const sentence =
    kind === 'server_error'
      ? `API odpowiedziało ${count} razy błędem 5xx na jednej trasie w ciągu ${minutes} min.`
      : `API odmówiło ${count} razy z jednym kodem w ciągu ${minutes} min.`;
  return {
    subject: `SubTracker: seria ${kind === 'server_error' ? 'błędów 5xx' : 'odmów'} (${key})`,
    text: [
      sentence,
      `rodzaj: ${KIND_LABEL[kind]}`,
      `klucz: ${key}`,
      `liczba w oknie: ${count}`,
      `pominięte od poprzedniego alarmu: ${skipped}`,
      `wersja: ${version}`,
      'Szczegóły w logu API (linie ExceptionsHandler i Denials).',
    ].join('\n'),
  };
}

function summaryAlert(
  kind: FailureKind,
  key: string,
  skipped: number,
  quietMs: number,
  version: string,
): OperatorAlert {
  return {
    subject: `SubTracker: podsumowanie po alarmie (${key})`,
    text: [
      `W ciągu ${quietMs / MINUTE} min po alarmie: jeszcze ${skipped}.`,
      `rodzaj: ${KIND_LABEL[kind]}`,
      `klucz: ${key}`,
      `wersja: ${version}`,
      'Szczegóły w logu API (linie ExceptionsHandler i Denials).',
    ].join('\n'),
  };
}

// One mail for the series past the budget and the keys reported after their quiet time: kind, key,
// counts and minutes of each, nothing else.
function combinedAlert(
  folded: readonly FoldedSeries[],
  later: readonly LaterReport[],
  windowMs: number,
  version: string,
): OperatorAlert {
  const subject =
    folded.length > 0
      ? `SubTracker: wiele serii naraz (${folded.length} bez osobnego alarmu)`
      : `SubTracker: serie trwają (${later.length})`;
  const lines: string[] = [];
  if (folded.length > 0) {
    lines.push(
      `Limit ${REQUEST_ALERT_BUDGET} alarmów serii na ${windowMs / MINUTE} min został wyczerpany; te serie nie dostały osobnego maila:`,
      ...folded.map(
        ({ kind, key, count }) => `- ${KIND_LABEL[kind]} ${key}: ${count}`,
      ),
    );
  }
  if (later.length > 0) {
    lines.push(
      `Po przerwie w alarmach (każda kolejna dwa razy dłuższa, najwyżej ${REQUEST_ALERT_MAX_QUIET_MS / HOUR} h):`,
      ...later.map(
        ({ kind, key, count, quietMs, nextQuietMs }) =>
          `- ${KIND_LABEL[kind]} ${key}: jeszcze ${count} w ciągu ${quietMs / MINUTE} min, ${
            nextQuietMs === undefined
              ? 'ustało'
              : `trwa, następna przerwa ${nextQuietMs / MINUTE} min`
          }`,
      ),
    );
  }
  return {
    subject,
    text: [
      ...lines,
      `wersja: ${version}`,
      'Szczegóły w logu API (linie ExceptionsHandler i Denials).',
    ].join('\n'),
  };
}
