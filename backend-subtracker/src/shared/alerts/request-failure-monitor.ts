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
const DAY = 24 * HOUR;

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
// The back-off of a key starts again at 15 min only after this long without any event of the key:
// twice its last quiet time, never less than REQUEST_ALERT_MIN_CALM_MS.
export const REQUEST_ALERT_MIN_CALM_MS = HOUR;
// Series alerts (5xx routes and denial codes together) with a mail of their own per budget window
// (REQUEST_ALERT_COOLDOWN_MS at first). A database outage fails every route at once: the series
// past this budget are folded into one combined mail at the end of the budget window, so the alert
// mailbox does not hit its sending limit and bury the other mails. A window in which the monitor
// mailed anything (a series alert, a summary or a combined mail) makes the next one twice as long,
// at most REQUEST_ALERT_MAX_QUIET_MS.
export const REQUEST_ALERT_BUDGET = 3;
// A key without a series alert of its own for this long (or ever, in this process) still gets
// one while a lengthened budget window (30 min or more) is used up, so a new problem is not held
// back for hours behind a long-lasting one; at most REQUEST_ALERT_BUDGET such alerts per window.
export const REQUEST_ALERT_FRESH_KEY_MS = 6 * HOUR;
// Hard limit of the monitor's mails (series alerts, summaries and combined mails together) in any
// 24 h (a rolling window, so no time zone is involved and no 24 h period ever holds more). Series
// alerts and summaries may take REQUEST_ALERT_DAILY_CAP - 1 of them; the last one is kept for a
// combined mail. Over the limit nothing goes on its own: the counts are folded and wait for the
// next combined mail the limit allows (a slot frees 24 h after the oldest mail), so none is lost
// while the process runs.
export const REQUEST_ALERT_DAILY_CAP = 24;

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
  // The last event of the key, and whether a long enough calm (calmToReset) came since this quiet
  // time started: then the next series starts the back-off again at 15 min.
  lastEventAt: number;
  calmed: boolean;
}

interface BudgetWindow {
  start: number;
  endsAt: number;
  step: number;
  used: number;
  // Series alerts of keys without a recent alert of their own, past `used` (REQUEST_ALERT_FRESH_KEY_MS).
  freshUsed: number;
  closed: boolean;
  // Whether the monitor mailed anything in it (series alert, summary or its combined mail).
  mailed: boolean;
}

// How long a key must stay without events before its back-off starts again at 15 min.
function calmToReset(quietMs: number): number {
  return Math.max(2 * quietMs, REQUEST_ALERT_MIN_CALM_MS);
}

// Whether a key that skipped `skipped` events in a quiet time of `quietMs` still fails: a series'
// worth (the threshold of its kind) per hour of quiet time, at least one series' worth. Light
// steady noise in a 6 h quiet time (e.g. 20 session_unknown) is then "calmed down", not a problem
// that keeps the key quiet for good.
function stillFailing(
  kind: FailureKind,
  skipped: number,
  quietMs: number,
): boolean {
  return skipped >= THRESHOLD[kind] * Math.max(1, quietMs / HOUR);
}

