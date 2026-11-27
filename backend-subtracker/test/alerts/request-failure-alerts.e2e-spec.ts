import { Logger } from '@nestjs/common';
import { AuthService } from '../../src/auth/services/auth.service.js';
import type { MailContent } from '../../src/mail/mail.types.js';
import { MailService } from '../../src/mail/services/mail.service.js';
import {
  DENIAL_ALERT_THRESHOLD,
  RequestFailureMonitor,
  SERVER_ERROR_ALERT_THRESHOLD,
} from '../../src/shared/alerts/request-failure-monitor.js';
import { authRequests } from '../auth/auth-e2e.js';
import { createE2eApp } from '../support/e2e-app.js';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

describe('Operator alerts from the request path (e2e)', () => {
  // Runs against the database from .env with a fake mail transport. The monitor lives as long as
  // the app of this file, so every test uses its own route or code.
  const e2e = createE2eApp({ addressPrefix: 'e2e-request-alerts-' });
  const { newAddress } = e2e;
  const { postRequestLink, postVerify } = authRequests(e2e);

  let notified: ReturnType<
    typeof vi.fn<(content: MailContent) => Promise<boolean>>
  >;

  beforeAll(() => e2e.start());

  afterAll(() => e2e.close());

  beforeEach(() => {
    // The alert channel of the monitor goes through MailService.notifyOperator; accepted here,
    // so nothing depends on the operator address in .env.
    notified = vi.fn<(content: MailContent) => Promise<boolean>>(() =>
      Promise.resolve(true),
    );
    vi.spyOn(e2e.app.get(MailService), 'notifyOperator').mockImplementation(
      notified,
    );
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    await e2e.app.get(RequestFailureMonitor).alertsSent();
    vi.restoreAllMocks();
  });

  function expectNoPersonalData(content: MailContent, address?: string): void {
    for (const part of [content.subject, content.text, content.html]) {
      expect(part).not.toContain('@');
      expect(part).not.toMatch(UUID);
      if (address !== undefined) {
        expect(part).not.toContain(address);
      }
    }
  }

  it('sends one alert for 5 server errors on one route', async () => {
    const address = newAddress();
    vi.spyOn(e2e.app.get(AuthService), 'requestLink').mockRejectedValue(
      Object.assign(new Error('awaria bazy'), {
        code: '57P01',
        parameters: [address],
      }),
    );

    for (let i = 0; i < SERVER_ERROR_ALERT_THRESHOLD - 1; i++) {
      await postRequestLink(address).expect(500);
    }
    expect(notified).not.toHaveBeenCalled();

    await postRequestLink(address).expect(500);
    // The next one falls into the quiet time.
    await postRequestLink(address).expect(500);

    expect(notified).toHaveBeenCalledOnce();
    const [alert] = notified.mock.calls[0];
    expect(alert.subject).toBe(
      'SubTracker: seria błędów 5xx (POST /auth/request-link)',
    );
    expect(alert.text).toContain('klucz: POST /auth/request-link');
    expect(alert.text).toContain('liczba w oknie: 5');
    expectNoPersonalData(alert, address);
  });

  it('sends one alert for 21 unknown sign-in links', async () => {
    for (let i = 0; i < DENIAL_ALERT_THRESHOLD + 1; i++) {
      await postVerify(`nieznany-token-${i}`).expect(401);
    }

    expect(notified).toHaveBeenCalledOnce();
    const [alert] = notified.mock.calls[0];
    expect(alert.subject).toBe('SubTracker: seria odmów (link_unknown)');
    expect(alert.text).toContain('klucz: link_unknown');
    expect(alert.text).toContain('liczba w oknie: 20');
    expectNoPersonalData(alert);
  });
});
