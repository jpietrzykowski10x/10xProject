import { Logger } from '@nestjs/common';
import type { OperatorAlert, OperatorAlerts } from './operator-alerts.js';
import {
  ALERTED_DENIAL_PREFIXES,
  DENIAL_ALERT_THRESHOLD,
  REQUEST_ALERT_COOLDOWN_MS,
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
      serverErrors(7);

      await vi.advanceTimersByTimeAsync(REQUEST_ALERT_COOLDOWN_MS - 1);
      expect(alerts()).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(1);
      expect(alerts()).toHaveLength(2);
      const summary = alerts()[1];
      expect(summary.subject).toBe(
        'SubTracker: podsumowanie po alarmie (PUT /subscriptions/:id)',
      );
      expect(summary.text).toContain('W ciągu 15 min po alarmie: jeszcze 7.');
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
    it.each(['link_unknown', 'csrf_origin', 'session_expired'])(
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
      expect(ALERTED_DENIAL_PREFIXES).toEqual(['link_', 'csrf_', 'session_']);
      for (let i = 0; i < DENIAL_ALERT_THRESHOLD * 2; i++) {
        monitor.denial('validation');
        monitor.denial('role_missing');
        monitor.denial('admin_cannot_manage');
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
});
