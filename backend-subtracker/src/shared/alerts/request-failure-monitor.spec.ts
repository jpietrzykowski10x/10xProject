import { Logger } from '@nestjs/common';
import type { OperatorAlert, OperatorAlerts } from './operator-alerts.js';
import {
  ALERTED_DENIAL_CODES,
  ALERTED_DENIAL_PREFIXES,
  DENIAL_ALERT_THRESHOLD,
  REQUEST_ALERT_BUDGET,
  REQUEST_ALERT_COOLDOWN_MS,
  REQUEST_ALERT_MAX_QUIET_MS,
  REQUEST_ALERT_WINDOW_MS,
  RequestFailureMonitor,
  SERVER_ERROR_ALERT_THRESHOLD,
} from './request-failure-monitor.js';

const VERSION = 'abc1234';
const START = Date.parse('2026-11-23T10:00:00.000Z');
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

describe('RequestFailureMonitor', () => {
  let notify: ReturnType<typeof vi.fn<OperatorAlerts['notify']>>;
  let monitor: RequestFailureMonitor;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    notify = vi.fn<OperatorAlerts['notify']>(() => Promise.resolve(true));
    monitor = new RequestFailureMonitor({ notify }, VERSION);
  });

  afterEach(() => {
    monitor.onApplicationShutdown();
    vi.useRealTimers();
  });

  const alerts = (): OperatorAlert[] =>
    notify.mock.calls.map(([alert]) => alert);

  function serverErrors(count: number, route = '/subscriptions/:id'): void {
    for (let i = 0; i < count; i++) {
      monitor.serverError('PUT', route);
    }
  }

  describe('5xx', () => {
    it('alerts once when a route reaches 5 errors in 10 minutes', () => {
      serverErrors(SERVER_ERROR_ALERT_THRESHOLD - 1);
      expect(notify).not.toHaveBeenCalled();

      serverErrors(1);
      serverErrors(10);

      expect(alerts()).toHaveLength(1);
      const [alert] = alerts();
      expect(alert.subject).toBe(
        'SubTracker: seria błędów 5xx (PUT /subscriptions/:id)',
      );
      expect(alert.text.split('\n')).toEqual([
        'API odpowiedziało 5 razy błędem 5xx na jednej trasie w ciągu 10 min.',
        'rodzaj: 5xx',
        'klucz: PUT /subscriptions/:id',
        'liczba w oknie: 5',
        'pominięte od poprzedniego alarmu: 0',
        `wersja: ${VERSION}`,
        'Szczegóły w logu API (linie ExceptionsHandler i Denials).',
      ]);
    });

    it('does not count errors older than the window', () => {
      serverErrors(SERVER_ERROR_ALERT_THRESHOLD - 1);
      vi.setSystemTime(START + REQUEST_ALERT_WINDOW_MS);

      serverErrors(1);

      expect(notify).not.toHaveBeenCalled();
    });

    it('counts every method and route on its own', () => {
      serverErrors(SERVER_ERROR_ALERT_THRESHOLD - 1, '/subscriptions/:id');
      serverErrors(SERVER_ERROR_ALERT_THRESHOLD - 1, '/subscriptions');
      monitor.serverError('GET', '/subscriptions/:id');

      expect(notify).not.toHaveBeenCalled();
    });

    it('sends a summary at the end of the quiet time when more errors came', async () => {
      serverErrors(SERVER_ERROR_ALERT_THRESHOLD);
      // Fewer than a series' worth: the problem has calmed down.
      serverErrors(SERVER_ERROR_ALERT_THRESHOLD - 1);

      await vi.advanceTimersByTimeAsync(REQUEST_ALERT_COOLDOWN_MS - 1);
      expect(alerts()).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(1);
      expect(alerts()).toHaveLength(2);
      const summary = alerts()[1];
      expect(summary.subject).toBe(
        'SubTracker: podsumowanie po alarmie (PUT /subscriptions/:id)',
      );
      expect(summary.text).toContain('W ciągu 15 min po alarmie: jeszcze 4.');
      expect(summary.text).toContain('rodzaj: 5xx');
      expect(summary.text).toContain(`wersja: ${VERSION}`);

      // What the summary reported is not reported again.
      serverErrors(SERVER_ERROR_ALERT_THRESHOLD);
      expect(alerts()).toHaveLength(3);
      expect(alerts()[2].text).toContain('pominięte od poprzedniego alarmu: 0');
    });

    it('sends no summary when nothing came during the quiet time', async () => {
      serverErrors(SERVER_ERROR_ALERT_THRESHOLD);

      await vi.advanceTimersByTimeAsync(REQUEST_ALERT_COOLDOWN_MS * 2);

      expect(alerts()).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('alerts again after the quiet time', () => {
      serverErrors(SERVER_ERROR_ALERT_THRESHOLD);
      vi.setSystemTime(START + REQUEST_ALERT_COOLDOWN_MS);

      serverErrors(SERVER_ERROR_ALERT_THRESHOLD);

      expect(alerts()).toHaveLength(2);
    });
  });

  describe('denials', () => {
    it.each(['link_unknown', 'csrf_origin', 'session_unknown'])(
      'alerts once when %s reaches 20 in 10 minutes',
      (code) => {
        for (let i = 0; i < DENIAL_ALERT_THRESHOLD - 1; i++) {
          monitor.denial(code);
        }
        expect(notify).not.toHaveBeenCalled();

        monitor.denial(code);
        monitor.denial(code);

        expect(alerts()).toHaveLength(1);
        const [alert] = alerts();
        expect(alert.subject).toBe(`SubTracker: seria odmów (${code})`);
        expect(alert.text).toContain('rodzaj: odmowa');
        expect(alert.text).toContain(`klucz: ${code}`);
        expect(alert.text).toContain('liczba w oknie: 20');
      },
    );

    it('ignores the codes without an alerted prefix', () => {
      expect(ALERTED_DENIAL_PREFIXES).toEqual(['link_', 'csrf_']);
      for (let i = 0; i < DENIAL_ALERT_THRESHOLD * 2; i++) {
        monitor.denial('validation');
        monitor.denial('role_missing');
        monitor.denial('admin_cannot_manage');
      }

      expect(notify).not.toHaveBeenCalled();
    });

    // They describe one user's cookie or account, not the system: lines in the log only.
    it.each([
      'session_missing',
      'session_expired',
      'session_revoked',
      'session_inactive',
    ])('never alerts for %s', (code) => {
      expect(ALERTED_DENIAL_CODES).toEqual(['session_unknown']);
      for (let i = 0; i < DENIAL_ALERT_THRESHOLD * 2; i++) {
        monitor.denial(code);
      }

      expect(notify).not.toHaveBeenCalled();
    });

    it('counts every code on its own', () => {
      for (let i = 0; i < DENIAL_ALERT_THRESHOLD - 1; i++) {
        monitor.denial('link_unknown');
        monitor.denial('link_expired');
      }

      expect(notify).not.toHaveBeenCalled();
    });

    it('sends a summary of the denials skipped during the quiet time', async () => {
      for (let i = 0; i < DENIAL_ALERT_THRESHOLD + 4; i++) {
        monitor.denial('link_unknown');
      }

      await vi.advanceTimersByTimeAsync(REQUEST_ALERT_COOLDOWN_MS);

      expect(alerts()).toHaveLength(2);
      expect(alerts()[1].text).toContain('jeszcze 4.');
      expect(alerts()[1].text).toContain('rodzaj: odmowa');
    });
  });

  it('keeps users, request ids and addresses out of every alert', async () => {
    serverErrors(SERVER_ERROR_ALERT_THRESHOLD + 2);
    for (let i = 0; i < DENIAL_ALERT_THRESHOLD + 2; i++) {
      monitor.denial('session_unknown');
    }
    await vi.advanceTimersByTimeAsync(REQUEST_ALERT_COOLDOWN_MS);

    expect(alerts()).toHaveLength(4);
    for (const alert of alerts()) {
      for (const part of [alert.subject, alert.text]) {
        expect(part).not.toContain('@');
        expect(part).not.toMatch(UUID);
        expect(part).not.toContain('user=');
        expect(part).not.toContain('req=');
      }
    }
  });

  it('does not wait for the alert, and alertsSent() resolves once it has ended', async () => {
    let accept: (accepted: boolean) => void = () => undefined;
    notify.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          accept = resolve;
        }),
    );
    serverErrors(SERVER_ERROR_ALERT_THRESHOLD);
    let done = false;
    const waiting = monitor.alertsSent().then(() => {
      done = true;
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);

    accept(true);
    await waiting;
    expect(done).toBe(true);
  });

  it('never throws, even when the alert channel does', () => {
    notify.mockImplementation(() => {
      throw new Error('channel broken');
    });
    const log = vi
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const error = vi.spyOn(Logger.prototype, 'error');

    expect(() => serverErrors(SERVER_ERROR_ALERT_THRESHOLD)).not.toThrow();
    // A log line only: the tests counting warn and error lines must not see it.
    expect(log).toHaveBeenCalledExactlyOnceWith(
      'Counting a request failure for the operator alert failed: Error',
    );
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('sends no summary after shutdown', async () => {
    serverErrors(SERVER_ERROR_ALERT_THRESHOLD + 3);

    monitor.onApplicationShutdown();
    await vi.advanceTimersByTimeAsync(REQUEST_ALERT_COOLDOWN_MS);

    expect(alerts()).toHaveLength(1);
  });

  it('waits for the alerts on the way before the application shuts down', async () => {
    let accept: (accepted: boolean) => void = () => undefined;
    notify.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          accept = resolve;
        }),
    );
    serverErrors(SERVER_ERROR_ALERT_THRESHOLD);
    let done = false;
    const shuttingDown = monitor.beforeApplicationShutdown().then(() => {
      done = true;
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);

    accept(true);
    await shuttingDown;
    expect(done).toBe(true);
  });

  describe('global budget', () => {
    const ROUTES = ['/a', '/b', '/c', '/d', '/e'];

    it('folds the series past the budget into one combined mail at the end of the window', async () => {
      expect(REQUEST_ALERT_BUDGET).toBe(3);
      for (const route of ROUTES.slice(0, REQUEST_ALERT_BUDGET)) {
        serverErrors(SERVER_ERROR_ALERT_THRESHOLD, route);
      }
      expect(alerts()).toHaveLength(3);

      // The 4th and 5th series within the window get no mail of their own.
      await vi.advanceTimersByTimeAsync(60 * 1000);
      serverErrors(SERVER_ERROR_ALERT_THRESHOLD, '/d');
      for (let i = 0; i < DENIAL_ALERT_THRESHOLD; i++) {
        monitor.denial('csrf_origin');
      }
      expect(alerts()).toHaveLength(3);

      await vi.advanceTimersByTimeAsync(
        REQUEST_ALERT_COOLDOWN_MS - 60 * 1000 - 1,
      );
      expect(alerts()).toHaveLength(3);

      await vi.advanceTimersByTimeAsync(1);
      expect(alerts()).toHaveLength(4);
      const combined = alerts()[3];
      expect(combined.subject).toBe(
        'SubTracker: wiele serii naraz (2 bez osobnego alarmu)',
      );
      expect(combined.text.split('\n')).toEqual([
        'Limit 3 alarmów serii na 15 min został wyczerpany; te serie nie dostały osobnego maila:',
        '- 5xx PUT /d: 5',
        '- odmowa csrf_origin: 20',
        `wersja: ${VERSION}`,
        'Szczegóły w logu API (linie ExceptionsHandler i Denials).',
      ]);
      for (const part of [combined.subject, combined.text]) {
        expect(part).not.toContain('@');
        expect(part).not.toMatch(UUID);
      }
    });

    it('sends no combined mail when nothing was folded', async () => {
      for (const route of ROUTES.slice(0, REQUEST_ALERT_BUDGET)) {
        serverErrors(SERVER_ERROR_ALERT_THRESHOLD, route);
      }

      await vi.advanceTimersByTimeAsync(REQUEST_ALERT_COOLDOWN_MS * 2);

      expect(alerts()).toHaveLength(3);
      expect(alerts().map((alert) => alert.subject)).not.toContainEqual(
        expect.stringContaining('wiele serii'),
      );
    });

    it('gives a new window its own budget', async () => {
      for (const route of ROUTES.slice(0, REQUEST_ALERT_BUDGET)) {
        serverErrors(SERVER_ERROR_ALERT_THRESHOLD, route);
      }
      await vi.advanceTimersByTimeAsync(REQUEST_ALERT_COOLDOWN_MS);

      serverErrors(SERVER_ERROR_ALERT_THRESHOLD, '/d');

      expect(alerts()).toHaveLength(4);
      expect(alerts()[3].subject).toBe('SubTracker: seria błędów 5xx (PUT /d)');
    });

    it('alertsSent() awaits the combined mail once it is on the way', async () => {
      for (const route of ROUTES.slice(0, REQUEST_ALERT_BUDGET + 1)) {
        serverErrors(SERVER_ERROR_ALERT_THRESHOLD, route);
      }
      let accept: (accepted: boolean) => void = () => undefined;
      notify.mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            accept = resolve;
          }),
      );
      await vi.advanceTimersByTimeAsync(REQUEST_ALERT_COOLDOWN_MS);
      expect(alerts().at(-1)?.subject).toContain('wiele serii');
      let done = false;
      const waiting = monitor.alertsSent().then(() => {
        done = true;
      });

      await vi.advanceTimersByTimeAsync(0);
      expect(done).toBe(false);

      accept(true);
      await waiting;
      expect(done).toBe(true);
    });

    it('sends no combined mail after shutdown', async () => {
      for (const route of ROUTES.slice(0, REQUEST_ALERT_BUDGET + 1)) {
        serverErrors(SERVER_ERROR_ALERT_THRESHOLD, route);
      }

      monitor.onApplicationShutdown();
      await vi.advanceTimersByTimeAsync(REQUEST_ALERT_COOLDOWN_MS);

      expect(alerts()).toHaveLength(3);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('back-off during a long-lasting problem', () => {
    const MINUTE = 60 * 1000;
    const HOUR = 60 * MINUTE;

    // Calls `each` at the start of every minute, then lets the minute pass (timers included).
    async function everyMinute(
      minutes: number,
      each: () => void,
    ): Promise<void> {
      for (let i = 0; i < minutes; i++) {
        each();
        await vi.advanceTimersByTimeAsync(MINUTE);
      }
    }

    // Times (minutes since START) of the combined mails.
    const combinedAt: number[] = [];
    beforeEach(() => {
      combinedAt.length = 0;
      notify.mockImplementation((alert) => {
        if (!alert.subject.startsWith('SubTracker: seria')) {
          combinedAt.push((Date.now() - START) / MINUTE);
        }
        return Promise.resolve(true);
      });
    });

    const nextQuietTimes = (): number[] =>
      alerts().flatMap((alert) =>
        [...alert.text.matchAll(/następna przerwa (\d+) min/g)].map(
          ([, minutes]) => Number(minutes),
        ),
      );

    it('doubles the quiet time of a key that keeps failing, up to 6 h, and reports it only in combined mails', async () => {
      expect(REQUEST_ALERT_MAX_QUIET_MS).toBe(6 * HOUR);

      await everyMinute(16 * 60, () => serverErrors(1));

      // One series alert (minute 4), then one report per quiet time (ending at 19, 49, 109, 229,
      // 469 and 829), each in a combined mail one window later.
      expect(alerts()[0].subject).toBe(
        'SubTracker: seria błędów 5xx (PUT /subscriptions/:id)',
      );
      expect(alerts()).toHaveLength(7);
      expect(nextQuietTimes()).toEqual([30, 60, 120, 240, 360, 360]);
      expect(alerts()[1].subject).toBe('SubTracker: serie trwają (1)');
      expect(alerts()[1].text.split('\n')).toEqual([
        'Po przerwie w alarmach (każda kolejna dwa razy dłuższa, najwyżej 6 h):',
        '- 5xx PUT /subscriptions/:id: jeszcze 14 w ciągu 15 min, trwa, następna przerwa 30 min',
        `wersja: ${VERSION}`,
        'Szczegóły w logu API (linie ExceptionsHandler i Denials).',
      ]);
    });

    it('doubles the quiet time when the next series comes soon after it, and starts again at 15 min after a long enough pause', async () => {
      serverErrors(SERVER_ERROR_ALERT_THRESHOLD);
      await vi.advanceTimersByTimeAsync(REQUEST_ALERT_COOLDOWN_MS);

      // Right after the quiet time: the next one is 30 min.
      serverErrors(SERVER_ERROR_ALERT_THRESHOLD);
      serverErrors(2);
      await vi.advanceTimersByTimeAsync(30 * MINUTE);
      expect(alerts()).toHaveLength(3);
      expect(alerts()[2].text).toContain(
        'W ciągu 30 min po alarmie: jeszcze 2.',
      );

      // 29 min after it ended (less than the 30 min it lasted): 60 min.
      await vi.advanceTimersByTimeAsync(29 * MINUTE);
      serverErrors(SERVER_ERROR_ALERT_THRESHOLD + 1);
      await vi.advanceTimersByTimeAsync(60 * MINUTE);
      expect(alerts()).toHaveLength(5);
      expect(alerts()[4].text).toContain(
        'W ciągu 60 min po alarmie: jeszcze 1.',
      );

      // 60 min without a series after a 60 min quiet time: back to 15 min.
      await vi.advanceTimersByTimeAsync(60 * MINUTE);
      serverErrors(SERVER_ERROR_ALERT_THRESHOLD + 1);
      await vi.advanceTimersByTimeAsync(REQUEST_ALERT_COOLDOWN_MS);
      expect(alerts()).toHaveLength(7);
      expect(alerts()[6].text).toContain(
        'W ciągu 15 min po alarmie: jeszcze 1.',
      );
      expect(combinedAt).toHaveLength(3);
    });

    it('doubles the budget window while it reports something and starts again at 15 min after the problem', async () => {
      const routes = ['/a', '/b', '/c', '/d', '/e'];
      await everyMinute(3 * 60, () => {
        for (const route of routes) {
          serverErrors(1, route);
        }
      });

      // Series at minute 4: 3 alerts, 2 folded; then one combined mail per window of 15, 30, 60 min.
      expect(alerts().filter((a) => a.subject.includes('seria'))).toHaveLength(
        3,
      );
      expect(combinedAt).toEqual([19, 49, 109]);
      expect(alerts()[3].text).toContain(
        'Limit 3 alarmów serii na 15 min został wyczerpany',
      );

      // The problem ends; once everything is reported, a new one gets a 15 min window again.
      await vi.advanceTimersByTimeAsync(24 * HOUR);
      const before = alerts().length;
      const restart = (Date.now() - START) / MINUTE;
      for (const route of routes.slice(0, REQUEST_ALERT_BUDGET + 1)) {
        serverErrors(SERVER_ERROR_ALERT_THRESHOLD, route);
      }
      await vi.advanceTimersByTimeAsync(REQUEST_ALERT_COOLDOWN_MS);

      const fresh = alerts().slice(before);
      expect(fresh).toHaveLength(REQUEST_ALERT_BUDGET + 1);
      expect(fresh.at(-1)?.text).toContain(
        'Limit 3 alarmów serii na 15 min został wyczerpany',
      );
      expect(combinedAt.at(-1)).toBe(restart + 15);
    });

    it('sends about 10 mails during a day-long outage of 5 routes and 2 codes, and 4 a day after', async () => {
      const routes = ['/a', '/b', '/c', '/d', '/e'];
      const fail = (): void => {
        for (const route of routes) {
          serverErrors(1, route);
        }
        for (let i = 0; i < 3; i++) {
          monitor.denial('csrf_origin');
          monitor.denial('session_unknown');
        }
      };

      await everyMinute(24 * 60, fail);
      const firstDay = alerts().length;
      await everyMinute(24 * 60, fail);
      const secondDay = alerts().length - firstDay;

      // 3 series alerts + one combined mail per window of 15, 30, 60, 120, 240, 360 and 360 min.
      expect(firstDay).toBe(10);
      expect(secondDay).toBe(4);
      for (const alert of alerts()) {
        for (const part of [alert.subject, alert.text]) {
          expect(part).not.toContain('@');
          expect(part).not.toMatch(UUID);
        }
      }
    });
  });
});