// Turns a series of 5xx answers on one route, or of one alerted denial code, into one mail to
// the operator. The alert goes in the background (a request never waits for SMTP); alertsSent()
// awaits the ones on the way, also at shutdown. At most REQUEST_ALERT_BUDGET series get a mail of
// their own per budget window; the rest go into one combined mail when that window ends.
//
// Back-off, so a long-lasting or a recurring problem (also one caused on purpose: session_unknown,
// link_unknown and the csrf_ codes need no sign-in) cannot flood the alert mailbox and the `mail`
// table (each mail is a row and an SMTP login; MyDevil bans an IP after failed logins):
// - After a series the key is quiet (its events only counted). When the quiet time ends with less
//   than a series' worth per hour of it skipped (stillFailing), the problem has calmed down: one
//   summary names the count (its own mail when the series had one and the daily limit allows, else
//   in the combined mail). Otherwise the key still fails: it is quiet again at once, twice as long
//   (15, 30, 60, 120, 240, 360 min), and its count goes into the combined mail, never a mail of its
//   own; a key that keeps failing is mailed only through the combined mail.
// - Reset of a key: its next series starts the back-off again at 15 min only after a calm of
//   2 × its last quiet time, at least 1 h, without a single event of the key. A key that comes back
//   sooner keeps doubling.
// - The budget window (and so the combined mail) is twice as long as the one before when the monitor
//   mailed anything in that one and the new one starts within the length of the old one; otherwise
//   it is 15 min again.
// - A key without a series alert of its own in the last 6 h gets one even past the budget of a
//   lengthened window (REQUEST_ALERT_FRESH_KEY_MS).
// - Hard limit: REQUEST_ALERT_DAILY_CAP mails in any 24 h, the last slot kept for a combined mail.
// Worst cases (the spec simulates both): a day-long outage of 5 routes and 2 codes: 10 mails on
// the first day and 4 per day after; a recurring series every 30 min on each of the 4 alerted
// denial keys without sign-in (20 bad requests, 1 more during the quiet time, then calm): 22 mails
// on the first day and 4 per day after (it was 384 a day). Whatever the pattern, never more than
// REQUEST_ALERT_DAILY_CAP (24) in any 24 h of one process.
//
// State lives in memory: a restart (deploy, crash) starts every key at 15 min, with a full budget
// and an empty daily log. Before the shutdown the pending combined mail goes out (within the daily
// limit; over it, its counts end with the process like the quiet times on the way).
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
  // Time of the last series alert of its own, by kind and key.
  private readonly lastOwnAlert = new Map<string, number>();
  private budget: BudgetWindow | undefined;
  // Series past the budget or the daily limit, by kind and key, until a combined mail reports them.
  private readonly folded = new Map<string, FoldedSeries>();
  // Counts of quiet times that have ended, by kind and key, until a combined mail reports them.
  private readonly later = new Map<string, LaterReport>();
  // Whether the daily limit held back something now waiting for the combined mail.
  private capHeldBack = false;
  // Times of the mails sent in the last 24 h, oldest first; never more than REQUEST_ALERT_DAILY_CAP.
  private readonly sentAt: number[] = [];
  private combinedTimer: NodeJS.Timeout | undefined;
  // 'window': the combined mail at the end of the budget window; 'slot': a combined mail held back
  // by the daily limit, when its next slot frees.
  private combinedTimerFor: 'window' | 'slot' = 'window';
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

  // The pending combined mail goes now (within the daily limit) instead of dying with the process.
  async beforeApplicationShutdown(): Promise<void> {
    try {
      this.flushCombined(Date.now(), this.budget);
    } catch (error) {
      this.logger.log(
        `Sending the combined operator alert failed: ${error instanceof Error ? error.name : 'unknown'}`,
      );
    }
    await this.alertsSent();
  }

  onApplicationShutdown(): void {
    for (const timer of this.quietTimers) {
      clearTimeout(timer);
    }
    this.quietTimers.clear();
    this.clearCombinedTimer();
  }

  // Never throws: it runs inside the exception filter.
  private count(kind: FailureKind, key: string): void {
    try {
      const now = Date.now();
      const id = `${kind} ${key}`;
      const state = this.quiet.get(id);
      if (state !== undefined) {
        if (now - state.lastEventAt >= calmToReset(state.quietMs)) {
          state.calmed = true;
        }
        state.lastEventAt = now;
      }
      const decision = this.windows[kind].hit(key, now);
      if (!decision.alert) {
        return;
      }
      const window = this.currentBudget(now);
      const allowed =
        this.mayMail(now, false) && this.takeBudget(window, id, now);
      const quietUntil = this.startQuiet(kind, key, now, allowed);
      if (allowed) {
        this.lastOwnAlert.set(id, now);
        window.mailed = true;
        this.send(
          seriesAlert(
            kind,
            key,
            decision.count,
            decision.skipped,
            this.version,
          ),
          now,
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

  // Opens the next quiet time of the key and returns its end. The back-off step grows until the
  // key has had a calm long enough (calmToReset) since its last quiet time started; then it starts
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
      previous !== undefined && !previous.calmed ? previous.step + 1 : 0;
    const quietMs = doublingBackoff(step, BACKOFF);
    const quietUntil = now + quietMs;
    this.quiet.set(id, {
      step,
      quietMs,
      quietUntil,
      ownAlert,
      lastEventAt: previous?.lastEventAt ?? now,
      calmed: false,
    });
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
    if (stillFailing(kind, skipped, state.quietMs)) {
      // Still failing: quiet again at once, twice as long; reported in the combined mail.
      const next = this.startQuiet(kind, key, now, false);
      this.addLater(kind, key, skipped, state.quietMs, next - now, now);
      this.scheduleQuietEnd(kind, key, next);
      return;
    }
    if (state.ownAlert) {
      if (this.mayMail(now, false)) {
        this.currentBudget(now).mailed = true;
        this.send(
          summaryAlert(kind, key, skipped, state.quietMs, this.version),
          now,
        );
        return;
      }
      this.capHeldBack = true;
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
      this.closeBudget(now);
    }
    const lengthOf = (window: BudgetWindow): number =>
      window.endsAt - window.start;
    const step =
      current !== undefined &&
      current.mailed &&
      now - current.endsAt < lengthOf(current)
        ? current.step + 1
        : 0;
    const window: BudgetWindow = {
      start: now,
      endsAt: now + doublingBackoff(step, BACKOFF),
      step,
      used: 0,
      freshUsed: 0,
      closed: false,
      mailed: false,
    };
    this.budget = window;
    return window;
  }

  // A mail of its own for a series: within the budget of the window, or past it for a key without
  // a recent alert of its own while the window is lengthened (a 15 min window holds a fold back for
  // at most 15 min; at most REQUEST_ALERT_BUDGET such alerts per window, so an outage of every
  // route that starts inside a long window cannot use up the daily limit at once).
  private takeBudget(window: BudgetWindow, id: string, now: number): boolean {
    if (window.used < REQUEST_ALERT_BUDGET) {
      window.used += 1;
      return true;
    }
    const last = this.lastOwnAlert.get(id);
    const fresh =
      last === undefined || now - last >= REQUEST_ALERT_FRESH_KEY_MS;
    if (fresh && window.step > 0 && window.freshUsed < REQUEST_ALERT_BUDGET) {
      window.freshUsed += 1;
      return true;
    }
    return false;
  }

  // Whether the daily limit allows one more mail: a series alert or a summary only while the last
  // slot stays free for a combined mail.
  private mayMail(now: number, combined: boolean): boolean {
    while (this.sentAt.length > 0 && now - this.sentAt[0] >= DAY) {
      this.sentAt.shift();
    }
    const limit = combined
      ? REQUEST_ALERT_DAILY_CAP
      : REQUEST_ALERT_DAILY_CAP - 1;
    if (this.sentAt.length < limit) {
      return true;
    }
    return false;
  }

  // A series past the budget or the daily limit: counted for the next combined mail.
  private fold(
    kind: FailureKind,
    key: string,
    count: number,
    now: number,
  ): void {
    // First, so a window that has ended sends its mail before this joins the next one.
    this.currentBudget(now);
    if (!this.mayMail(now, false)) {
      this.capHeldBack = true;
    }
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

  // The combined mail goes at the end of the budget window open at `now`, unless one held back by
  // the daily limit already waits for its slot (it takes everything pending then).
  private scheduleCombined(now: number): void {
    const window = this.currentBudget(now);
    if (this.combinedTimer !== undefined) {
      return;
    }
    this.startCombinedTimer('window', window.endsAt);
  }

  private startCombinedTimer(purpose: 'window' | 'slot', at: number): void {
    this.clearCombinedTimer();
    const timer = setTimeout(
      () => {
        this.combinedTimer = undefined;
        try {
          const now = Date.now();
          if (purpose === 'window') {
            this.closeBudget(now);
          } else {
            // Closes a window that has ended first; what is still pending goes now.
            this.flushCombined(now, this.currentBudget(now));
          }
        } catch (error) {
          this.logger.log(
            `Sending the combined operator alert failed: ${error instanceof Error ? error.name : 'unknown'}`,
          );
        }
      },
      Math.max(0, at - Date.now()),
    );
    timer.unref();
    this.combinedTimer = timer;
    this.combinedTimerFor = purpose;
  }

  private clearCombinedTimer(): void {
    if (this.combinedTimer !== undefined) {
      clearTimeout(this.combinedTimer);
      this.combinedTimer = undefined;
    }
  }

  // Ends the budget window and sends the combined mail when there is something to report.
  private closeBudget(now: number): void {
    const window = this.budget;
    if (window === undefined || window.closed) {
      return;
    }
    window.closed = true;
    this.flushCombined(now, window);
  }

  // Sends what is pending in one combined mail; over the daily limit it waits for the next slot,
  // counts kept. `window` is the budget window the mail is counted in.
  private flushCombined(now: number, window: BudgetWindow | undefined): void {
    if (this.folded.size + this.later.size === 0) {
      if (this.combinedTimerFor === 'window') {
        this.clearCombinedTimer();
      }
      return;
    }
    if (!this.mayMail(now, true)) {
      this.capHeldBack = true;
      if (
        this.combinedTimer === undefined ||
        this.combinedTimerFor !== 'slot'
      ) {
        this.startCombinedTimer('slot', this.sentAt[0] + DAY);
      }
      return;
    }
    this.clearCombinedTimer();
    const folded = [...this.folded.values()];
    const later = [...this.later.values()];
    const capHeldBack = this.capHeldBack;
    this.folded.clear();
    this.later.clear();
    this.capHeldBack = false;
    if (window !== undefined) {
      window.mailed = true;
    }
    this.send(
      combinedAlert(
        folded,
        later,
        window === undefined
          ? REQUEST_ALERT_COOLDOWN_MS
          : window.endsAt - window.start,
        capHeldBack,
        this.version,
      ),
      now,
    );
  }

  private send(alert: OperatorAlert, now: number): void {
    this.sentAt.push(now);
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
// counts and minutes of each, nothing else. `capHeldBack`: the daily limit held some of it back.
function combinedAlert(
  folded: readonly FoldedSeries[],
  later: readonly LaterReport[],
  windowMs: number,
  capHeldBack: boolean,
  version: string,
): OperatorAlert {
  const subject =
    folded.length > 0
      ? `SubTracker: wiele serii naraz (${folded.length} bez osobnego alarmu)`
      : `SubTracker: serie trwają (${later.length})`;
  const lines: string[] = [];
  if (capHeldBack) {
    lines.push(
      `Dobowy limit ${REQUEST_ALERT_DAILY_CAP} maili alarmowych został osiągnięty; część poniższych czekała na ten mail.`,
    );
  }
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
