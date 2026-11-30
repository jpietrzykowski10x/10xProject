import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { DEPLOYED_VERSION } from '../deploy/deploy-info.js';
import { FixedWindowLimiter } from '../rate-limit/fixed-window-limiter.js';
import { ThresholdWindow } from '../rate-limit/threshold-window.js';
import {
  OPERATOR_ALERTS,
  type OperatorAlert,
  type OperatorAlerts,
} from './operator-alerts.js';

const MINUTE = 60 * 1000;

// 5xx answers of one route (method and template) within the window that alert the operator.
export const SERVER_ERROR_ALERT_THRESHOLD = 5;
// Denials of one code within the window that alert the operator.
export const DENIAL_ALERT_THRESHOLD = 20;
export const REQUEST_ALERT_WINDOW_MS = 10 * MINUTE;
// Quiet time of one key after its alert; when it ends, a summary names what it skipped.
export const REQUEST_ALERT_COOLDOWN_MS = 15 * MINUTE;
// Series alerts (5xx routes and denial codes together) with a mail of their own per
// REQUEST_ALERT_COOLDOWN_MS. A database outage fails every route at once: the series past this
// budget are folded into one combined mail at the end of the budget window, so the alert mailbox
// does not hit its sending limit and bury the other mails.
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

// The one key of the global budget.
const BUDGET_KEY = 'series';

interface FoldedSeries {
  kind: FailureKind;
  key: string;
  count: number;
}

// Turns a series of 5xx answers on one route, or of one alerted denial code, into one mail to
// the operator. The alert goes in the background (a request never waits for SMTP); alertsSent()
// awaits the ones on the way, also at shutdown. When the quiet time after an alert ends and
// something was skipped, a summary follows. At most REQUEST_ALERT_BUDGET series get a mail of their
// own per REQUEST_ALERT_COOLDOWN_MS; the rest go into one combined mail when that window ends. The
// mail names the kind, the key (route template or code), the counts and the deployed version only:
// never a user, a request id or an address. The monitor itself logs no warn/error line; in DEV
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
  private readonly budget = new FixedWindowLimiter({
    limit: REQUEST_ALERT_BUDGET,
    windowMs: REQUEST_ALERT_COOLDOWN_MS,
  });
  // Series past the budget, by kind and key, until the combined mail reports them.
  private readonly folded = new Map<string, FoldedSeries>();
  private combinedTimer: NodeJS.Timeout | undefined;
  private readonly summaryTimers = new Set<NodeJS.Timeout>();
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
    for (const timer of this.summaryTimers) {
      clearTimeout(timer);
    }
    this.summaryTimers.clear();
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
      const budget = this.budget.take(BUDGET_KEY, now);
      if (!budget.allowed) {
        this.fold(
          kind,
          key,
          decision.count + decision.skipped,
          budget.windowEndsAt,
        );
        return;
      }
      this.send(
        seriesAlert(kind, key, decision.count, decision.skipped, this.version),
      );
      this.scheduleSummary(kind, key, now + REQUEST_ALERT_COOLDOWN_MS);
    } catch (error) {
      this.logger.log(
        `Counting a request failure for the operator alert failed: ${error instanceof Error ? error.name : 'unknown'}`,
      );
    }
  }

  // A series past the budget: counted for the combined mail at the end of the budget window. Its
  // key stays quiet as after an alert; what comes during that time is reported with its next alert.
  private fold(
    kind: FailureKind,
    key: string,
    count: number,
    budgetEndsAt: number,
  ): void {
    const id = `${kind} ${key}`;
    const folded = this.folded.get(id);
    if (folded === undefined) {
      this.folded.set(id, { kind, key, count });
    } else {
      folded.count += count;
    }
    if (this.combinedTimer !== undefined) {
      return;
    }
    const timer = setTimeout(
      () => {
        this.combinedTimer = undefined;
        // Resets the limiter's count of refused series; the keys themselves are in `folded`.
        this.budget.drain(BUDGET_KEY, Math.max(Date.now(), budgetEndsAt));
        const series = [...this.folded.values()];
        this.folded.clear();
        if (series.length > 0) {
          this.send(combinedAlert(series, this.version));
        }
      },
      Math.max(0, budgetEndsAt - Date.now()),
    );
    timer.unref();
    this.combinedTimer = timer;
  }

  private scheduleSummary(
    kind: FailureKind,
    key: string,
    cooldownEndsAt: number,
  ): void {
    const timer = setTimeout(() => {
      this.summaryTimers.delete(timer);
      // A timer can fire a moment before the wall clock reaches the end of the quiet time.
      const skipped = this.windows[kind].drain(
        key,
        Math.max(Date.now(), cooldownEndsAt),
      );
      if (skipped > 0) {
        this.send(summaryAlert(kind, key, skipped, this.version));
      }
    }, cooldownEndsAt - Date.now());
    timer.unref();
    this.summaryTimers.add(timer);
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
  version: string,
): OperatorAlert {
  const minutes = REQUEST_ALERT_COOLDOWN_MS / MINUTE;
  return {
    subject: `SubTracker: podsumowanie po alarmie (${key})`,
    text: [
      `W ciągu ${minutes} min po alarmie: jeszcze ${skipped}.`,
      `rodzaj: ${KIND_LABEL[kind]}`,
      `klucz: ${key}`,
      `wersja: ${version}`,
      'Szczegóły w logu API (linie ExceptionsHandler i Denials).',
    ].join('\n'),
  };
}

// One mail for the series past the budget: kind, key and count of each, nothing else.
function combinedAlert(
  series: readonly FoldedSeries[],
  version: string,
): OperatorAlert {
  const minutes = REQUEST_ALERT_COOLDOWN_MS / MINUTE;
  return {
    subject: `SubTracker: wiele serii naraz (${series.length} bez osobnego alarmu)`,
    text: [
      `Limit ${REQUEST_ALERT_BUDGET} alarmów serii na ${minutes} min został wyczerpany; te serie nie dostały osobnego maila:`,
      ...series.map(
        ({ kind, key, count }) => `- ${KIND_LABEL[kind]} ${key}: ${count}`,
      ),
      `wersja: ${version}`,
      'Szczegóły w logu API (linie ExceptionsHandler i Denials).',
    ].join('\n'),
  };
}
