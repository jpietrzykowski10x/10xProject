import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { DEPLOYED_VERSION } from '../deploy/deploy-info.js';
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

// Denial codes whose series says something about the system, not a user's mistake: broken sign-in
// links, sessions that stop working, a wrong CORS_ORIGINS.
export const ALERTED_DENIAL_PREFIXES: readonly string[] = [
  'link_',
  'csrf_',
  'session_',
];

type FailureKind = 'server_error' | 'denial';

const KIND_LABEL: Readonly<Record<FailureKind, string>> = {
  server_error: '5xx',
  denial: 'odmowa',
};

// Turns a series of 5xx answers on one route, or of one alerted denial code, into one mail to
// the operator. The alert goes in the background (a request never waits for SMTP); alertsSent()
// awaits the ones on the way. When the quiet time after an alert ends and something was skipped,
// a summary follows. The mail names the kind, the key (route template or code), the counts and the
// deployed version only: never a user, a request id or an address. Logs no warn/error line: the
// tests that count those lines must not see an alert.
@Injectable()
export class RequestFailureMonitor implements OnApplicationShutdown {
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

  // A denial; only the codes with an alerted prefix count.
  denial(code: string): void {
    if (ALERTED_DENIAL_PREFIXES.some((prefix) => code.startsWith(prefix))) {
      this.count('denial', code);
    }
  }

  // Resolves when the alerts and summaries on the way have ended (e2e start()/close()).
  async alertsSent(): Promise<void> {
    await Promise.all(this.pendingAlerts);
  }

  onApplicationShutdown(): void {
    for (const timer of this.summaryTimers) {
      clearTimeout(timer);
    }
    this.summaryTimers.clear();
  }

  // Never throws: it runs inside the exception filter.
  private count(kind: FailureKind, key: string): void {
    try {
      const now = Date.now();
      const decision = this.windows[kind].hit(key, now);
      if (!decision.alert) {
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
