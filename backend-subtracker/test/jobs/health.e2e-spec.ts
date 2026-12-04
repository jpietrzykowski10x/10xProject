import { Logger } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { AuthCleanupScheduler } from '../../src/auth/auth-cleanup.scheduler.js';
import { WatchdogLivenessScheduler } from '../../src/health/watchdog-liveness.scheduler.js';
import { JOB_NAMES } from '../../src/jobs/job-run.types.js';
import { MailService } from '../../src/mail/services/mail.service.js';
import { AlertSummaryScheduler } from '../../src/subscriptions/alert-summary.scheduler.js';
import { SubscriptionLifecycleService } from '../../src/subscriptions/services/subscription-lifecycle.service.js';
import { SubscriptionLifecycleScheduler } from '../../src/subscriptions/subscription-lifecycle.scheduler.js';
import { TrialReminderScheduler } from '../../src/subscriptions/trial-reminder.scheduler.js';
import { createE2eApp } from '../support/e2e-app.js';

// The version of an app without .deploy-info: the package version with the build part `dev`.
const PACKAGE = JSON.parse(readFileSync('package.json', 'utf8')) as {
  version: string;
};
const DEV_RELEASE = `${PACKAGE.version}+dev`;

// Shifts the job_run rows (all of them, or those of one trigger) by this many hours: -27 ages them
// past the stale threshold of 26 h, +27 puts them back.
async function shiftRuns(
  query: (sql: string, parameters: unknown[]) => Promise<unknown>,
  hours: number,
  trigger?: 'cron',
): Promise<void> {
  await query(
    `UPDATE job_run
        SET started_at = started_at + make_interval(hours => $1),
            finished_at = finished_at + make_interval(hours => $1)
      WHERE $2::text IS NULL OR trigger = $2`,
    [hours, trigger ?? null],
  );
}

describe('Health — job state (e2e)', () => {
  // Runs against the database from .env (locally the dev database, in CI the C.UTF-8 database of
  // the backend-e2e job). The file creates no accounts; job_run rows of other files and runs stay
  // where they are, apart from the reversible shifts in the stale tests.
  const e2e = createE2eApp({ addressPrefix: 'e2e-health-jobs-' });
  const { http } = e2e;
  const query = (sql: string, parameters: unknown[]) =>
    e2e.dataSource.query(sql, parameters);

  const jobsOf = async () =>
    ((await http().get('/health').expect(200)).body as { jobs: unknown }).jobs;

  beforeAll(async () => {
    // start() awaits the startup runs of the lifecycle job, the cleanup and the watchdog check, and
    // waits for the background startup runs of the trial reminders and the alert summary: each job
    // has a fresh finished run. A cron run of each job as well, so an old cron row of an earlier
    // local run cannot make a job stale.
    await e2e.start();
    await e2e.app.get(SubscriptionLifecycleScheduler).daily();
    await e2e.app.get(AuthCleanupScheduler).daily();
    await e2e.app.get(TrialReminderScheduler).daily();
    await e2e.app.get(AlertSummaryScheduler).daily();
    await e2e.app.get(WatchdogLivenessScheduler).periodic();
  });

  afterAll(async () => {
    await e2e.close();
  });

  it('reports every job as ok after the startup runs, without a cookie', async () => {
    const response = await http().get('/health').expect(200);

    expect(response.body).toEqual({
      status: 'ok',
      db: 'ok',
      // The e2e app runs in backend-subtracker/: its package.json, no .deploy-info.
      version: DEV_RELEASE,
      bootId: expect.any(String),
      jobs: Object.fromEntries(JOB_NAMES.map((job) => [job, 'ok'])),
    });
  });

  // Every row is shifted, not only this file's: the latest finished run of a job may be a row of
  // an earlier file or run, and it must age too. Shifting back afterwards leaves the register as
  // it was; e2e files run one after another, so no run starts in between.
  it('reports every job as stale when its latest finished run ended 27 h ago', async () => {
    await shiftRuns(query, -27);
    try {
      const response = await http().get('/health').expect(200);

      expect(response.body).toEqual({
        status: 'ok',
        db: 'ok',
        version: DEV_RELEASE,
        bootId: expect.any(String),
        jobs: Object.fromEntries(JOB_NAMES.map((job) => [job, 'stale'])),
      });
    } finally {
      await shiftRuns(query, 27);
    }
  });

  // J-N7: restarts alone (fresh startup runs) must not hide a cron that stopped.
  it('reports every job as stale when only its cron runs ended 27 h ago', async () => {
    await shiftRuns(query, -27, 'cron');
    try {
      expect(await jobsOf()).toEqual(
        Object.fromEntries(JOB_NAMES.map((job) => [job, 'stale'])),
      );
    } finally {
      await shiftRuns(query, 27, 'cron');
    }
  });

  // J-N1: a failed run whose alert did not reach the mail server is `unalerted`, one whose alert
  // did is `failed`. The last run of the describe succeeds, so the job ends up ok.
  describe('a failed lifecycle run', () => {
    let logOutput: ReturnType<typeof vi.spyOn>[];

    beforeEach(() => {
      logOutput = [
        vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined),
        vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined),
      ];
    });

    afterEach(() => {
      for (const spy of logOutput) {
        spy.mockRestore();
      }
    });

    afterAll(async () => {
      await e2e.app.get(SubscriptionLifecycleScheduler).daily();
      expect((await jobsOf()) as Record<string, string>).toMatchObject({
        'subscription-lifecycle': 'ok',
      });
    });

    async function failLifecycleRun(alertAccepted: boolean): Promise<void> {
      const advance = vi
        .spyOn(e2e.app.get(SubscriptionLifecycleService), 'advance')
        .mockRejectedValueOnce(new Error('forced lifecycle failure'));
      const notify = vi
        .spyOn(e2e.app.get(MailService), 'notifyOperator')
        .mockResolvedValueOnce(alertAccepted);
      try {
        await e2e.app.get(SubscriptionLifecycleScheduler).daily();
        expect(notify).toHaveBeenCalledOnce();
      } finally {
        advance.mockRestore();
        notify.mockRestore();
      }
    }

    it('reports the job as unalerted when its alert was not accepted', async () => {
      await failLifecycleRun(false);

      expect(await jobsOf()).toEqual({
        'subscription-lifecycle': 'unalerted',
        'auth-cleanup': 'ok',
        'trial-reminder': 'ok',
        'watchdog-liveness': 'ok',
        'alert-summary': 'ok',
      });
    });

    it('reports the job as failed when its alert was accepted', async () => {
      await failLifecycleRun(true);

      expect(await jobsOf()).toEqual({
        'subscription-lifecycle': 'failed',
        'auth-cleanup': 'ok',
        'trial-reminder': 'ok',
        'watchdog-liveness': 'ok',
        'alert-summary': 'ok',
      });
    });
  });
});

describe('Health — bootId (e2e)', () => {
  const e2e = createE2eApp({ addressPrefix: 'e2e-health-boot-' });

  beforeAll(async () => {
    await e2e.start();
  });

  afterAll(async () => {
    await e2e.close();
  });

  // X2: the watchdog counts restarts by it, so it must stay the same between two answers of one
  // process and give nothing away (no time, no pid).
  it('gives the same UUID on every answer of one process', async () => {
    const first = await e2e.http().get('/health').expect(200);
    const second = await e2e.http().get('/health').expect(200);

    const bootId = (first.body as { bootId: string }).bootId;
    expect(bootId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect((second.body as { bootId: string }).bootId).toBe(bootId);
  });
});
